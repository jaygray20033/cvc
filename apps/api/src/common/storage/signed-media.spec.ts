import { ConfigService } from '@nestjs/config';

import { S3Service } from './s3.service';

function storage(isProduction = true, presignEndpoint = '') {
  return new S3Service(
    new ConfigService({
      app: { isProduction, appUrl: 'https://shop.example.test/' },
      s3: {
        endpoint: 'http://seaweedfs:9000',
        presignEndpoint,
        accessKey: 'test-id',
        secretKey: 'test-only',
        forcePathStyle: true,
      },
    }),
  );
}

describe('same-origin signed media links', () => {
  it('uses the app origin and preserves signed GET and PUT keys and TTL', async () => {
    const s3 = storage();
    const key = 'files/a b+1.png';
    for (const raw of [
      await s3.presignGet('cvc-private', key),
      await s3.presignPut('cvc-private', key, 'image/png'),
      await s3.presignPut('cvc-public', key, 'image/png'),
    ]) {
      const url = new URL(raw);
      expect(url.origin).toBe('https://shop.example.test');
      expect(url.pathname).toMatch(/^\/signed-media\/cvc-(private|public)\/files\/a%20b%2B1\.png$/);
      expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
      expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('keeps direct access for Jest and enables the proxy explicitly on a test stack', async () => {
    expect(new URL(await storage(false).presignGet('cvc-private', 'files/a.png')).host).toBe(
      'seaweedfs:9000',
    );
    expect(
      new URL(await storage(false, 'same-origin').presignGet('cvc-private', 'files/a.png')).host,
    ).toBe('shop.example.test');
  });
});
