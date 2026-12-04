import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { readRequestMeta } from '../auth/auth.constants';
import { Public } from '../common/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ListShowroomSlotsQueryInput,
  listShowroomSlotsQuerySchema,
  type PublicCreateShowroomVisitInput,
  publicCreateShowroomVisitSchema,
} from './showroom.dto';
import { ShowroomService } from './showroom.service';

// F17 — public Trade Showroom slot calendar & guest visit booking.
@ApiTags('public-showroom')
@Public()
@Controller('public/showroom')
export class PublicShowroomController {
  constructor(private readonly showroom: ShowroomService) {}

  @Get('slots')
  @ApiOperation({
    summary: 'Khung giờ tham quan Trade Showroom công khai (?date=YYYY-MM-DD&storeId=)',
  })
  slots(
    @Query(new ZodValidationPipe(listShowroomSlotsQuerySchema)) query: ListShowroomSlotsQueryInput,
  ) {
    return this.showroom.listSlots(query);
  }

  @Post('visits')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Đặt lịch tham quan Trade Showroom công khai (chặn khung đã đầy & honeypot)',
  })
  create(
    @Body(new ZodValidationPipe(publicCreateShowroomVisitSchema))
    body: PublicCreateShowroomVisitInput,
    @Req() req: Request,
  ) {
    return this.showroom.createPublic(body, readRequestMeta(req));
  }
}
