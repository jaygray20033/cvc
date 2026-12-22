import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ProviderUnavailable, translateRemote } from '../catalog/catalog-remote';
import { isCatalogTextSafe } from '../catalog/catalog-text';
import { catalogRoutes } from '../catalog/catalog-translation-routes';
import { RedisService } from '../redis/redis.service';

export interface TranslationInput {
  text: string;
  targetLang: string;
  sourceLang?: string;
}

export interface TranslationProvider {
  readonly name: string;
  translate(input: TranslationInput): Promise<string>;
}

export const TRANSLATION_PROVIDER = 'TRANSLATION_PROVIDER';

// Reject the whole message when the text may contain contact details, even for staff.
export function safeChatText(text: string) {
  const normalized = text.normalize('NFKC').replace(/[\p{Cf}\u034f]/gu, '');
  return (
    isCatalogTextSafe(normalized) &&
    !/[<>@⟦⟧]|(?:https?:|www\.|微信|微[\s.]*信|电话|手机|邮箱|地址|联系我|加我|收件人|账号|\b(?:wx|sđt|zalo|wechat|weixin|whatsapp|telegram|tel|mail|email|phone|qq)\b|địa\s*chỉ|điện\s*thoại|số\s*tài\s*khoản|\b[\w-]+\.[a-z]{2,}\b)/iu.test(
      normalized,
    )
  );
}

// Preserve quantities, prices and model codes without sending the values to a translator.
const token = /\b[A-Za-z]+[-_]?\d+[A-Za-z0-9_-]*|\d+(?:[.,:/-]\d+)*(?:[a-zA-Z]+|%)?/gu;
export class ChatTranslationProvider implements TranslationProvider {
  readonly name: string;
  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {
    this.name = catalogRoutes(config).some((route) => route.provider !== 'stub') ? 'free' : 'off';
  }
  async translate({ text, targetLang }: TranslationInput) {
    if (this.name !== 'free' || (targetLang !== 'vi' && targetLang !== 'zh') || !safeChatText(text))
      throw new ProviderUnavailable(0);
    const values: string[] = [];
    const masked = text.replace(token, (part) => '⟦' + (values.push(part) - 1) + '⟧');
    for (const route of catalogRoutes(this.config)) {
      if (route.provider === 'stub') continue;
      const key = 'chat:cooldown:' + route.provider;
      if (await this.redis.get(key)) continue;
      try {
        const result = await translateRemote(route, masked, targetLang, 'chat');
        const markers = result.match(/⟦\d+⟧/gu) ?? [];
        if (
          markers.length !== values.length ||
          markers.some((m, i) => m !== '⟦' + i + '⟧') ||
          /\d/u.test(result.replace(/⟦\d+⟧/gu, ''))
        )
          continue;
        const restored = result.replace(/⟦(\d+)⟧/gu, (_, i: string) => values[Number(i)]!);
        if (safeChatText(restored) && restored.trim() !== text.trim()) return restored;
      } catch (error) {
        if (error instanceof ProviderUnavailable && [401, 403, 429].includes(error.status))
          await this.redis.setWithTtl(key, '1', error.status === 429 ? 60000 : 600000);
      }
    }
    throw new ProviderUnavailable(0);
  }
}

export function chatProvider(config: ConfigService, redis: RedisService): TranslationProvider {
  return ['development', 'test'].includes(config.get<string>('app.nodeEnv', ''))
    ? new StubTranslationProvider()
    : new ChatTranslationProvider(config, redis);
}

@Injectable()
export class StubTranslationProvider implements TranslationProvider {
  readonly name = 'stub';

  async translate(input: TranslationInput): Promise<string> {
    // Keep the original wording and numbers; the prefix makes the "automatic
    // translation" origin obvious in development and assertions.
    return `[${input.targetLang}] ${input.text}`;
  }
}
