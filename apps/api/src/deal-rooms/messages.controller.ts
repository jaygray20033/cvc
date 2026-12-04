import { Role } from '@cvc/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  langCodeSchema,
  type TranslateMessageQueryInput,
  translateMessageQuerySchema,
  type UpsertManualTranslationInput,
  upsertManualTranslationSchema,
} from './deal-rooms.dto';
import { TranslationsService } from './translations.service';

// P4.14 + P5.22 (Phase 5B-B3) — Deal Room message translations.
// Non-members get 404; manual translations may be entered by the sender or CVC
// sales/admin; auto-translate defaults to `off`.
@ApiTags('messages')
@Roles(
  Role.Buyer,
  Role.Participant,
  Role.Retailer,
  Role.Supplier,
  Role.Sales,
  Role.Inspector,
  Role.Admin,
)
@Controller('messages')
export class MessagesController {
  constructor(private readonly translations: TranslationsService) {}

  @Get(':id/translations')
  @ApiOperation({ summary: 'Danh sách các bản dịch (dịch tay / tự động) của một tin nhắn' })
  list(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.translations.listForMessage(user, id);
  }

  @Put(':id/translations/:lang')
  @ApiOperation({
    summary:
      'Người gửi hoặc sales CVC nhập bản dịch tay cho tin nhắn (nhãn "Bản dịch do <tên> nhập", luôn giữ bản gốc)',
  })
  upsertManual(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Param('lang', new ZodValidationPipe(langCodeSchema)) lang: string,
    @Body(new ZodValidationPipe(upsertManualTranslationSchema)) body: UpsertManualTranslationInput,
  ) {
    return this.translations.upsertManual(user, id, lang, body);
  }

  @Post(':id/translate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Dịch tự động tin nhắn (chỉ hoạt động khi bật translate.provider; mặc định off trả 409)',
  })
  translate(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(translateMessageQuerySchema)) query: TranslateMessageQueryInput,
  ) {
    return this.translations.translate(user, id, query.lang);
  }
}
