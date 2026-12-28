import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface UploadObjectOptions {
  cacheControl?: string;
  sse?: boolean;
}

export interface ListedS3Object {
  key: string;
  sizeBytes: number;
  lastModified?: Date;
}

// P2.12 / P2.17 / P5.23 — Self-hosted S3 wrapper (SeaweedFS / MinIO in Docker).
// Enforces strict separation between:
// - `publicBucket` (`cvc-public`): product & partner banner images + responsive
//   `avif`/`webp` variants served via Nginx `/public-media/` with immutable cache.
// - `privateBucket` (`cvc-private`): KYC, contracts, payment/payout/withdrawal
//   proofs, FX vouchers, e-invoices — reachable ONLY via short-lived presigned URLs.
@Injectable()
export class S3Service implements OnModuleInit {
  private readonly logger = new Logger(S3Service.name);
  private readonly client: S3Client;
  private readonly presignClient: S3Client;
  private readonly signedMediaOrigin?: string;
  private readonly bucketPrivate: string;
  private readonly bucketPublic: string;
  private readonly publicMediaBase: string;
  private readonly sseDefault: boolean;
  private readonly allowedOrigin: string;

  constructor(config: ConfigService) {
    const endpoint = config.get<string>('s3.endpoint', '');
    const configuredPresignEndpoint = config.get<string>('s3.presignEndpoint', '');
    const selfHosted = endpoint.replace(/\/+$/, '') === 'http://seaweedfs:9000';
    const useProxy =
      selfHosted &&
      (!configuredPresignEndpoint || configuredPresignEndpoint === 'same-origin') &&
      (config.get<boolean>('app.isProduction') || configuredPresignEndpoint === 'same-origin');
    if (useProxy) this.signedMediaOrigin = new URL(config.getOrThrow<string>('app.appUrl')).origin;
    const effectivePresignEndpoint =
      useProxy || process.env.JEST_WORKER_ID
        ? endpoint
        : configuredPresignEndpoint ||
          (endpoint === 'http://seaweedfs:9000' ? 'http://localhost:9000' : endpoint);

    const baseClientConfig = {
      region: config.get<string>('s3.region', 'us-east-1'),
      forcePathStyle: config.get<boolean>('s3.forcePathStyle', true),
      credentials: {
        accessKeyId: config.get<string>('s3.accessKey', ''),
        secretAccessKey: config.get<string>('s3.secretKey', ''),
      },
      // SeaweedFS rejects presigned PUTs signed with the SDK's default
      // flexible checksums (BadDigest). Only checksum when actually asked.
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
    };

    this.client = new S3Client({
      ...baseClientConfig,
      endpoint,
    });
    this.presignClient =
      effectivePresignEndpoint && effectivePresignEndpoint !== endpoint
        ? new S3Client({
            ...baseClientConfig,
            endpoint: effectivePresignEndpoint,
          })
        : this.client;
    this.bucketPrivate = config.get<string>('s3.bucketPrivate', 'cvc-private');
    this.bucketPublic = config.get<string>('s3.bucketPublic', 'cvc-public');
    this.publicMediaBase = config.get<string>('s3.publicBaseUrl', '/public-media');
    this.sseDefault = config.get<boolean>('s3.sseEnabled', false);
    this.allowedOrigin = config.get<string>('app.appUrl', 'http://localhost:5173');
  }

  async onModuleInit(): Promise<void> {
    // Best-effort S3 bucket CORS setup so direct browser presigned PUTs only
    // accept the configured CVC web origin.
    await Promise.all([
      this.configureBucketCors(this.bucketPrivate, [this.allowedOrigin]),
      this.configureBucketCors(this.bucketPublic, [this.allowedOrigin]),
    ]).catch(() => undefined);
  }

  get privateBucket(): string {
    return this.bucketPrivate;
  }

  get publicBucket(): string {
    return this.bucketPublic;
  }

  get publicBaseUrl(): string {
    return this.publicMediaBase;
  }

  get sseEnabled(): boolean {
    return this.sseDefault;
  }

  buildPublicUrl(key: string): string {
    const cleanKey = key.replace(/^\/+/, '');
    return `${this.publicMediaBase}/${cleanKey}`;
  }

  // No PII in the key: random id per document, never email/CCCD.
  objectKey(userId: string, documentId: string): string {
    return `kyc/${userId}/${documentId}`;
  }

