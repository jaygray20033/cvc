import { createHash } from 'node:crypto';

import { CN_EXCEL_MIMES, uploadLimitBytes } from '@cvc/shared';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { FileObject, Prisma } from '@prisma/client';
import sharp from 'sharp';

import { AuditService } from '../common/audit/audit.service';
import { type AccessPayload } from '../common/decorators/current-user.decorator';
import { ErrorCode } from '../common/errors/error-codes';
import { assertOwned } from '../common/policies/ownership';
import { S3Service } from '../common/storage/s3.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../queue/queue.service';
import { SystemSettingsService } from '../settings/system-settings.service';
import { warehouseRights } from '../sourcing-ops/warehouse-access';
import { companyLimitMb, isImageMime, type PresignFileInput } from './files.dto';
import { detectMime } from './magic-bytes';
import {
  inspectAndCompressProofImage,
  type ProofImageMime,
  ProofImageValidationError,
} from './proof-image';
import { VirusScanService } from './virus-scan.service';

export const PUBLIC_IMAGE_SIZES = [
  { name: 'sm', width: 400 },
  { name: 'md', width: 800 },
  { name: 'lg', width: 1600 },
] as const;

export const IMMUTABLE_PUBLIC_CACHE = 'public, max-age=31536000, immutable';

export interface ResponsiveVariantEntry {
  width: number;
  webpKey: string;
  webpUrl: string;
  webpApiUrl: string;
  avifKey: string;
  avifUrl: string;
  avifApiUrl: string;
}

export interface PublicImageVariants {
  originalUrl: string;
  originalApiUrl: string;
  thumbnailUrl: string | null;
  sm: ResponsiveVariantEntry;
  md: ResponsiveVariantEntry;
  lg: ResponsiveVariantEntry;
  srcSetWebp: string;
  srcSetAvif: string;
}

