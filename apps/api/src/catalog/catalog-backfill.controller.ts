import { Role } from '@cvc/shared';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';

import { AdminGroups } from '../common/decorators/admin-groups.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CatalogTranslationsService } from './catalog-translations.service';

const batch = z
  .object({
    kind: z.enum(['product', 'store']),
    cursor: z.string().min(1).max(191).optional(),
    limit: z.number().int().min(1).max(50).default(10),
  })
  .strict();

@ApiTags('admin')
@Controller('admin/catalog-translations')
@Roles(Role.Admin)
@AdminGroups('admin_super')
export class CatalogBackfillController {
  constructor(private readonly translations: CatalogTranslationsService) {}
  @Post('backfill')
  @HttpCode(200)
  @ApiOperation({ summary: 'Đưa một lô sản phẩm hoặc gian hàng vào hàng đợi dịch bù' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['kind'],
      properties: {
        kind: { type: 'string', enum: ['product', 'store'] },
        cursor: { type: 'string', maxLength: 191 },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
      },
    },
  })
  backfill(@Body(new ZodValidationPipe(batch)) body: z.infer<typeof batch>) {
    return this.translations.backfill(body);
  }
}
