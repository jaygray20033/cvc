import { Body, Controller, Header, Headers, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../common/decorators/public.decorator';
import { ContractsService } from './contracts.service';
import { encodeVcontractEnvelope } from './vcontract-codec';

// P5.3 — public callbacks registered with Viettel. Authentication is the
// bearer token agreed with Viettel (VCONTRACT_CALLBACK_TOKEN), checked in the
// service before anything is persisted. The raw body is stored as
// ProviderEvent and then processed idempotently.
//
// vContract only retries a callback three times, so the reconcile cron is the
// safety net when these never arrive.
@ApiTags('webhooks')
@Public()
@Controller('webhooks/vcontract')
export class VcontractWebhookController {
  constructor(private readonly contracts: ContractsService) {}

  @Post('request-result')
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @ApiOperation({ summary: 'vContract gọi về khi có kết quả lập hợp đồng' })
  async requestResult(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<string> {
    await this.contracts.handleProviderCallback({
      kind: 'request',
      authorization,
      body,
      ip: req.ip,
    });
    return callbackResponse();
  }

  @Post('contract-result')
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @ApiOperation({ summary: 'vContract gọi về khi trạng thái hợp đồng thay đổi' })
  async contractResult(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<string> {
    await this.contracts.handleProviderCallback({
      kind: 'contract',
      authorization,
      body,
      ip: req.ip,
    });
    return callbackResponse();
  }
}

// Kept in one place so UAT only has to change this envelope.
function callbackResponse(): string {
  return encodeVcontractEnvelope({ code: '200', success: true, message: 'OK' });
}
