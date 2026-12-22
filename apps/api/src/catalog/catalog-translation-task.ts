import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { RedisService } from '../redis/redis.service';
import { ProviderUnavailable, translateRemote } from './catalog-remote';
import { protectText, restoreText } from './catalog-text';
import { catalogRoutes } from './catalog-translation-routes';
import { CatalogTranslationsService } from './catalog-translations.service';

// Exact supplier terminology that general translation engines commonly misinterpret.
const glossary = new Map([
  ['打样周期', 'Thời gian làm mẫu'],
  ['打样时间', 'Thời gian làm mẫu'],
  ['灯光颜色', 'Màu ánh sáng'],
  ['独立纸盒包装', 'Đóng gói từng sản phẩm trong hộp giấy riêng'],
]);

export abstract class CatalogTranslator {
  abstract translate(text: string): Promise<string>;
}

// Deterministic fixtures only. Unknown content must never masquerade as translated.
@Injectable()
export class StubCatalogTranslator extends CatalogTranslator {
  async translate(text: string) {
    const result = text
      .replaceAll('不锈钢保温杯', 'Bình giữ nhiệt inox')
      .replaceAll('保温保冷', 'Giữ nóng và lạnh')
      .replaceAll('专业制造', 'Sản xuất chuyên nghiệp');
    if (/\p{Script=Han}/u.test(result)) throw new Error('CATALOG_STUB_UNSUPPORTED');
    return result;
  }
}

@Injectable()
export class CatalogTranslationTask {
  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly translations: CatalogTranslationsService,
    private readonly adapter: CatalogTranslator,
  ) {}

  async run(id: string, lastAttempt: boolean) {
    const routes = catalogRoutes(this.config);
    if (!routes.length) return;
    try {
      for (const route of routes) {
        const cooldown = 'catalog:cooldown:' + route.provider;
        if (route.provider !== 'stub' && (await this.redis.get(cooldown))) continue;
        // Re-read before each external call. The source may have changed during a timeout.
        const field = await this.translations.pendingField(id);
        if (!field) return;
        const { text } = protectText(field);
        const term = glossary.get(text.trim());
        if (
          term &&
          /^(?:specs\.\d+\.(?:key|value)|options\.\d+\.label|profileGroups\.\d+\.fields\.\d+\.(?:label|value))$/.test(
            field.path,
          )
        ) {
          await this.translations.record(id, { kind: 'machine', text: term });
          return;
        }
        if (
          !(await this.redis.reserveQuota(
            'catalog:chars:' + new Date().toISOString().slice(0, 10),
            Array.from(text).length,
            this.config.get<number>('catalogTranslate.dailyChars', 0),
            172800,
          ))
        ) {
          await this.translations.record(id, { kind: 'failed' });
          return;
        }
        let translated: string;
        try {
          translated =
            route.provider === 'stub'
              ? await this.adapter.translate(text)
              : await translateRemote(route, text);
          // Invalid placeholders or invented numbers must trigger fallback before saving.
          restoreText(field, translated);
        } catch (error) {
          if (error instanceof ProviderUnavailable && [401, 403, 429].includes(error.status))
            await this.redis.setWithTtl(cooldown, '1', error.status === 429 ? 60000 : 600000);
          continue;
        }
        await this.translations.record(id, { kind: 'machine', text: translated });
        return;
      }
      throw new Error('CATALOG_PROVIDERS_EXHAUSTED');
    } catch (error) {
      if (error instanceof ConflictException) return;
      if (lastAttempt) {
        try {
          await this.translations.record(id, { kind: 'failed' });
        } catch (failure) {
          if (failure instanceof ConflictException) return;
          throw new Error('CATALOG_STATUS_FAILED');
        }
      }
      // BullMQ persists errors in Redis. Never forward provider messages.
      throw new Error('CATALOG_TRANSLATION_FAILED');
    }
  }
}
