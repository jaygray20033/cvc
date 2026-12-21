import type { ExecutionContext } from '@nestjs/common';
import { HttpException, HttpStatus, Inject, Injectable, SetMetadata } from '@nestjs/common';
import type { ThrottlerLimitDetail, ThrottlerRequest } from '@nestjs/throttler';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';

import { AUTH_LIMITS } from '../../auth/auth.constants';
import { emailSchema } from '../../auth/auth.dto';
import { TokenService } from '../../auth/token.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

const REFRESH_TRACKER = Symbol('refreshTracker');
export const ThrottleByRefreshSession = () => SetMetadata(REFRESH_TRACKER, true);
const SHARED_LOGIN = Symbol('sharedLogin');
export const ThrottleSharedLogin = () => SetMetadata(SHARED_LOGIN, true);

// ThrottlerGuard answering 429 with the shared error envelope ({ code, message })
// and a proper Retry-After header, instead of the library's plain message (P2.6).
@Injectable()
export class RetryAfterThrottlerGuard extends ThrottlerGuard {
  @Inject(TokenService) private readonly tokens!: TokenService;

  protected override async handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const { context } = props;
    if (!this.reflector.get<boolean>(SHARED_LOGIN, context.getHandler())) {
      return super.handleRequest(props);
    }
    // Bound all attempts from this IP before creating any per-address bucket.
    // Keep the route's tighter quota for each normalized login identifier.
    const network = AUTH_LIMITS.throttleDefault;
    await super.handleRequest({
      ...props,
      ...network,
      blockDuration: network.ttl,
      getTracker: async (req) => 'network:' + (await super.getTracker(req)),
    });
    const request = context.switchToHttp().getRequest<Request>();
    const email = emailSchema.safeParse(request.body?.email);
    return super.handleRequest({
      ...props,
      getTracker: () => (email.success ? 'login:' + email.data : 'invalid-login:' + request.ip),
    });
  }

  protected override async getTracker(
    req: Record<string, unknown>,
    context?: ExecutionContext,
  ): Promise<string> {
    if (!context) return super.getTracker(req);
    const request = context.switchToHttp().getRequest<Request>();
    const handler = context.getHandler();
    // The global limiter can run before JwtAuthGuard. Only signed claims may
    // select a bucket. Authorization still runs independently on every call.
    try {
      if (this.reflector.get<boolean>(REFRESH_TRACKER, handler)) {
        const token: unknown = request.body?.refreshToken;
        if (typeof token === 'string' && token.length <= 4096) {
          const { sid, fam, jti } = this.tokens.verifyRefreshToken(token);
          if (sid && fam && jti) return 'refresh:' + sid;
        }
      } else if (!this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [handler, context.getClass()])) {
        const token = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '')?.[1];
        if (token) {
          const payload = this.tokens.verifyAccessToken(token);
          if (!('typ' in payload && payload.typ === 'DEAL_GUEST')) return 'user:' + payload.sub;
        }
      }
    } catch {
      // Invalid credentials share the anonymous IP limit.
    }
    return super.getTracker(req);
  }

  protected async throwThrottlingException(
    context: ExecutionContext,
    throttler: ThrottlerLimitDetail,
  ): Promise<void> {
    const ttlSeconds = Math.max(1, throttler.timeToBlockExpire || Math.ceil(throttler.ttl / 1000));
    const res = context.switchToHttp().getResponse<Response>();
    res.setHeader('Retry-After', ttlSeconds);
    throw new HttpException(
      {
        code: 'RATE_LIMITED',
        message: `Quá nhiều yêu cầu. Vui lòng thử lại sau ${ttlSeconds} giây.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
