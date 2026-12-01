import { Role } from '@cvc/shared';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { type AccessPayload, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  ElapsedCampaignsInput,
  elapsedCampaignsSchema,
  PumpSimulationInput,
  pumpSimulationSchema,
  SetSimulationInput,
  setSimulationSchema,
  SimulateDayInput,
  simulateDaySchema,
} from './simulation.dto';
import { SimulationService } from './simulation.service';

// P4.21 — demo-only routes. The service returns 404 unless
// ENABLE_SIMULATION=true and NODE_ENV is not production.
@ApiTags('simulation')
@Roles(Role.Admin, Role.Buyer, Role.Supplier, Role.Sales, Role.Inspector)
@Controller('simulation')
export class SimulationController {
  constructor(private readonly simulation: SimulationService) {}

  @Post('orders/:id/auto')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bật/tắt tự động hoá tiến độ cho một đơn (chỉ test/staging)' })
  setAuto(
    @CurrentUser() user: AccessPayload,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(setSimulationSchema)) body: SetSimulationInput,
  ) {
    return this.simulation.setAuto(user, id, body);
  }

  @Get('orders/:id')
  @ApiOperation({ summary: 'Trạng thái mô phỏng của đơn (chỉ test/staging)' })
  status(@CurrentUser() user: AccessPayload, @Param('id') id: string) {
    return this.simulation.status(user, id);
  }

  @Post('pump')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chạy một nhịp tiến độ sản xuất/vận chuyển/khiếu nại' })
  pump(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(pumpSimulationSchema)) body: PumpSimulationInput,
  ) {
    return this.simulation.pump(user, body);
  }

  @Roles(Role.Admin, Role.Sales)
  @Post('campaigns/elapsed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chạy nhịp hết hạn thanh toán + chốt đợt (chỉ test/staging)' })
  elapsedCampaigns(
    @CurrentUser() user: AccessPayload,
    @Body(new ZodValidationPipe(elapsedCampaignsSchema)) body: ElapsedCampaignsInput,
  ) {
    return this.simulation.elapsedCampaigns(user, body);
  }

  // P4.38 — fake counter sales so a lot can be walked through a day of trade.
  @Roles(Role.Admin, Role.Sales)
  @Post('campaigns/:id/simulate-day')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mô phỏng một ngày bán tại điểm bán (chỉ test/staging)' })
  simulateDay(
    @CurrentUser() user: AccessPayload,
    @Param('id') campaignId: string,
    @Body(new ZodValidationPipe(simulateDaySchema)) body: SimulateDayInput,
  ) {
    return this.simulation.simulateDay(user, campaignId, body);
  }
}
