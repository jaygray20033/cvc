import { readRequestMeta } from './auth.constants';

describe('request metadata', () => {
  it('uses the first forwarded IP and caps an array-valued user agent', () => {
    expect(
      readRequestMeta({
        ip: '192.0.2.1',
        headers: {
          'x-forwarded-for': ['198.51.100.2, 192.0.2.2', '192.0.2.3'],
          'user-agent': ['A'.repeat(520), 'ignored'],
        },
      }),
    ).toEqual({ ip: '198.51.100.2', userAgent: 'A'.repeat(512) });
  });

  it('represents unavailable metadata as null', () => {
    expect(readRequestMeta({ headers: {} })).toEqual({ ip: null, userAgent: null });
  });
});
