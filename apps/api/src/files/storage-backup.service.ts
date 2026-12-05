import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { S3Service } from '../common/storage/s3.service';
import { PrismaService } from '../prisma/prisma.service';

// P5.23 / O5 — Off-host encrypted backup & verified restore for `cvc-private`.
// Archive binary format:
//   [0..7]   8-byte magic: "CVCBK01\x01" (encrypted) or "CVCBK01\x00" (plain gzip)
//   Encrypted mode:
//     [8..23]  16-byte random scrypt salt
//     [24..35] 12-byte AES-256-GCM IV
//     [36..51] 16-byte AES-256-GCM authTag
//     [52..]   ciphertext of gzip(JSON bundle)
//   Plain mode:
//     [8..]    gzip(JSON bundle)

const MAGIC_ENCRYPTED = Buffer.from('CVCBK01\x01', 'binary');
const MAGIC_PLAIN = Buffer.from('CVCBK01\x00', 'binary');

interface BackupObjectEntry {
  key: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
  dataBase64: string;
}

interface BackupBundle {
  version: 1;
  bucket: string;
  createdAt: string;
  objectCount: number;
  manifestSha256: string;
  objects: BackupObjectEntry[];
}

export interface StorageBackupOptions {
  encrypt?: boolean;
  passphrase?: string;
  prefix?: string;
  targetBucket?: 'private' | 'public';
}

export interface StorageRestoreOptions {
  passphrase?: string;
  overwrite?: boolean;
  targetBucket?: 'private' | 'public';
}

@Injectable()
export class StorageBackupService {
  private readonly logger = new Logger(StorageBackupService.name);
  private readonly defaultKey: string;

  constructor(
    private readonly s3: S3Service,
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.defaultKey = config.get<string>('s3.backupKey', '');
  }

  async createPublicBucketBackup(options: Omit<StorageBackupOptions, 'targetBucket'> = {}) {
    return this.createPrivateBucketBackup({ ...options, targetBucket: 'public' });
  }

  async restorePublicBucketBackup(
    archive: Buffer,
    options: Omit<StorageRestoreOptions, 'targetBucket'> = {},
  ) {
    return this.restorePrivateBucketBackup(archive, { ...options, targetBucket: 'public' });
  }

  async createPrivateBucketBackup(options: StorageBackupOptions = {}): Promise<{
    archive: Buffer;
    objectCount: number;
    totalBytes: number;
    manifestSha256: string;
    encrypted: boolean;
  }> {
    const bucket = options.targetBucket === 'public' ? this.s3.publicBucket : this.s3.privateBucket;
    const listed = await this.s3.listObjects(bucket, options.prefix);
    listed.sort((a, b) => a.key.localeCompare(b.key));

    const keys = listed.map((item) => item.key);
    const dbFiles =
      keys.length > 0
        ? await this.prisma.fileObject.findMany({
            where: { bucket, s3Key: { in: keys } },
            select: { s3Key: true, detectedMime: true, declaredMime: true },
          })
        : [];
    const mimeByKey = new Map(
      dbFiles.map((f) => [f.s3Key, f.detectedMime ?? f.declaredMime ?? 'application/octet-stream']),
    );

    const objects: BackupObjectEntry[] = [];
    let totalBytes = 0;

    for (const item of listed) {
      const bytes = await this.s3.getObjectBuffer(bucket, item.key);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const head = mimeByKey.get(item.key)
        ? { contentType: mimeByKey.get(item.key)! }
        : await this.s3.headObject(bucket, item.key);

      objects.push({
        key: item.key,
        sizeBytes: bytes.length,
        sha256,
        contentType: head.contentType ?? 'application/octet-stream',
        dataBase64: bytes.toString('base64'),
      });
      totalBytes += bytes.length;
    }

    const manifestSha256 = computeManifestHash(objects);
    const bundle: BackupBundle = {
      version: 1,
      bucket,
      createdAt: new Date().toISOString(),
      objectCount: objects.length,
      manifestSha256,
      objects,
    };

    const compressed = gzipSync(Buffer.from(JSON.stringify(bundle), 'utf8'));
    const encrypt = options.encrypt !== false;

    if (!encrypt) {
      return {
        archive: Buffer.concat([MAGIC_PLAIN, compressed]),
        objectCount: objects.length,
        totalBytes,
        manifestSha256,
        encrypted: false,
      };
    }

    const secret = (options.passphrase ?? this.defaultKey).trim();
    if (secret.length < 16) {
      throw new BadRequestException({
        code: 'BACKUP_KEY_TOO_SHORT',
        message: 'Khóa mã hóa backup bucket riêng tư phải dài tối thiểu 16 ký tự.',
      });
    }

    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = scryptSync(secret, salt, 32);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const archive = Buffer.concat([MAGIC_ENCRYPTED, salt, iv, authTag, ciphertext]);
    this.logger.log(
      { bucket, objectCount: objects.length, totalBytes, archiveBytes: archive.length },
      'created encrypted private-bucket backup',
    );
    return {
      archive,
      objectCount: objects.length,
      totalBytes,
      manifestSha256,
      encrypted: true,
    };
  }

