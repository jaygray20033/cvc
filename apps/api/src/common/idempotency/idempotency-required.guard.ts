import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { BadRequestException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { REQUIRE_IDEMPOTENCY_KEY } from '../decorators/require-idempotency.decorator';

// Max header length the interceptor can store (its key column is 191).
const MAX_KEY_LENGTH = 191;

// Blocks a @RequireIdempotency() POST when the Idempotency-Key header is
// missing or too long, so the write is never executed without replay safety.
@Injectable()
export class IdempotencyRequiredGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<boolean>(REQUIRE_IDEMPOTENCY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;

    const request = context
      .switchToHttp()
      .getRequest<{ method: string; headers: Record<string, string | string[] | undefined> }>();
    if (request.method !== 'POST') return true;

    const header = request.headers['idempotency-key'];
    const raw = typeof header === 'string' ? header : Array.isArray(header) ? header[0] : '';
    const key = (raw ?? '').trim();
    if (!key || key.length > MAX_KEY_LENGTH) {
      throw new BadRequestException({
        code: 'MISSING_IDEMPOTENCY_KEY',
        message: 'Cần gửi header Idempotency-Key cho thao tác này.',
        details: { header: 'Idempotency-Key', maxLength: MAX_KEY_LENGTH },
      });
    }
    return true;
  }
}
