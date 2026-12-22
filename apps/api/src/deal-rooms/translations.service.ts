import { Role } from '@cvc/shared';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RedisService } from '../redis/redis.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import type { UpsertManualTranslationInput } from './deal-rooms.dto';
import { DealRoomsService } from './deal-rooms.service';
import { sanitizeMessageBody } from './messages.sanitize';
import {
  safeChatText,
  TRANSLATION_PROVIDER,
  type TranslationProvider,
} from './translation.provider';

const TRANSLATION_INCLUDE = Prisma.validator<Prisma.TranslationInclude>()({
  author: {
    select: {
      id: true,
      email: true,
      profile: { select: { displayName: true } },
    },
  },
});

type TranslationRow = Prisma.TranslationGetPayload<{ include: typeof TRANSLATION_INCLUDE }>;

export function formatTranslationLabel(row: {
  source: string;
  provider: string;
  author?: { email: string; profile?: { displayName: string | null } | null } | null;
}): { authorName: string | null; label: string; autoTranslated: boolean } {
  const isManual = row.source === 'manual' || row.provider === 'manual' || row.provider === 'human';
  if (isManual) {
    const authorName = row.author?.profile?.displayName?.trim() || 'CVC';
    return {
      authorName,
      label: `Bản dịch do ${authorName} nhập`,
      autoTranslated: false,
    };
  }
  return {
    authorName: null,
    label: 'Bản dịch tự động',
    autoTranslated: true,
  };
}

// P4.14 + P5.22 (Phase 5B-B3) — Deal Room message translations.
// Default `translate.provider = 'off'`: auto-translation is disabled (UI hides
// the auto-translate button and zero outbound provider calls happen); message
// senders or CVC sales/admin in the room enter manual translations via
// `PUT /messages/:id/translations/:lang` while always keeping the original text.
// When `translate.provider` is switched on, P4.14 cache + per-user daily quota apply.
@Injectable()
export class TranslationsService {
  private readonly logger = new Logger(TranslationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rooms: DealRoomsService,
    private readonly settings: SystemSettingsService,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeService,
    @Inject(TRANSLATION_PROVIDER) private readonly provider: TranslationProvider,
  ) {}

  async getTranslationConfig() {
    const requested = await this.settings.get<string>('translate.provider');
    const activeProvider = requested === this.provider.name ? requested : 'off';
    return {
      provider: activeProvider,
      autoTranslateEnabled: activeProvider !== 'off',
    };
  }

