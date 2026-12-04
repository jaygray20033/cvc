import { Role } from '@cvc/shared';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Roles } from '../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import {
  type ForecastQueryInput,
  forecastQuerySchema,
  type IntelligenceQueryInput,
  intelligenceQuerySchema,
} from './intelligence.dto';
import { MarketIntelligenceService } from './market-intelligence.service';

// P4.48 — read-only market intelligence and demand forecast for admin/sales.
// The service reads real sales rows only and returns an explicit empty state
// when the period has no data, so the UI never shows invented figures.
@ApiTags('reports')
@Roles(Role.Admin, Role.Sales)
@Controller('reports')
export class MarketIntelligenceController {
  constructor(private readonly intelligence: MarketIntelligenceService) {}

  @Get('intelligence')
  @Roles(Role.Admin, Role.Sales, Role.Participant)
  @ApiOperation({
    summary: 'Sức mua thị trường: tốc độ bán theo SKU/khu vực/điểm bán (?sku=&from=&to=)',
  })
  intelligenceReport(
    @Query(new ZodValidationPipe(intelligenceQuerySchema)) query: IntelligenceQueryInput,
  ) {
    return this.intelligence.intelligence(query);
  }

  @Get('forecast')
  @ApiOperation({
    summary:
      'Dự báo nhu cầu và gợi ý lượng nhập lô tiếp theo (dự báo, không phải cam kết) (?sku=&from=&to=)',
  })
  forecast(@Query(new ZodValidationPipe(forecastQuerySchema)) query: ForecastQueryInput) {
    return this.intelligence.forecast(query);
  }
}
