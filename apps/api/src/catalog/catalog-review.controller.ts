import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CatalogTranslationStatus } from '@prisma/client';
import { z } from 'zod';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CatalogTranslationsService } from './catalog-translations.service';

const query = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    q: z.string().trim().max(120).optional(),
    status: z.nativeEnum(CatalogTranslationStatus).optional(),
  })
  .strict();
const updatedAt = z.string().datetime();
const text = z.string().min(1).max(100000);
const action = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual'), text: text.trim(), updatedAt }).strict(),
  z.object({ kind: z.literal('approve'), expectedText: text, updatedAt }).strict(),
  z.object({ kind: z.literal('retry'), updatedAt }).strict(),
]);

@ApiTags('admin')
@Controller('admin/catalog-translations')
@Roles(Role.Admin)
@AdminGroups('admin_super', 'admin_ops')
export class CatalogReviewController {
  constructor(private readonly translations: CatalogTranslationsService) {}
  @Get()
  @ApiOperation({
    summary: 'Đối chiếu bản dịch danh mục theo trạng thái, SKU, gian hàng hoặc nội dung',
  })
  list(@Query(new ZodValidationPipe(query)) input: z.infer<typeof query>) {
    return this.translations.reviewList(input.page, input.status, input.q);
  }
  @Post(':id/review')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sửa, duyệt hoặc yêu cầu dịch lại một phiên bản' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['kind', 'updatedAt'],
      properties: {
        kind: { type: 'string', enum: ['manual', 'approve', 'retry'] },
        updatedAt: { type: 'string', format: 'date-time' },
        text: { type: 'string' },
        expectedText: { type: 'string' },
      },
    },
  })
  async review(
    @Param('id', new ZodValidationPipe(z.string().cuid())) id: string,
    @Body(new ZodValidationPipe(action)) input: z.infer<typeof action>,
    @CurrentUser() user: AccessPayload,
  ) {
    const row = await this.translations.record(
      id,
      input.kind === 'manual'
        ? { ...input, editorId: user.sub }
        : input.kind === 'approve'
          ? { ...input, reviewerId: user.sub }
          : input,
      input.updatedAt,
    );
    return { id: row.id, status: row.status, updatedAt: row.updatedAt };
  }
}