  // The proxy strips only the prefix and restores the signed Host. Keep query bytes intact.
  private browserUrl(signed: string): string {
    if (!this.signedMediaOrigin) return signed;
    const url = new URL(signed);
    if (url.origin !== 'http://seaweedfs:9000') throw new Error('INVALID_STORAGE_ORIGIN');
    return this.signedMediaOrigin + '/signed-media' + url.pathname + url.search;
  }

  async presignPut(bucket: string, key: string, mime: string): Promise<string> {
    const signed = await getSignedUrl(
      this.presignClient,
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: mime,
        ...(this.sseDefault ? { ServerSideEncryption: 'AES256' } : {}),
      }),
      { expiresIn: 300 },
    );
    return this.browserUrl(signed);
  }

  async presignGet(bucket: string, key: string): Promise<string> {
    const signed = await getSignedUrl(
      this.presignClient,
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      {
        expiresIn: 300, // 5 minutes, per P2.12 "short lived links"
      },
    );
    return this.browserUrl(signed);
  }

  async exists(bucket: string, key: string): Promise<boolean> {
    const info = await this.headObject(bucket, key);
    return info.exists;
  }

  async headObject(
    bucket: string,
    key: string,
  ): Promise<{ exists: boolean; contentLength: number; contentType?: string }> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return {
        exists: true,
        contentLength: Number(res.ContentLength ?? 0),
        contentType: res.ContentType,
      };
    } catch {
      return { exists: false, contentLength: 0 };
    }
  }

  // Partial-object buffer, capped by a byte limit (magic bytes / hashing).
  async getObjectBytes(bucket: string, key: string, maxBytes = 512): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key, Range: `bytes=0-${maxBytes - 1}` }),
    );
    if (!res.Body) throw new Error('empty S3 object body');
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async deleteObject(bucket: string, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  // Server-side upload (thumbnails, responsive avif/webp variants, backup restores).
  async copyPrivate(source: string, key: string): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.privateBucket,
        Key: key,
        CopySource: this.privateBucket + '/' + source.split('/').map(encodeURIComponent).join('/'),
        ...(this.sseDefault ? { ServerSideEncryption: 'AES256' } : {}),
      }),
    );
  }

  async uploadObject(
    bucket: string,
    key: string,
    body: Buffer,
    mime: string,
    options?: UploadObjectOptions,
  ): Promise<void> {
    const useSse = options?.sse ?? this.sseDefault;
    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: mime,
        ...(options?.cacheControl ? { CacheControl: options.cacheControl } : {}),
        ...(useSse ? { ServerSideEncryption: 'AES256' } : {}),
      }),
    );
  }

  // Read an object into memory (hash, proof inspection, backup).
  async getObjectStream(bucket: string, key: string): Promise<Readable> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!(result.Body instanceof Readable)) throw new Error('Missing object stream');
    return result.Body;
  }

  async hashStoredObject(bucket: string, key: string, expected: number) {
    const stream = await this.getObjectStream(bucket, key);
    const hash = createHash('sha256');
    let count = 0;
    for await (const chunk of stream) {
      count += chunk.length;
      if (count > expected) throw new Error('Object length changed');
      hash.update(chunk);
    }
    if (count !== expected) throw new Error('Incomplete object');
    return hash.digest('hex');
  }

  async getObjectBuffer(bucket: string, key: string): Promise<Buffer> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const body = await res.Body?.transformToByteArray();
    return Buffer.from(body ?? new Uint8Array());
  }

  // Enumerate all objects in a bucket (used by StorageBackupService & admin status).
  async listObjects(bucket: string, prefix?: string): Promise<ListedS3Object[]> {
    const out: ListedS3Object[] = [];
    let continuationToken: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          ...(prefix ? { Prefix: prefix } : {}),
          ContinuationToken: continuationToken,
        }),
      );
      for (const item of res.Contents ?? []) {
        if (!item.Key) continue;
        out.push({
          key: item.Key,
          sizeBytes: Number(item.Size ?? 0),
          lastModified: item.LastModified,
        });
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);
    return out;
  }

  async configureBucketCors(bucket: string, allowedOrigins: string[]): Promise<boolean> {
    try {
      await this.client.send(
        new PutBucketCorsCommand({
          Bucket: bucket,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: allowedOrigins,
                AllowedMethods: ['GET', 'HEAD', 'PUT'],
                AllowedHeaders: ['Content-Type', 'Content-Length', 'If-None-Match'],
                ExposeHeaders: ['ETag'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        }),
      );
      return true;
    } catch (error) {
      this.logger.debug(
        { bucket, err: error instanceof Error ? error.message : String(error) },
        'S3 PutBucketCors skipped/unsupported by gateway',
      );
      return false;
    }
  }
}
