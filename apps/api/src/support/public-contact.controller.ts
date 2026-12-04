import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { readRequestMeta } from '../auth/auth.constants';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { type PublicContactInput, publicContactSchema } from './support.dto';
import { SupportService } from './support.service';

// F17 — public contact form -> anti-spam honeypot + support ticket creation.
@ApiTags('public-contact')
@Public()
@Controller('public/contact')
export class PublicContactController {
  constructor(private readonly support: SupportService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Form liên hệ công khai chống spam (honeypot) tạo ticket hỗ trợ (F17)',
  })
  submit(
    @Body(new ZodValidationPipe(publicContactSchema)) body: PublicContactInput,
    @Req() req: Request,
  ) {
    return this.support.createFromPublicContact(body, readRequestMeta(req));
  }
}
