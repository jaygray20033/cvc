import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { JwtService } from '@nestjs/jwt';

import type { AccessPayload } from '../decorators/current-user.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const secret = 'test-jwt-guard-secret-in-access-tests';
  const jwt = new JwtService({ secret });
  const guard = new JwtAuthGuard(
    jwt,
    new ConfigService({ jwt: { accessSecret: secret } }),
    new Reflector(),
  );

  function requestContext(token: string) {
    const req = {
      headers: { authorization: 'Bearer ' + token },
      user: undefined as AccessPayload | undefined,
    };
    const context: ExecutionContext = new ExecutionContextHost(
      [req],
      class Route {},
      () => undefined,
    );
    return { context, req };
  }

  it.each([
    { sid: 'session' },
    { sub: 'user' },
    { sub: 'user', sid: 'session', typ: 'DEAL_GUEST' },
  ])('rejects credentials that do not represent a platform session (%j)', async (claims) => {
    const { context, req } = requestContext(jwt.sign(claims));
    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 'typ' in claims ? 403 : 401,
    });
    expect(req.user).toBeUndefined();
  });
});
