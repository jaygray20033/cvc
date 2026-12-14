import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { RedisService } from '../redis/redis.service';
import { protectText } from './catalog-text';
import { CatalogTranslationsService } from './catalog-translations.service';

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

export function catalogTranslationEnabled(config: ConfigService) {
  return (
    ['development', 'test'].includes(config.get<string>('app.nodeEnv', '')) &&
    config.get('catalogTranslate.provider') === 'stub'
  );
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
    if (!catalogTranslationEnabled(this.config)) return;
    const field = await this.translations.pendingField(id);
    if (!field) return;
    const { text } = protectText(field);
    const key = 'catalog:chars:' + new Date().toISOString().slice(0, 10);
    try {
      if (
        !(await this.redis.reserveQuota(
          key,
          Array.from(text).length,
          this.config.get<number>('catalogTranslate.dailyChars', 0),
          172800,
        ))
      ) {
        await this.translations.record(id, { kind: 'failed' });
        return;
      }
      const translated = await this.adapter.translate(text);
      await this.translations.record(id, { kind: 'machine', text: translated });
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