  // GET /messages/:id/translations
  async listForMessage(actor: AccessPayload, messageId: string) {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, roomId: true, body: true },
    });
    if (!message) throw new NotFoundException('Tin nhắn không tồn tại.');
    await this.rooms.assertChat(actor, message.roomId);

    const [rows, config] = await Promise.all([
      this.prisma.translation.findMany({
        where: { messageId },
        orderBy: { lang: 'asc' },
        include: TRANSLATION_INCLUDE,
      }),
      this.getTranslationConfig(),
    ]);

    return {
      messageId: message.id,
      originalText: message.body,
      translationConfig: config,
      items: rows.map((row) => this.build(message.body, row, true)),
    };
  }

  // PUT /messages/:id/translations/:lang — manual translation by sender or CVC sales/admin.
  async upsertManual(
    actor: AccessPayload,
    messageId: string,
    lang: string,
    input: UpsertManualTranslationInput,
  ) {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, roomId: true, senderId: true, body: true },
    });
    if (!message) throw new NotFoundException('Tin nhắn không tồn tại.');
    // Non-members always get 404 (anti-IDOR).
    await this.rooms.assertChat(actor, message.roomId);

    // Inside the room: only the message sender OR CVC sales/admin may write a manual translation.
    const isSender = Boolean(message.senderId && message.senderId === actor.sub);
    let isSalesOrAdmin = actor.role === Role.Sales || actor.role === Role.Admin;
    if (!isSender && !isSalesOrAdmin) {
      const membership = await this.prisma.dealRoomMember.findUnique({
        where: { roomId_userId: { roomId: message.roomId, userId: actor.sub } },
        select: { role: true },
      });
      if (membership?.role === 'sales' || membership?.role === 'admin') {
        isSalesOrAdmin = true;
      }
    }
    if (!isSender && !isSalesOrAdmin) {
      throw new ForbiddenException({
        code: 'MANUAL_TRANSLATION_FORBIDDEN',
        message:
          'Chỉ người gửi tin nhắn hoặc nhân viên kinh doanh (sales) CVC trong phòng mới được nhập bản dịch tay.',
      });
    }

    const sanitized = sanitizeMessageBody(input.text).slice(0, 4000);
    if (!sanitized) {
      throw new BadRequestException('Nội dung bản dịch không hợp lệ.');
    }

    const row = await this.prisma.translation.upsert({
      where: { messageId_lang: { messageId, lang } },
      create: {
        messageId,
        lang,
        text: sanitized,
        source: 'manual',
        provider: 'manual',
        authorId: actor.sub,
      },
      update: {
        text: sanitized,
        source: 'manual',
        provider: 'manual',
        authorId: actor.sub,
      },
      include: TRANSLATION_INCLUDE,
    });

    const view = this.build(message.body, row, false);
    this.realtime.toDealRoom(message.roomId, 'message.translated', view);
    this.logger.log(
      { messageId, roomId: message.roomId, lang, actor: actor.sub },
      'manual message translation saved',
    );
    return view;
  }

  // POST /messages/:id/translate?lang=... — auto-translate (disabled by default when provider='off').
  async translate(
    actor: AccessPayload,
    messageId: string,
    lang: string,
    roomId?: string,
    recheckGuest?: () => Promise<unknown>,
  ) {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, roomId: true, body: true, type: true },
    });
    if (!message || (roomId && message.roomId !== roomId))
      throw new NotFoundException('Tin nhắn không tồn tại.');
    // Same room policy as chat: outsiders get 404.
    await this.rooms.assertChat(actor, message.roomId);

    // P5.22 / B3: when `translate.provider` is 'off', NEVER call any external
    // provider or spend quota.
    const config = await this.getTranslationConfig();
    if (!config.autoTranslateEnabled) {
      throw new ConflictException({
        code: 'TRANSLATION_PROVIDER_OFF',
        message:
          'Dịch tự động hiện đang tắt (translate.provider=off). Người gửi hoặc sales CVC có thể nhập bản dịch tay.',
      });
    }

    // DoD: cached translation is reused without spending quota.
    const cached = await this.prisma.translation.findUnique({
      where: { messageId_lang: { messageId, lang } },
      include: TRANSLATION_INCLUDE,
    });
    if (cached) return this.build(message.body, cached, true);

    const original = decodeEscapedEntities(message.body);
    if (config.provider === 'free') {
      if (message.type !== 'TEXT' || !['vi', 'zh'].includes(lang))
        throw new BadRequestException('Chỉ hỗ trợ dịch tin nhắn Việt – Trung.');
      if (!safeChatText(original))
        throw new BadRequestException({
          code: 'CHAT_TRANSLATION_PRIVATE',
          message: 'Tin nhắn có thể chứa thông tin riêng tư. Vui lòng dùng bản dịch tay.',
        });
    }
    const dailyLimit = (await this.settings.get<number>('translate.dailyLimit')) ?? 0;
    const quotaKey = this.quotaKey(actor.sub);
    const used = await this.redis.incrementWithTtl(quotaKey, this.secondsUntilUtcMidnight());
    if (used > dailyLimit) {
      throw new HttpException(
        {
          code: 'TRANSLATION_QUOTA_EXCEEDED',
          message: `Bạn đã dùng hết ${dailyLimit} lượt dịch hôm nay. Vui lòng thử lại vào ngày mai.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    let translated: string;
    try {
      translated = await this.provider.translate({
        // Bodies are stored HTML-escaped; translate the plain text.
        text: original,
        targetLang: lang,
      });
    } catch {
      this.logger.error({ messageId, lang }, 'translation provider failed');
      throw new BadGatewayException({
        code: 'TRANSLATION_PROVIDER_ERROR',
        message: 'Không thể dịch tin nhắn lúc này. Vui lòng thử lại sau.',
      });
    }

    // Room membership outlives a revoked guest link. Recheck both after the remote call.
    await recheckGuest?.();
    await this.rooms.assertChat(actor, message.roomId);
    const text = sanitizeMessageBody(translated);
    if (!text || decodeEscapedEntities(text) !== translated) {
      throw new BadGatewayException({
        code: 'TRANSLATION_PROVIDER_ERROR',
        message: 'Bản dịch rỗng. Vui lòng thử lại sau.',
      });
    }

    // Concurrent requests race on the unique key; upsert keeps one row.
    const row = await this.prisma.translation.upsert({
      where: { messageId_lang: { messageId, lang } },
      create: {
        messageId,
        lang,
        text,
        source: 'auto',
        provider: this.provider.name,
        authorId: null,
      },
      update: {},
      include: TRANSLATION_INCLUDE,
    });
    this.logger.log(
      { messageId, lang, actor: actor.sub, provider: this.provider.name },
      'message translated',
    );
    const view = this.build(message.body, row, false);
    this.realtime.toDealRoom(message.roomId, 'message.translated', view);
    return view;
  }

  private build(originalText: string, row: TranslationRow, cached: boolean) {
    const meta = formatTranslationLabel(row);
    return {
      messageId: row.messageId,
      lang: row.lang,
      originalText,
      text: row.text,
      source: row.source,
      provider: row.provider,
      autoTranslated: meta.autoTranslated,
      authorId: row.authorId,
      authorName: meta.authorName,
      label: meta.label,
      cached,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private quotaKey(userId: string): string {
    return `translate:quota:${userId}:${new Date().toISOString().slice(0, 10)}`;
  }

  private secondsUntilUtcMidnight(): number {
    const now = new Date();
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return Math.max(60, Math.ceil((midnight - now.getTime()) / 1000));
  }
}

function decodeEscapedEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}
