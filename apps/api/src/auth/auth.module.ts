import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { KycGuard } from '../common/guards/kyc.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { IdempotencyRequiredGuard } from '../common/idempotency/idempotency-required.guard';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { BreachCheckService } from './breach-check.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';
import { TotpService } from './totp.service';

// Auth feature module. Prisma/Redis/Mail are provided by their global modules.
// The JWT guard is registered globally: every route requires a token unless
// marked @Public() (auth endpoints, health probes).
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwt.accessSecret'),
        signOptions: { expiresIn: config.get<string>('jwt.accessTtl', '15m') },
      }),
    }),
  ],
  controllers: [AuthController],
  exports: [TokenService],
  providers: [
    AuthService,
    TokenService,
    TotpService,
    PasswordService,
    BreachCheckService,
    // Order matters: JWT first (fills request.user), then RBAC (P2.7), then
    // the idempotency header gate (P4.31), then the KYC gate (P2.15).
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: IdempotencyRequiredGuard },
    { provide: APP_GUARD, useClass: KycGuard },
  ],
})
export class AuthModule {}