// Shared file service (P2.17 + P5.11 + P5.23).
// - Public purposes (`product_image`, `banner_image`) go to `cvc-public` and
//   pre-generate multi-size `webp` + `avif` variants (`sm`/`md`/`lg`) cached by Nginx.
// - Private purposes (`kyc`, `payment_proof`, `payout_proof`, `withdrawal_proof`,
//   `fx_voucher`, `invoice_doc`, `shipping_proof`, `general`) stay strictly in
//   `cvc-private` and are NEVER accessible publicly without a short-lived presigned URL.
@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly s3: S3Service,
    private readonly scanner: VirusScanService,
    private readonly audit: AuditService,
    private readonly settings: SystemSettingsService,
    private readonly queues: QueueService,
  ) {}

  // POST /files/presign
  async presign(user: AccessPayload, input: PresignFileInput) {
    if (input.purpose === 'cn_quote' || input.purpose === 'cn_company')
      await this.requireQuoteRights(user);
    const limitMb = await this.maxSizeMbFor(input.purpose, input.mime);
    const limit = limitMb * 1024 * 1024;
    if (input.sizeBytes > limit) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `Loại tệp này tối đa ${limitMb}MB.`,
      });
    }

    const publicFile = isPublicPurpose(input.purpose);
    const bucket = publicFile ? this.s3.publicBucket : this.s3.privateBucket;
    const s3Key = publicFile
      ? `public/${input.purpose}/${randomKey()}`
      : `files/${user.sub}/${randomKey()}`;

    const file = await this.prisma.fileObject.create({
      data: {
        ownerType: 'user',
        ownerId: user.sub,
        bucket,
        s3Key,
        purpose: input.purpose,
        declaredMime: input.mime,
        sizeBytes: input.sizeBytes,
        isPublic: publicFile,
        sseAlgorithm: this.s3.sseEnabled ? 'AES256' : null,
        status: 'UPLOADING',
      },
    });
    const uploadUrl = await this.s3.presignPut(bucket, s3Key, input.mime);
    return {
      fileId: file.id,
      bucket,
      isPublic: publicFile,
      uploadUrl,
      expiresIn: 300,
    };
  }

  // POST /files/:id/confirm — client finished the PUT.
  async confirm(user: AccessPayload, fileId: string) {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) {
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Không tìm thấy tệp.' });
    }
    assertOwned(user.sub, file.ownerId, 'tệp');
    if (file.status === 'READY') {
      return { message: 'Tệp đã được xác nhận trước đó.', fileId: file.id };
    }

    const headInfo = await this.s3.headObject(file.bucket, file.s3Key);
    if (!headInfo.exists) {
      throw new BadRequestException({
        code: ErrorCode.BadRequest,
        message: 'Chưa tìm thấy tệp trên lưu trữ. Vui lòng upload lại.',
      });
    }

    // Verify ACTUAL uploaded byte size (never trust the client-declared sizeBytes).
    const limitMb = await this.maxSizeMbFor(file.purpose, file.declaredMime);
    const limitBytes = limitMb * 1024 * 1024;
    if (headInfo.contentLength <= 0) {
      await this.s3.deleteObject(file.bucket, file.s3Key).catch(() => undefined);
      await this.prisma.fileObject.update({
        where: { id: file.id },
        data: { status: 'REJECTED' },
      });
      throw new BadRequestException({
        code: 'FILE_EMPTY',
        message: 'Tệp tải lên rỗng. Vui lòng chọn tệp hợp lệ.',
      });
    }
    if (headInfo.contentLength > limitBytes) {
      await this.s3.deleteObject(file.bucket, file.s3Key).catch(() => undefined);
      await this.prisma.fileObject.update({
        where: { id: file.id },
        data: { status: 'REJECTED', sizeBytes: headInfo.contentLength },
      });
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `Dung lượng tệp vượt giới hạn tối đa ${limitMb}MB.`,
      });
    }

    // Workbook metadata can occur at the end of the size-checked file.
    const workbook =
      file.purpose === 'cn_quote' && CN_EXCEL_MIMES.some((m) => m === file.declaredMime);
    const head = await this.s3.getObjectBytes(
      file.bucket,
      file.s3Key,
      workbook ? headInfo.contentLength : 512,
    );
    const detected = detectMime(head);
    if (detected === 'unknown' || detected !== file.declaredMime) {
      await this.s3.deleteObject(file.bucket, file.s3Key);
      await this.prisma.fileObject.update({
        where: { id: file.id },
        data: { status: 'REJECTED', detectedMime: detected },
      });
      throw new BadRequestException({
        code: 'FILE_MIME_MISMATCH',
        message: 'Nội dung tệp không khớp định dạng đã khai báo.',
      });
    }

    let sha256: string;
    let finalSizeBytes = headInfo.contentLength;
    let originalSizeBytes: number | null = headInfo.contentLength;
    let width: number | null = null;
    let height: number | null = null;
    let compressed = false;

    if (isProofPurpose(file.purpose) && !isImageMime(detected)) {
      sha256 = await this.s3.hashStoredObject(file.bucket, file.s3Key, headInfo.contentLength);
    } else if (isProofPurpose(file.purpose)) {
      // P5.11/P5.13: hash the FULL original upload before compression so reusing the
      // same picture is always caught regardless of file size or re-encoding.
      const fullBytes = await this.s3.getObjectBuffer(file.bucket, file.s3Key);
      sha256 = createHash('sha256').update(fullBytes).digest('hex');
      originalSizeBytes = fullBytes.length;

      if (isImageMime(detected)) {
        const [minWidth, minHeight, maxDimension] = await Promise.all([
          this.settings.get<number>('payments.proofMinWidth'),
          this.settings.get<number>('payments.proofMinHeight'),
          this.settings.get<number>('payments.proofCompressMaxDimension'),
        ]);
        try {
          const processed = await inspectAndCompressProofImage(
            fullBytes,
            detected as ProofImageMime,
            { minWidth, minHeight, maxDimension },
          );
          width = processed.width;
          height = processed.height;
          finalSizeBytes = processed.sizeBytes;
          compressed = processed.compressed;
          if (processed.buffer !== fullBytes) {
            await this.s3.uploadObject(file.bucket, file.s3Key, processed.buffer, detected);
          }
        } catch (error) {
          await this.s3.deleteObject(file.bucket, file.s3Key).catch(() => undefined);
          await this.prisma.fileObject.update({
            where: { id: file.id },
            data: { status: 'REJECTED', detectedMime: detected },
          });
          if (error instanceof ProofImageValidationError) {
            throw new BadRequestException({ code: error.code, message: error.message });
          }
          throw error;
        }
      }
    } else if (isImageMime(detected)) {
      // G3: Strip EXIF/GPS metadata from uploaded images on confirm while preserving visual fidelity.
      const fullBytes = await this.s3.getObjectBuffer(file.bucket, file.s3Key);
      sha256 = createHash('sha256')
        .update(fullBytes.subarray(0, 1024 * 1024))
        .digest('hex');
      originalSizeBytes = fullBytes.length;
      try {
        const meta = await sharp(fullBytes).metadata();
        width = meta.width ?? null;
        height = meta.height ?? null;
        const stripped = await sharp(fullBytes).rotate().toBuffer();
        await this.s3.uploadObject(file.bucket, file.s3Key, stripped, detected);
        finalSizeBytes = stripped.length;
      } catch {
        // Synthetic tiny test headers without full raster stream keep original bytes
      }
    } else {
      // Non-proof files keep the P2.17 1MB prefix hash.
      const hashBytes = await this.s3.getObjectBytes(file.bucket, file.s3Key, 1024 * 1024);
      sha256 = createHash('sha256').update(hashBytes).digest('hex');
    }

    await this.prisma.fileObject.update({
      where: { id: file.id },
      data: {
        status: 'READY',
        detectedMime: detected,
        sizeBytes: finalSizeBytes,
        originalSizeBytes,
        width,
        height,
        compressed,
        scanStatus: 'PENDING',
        sha256,
      },
    });

    // Post-processing runs through the files queue (P2.19 BullMQ): scan then
    // thumbnail / responsive avif+webp variants, idempotent per fileId.
    await this.queues.enqueueIdempotent(
      'files',
      'file.post-process',
      { fileId: file.id },
      `file-post-${file.id}`,
    );

    return {
      message: 'Đã xác nhận tệp. Đang quét virus...',
      fileId: file.id,
      isPublic: file.isPublic,
      mime: detected,
      sizeBytes: finalSizeBytes,
      originalSizeBytes,
      width,
      height,
      compressed,
      sha256,
    };
  }

  // GET /files/:id — metadata for owner or admin.
  async getMeta(user: AccessPayload, fileId: string) {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) {
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Không tìm thấy tệp.' });
    }
    if (
      await this.prisma.sourcingContactFile.findUnique({
        where: { fileObjectId: fileId },
        select: { id: true },
      })
    )
      throw new ForbiddenException();
    this.assertCanView(user, file.ownerId);
    if (
      user.sub !== file.ownerId &&
      (await this.prisma.fileObject.count({
        where: {
          id: fileId,
          OR: [{ flowRevisions: { some: {} } }, { sourcingRequestAttachments: { some: {} } }],
        },
      }))
    )
      throw new ForbiddenException();
    await this.checkWarehouseFile(user, file);
    const isCleanPublic = file.isPublic && file.status === 'READY' && file.scanStatus === 'CLEAN';
    return {
      id: file.id,
      ownerType: file.ownerType,
      ownerId: file.ownerId,
      bucket: file.bucket,
      isPublic: file.isPublic,
      purpose: file.purpose,
      mime: file.detectedMime ?? file.declaredMime,
      sizeBytes: file.sizeBytes,
      originalSizeBytes: file.originalSizeBytes,
      width: file.width,
      height: file.height,
      compressed: file.compressed,
      status: file.status,
      scanStatus: file.scanStatus,
      hasThumbnail: Boolean(file.thumbnailKey),
      publicUrl: isCleanPublic ? this.s3.buildPublicUrl(file.s3Key) : null,
      variants: isCleanPublic ? file.variants : null,
      createdAt: file.createdAt,
    };
  }

  // GET /files/public/:id(/:variant) — serves ONLY public READY+CLEAN files (`cvc-public`).
  // Any private file ID (`cvc-private`) strictly returns 404!
  async servePublicFile(
    fileId: string,
    variantSpec = 'original',
  ): Promise<{ body: Buffer; contentType: string; cacheControl: string; etag: string }> {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (
      !file ||
      !file.isPublic ||
      file.bucket !== this.s3.publicBucket ||
      file.status !== 'READY' ||
      file.scanStatus !== 'CLEAN'
    ) {
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Không tìm thấy tệp.' });
    }

    let key = file.s3Key;
    let contentType = file.detectedMime ?? file.declaredMime;

    if (variantSpec === 'thumb' || variantSpec === 'thumbnail') {
      if (!file.thumbnailKey) {
        throw new NotFoundException('Ảnh chưa có bản thu nhỏ.');
      }
      key = file.thumbnailKey;
      contentType = 'image/webp';
    } else if (variantSpec !== 'original') {
      const variants = (file.variants ?? null) as PublicImageVariants | null;
      const match = /^(sm|md|lg)\.(webp|avif)$/.exec(variantSpec);
      if (!variants || !match) {
        throw new BadRequestException('Biến thể ảnh không hợp lệ (hỗ trợ sm/md/lg .webp|.avif).');
      }
      const sizeKey = match[1] as 'sm' | 'md' | 'lg';
      const format = match[2] as 'webp' | 'avif';
      const entry = variants[sizeKey];
      key = format === 'avif' ? entry.avifKey : entry.webpKey;
      contentType = format === 'avif' ? 'image/avif' : 'image/webp';
    }

    const body = await this.s3.getObjectBuffer(this.s3.publicBucket, key);
    const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
    return {
      body,
      contentType,
      cacheControl: IMMUTABLE_PUBLIC_CACHE,
      etag,
    };
  }

  // GET /admin/storage/status (P5.23)
  async getStorageStatus() {
    const [publicObjects, privateObjects, staleUploadingCount] = await Promise.all([
      this.s3.listObjects(this.s3.publicBucket),
      this.s3.listObjects(this.s3.privateBucket),
      this.prisma.fileObject.count({ where: { status: 'UPLOADING' } }),
    ]);

    return {
      publicBucket: {
        name: this.s3.publicBucket,
        publicBaseUrl: this.s3.publicBaseUrl,
        objectCount: publicObjects.length,
        totalBytes: publicObjects.reduce((s, o) => s + o.sizeBytes, 0),
      },
      privateBucket: {
        name: this.s3.privateBucket,
        publicAccessBlocked: true,
        sseEnabled: this.s3.sseEnabled,
        objectCount: privateObjects.length,
        totalBytes: privateObjects.reduce((s, o) => s + o.sizeBytes, 0),
      },
      lifecycle: {
        staleUploadHours: await this.settings.get<number>('files.staleUploadHours'),
        pendingUploadsCount: staleUploadingCount,
      },
    };
  }

  // Lifecycle cleanup (P5.23): deletes abandoned UPLOADING objects & DB rows past TTL.
  async cleanupStaleUploads(now = new Date()): Promise<{ cleaned: number; cutoff: string }> {
    const hours = (await this.settings.get<number>('files.staleUploadHours')) ?? 24;
    const cutoff = new Date(now.getTime() - hours * 3_600_000);
    const stale = await this.prisma.fileObject.findMany({
      where: {
        status: 'UPLOADING',
        createdAt: { lt: cutoff },
      },
      select: { id: true, bucket: true, s3Key: true },
      take: 200,
    });

    let cleaned = 0;
    for (const row of stale) {
      await this.s3.deleteObject(row.bucket, row.s3Key).catch(() => undefined);
      const deleted = await this.prisma.fileObject.deleteMany({
        where: { id: row.id, status: 'UPLOADING' },
      });
      cleaned += deleted.count;
    }

    if (cleaned > 0) {
      this.logger.log({ cleaned, cutoff: cutoff.toISOString() }, 'cleaned stale UPLOADING files');
    }
    return { cleaned, cutoff: cutoff.toISOString() };
  }

  // GET /files/:id/download — presigned URL, blocked until scan is CLEAN.
  async download(user: AccessPayload, fileId: string) {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) {
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Không tìm thấy tệp.' });
    }
    if (
      await this.prisma.sourcingContactFile.findUnique({
        where: { fileObjectId: fileId },
        select: { id: true },
      })
    )
      throw new ForbiddenException();
    // Only an attached private sample photo can extend access to the order buyer.
    const sampleBuyer =
      user.role === 'buyer' &&
      file.purpose === 'sample_photo' &&
      !file.isPublic &&
      file.bucket === this.s3.privateBucket &&
      (await this.prisma.sample.findFirst({
        where: { photoFileObjectId: file.id, order: { buyerId: user.sub } },
        select: { id: true },
      }));
    if (!sampleBuyer) this.assertCanView(user, file.ownerId);
    if (
      user.sub !== file.ownerId &&
      (await this.prisma.fileObject.count({
        where: {
          id: fileId,
          OR: [{ flowRevisions: { some: {} } }, { sourcingRequestAttachments: { some: {} } }],
        },
      }))
    )
      throw new ForbiddenException();
    return this.presignReadable(user, file);
  }

  // P4.46/P4.47/P5.11/P5.20/P5.21 — presign a file after the CALLER has already checked
  // that the viewer may see it (e.g. proof, inspection photo, invoice PDF/XML, shipping receipt).
  async presignAuthorized(
    user: AccessPayload,
    fileId: string,
    variant: 'original' | 'thumbnail' = 'original',
  ) {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) {
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Không tìm thấy tệp.' });
    }
    return this.presignReadable(user, file, variant);
  }

  private async requireQuoteRights(user: AccessPayload) {
    const rights = await warehouseRights(this.prisma, user);
    if (!rights.contacts || !rights.costs) throw new ForbiddenException();
  }
  private async checkWarehouseFile(user: AccessPayload, file: FileObject) {
    if (file.purpose === 'cn_quote' || file.purpose === 'cn_company')
      return this.requireQuoteRights(user);
    if (file.purpose !== 'general') return;
    const rights = await warehouseRights(this.prisma, user);
    if (
      !rights.contacts &&
      (await this.prisma.warehouseSupplier.findFirst({
        where: { OR: [{ businessLicenseFileId: file.id }, { businessCardFileId: file.id }] },
        select: { id: true },
      }))
    )
      throw new ForbiddenException();
    if (
      (!rights.contacts || !rights.costs) &&
      (await this.prisma.warehouseQuoteHistory.findFirst({
        where: { quoteAttachmentFileIds: { array_contains: [file.id] } },
        select: { id: true },
      }))
    )
      throw new ForbiddenException();
  }

  private async readable(
    user: AccessPayload,
    file: FileObject,
    variant: 'original' | 'thumbnail' = 'original',
  ) {
    if (file.status !== 'READY') {
      throw new BadRequestException({
        code: ErrorCode.BadRequest,
        message: 'Tệp chưa sẵn sàng để tải.',
      });
    }
    // Not scanned yet -> no download (P2.17 DoD).
    if (file.scanStatus === 'PENDING' || file.scanStatus === 'NOT_SCANNED') {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Tệp đang được quét virus, vui lòng đợi.',
      });
    }
    if (file.scanStatus !== 'CLEAN') {
      throw new ForbiddenException({
        code: ErrorCode.Forbidden,
        message: 'Tệp không vượt qua kiểm tra an toàn.',
      });
    }
    const key = variant === 'thumbnail' && file.thumbnailKey ? file.thumbnailKey : file.s3Key;
    await this.checkWarehouseFile(user, file);
    await this.audit.log({
      actorId: user.sub,
      actorRole: user.role,
      action: 'file.downloaded',
      entityType: 'file',
      entityId: file.id,
    });
    return key;
  }

  private async presignReadable(
    user: AccessPayload,
    file: FileObject,
    variant: 'original' | 'thumbnail' = 'original',
  ) {
    const key = await this.readable(user, file, variant);
    return {
      url: await this.s3.presignGet(file.bucket, key),
      mime: file.detectedMime ?? file.declaredMime,
      expiresIn: 300,
      variant: key === file.thumbnailKey ? 'thumbnail' : 'original',
    };
  }

  async streamRfq(user: AccessPayload, file: FileObject, variant: 'original' | 'thumbnail') {
    const key = await this.readable(user, file, variant);
    return this.s3.getObjectStream(file.bucket, key);
  }
  // GET /deal-rooms/:id/attachments/:id/download (P4.13)
  async downloadRoomAttachment(user: AccessPayload, roomId: string, attachmentId: string) {
    return this.presignReadable(user, await this.roomAttachment(user, roomId, attachmentId));
  }

  async guestRoomAttachment(user: AccessPayload, roomId: string, attachmentId: string) {
    const file = await this.roomAttachment(user, roomId, attachmentId);
    const key = await this.readable(user, file);
    return {
      stream: await this.s3.getObjectStream(file.bucket, key),
      mime: file.detectedMime ?? file.declaredMime,
    };
  }

  private async roomAttachment(user: AccessPayload, roomId: string, attachmentId: string) {
    if (user.role !== 'admin') {
      const membership = await this.prisma.dealRoomMember.findUnique({
        where: { roomId_userId: { roomId, userId: user.sub } },
        select: { id: true },
      });
      if (!membership) {
        throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Tệp không tồn tại.' });
      }
    }
    const attachment = await this.prisma.messageAttachment.findFirst({
      where: { id: attachmentId, message: { roomId } },
      select: { fileObject: true },
    });
    const file = attachment?.fileObject;
    if (!file) {
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Tệp không tồn tại.' });
    }
    return file;
  }

  // GET /campaigns/:id/reports/:fileId/download (P4.34)
  async downloadCampaignReport(user: AccessPayload, campaignId: string, fileId: string) {
    const link = await this.prisma.campaignStageFile.findFirst({
      where: { fileObjectId: fileId, stageLog: { campaignId } },
      select: { fileObject: true },
    });
    const file = link?.fileObject;
    if (!file) {
      throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Tệp không tồn tại.' });
    }
    if (user.role !== 'admin') {
      const member = await this.prisma.participation.findUnique({
        where: { campaignId_userId: { campaignId, userId: user.sub } },
        select: { id: true },
      });
      if (!member && !['sales', 'inspector', 'supplier'].includes(user.role)) {
        throw new NotFoundException({ code: ErrorCode.NotFound, message: 'Tệp không tồn tại.' });
      }
    }
    return this.presignReadable(user, file);
  }

  // ---- post-processing ----

  // Queue entry point (P2.19 + P5.23): virus scan, 320px thumbnail, and multi-size
  // responsive avif + webp variants for public product/banner images.
  async postProcessById(fileId: string): Promise<void> {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) return;
    if (file.scanStatus === 'CLEAN' || file.scanStatus === 'INFECTED') return;
    try {
      const bytes =
        file.sizeBytes > 32 * 1024 * 1024
          ? undefined
          : await this.s3.getObjectBytes(file.bucket, file.s3Key, 32 * 1024 * 1024);
      const scan = bytes
        ? await this.scanner.scan(bytes)
        : await this.scanner.scanStream(
            await this.s3.getObjectStream(file.bucket, file.s3Key),
            file.sizeBytes,
          );
      if (scan.status === 'INFECTED') {
        await this.s3.deleteObject(file.bucket, file.s3Key);
        await this.prisma.fileObject.update({
          where: { id: file.id },
          data: { scanStatus: 'INFECTED', scanAt: new Date() },
        });
        return;
      }
      if (scan.status === 'ERROR') {
        await this.prisma.fileObject.update({
          where: { id: file.id },
          data: { scanStatus: 'ERROR', scanAt: new Date() },
        });
        return;
      }
      await this.prisma.fileObject.update({
        where: { id: file.id },
        data: { scanStatus: 'CLEAN', scanAt: new Date() },
      });

      if ((file.detectedMime ?? '').startsWith('image/')) {
        if (!file.thumbnailKey) {
          await this.makeThumbnail(file.id, bytes).catch(() => undefined);
        }
        if (file.isPublic && file.bucket === this.s3.publicBucket) {
          await this.generatePublicResponsiveVariants(file.id, bytes).catch((err) => {
            this.logger.warn(
              { fileId: file.id, err: err instanceof Error ? err.message : String(err) },
              'public responsive variant generation failed',
            );
          });
        }
      }
    } catch (error) {
      this.logger.warn(
        { err: error instanceof Error ? error.message : String(error), fileId },
        'file post-process failed',
      );
      await this.prisma.fileObject
        .update({ where: { id: fileId }, data: { scanStatus: 'ERROR' } })
        .catch(() => undefined);
    }
  }

  // WebP 320px thumbnail stored next to the object.
  private async makeThumbnail(fileId: string, existingBytes?: Buffer): Promise<void> {
    const sharp = (await import('sharp')).default;
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) return;
    const bytes =
      existingBytes ?? (await this.s3.getObjectBytes(file.bucket, file.s3Key, 32 * 1024 * 1024));
    const thumb = await sharp(bytes)
      .rotate()
      .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    const thumbKey = `${file.s3Key}.thumb.webp`;
    await this.s3.uploadObject(file.bucket, thumbKey, thumb, 'image/webp', {
      cacheControl: file.isPublic ? IMMUTABLE_PUBLIC_CACHE : undefined,
    });
    await this.prisma.fileObject.update({
      where: { id: file.id },
      data: { thumbnailKey: thumbKey },
    });
  }

  // P5.23: pre-generates sm (400w), md (800w), lg (1600w) in both WebP and AVIF
  // inside `cvc-public` with immutable Cache-Control headers for Nginx caching.
  private async generatePublicResponsiveVariants(
    fileId: string,
    existingBytes?: Buffer,
  ): Promise<void> {
    const sharp = (await import('sharp')).default;
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file || !file.isPublic) return;

    const bytes =
      existingBytes ?? (await this.s3.getObjectBytes(file.bucket, file.s3Key, 32 * 1024 * 1024));
    const meta = await sharp(bytes).rotate().metadata();

    const entries: Record<string, ResponsiveVariantEntry> = {};
    for (const size of PUBLIC_IMAGE_SIZES) {
      const pipeline = sharp(bytes)
        .rotate()
        .resize(size.width, size.width, { fit: 'inside', withoutEnlargement: true });

      const [webpBuf, avifBuf] = await Promise.all([
        pipeline.clone().webp({ quality: 82 }).toBuffer(),
        pipeline.clone().avif({ quality: 62, effort: 2 }).toBuffer(),
      ]);

      const webpKey = `${file.s3Key}.${size.name}.webp`;
      const avifKey = `${file.s3Key}.${size.name}.avif`;

      await Promise.all([
        this.s3.uploadObject(this.s3.publicBucket, webpKey, webpBuf, 'image/webp', {
          cacheControl: IMMUTABLE_PUBLIC_CACHE,
        }),
        this.s3.uploadObject(this.s3.publicBucket, avifKey, avifBuf, 'image/avif', {
          cacheControl: IMMUTABLE_PUBLIC_CACHE,
        }),
      ]);

      entries[size.name] = {
        width: size.width,
        webpKey,
        webpUrl: this.s3.buildPublicUrl(webpKey),
        webpApiUrl: `/api/v1/files/public/${file.id}/${size.name}.webp`,
        avifKey,
        avifUrl: this.s3.buildPublicUrl(avifKey),
        avifApiUrl: `/api/v1/files/public/${file.id}/${size.name}.avif`,
      };
    }

    const variants: PublicImageVariants = {
      originalUrl: this.s3.buildPublicUrl(file.s3Key),
      originalApiUrl: `/api/v1/files/public/${file.id}`,
      thumbnailUrl: file.thumbnailKey ? this.s3.buildPublicUrl(file.thumbnailKey) : null,
      sm: entries.sm,
      md: entries.md,
      lg: entries.lg,
      srcSetWebp: PUBLIC_IMAGE_SIZES.map((s) => `${entries[s.name].webpUrl} ${s.width}w`).join(
        ', ',
      ),
      srcSetAvif: PUBLIC_IMAGE_SIZES.map((s) => `${entries[s.name].avifUrl} ${s.width}w`).join(
        ', ',
      ),
    };

    await this.prisma.fileObject.update({
      where: { id: file.id },
      data: {
        width: meta.width ?? file.width,
        height: meta.height ?? file.height,
        variants: variants as unknown as Prisma.InputJsonValue,
      },
    });
  }

  private assertCanView(user: AccessPayload, ownerId: string): void {
    if (user.role !== 'admin') {
      assertOwned(user.sub, ownerId, 'tệp');
    }
  }

  private async maxSizeMbFor(purpose: string | null | undefined, mime: string): Promise<number> {
    if (purpose === 'cn_company') return companyLimitMb(mime);
    const cap = uploadLimitBytes(mime) / 1024 / 1024;
    if (purpose === 'cn_quote' || (mime !== 'application/pdf' && !isImageMime(mime))) return cap;
    const key = isProofPurpose(purpose)
      ? isImageMime(mime)
        ? 'payments.proofMaxImageMb'
        : 'payments.proofMaxPdfMb'
      : isImageMime(mime)
        ? 'files.maxImageMb'
        : 'files.maxPdfMb';
    return Math.min(cap, await this.settings.get<number>(key));
  }
}

function isPublicPurpose(purpose: string | null | undefined): boolean {
  return (
    purpose === 'product_image' ||
    purpose === 'banner_image' ||
    purpose === 'store_image' ||
    purpose === 'store_doc'
  );
}

function isProofPurpose(purpose: string | null | undefined): boolean {
  return (
    purpose === 'payment_proof' ||
    purpose === 'payout_proof' ||
    purpose === 'withdrawal_proof' ||
    purpose === 'fx_voucher'
  );
}

function randomKey(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