  async restorePrivateBucketBackup(
    archive: Buffer,
    options: StorageRestoreOptions = {},
  ): Promise<{
    bucket: string;
    restoredCount: number;
    skippedCount: number;
    verifiedSha256Count: number;
    manifestSha256: string;
  }> {
    if (archive.length < 8) {
      throw new BadRequestException({
        code: 'INVALID_BACKUP_ARCHIVE',
        message: 'Tệp backup không hợp lệ hoặc bị cắt cụt.',
      });
    }

    const header = archive.subarray(0, 8);
    let compressed: Buffer;

    if (header.equals(MAGIC_ENCRYPTED)) {
      if (archive.length < 52) {
        throw new BadRequestException({
          code: 'INVALID_BACKUP_ARCHIVE',
          message: 'Header mã hóa của tệp backup không hợp lệ.',
        });
      }
      const secret = (options.passphrase ?? this.defaultKey).trim();
      if (secret.length < 16) {
        throw new BadRequestException({
          code: 'BACKUP_KEY_REQUIRED',
          message: 'Cần cung cấp khóa giải mã hợp lệ để khôi phục backup.',
        });
      }
      const salt = archive.subarray(8, 24);
      const iv = archive.subarray(24, 36);
      const authTag = archive.subarray(36, 52);
      const ciphertext = archive.subarray(52);
      try {
        const key = scryptSync(secret, salt, 32);
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);
        compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      } catch {
        throw new BadRequestException({
          code: 'BACKUP_DECRYPT_FAILED',
          message: 'Không thể giải mã tệp backup (sai khóa hoặc dữ liệu đã bị thay đổi).',
        });
      }
    } else if (header.equals(MAGIC_PLAIN)) {
      compressed = archive.subarray(8);
    } else {
      throw new BadRequestException({
        code: 'INVALID_BACKUP_ARCHIVE',
        message: 'Định dạng tệp backup không được nhận diện.',
      });
    }

    const bundle = JSON.parse(gunzipSync(compressed).toString('utf8')) as BackupBundle;
    const expectedManifest = computeManifestHash(bundle.objects ?? []);
    if (bundle.version !== 1 || expectedManifest !== bundle.manifestSha256) {
      throw new BadRequestException({
        code: 'BACKUP_MANIFEST_MISMATCH',
        message: 'Manifest kiểm tra toàn vẹn của bản backup không khớp.',
      });
    }

    const targetBucket =
      options.targetBucket === 'public' ? this.s3.publicBucket : this.s3.privateBucket;
    const overwrite = options.overwrite !== false;
    let restoredCount = 0;
    let skippedCount = 0;
    let verifiedSha256Count = 0;

    for (const entry of bundle.objects) {
      const bytes = Buffer.from(entry.dataBase64, 'base64');
      const actualSha = createHash('sha256').update(bytes).digest('hex');
      if (actualSha !== entry.sha256 || bytes.length !== entry.sizeBytes) {
        throw new BadRequestException({
          code: 'BACKUP_OBJECT_CORRUPTED',
          message: `Đối tượng ${entry.key} trong backup không khớp SHA-256.`,
        });
      }

      if (!overwrite && (await this.s3.exists(targetBucket, entry.key))) {
        skippedCount += 1;
        continue;
      }

      await this.s3.uploadObject(targetBucket, entry.key, bytes, entry.contentType);
      const roundtrip = await this.s3.getObjectBuffer(targetBucket, entry.key);
      const roundtripSha = createHash('sha256').update(roundtrip).digest('hex');
      if (roundtripSha !== entry.sha256) {
        throw new BadRequestException({
          code: 'BACKUP_RESTORE_VERIFY_FAILED',
          message: `Đối tượng ${entry.key} sau khi khôi phục không khớp SHA-256.`,
        });
      }

      restoredCount += 1;
      verifiedSha256Count += 1;
    }

    this.logger.log(
      { bucket: targetBucket, restoredCount, skippedCount, verifiedSha256Count },
      'restored private-bucket backup with SHA-256 verification',
    );
    return {
      bucket: targetBucket,
      restoredCount,
      skippedCount,
      verifiedSha256Count,
      manifestSha256: bundle.manifestSha256,
    };
  }
}

function computeManifestHash(objects: BackupObjectEntry[]): string {
  const canonical = objects.map((o) => `${o.key}:${o.sizeBytes}:${o.sha256}`).join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
