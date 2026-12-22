import { createHash, randomBytes } from 'node:crypto';

import {
  type CompanyCapability,
  type CompanyProfileGroup,
  CURRENT_STOREFRONT_TERMS_VERSION,
  findCompanyProfileProblems,
  normalizeCompanyCapabilities,
  normalizeCompanyProfileGroups,
  pruneCompanyProfileGroups,
  Role,
} from '@cvc/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ProductStatus } from '@prisma/client';

import { AUTH_LIMITS } from '../auth/auth.constants';
import { bilingual, bilingualProducts, variants } from '../catalog/catalog-public-text';
import { isCatalogTextSafe, safePublicText } from '../catalog/catalog-text';
import { CatalogTranslationsService } from '../catalog/catalog-translations.service';
import { PublicCatalogService } from '../catalog/public-catalog.service';
import { detectStorefrontContactViolation } from '../catalog/public-contact';
import { AuditService } from '../common/audit/audit.service';
import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { MailService } from '../common/mail/mail.service';
import { resetPasswordHtml, resetPasswordText } from '../common/mail/mail.templates';
import { encryptAccountNo } from '../common/utils/validators';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { SearchService } from '../search/search.service';
import { ensureSupplierWarehouse, lockSupplier } from './supplier-warehouse';
import type {
  AdminStoreReportQueryInput,
  AdminSupplierQueryInput,
  AdminSupplierStoreQueryInput,
  CreateStoreReportInput,
  CreateSupplierAccountInput,
  CreateSupplierInput,
  CreateSupplierStoreMediaInput,
  PublicStoreProductsQueryInput,
  PublicStoresQueryInput,
  ReorderSupplierStoreMediaInput,
  ResolveStoreReportInput,
  ReviewSupplierStoreInput,
  SubmitSupplierStoreInput,
  SupplierAccountStatusInput,
  SupplierProductImagesInput,
  SupplierProductInput,
  SupplierProductSpecsInput,
  SupplierProductVisibilityInput,
  UpdateStoreSponsorInput,
  UpdateSupplierAdminInput,
  UpdateSupplierBankAccountInput,
  UpdateSupplierProductInput,
  UpdateSupplierProfileInput,
  UpdateSupplierStoreInput,
  UpdateSupplierStoreMediaCaptionInput,
  VerifySupplierBankInput,
} from './suppliers.dto';

const MAX_IMAGES_PER_PRODUCT = 20;
const MAX_STORE_GALLERY_MEDIA = 20;
const MAX_STORE_CERTIFICATE_MEDIA = 5;
const PUBLIC_STORE_CACHE_PREFIX = 'store:public:v2:zh+vi:';
const PUBLIC_STORE_CACHE_TTL_MS = 30_000;

export interface StoreDraftSnapshot {
  name?: string;
  tagline?: string | null;
  description?: string | null;
  logoFileId?: string | null;
  bannerFileId?: string | null;
  province?: string | null;
  country?: string;
  establishedYear?: number | null;
  factoryScale?: string | null;
  moqSummary?: string | null;
  leadTimeSummary?: string | null;
  industrySummary?: string | null;
  certificatesSummary?: string | null;
  // H2 — dynamic company profile.
  capabilities?: CompanyCapability[];
  profileGroups?: CompanyProfileGroup[];
  videoUrl?: string | null;
  tour360Url?: string | null;
}

type ProfileAttachment = {
  id: string;
  s3Key: string;
  mime: string;
  isPublic: boolean;
};

function safeHttpsLink(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function collectAttachmentIds(groups: CompanyProfileGroup[]): string[] {
  return [...new Set(groups.flatMap((group) => group.attachmentFileIds))];
}

const OWN_PRODUCT_INCLUDE = Prisma.validator<Prisma.SupplierProductInclude>()({
  product: {
    include: {
      category: true,
      specs: { orderBy: { sortIndex: 'asc' } },
      images: {
        orderBy: { sortIndex: 'asc' },
        include: { fileObject: { select: { s3Key: true } } },
      },
    },
  },
});

type OwnSupplierProduct = Prisma.SupplierProductGetPayload<{
  include: typeof OWN_PRODUCT_INCLUDE;
}>;

const STORE_INCLUDE = Prisma.validator<Prisma.SupplierStoreInclude>()({
  logoFile: { select: { id: true, s3Key: true } },
  bannerFile: { select: { id: true, s3Key: true } },
  media: {
    orderBy: { sortOrder: 'asc' },
    include: {
      fileObject: {
        select: { id: true, s3Key: true, declaredMime: true, detectedMime: true, sizeBytes: true },
      },
    },
  },
  reviews: {
    orderBy: { createdAt: 'desc' },
    take: 10,
  },
});

export function sanitizeStorefrontText<T extends string | null | undefined>(value: T): T {
  if (typeof value !== 'string') return value;
  const cleaned = value
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .trim();
  return cleaned as T;
}

export function isAllowedStoreVideoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'vimeo.com' ||
      host === 'www.vimeo.com' ||
      host === 'player.vimeo.com' ||
      host.endsWith('.cvc.vn') ||
      host === 'cvc.vn'
    );
  } catch {
    return false;
  }
}

export { detectStorefrontContactViolation } from '../catalog/public-contact';

// P4.4 supplier portal (own listings only) + P4.5 admin supplier accounts +
// F43 images/specs + G10 storefront ("Gian hàng của tôi") + F46 legal/bank profile.
@Injectable()
export class SuppliersService {
  private readonly logger = new Logger(SuppliersService.name);
  private readonly encryptionKey: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
    private readonly publicCatalog: PublicCatalogService,
    private readonly translations: CatalogTranslationsService,
    private readonly redis: RedisService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {
    this.encryptionKey = this.config.get<string>('encryption.key', '');
  }

  // ------------------------------------------------- supplier portal (P4.4 / F43)

  async listOwn(userId: string, page = 1, limit = 20) {
    const supplierId = await this.resolveSupplierId(userId);
    limit = Math.min(50, Math.max(1, limit));
    const where = { supplierId, product: { deletedAt: null } };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.supplierProduct.count({ where }),
      this.prisma.supplierProduct.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: OWN_PRODUCT_INCLUDE,
      }),
    ]);
    return { items: rows.map((row) => this.mapOwn(row)), page, limit, total };
  }

  async createOwn(userId: string, input: SupplierProductInput) {
    const supplierId = await this.resolveSupplierId(userId);
    await this.assertCategory(input.categoryId);
    const sku = input.sku ?? `NCC-${randomBytes(4).toString('hex').toUpperCase()}`;
    const product = await this.prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          sku,
          name: input.name,
          spec: input.spec,
          moq: input.moq,
          leadTimeDays: input.leadTimeDays,
          categoryId: input.categoryId,
          // Supplier listings start as drafts: admin approval (D12) is needed
          // before they can be published to the public catalog.
          status: 'DRAFT',
        },
      });
      await tx.supplierProduct.create({
        data: {
          supplierId,
          productId: created.id,
          supplierSku: input.supplierSku,
          costPrice: input.costPrice,
          currency: input.currency ?? 'CNY',
          moq: input.moq,
          leadTimeDays: input.leadTimeDays,
        },
      });
      return tx.supplierProduct.findUniqueOrThrow({
        where: { supplierId_productId: { supplierId, productId: created.id } },
        include: OWN_PRODUCT_INCLUDE,
      });
    });
    await this.indexProduct(product.productId);
    await this.publicCatalog.bustCache();
    this.logger.log({ productId: product.productId, supplierId }, 'supplier product created');
    return this.mapOwn(product);
  }

  async getOwn(userId: string, productId: string) {
    const row = await this.findOwn(userId, productId);
    return this.mapOwn(row);
  }

  async updateOwn(userId: string, productId: string, input: UpdateSupplierProductInput) {
    const row = await this.findOwn(userId, productId);
    if (input.categoryId) await this.assertCategory(input.categoryId);
    await this.prisma.$transaction([
      this.prisma.product.update({
        where: { id: row.productId },
        data: {
          name: input.name,
          spec: input.spec,
          moq: input.moq,
          leadTimeDays: input.leadTimeDays,
          categoryId: input.categoryId,
        },
      }),
      this.prisma.supplierProduct.update({
        where: { id: row.id },
        data: {
          supplierSku: input.supplierSku,
          costPrice: input.costPrice,
          currency: input.currency,
          // Keep the listing-level MOQ/lead time in sync with the product.
          moq: input.moq,
          leadTimeDays: input.leadTimeDays,
        },
      }),
    ]);
    await this.indexProduct(row.productId);
    await this.publicCatalog.bustCache();
    return this.getOwn(userId, productId);
  }

  // Suppliers can hide their listing any time; publishing needs admin approval.
  async setVisibility(userId: string, productId: string, input: SupplierProductVisibilityInput) {
    const row = await this.findOwn(userId, productId);
    if (input.visible !== undefined) {
      if (input.visible && !row.approvedAt) {
        throw new ConflictException({
          code: 'APPROVAL_REQUIRED',
          message: 'Sản phẩm đang chờ admin duyệt trước khi hiển thị công khai.',
        });
      }
      await this.prisma.product.update({
        where: { id: productId },
        data: {
          status: input.visible ? 'PUBLISHED' : 'DRAFT',
          publishedAt: input.visible ? (row.product.publishedAt ?? new Date()) : undefined,
        },
      });
    }
    if (input.storeVisible !== undefined) {
      await this.prisma.supplierProduct.update({
        where: { id: row.id },
        data: { storeVisible: input.storeVisible },
      });
    }
    await this.indexProduct(productId);
    await this.bustPublicStoreCache();
    return {
      id: productId,
      visible: input.visible ?? row.product.status === 'PUBLISHED',
      storeVisible: input.storeVisible ?? row.storeVisible,
    };
  }

  async addOwnImages(userId: string, productId: string, input: SupplierProductImagesInput) {
    const row = await this.findOwn(userId, productId);
    const files = await this.validateOwnedFiles(userId, input.fileObjectIds);
    const currentCount = row.product.images.length;
    if (currentCount + files.length > MAX_IMAGES_PER_PRODUCT) {
      throw new BadRequestException(`Tối đa ${MAX_IMAGES_PER_PRODUCT} ảnh mỗi sản phẩm.`);
    }
    await this.prisma.productImage.createMany({
      data: files.map((file, index) => ({
        productId,
        fileObjectId: file.id,
        sortIndex: currentCount + index,
      })),
    });
    await this.indexProduct(productId);
    await this.publicCatalog.bustCache();
    return this.getOwn(userId, productId);
  }

  async removeOwnImage(userId: string, productId: string, imageId: string) {
    await this.findOwn(userId, productId);
    const image = await this.prisma.productImage.findFirst({
      where: { id: imageId, productId },
      select: { id: true },
    });
    if (!image) throw new NotFoundException('Ảnh sản phẩm không tồn tại.');
    await this.prisma.productImage.delete({ where: { id: imageId } });
    await this.publicCatalog.bustCache();
    return this.getOwn(userId, productId);
  }

  async replaceOwnSpecs(userId: string, productId: string, input: SupplierProductSpecsInput) {
    await this.findOwn(userId, productId);
    await this.prisma.$transaction([
      this.prisma.productSpec.deleteMany({ where: { productId } }),
      ...(input.specs.length > 0
        ? [
            this.prisma.productSpec.createMany({
              data: input.specs.map((spec, index) => ({
                productId,
                key: spec.key,
                value: spec.value,
                sortIndex: index,
              })),
            }),
          ]
        : []),
    ]);
    await this.indexProduct(productId);
    await this.publicCatalog.bustCache();
    return this.getOwn(userId, productId);
  }

  // -------------------------------------- G3 / G4 / G5 / G7 / G8 / G10: Supplier Storefront

  async getOwnStore(userId: string) {
    const supplier = await this.resolveSupplier(userId);
    const store = await this.ensureStoreRow(supplier);
    const products = await this.prisma.supplierProduct.findMany({
      where: { supplierId: supplier.id, product: { deletedAt: null } },
      orderBy: { createdAt: 'desc' },
      include: OWN_PRODUCT_INCLUDE,
    });

    const draft = (store.draftData as StoreDraftSnapshot | null) ?? null;
    const isLivePublished = store.status === 'APPROVED' && store.publishedAt !== null;
    const hasWorkingDraft = isLivePublished && draft !== null && store.draftStatus !== 'NONE';
    const editorProfileGroups =
      hasWorkingDraft && draft.profileGroups !== undefined
        ? normalizeCompanyProfileGroups(draft.profileGroups)
        : normalizeCompanyProfileGroups(store.profileGroups);
    const editorAttachments = await this.loadProfileAttachments(
      collectAttachmentIds(editorProfileGroups),
    );

    return {
      id: store.id,
      supplierId: store.supplierId,
      slug: store.slug,
      // When a live store has an unapproved working draft, return the working draft values
      // in top-level editor fields so SupplierStorefrontPage edits seamlessly, while
      // exposing `liveData` separately so the UI can show both live & draft states.
      name: hasWorkingDraft && draft.name !== undefined ? draft.name : store.name,
      tagline: hasWorkingDraft && draft.tagline !== undefined ? draft.tagline : store.tagline,
      description:
        hasWorkingDraft && draft.description !== undefined ? draft.description : store.description,
      logoFileId:
        hasWorkingDraft && draft.logoFileId !== undefined ? draft.logoFileId : store.logoFileId,
      logoS3Key: store.logoFile?.s3Key ?? null,
      bannerFileId:
        hasWorkingDraft && draft.bannerFileId !== undefined
          ? draft.bannerFileId
          : store.bannerFileId,
      bannerS3Key: store.bannerFile?.s3Key ?? null,
      province: hasWorkingDraft && draft.province !== undefined ? draft.province : store.province,
      country: hasWorkingDraft && draft.country !== undefined ? draft.country : store.country,
      establishedYear:
        hasWorkingDraft && draft.establishedYear !== undefined
          ? draft.establishedYear
          : store.establishedYear,
      factoryScale:
        hasWorkingDraft && draft.factoryScale !== undefined
          ? draft.factoryScale
          : store.factoryScale,
      moqSummary:
        hasWorkingDraft && draft.moqSummary !== undefined ? draft.moqSummary : store.moqSummary,
      leadTimeSummary:
        hasWorkingDraft && draft.leadTimeSummary !== undefined
          ? draft.leadTimeSummary
          : store.leadTimeSummary,
      industrySummary:
        hasWorkingDraft && draft.industrySummary !== undefined
          ? draft.industrySummary
          : store.industrySummary,
      certificatesSummary:
        hasWorkingDraft && draft.certificatesSummary !== undefined
          ? draft.certificatesSummary
          : store.certificatesSummary,
      // H2 — dynamic company profile (draft-aware like the fields above).
      capabilities:
        hasWorkingDraft && draft.capabilities !== undefined
          ? draft.capabilities
          : normalizeCompanyCapabilities(store.capabilities),
      profileGroups: editorProfileGroups,
      videoUrl: hasWorkingDraft && draft.videoUrl !== undefined ? draft.videoUrl : store.videoUrl,
      tour360Url:
        hasWorkingDraft && draft.tour360Url !== undefined ? draft.tour360Url : store.tour360Url,
      profileAttachments: Object.fromEntries(
        [...editorAttachments.values()].map((file) => [
          file.id,
          { s3Key: file.s3Key, mime: file.mime },
        ]),
      ),
      status: store.status,
      draftStatus: store.draftStatus,
      hasPendingDraft: hasWorkingDraft,
      publishedAt: store.publishedAt,
      submittedAt: store.submittedAt,
      approvedAt: store.approvedAt,
      rejectedAt: store.rejectedAt,
      rejectionReason: store.rejectionReason,
      verifiedBadge: store.verifiedBadge,
      termsVersion: store.termsVersion,
      termsAcceptedAt: store.termsAcceptedAt,
      currentTermsVersion: CURRENT_STOREFRONT_TERMS_VERSION,
      isSponsored: this.isStoreSponsoredActive(store),
      sponsoredLabel: store.sponsoredLabel,
      sponsoredStartsAt: store.sponsoredStartsAt,
      sponsoredEndsAt: store.sponsoredEndsAt,
      viewCount: store.viewCount,
      rfqCount: store.rfqCount,
      updatedAt: store.updatedAt,
      liveData: isLivePublished ? this.extractLiveSnapshot(store) : null,
      draftData: draft,
      reviews: store.reviews.map((rev) => ({
        id: rev.id,
        decision: rev.decision,
        reason: rev.reason,
        checklist: rev.checklist,
        createdAt: rev.createdAt,
      })),
      media: store.media.map((item) => ({
        id: item.id,
        type: item.type,
        fileObjectId: item.fileObjectId,
        s3Key: item.fileObject?.s3Key ?? null,
        mime: item.fileObject?.detectedMime ?? item.fileObject?.declaredMime ?? null,
        videoUrl: item.videoUrl,
        caption: item.caption,
        sortOrder: item.sortOrder,
        approvalStatus: item.approvalStatus,
      })),
      products: products.map((row) => this.mapOwn(row)),
    };
  }

  async getOwnStoreStatus(userId: string) {
    const supplier = await this.resolveSupplier(userId);
    const store = await this.ensureStoreRow(supplier);
    return {
      id: store.id,
      slug: store.slug,
      status: store.status,
      draftStatus: store.draftStatus,
      isLive: store.status === 'APPROVED' && store.publishedAt !== null,
      publishedAt: store.publishedAt,
      submittedAt: store.submittedAt,
      approvedAt: store.approvedAt,
      rejectedAt: store.rejectedAt,
      rejectionReason: store.rejectionReason,
      termsVersion: store.termsVersion,
      termsAcceptedAt: store.termsAcceptedAt,
      currentTermsVersion: CURRENT_STOREFRONT_TERMS_VERSION,
      reviews: store.reviews.map((rev) => ({
        id: rev.id,
        decision: rev.decision,
        reason: rev.reason,
        createdAt: rev.createdAt,
      })),
    };
  }

  async getOwnStoreStats(userId: string) {
    const supplier = await this.resolveSupplier(userId);
    const store = await this.ensureStoreRow(supplier);
    const [storeVisibleProductsCount, targetedRfqCount] = await Promise.all([
      this.prisma.supplierProduct.count({
        where: {
          supplierId: supplier.id,
          storeVisible: true,
          approvedAt: { not: null },
          product: { status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
        },
      }),
      this.prisma.sourcingRequest.count({
        where: { sourceStoreId: store.id, deletedAt: null },
      }),
    ]);
    return {
      storeId: store.id,
      slug: store.slug,
      viewCount: store.viewCount,
      rfqCount: Math.max(store.rfqCount, targetedRfqCount),
      publishedProductCount: storeVisibleProductsCount,
      isSponsored: this.isStoreSponsoredActive(store),
    };
  }

  async acceptStoreTerms(actor: AccessPayload, meta?: { ip?: string; userAgent?: string }) {
    const supplier = await this.resolveSupplier(actor.sub);
    const store = await this.ensureStoreRow(supplier);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.termsConsent.create({
        data: {
          userId: actor.sub,
          documentScope: 'SUPPLIER_STORE',
          version: CURRENT_STOREFRONT_TERMS_VERSION,
          ip: meta?.ip ?? null,
          userAgent: meta?.userAgent ?? null,
        },
      }),
      this.prisma.supplierStore.update({
        where: { id: store.id },
        data: {
          termsVersion: CURRENT_STOREFRONT_TERMS_VERSION,
          termsAcceptedAt: now,
        },
      }),
    ]);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.store.terms_accepted',
      entityType: 'SupplierStore',
      entityId: store.id,
      after: { termsVersion: CURRENT_STOREFRONT_TERMS_VERSION },
    });
    return {
      termsVersion: CURRENT_STOREFRONT_TERMS_VERSION,
      termsAcceptedAt: now.toISOString(),
    };
  }

  async updateOwnStore(actor: AccessPayload, input: UpdateSupplierStoreInput) {
    const supplier = await this.resolveSupplier(actor.sub);
    const store = await this.ensureStoreRow(supplier);

    const sanitized = {
      name: input.name !== undefined ? sanitizeStorefrontText(input.name) : undefined,
      tagline: input.tagline !== undefined ? sanitizeStorefrontText(input.tagline) : undefined,
      description:
        input.description !== undefined ? sanitizeStorefrontText(input.description) : undefined,
      province: input.province !== undefined ? sanitizeStorefrontText(input.province) : undefined,
      country: input.country,
      establishedYear: input.establishedYear,
      factoryScale:
        input.factoryScale !== undefined ? sanitizeStorefrontText(input.factoryScale) : undefined,
      moqSummary:
        input.moqSummary !== undefined ? sanitizeStorefrontText(input.moqSummary) : undefined,
      leadTimeSummary:
        input.leadTimeSummary !== undefined
          ? sanitizeStorefrontText(input.leadTimeSummary)
          : undefined,
      industrySummary:
        input.industrySummary !== undefined
          ? sanitizeStorefrontText(input.industrySummary)
          : undefined,
      certificatesSummary:
        input.certificatesSummary !== undefined
          ? sanitizeStorefrontText(input.certificatesSummary)
          : undefined,
    };

    this.assertNoDirectContactInfo({
      name: sanitized.name,
      tagline: sanitized.tagline,
      description: sanitized.description,
      factoryScale: sanitized.factoryScale,
      moqSummary: sanitized.moqSummary,
      leadTimeSummary: sanitized.leadTimeSummary,
      industrySummary: sanitized.industrySummary,
      certificatesSummary: sanitized.certificatesSummary,
    });

    const profile = await this.prepareCompanyProfileInput(actor.sub, input);

    if (input.logoFileId) {
      const [logoFile] = await this.validateOwnedFiles(actor.sub, [input.logoFileId]);
      const mime = logoFile.detectedMime ?? logoFile.declaredMime;
      if (!mime.startsWith('image/')) {
        throw new BadRequestException('Logo gian hàng phải thuộc định dạng ảnh.');
      }
    }
    if (input.bannerFileId) {
      const [bannerFile] = await this.validateOwnedFiles(actor.sub, [input.bannerFileId]);
      const mime = bannerFile.detectedMime ?? bannerFile.declaredMime;
      if (!mime.startsWith('image/')) {
        throw new BadRequestException('Ảnh bìa gian hàng phải thuộc định dạng ảnh.');
      }
    }

    if (input.acceptTerms && store.termsVersion !== CURRENT_STOREFRONT_TERMS_VERSION) {
      await this.acceptStoreTerms(actor);
    }

    const isLivePublished = store.status === 'APPROVED' && store.publishedAt !== null;

    await this.prisma.$transaction(async (tx) => {
      if (isLivePublished) {
        // G3 DoD: Editing an already-published storefront stages changes into `draftData`
        // (`draftStatus = 'DRAFT'`) WITHOUT taking the live storefront offline!
        const baseDraft =
          (store.draftData as StoreDraftSnapshot | null) ?? this.extractLiveSnapshot(store);
        const nextDraft: StoreDraftSnapshot = {
          name: sanitized.name ?? baseDraft.name ?? store.name,
          tagline: sanitized.tagline !== undefined ? sanitized.tagline : baseDraft.tagline,
          description:
            sanitized.description !== undefined ? sanitized.description : baseDraft.description,
          logoFileId:
            input.logoFileId !== undefined ? input.logoFileId : (baseDraft.logoFileId ?? null),
          bannerFileId:
            input.bannerFileId !== undefined
              ? input.bannerFileId
              : (baseDraft.bannerFileId ?? null),
          province: sanitized.province !== undefined ? sanitized.province : baseDraft.province,
          country: sanitized.country ?? baseDraft.country ?? store.country,
          establishedYear:
            sanitized.establishedYear !== undefined
              ? sanitized.establishedYear
              : baseDraft.establishedYear,
          factoryScale:
            sanitized.factoryScale !== undefined ? sanitized.factoryScale : baseDraft.factoryScale,
          moqSummary:
            sanitized.moqSummary !== undefined ? sanitized.moqSummary : baseDraft.moqSummary,
          leadTimeSummary:
            sanitized.leadTimeSummary !== undefined
              ? sanitized.leadTimeSummary
              : baseDraft.leadTimeSummary,
          industrySummary:
            sanitized.industrySummary !== undefined
              ? sanitized.industrySummary
              : baseDraft.industrySummary,
          certificatesSummary:
            sanitized.certificatesSummary !== undefined
              ? sanitized.certificatesSummary
              : baseDraft.certificatesSummary,
          capabilities: profile.capabilities ?? baseDraft.capabilities,
          profileGroups: profile.profileGroups ?? baseDraft.profileGroups,
          videoUrl: profile.videoUrl !== undefined ? profile.videoUrl : baseDraft.videoUrl,
          tour360Url: profile.tour360Url !== undefined ? profile.tour360Url : baseDraft.tour360Url,
        };
        await tx.supplierStore.update({
          where: { id: store.id },
          data: {
            draftData: nextDraft as Prisma.InputJsonValue,
            draftStatus: 'DRAFT',
          },
        });
      } else {
        const nextStatus = store.status === 'SUSPENDED' ? 'SUSPENDED' : 'DRAFT';
        await tx.supplierStore.update({
          where: { id: store.id },
          data: {
            name: sanitized.name ?? store.name,
            tagline: sanitized.tagline !== undefined ? sanitized.tagline : store.tagline,
            description:
              sanitized.description !== undefined ? sanitized.description : store.description,
            logoFileId: input.logoFileId !== undefined ? input.logoFileId : store.logoFileId,
            bannerFileId:
              input.bannerFileId !== undefined ? input.bannerFileId : store.bannerFileId,
            province: sanitized.province !== undefined ? sanitized.province : store.province,
            country: sanitized.country ?? store.country,
            establishedYear:
              sanitized.establishedYear !== undefined
                ? sanitized.establishedYear
                : store.establishedYear,
            factoryScale:
              sanitized.factoryScale !== undefined ? sanitized.factoryScale : store.factoryScale,
            moqSummary:
              sanitized.moqSummary !== undefined ? sanitized.moqSummary : store.moqSummary,
            leadTimeSummary:
              sanitized.leadTimeSummary !== undefined
                ? sanitized.leadTimeSummary
                : store.leadTimeSummary,
            industrySummary:
              sanitized.industrySummary !== undefined
                ? sanitized.industrySummary
                : store.industrySummary,
            certificatesSummary:
              sanitized.certificatesSummary !== undefined
                ? sanitized.certificatesSummary
                : store.certificatesSummary,
            ...(profile.capabilities !== undefined
              ? { capabilities: profile.capabilities as Prisma.InputJsonValue }
              : {}),
            ...(profile.profileGroups !== undefined
              ? { profileGroups: profile.profileGroups as unknown as Prisma.InputJsonValue }
              : {}),
            ...(profile.videoUrl !== undefined ? { videoUrl: profile.videoUrl } : {}),
            ...(profile.tour360Url !== undefined ? { tour360Url: profile.tour360Url } : {}),
            status: nextStatus,
          },
        });
      }

      if (input.displayedProductIds !== undefined) {
        const selected = new Set(input.displayedProductIds);
        await tx.supplierProduct.updateMany({
          where: { supplierId: supplier.id },
          data: { storeVisible: false },
        });
        if (selected.size > 0) {
          await tx.supplierProduct.updateMany({
            where: { supplierId: supplier.id, productId: { in: [...selected] } },
            data: { storeVisible: true },
          });
        }
      }
    });

    if (input.displayedProductIds !== undefined && isLivePublished) {
      await this.bustPublicStoreCache();
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.store.updated',
      entityType: 'SupplierStore',
      entityId: store.id,
      after: {
        stagedInDraft: isLivePublished,
        name: sanitized.name ?? store.name,
      },
    });
    return this.getOwnStore(actor.sub);
  }

  async addStoreMedia(actor: AccessPayload, input: CreateSupplierStoreMediaInput) {
    const supplier = await this.resolveSupplier(actor.sub);
    const store = await this.ensureStoreRow(supplier);
    const caption = input.caption ? sanitizeStorefrontText(input.caption) : null;
    this.assertNoDirectContactInfo({ caption });

    if (input.type === 'GALLERY') {
      const galleryCount = store.media.filter((row) => row.type === 'GALLERY').length;
      if (galleryCount >= MAX_STORE_GALLERY_MEDIA) {
        throw new BadRequestException({
          code: 'STORE_GALLERY_LIMIT_EXCEEDED',
          message: `Gian hàng chỉ được tải tối đa ${MAX_STORE_GALLERY_MEDIA} ảnh nhà máy/xưởng.`,
        });
      }
      const [file] = await this.validateOwnedFiles(actor.sub, [input.fileObjectId!]);
      const mime = file.detectedMime ?? file.declaredMime;
      if (!mime.startsWith('image/')) {
        throw new BadRequestException({
          code: 'STORE_MEDIA_INVALID_MIME',
          message: 'Ảnh nhà máy/xưởng phải thuộc định dạng ảnh (JPEG/PNG/WebP).',
        });
      }
    } else if (input.type === 'CERTIFICATE') {
      const certCount = store.media.filter((row) => row.type === 'CERTIFICATE').length;
      if (certCount >= MAX_STORE_CERTIFICATE_MEDIA) {
        throw new BadRequestException({
          code: 'STORE_CERTIFICATE_LIMIT_EXCEEDED',
          message: `Gian hàng chỉ được tải tối đa ${MAX_STORE_CERTIFICATE_MEDIA} chứng chỉ PDF.`,
        });
      }
      const [file] = await this.validateOwnedFiles(actor.sub, [input.fileObjectId!]);
      const mime = file.detectedMime ?? file.declaredMime;
      if (mime !== 'application/pdf') {
        throw new BadRequestException({
          code: 'STORE_CERTIFICATE_PDF_ONLY',
          message: 'Chứng chỉ gian hàng chỉ chấp nhận tệp PDF (application/pdf).',
        });
      }
    } else if (input.type === 'VIDEO') {
      if (!input.videoUrl || !isAllowedStoreVideoUrl(input.videoUrl)) {
        throw new BadRequestException({
          code: 'STORE_VIDEO_URL_FORBIDDEN',
          message:
            'Video gian hàng chỉ chấp nhận đường dẫn nhúng hợp lệ từ YouTube, Vimeo hoặc CDN của CVC.',
        });
      }
    }

    const isLivePublished = store.status === 'APPROVED' && store.publishedAt !== null;
    const maxOrder = store.media.reduce((max, row) => Math.max(max, row.sortOrder), -1);
    await this.prisma.supplierStoreMedia.create({
      data: {
        storeId: store.id,
        type: input.type,
        fileObjectId: input.fileObjectId ?? null,
        videoUrl: input.videoUrl ?? null,
        caption,
        sortOrder: maxOrder + 1,
        approvalStatus: isLivePublished ? 'PENDING' : 'APPROVED',
      },
    });
    return this.getOwnStore(actor.sub);
  }

  async updateStoreMediaCaption(
    actor: AccessPayload,
    mediaId: string,
    input: UpdateSupplierStoreMediaCaptionInput,
  ) {
    const supplier = await this.resolveSupplier(actor.sub);
    const store = await this.ensureStoreRow(supplier);
    const found = store.media.find((row) => row.id === mediaId);
    if (!found) throw new NotFoundException('Tư liệu gian hàng không tồn tại.');
    const caption = input.caption ? sanitizeStorefrontText(input.caption) : null;
    this.assertNoDirectContactInfo({ caption });
    await this.prisma.supplierStoreMedia.update({
      where: { id: mediaId },
      data: { caption },
    });
    if (store.status === 'APPROVED' && store.publishedAt !== null) {
      await this.translations.capture({ storeId: store.id });
      await this.bustPublicStoreCache();
    }
    return this.getOwnStore(actor.sub);
  }

  async reorderStoreMedia(actor: AccessPayload, input: ReorderSupplierStoreMediaInput) {
    const supplier = await this.resolveSupplier(actor.sub);
    const store = await this.ensureStoreRow(supplier);
    const ownedIds = new Set(store.media.map((row) => row.id));
    for (const item of input.items) {
      if (!ownedIds.has(item.id)) {
        throw new NotFoundException('Tư liệu gian hàng không tồn tại.');
      }
      if (item.caption !== undefined) {
        this.assertNoDirectContactInfo({ caption: sanitizeStorefrontText(item.caption) });
      }
    }
    await this.prisma.$transaction(
      input.items.map((item, index) =>
        this.prisma.supplierStoreMedia.update({
          where: { id: item.id },
          data: {
            sortOrder: index,
            ...(item.caption !== undefined
              ? { caption: sanitizeStorefrontText(item.caption) || null }
              : {}),
          },
        }),
      ),
    );
    if (store.status === 'APPROVED' && store.publishedAt !== null) {
      await this.translations.capture({ storeId: store.id });
      await this.bustPublicStoreCache();
    }
    return this.getOwnStore(actor.sub);
  }

  async removeStoreMedia(actor: AccessPayload, mediaId: string) {
    const supplier = await this.resolveSupplier(actor.sub);
    const store = await this.ensureStoreRow(supplier);
    const found = store.media.find((row) => row.id === mediaId);
    if (!found) throw new NotFoundException('Tư liệu gian hàng không tồn tại.');
    await this.prisma.supplierStoreMedia.delete({ where: { id: mediaId } });
    if (store.status === 'APPROVED' && store.publishedAt !== null) {
      await this.translations.capture({ storeId: store.id });
      await this.bustPublicStoreCache();
    }
    return this.getOwnStore(actor.sub);
  }

  async submitStoreForReview(actor: AccessPayload, input?: SubmitSupplierStoreInput) {
    const supplier = await this.resolveSupplier(actor.sub);
    let store = await this.ensureStoreRow(supplier);
    if (store.status === 'SUSPENDED') {
      throw new ConflictException({
        code: 'STOREFRONT_SUSPENDED',
        message: 'Gian hàng đang bị tạm ngưng hiển thị. Vui lòng liên hệ CVC để giải trình.',
      });
    }

    if (input?.acceptTerms && store.termsVersion !== CURRENT_STOREFRONT_TERMS_VERSION) {
      await this.acceptStoreTerms(actor);
      store = await this.ensureStoreRow(supplier);
    }

    const isLivePublished = store.status === 'APPROVED' && store.publishedAt !== null;
    const draft = (store.draftData as StoreDraftSnapshot | null) ?? null;
    const effectiveName = (
      isLivePublished && draft?.name !== undefined ? draft.name : store.name
    )?.trim();
    const effectiveDesc = (
      isLivePublished && draft?.description !== undefined ? draft.description : store.description
    )?.trim();

    if (!effectiveName || !effectiveDesc || effectiveDesc.length < 20) {
      throw new BadRequestException({
        code: 'STOREFRONT_INCOMPLETE',
        message: 'Gian hàng cần có tên và mô tả giới thiệu tối thiểu 20 ký tự trước khi gửi duyệt.',
      });
    }

    this.assertNoDirectContactInfo({
      name: effectiveName,
      tagline: isLivePublished && draft?.tagline !== undefined ? draft.tagline : store.tagline,
      description: effectiveDesc,
      factoryScale:
        isLivePublished && draft?.factoryScale !== undefined
          ? draft.factoryScale
          : store.factoryScale,
      moqSummary:
        isLivePublished && draft?.moqSummary !== undefined ? draft.moqSummary : store.moqSummary,
      leadTimeSummary:
        isLivePublished && draft?.leadTimeSummary !== undefined
          ? draft.leadTimeSummary
          : store.leadTimeSummary,
      industrySummary:
        isLivePublished && draft?.industrySummary !== undefined
          ? draft.industrySummary
          : store.industrySummary,
      certificatesSummary:
        isLivePublished && draft?.certificatesSummary !== undefined
          ? draft.certificatesSummary
          : store.certificatesSummary,
    });
    for (const media of store.media) {
      this.assertNoDirectContactInfo({ caption: media.caption });
    }
    // H2 — the dynamic profile is re-checked at submission time as well.
    this.assertProfileGroupsClean(
      normalizeCompanyProfileGroups(
        isLivePublished && draft?.profileGroups !== undefined
          ? draft.profileGroups
          : store.profileGroups,
      ),
    );

    const now = new Date();
    if (isLivePublished) {
      await this.prisma.supplierStore.update({
        where: { id: store.id },
        data: {
          draftStatus: 'PENDING_REVIEW',
          submittedAt: now,
          rejectedAt: null,
          rejectionReason: null,
        },
      });
    } else {
      await this.prisma.supplierStore.update({
        where: { id: store.id },
        data: {
          status: 'PENDING_REVIEW',
          submittedAt: now,
          rejectedAt: null,
          rejectionReason: null,
        },
      });
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.store.submitted',
      entityType: 'SupplierStore',
      entityId: store.id,
      before: { status: store.status, draftStatus: store.draftStatus },
      after: {
        status: isLivePublished ? 'APPROVED' : 'PENDING_REVIEW',
        draftStatus: isLivePublished ? 'PENDING_REVIEW' : store.draftStatus,
      },
    });
    await this.notifyAdmins('supplier.store_submitted', {
      storeId: store.id,
      supplierId: supplier.id,
      storeName: effectiveName,
    });
    return this.getOwnStore(actor.sub);
  }

  // -------------------------------------- G4 / G11: Admin moderation, diff, reports & sponsor

  async listStoresForAdmin(query: AdminSupplierStoreQueryInput) {
    const statusWhere: Prisma.SupplierStoreWhereInput =
      query.status === 'PENDING_REVIEW'
        ? { OR: [{ status: 'PENDING_REVIEW' }, { draftStatus: 'PENDING_REVIEW' }] }
        : query.status === 'PENDING_DRAFT'
          ? { draftStatus: 'PENDING_REVIEW' }
          : query.status
            ? { status: query.status }
            : {};

    const where: Prisma.SupplierStoreWhereInput = {
      ...statusWhere,
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q } },
              { slug: { contains: query.q } },
              { supplier: { name: { contains: query.q } } },
            ],
          }
        : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.supplierStore.count({ where }),
      this.prisma.supplierStore.findMany({
        where,
        orderBy: [{ submittedAt: 'asc' }, { updatedAt: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          ...STORE_INCLUDE,
          supplier: { select: { id: true, name: true, province: true, country: true } },
          _count: { select: { reports: { where: { status: 'OPEN' } } } },
        },
      }),
    ]);

    const slaHours = 24;
    const nowMs = Date.now();
    return {
      items: rows.map((row) => {
        const submittedMs = row.submittedAt ? row.submittedAt.getTime() : row.updatedAt.getTime();
        const slaDueAt = new Date(submittedMs + slaHours * 3_600_000).toISOString();
        const needsReview = row.status === 'PENDING_REVIEW' || row.draftStatus === 'PENDING_REVIEW';
        const isOverdue = needsReview && nowMs > submittedMs + slaHours * 3_600_000;
        return {
          id: row.id,
          supplierId: row.supplierId,
          supplierName: row.supplier.name,
          slug: row.slug,
          name: row.name,
          tagline: row.tagline,
          province: row.province,
          country: row.country,
          status: row.status,
          draftStatus: row.draftStatus,
          hasPendingDraft: row.draftData !== null && row.draftStatus !== 'NONE',
          publishedAt: row.publishedAt,
          verifiedBadge: row.verifiedBadge,
          isSponsored: this.isStoreSponsoredActive(row),
          sponsoredLabel: row.sponsoredLabel,
          sponsoredOrder: row.sponsoredOrder,
          sponsoredStartsAt: row.sponsoredStartsAt,
          sponsoredEndsAt: row.sponsoredEndsAt,
          submittedAt: row.submittedAt,
          approvedAt: row.approvedAt,
          rejectedAt: row.rejectedAt,
          rejectionReason: row.rejectionReason,
          viewCount: row.viewCount,
          rfqCount: row.rfqCount,
          mediaCount: row.media.length,
          openReportCount: row._count.reports,
          reviewSla: { slaHours, slaDueAt, isOverdue },
          updatedAt: row.updatedAt,
        };
      }),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async getStoreForAdmin(storeId: string) {
    const store = await this.prisma.supplierStore.findUnique({
      where: { id: storeId },
      include: {
        ...STORE_INCLUDE,
        supplier: {
          select: { id: true, name: true, province: true, country: true, status: true },
        },
        reports: {
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });
    if (!store) throw new NotFoundException('Gian hàng không tồn tại.');
    const products = await this.prisma.supplierProduct.findMany({
      where: { supplierId: store.supplierId, product: { deletedAt: null } },
      include: OWN_PRODUCT_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    const diff = this.computeStoreDiff(store);
    const draftSnapshot = (store.draftData as StoreDraftSnapshot | null) ?? null;
    const adminAttachments = await this.loadProfileAttachments([
      ...collectAttachmentIds(normalizeCompanyProfileGroups(store.profileGroups)),
      ...collectAttachmentIds(normalizeCompanyProfileGroups(draftSnapshot?.profileGroups)),
    ]);
    return {
      id: store.id,
      supplierId: store.supplierId,
      supplier: store.supplier,
      slug: store.slug,
      name: store.name,
      tagline: store.tagline,
      description: store.description,
      logoFileId: store.logoFileId,
      bannerFileId: store.bannerFileId,
      logoS3Key: store.logoFile?.s3Key ?? null,
      bannerS3Key: store.bannerFile?.s3Key ?? null,
      province: store.province,
      country: store.country,
      establishedYear: store.establishedYear,
      factoryScale: store.factoryScale,
      moqSummary: store.moqSummary,
      leadTimeSummary: store.leadTimeSummary,
      industrySummary: store.industrySummary,
      certificatesSummary: store.certificatesSummary,
      capabilities: normalizeCompanyCapabilities(store.capabilities),
      profileGroups: normalizeCompanyProfileGroups(store.profileGroups),
      videoUrl: store.videoUrl,
      tour360Url: store.tour360Url,
      profileAttachments: Object.fromEntries(
        [...adminAttachments.values()].map((file) => [
          file.id,
          { s3Key: file.s3Key, mime: file.mime },
        ]),
      ),
      status: store.status,
      draftStatus: store.draftStatus,
      publishedAt: store.publishedAt,
      verifiedBadge: store.verifiedBadge,
      termsVersion: store.termsVersion,
      termsAcceptedAt: store.termsAcceptedAt,
      isSponsored: store.isSponsored,
      isSponsoredActive: this.isStoreSponsoredActive(store),
      sponsoredLabel: store.sponsoredLabel,
      sponsoredOrder: store.sponsoredOrder,
      sponsoredStartsAt: store.sponsoredStartsAt,
      sponsoredEndsAt: store.sponsoredEndsAt,
      submittedAt: store.submittedAt,
      approvedAt: store.approvedAt,
      rejectedAt: store.rejectedAt,
      rejectionReason: store.rejectionReason,
      draftData: store.draftData,
      diff,
      viewCount: store.viewCount,
      rfqCount: store.rfqCount,
      reviews: store.reviews.map((r) => ({
        id: r.id,
        decision: r.decision,
        reason: r.reason,
        checklist: r.checklist,
        reviewerId: r.reviewerId,
        createdAt: r.createdAt,
      })),
      reports: store.reports,
      media: store.media.map((m) => ({
        id: m.id,
        type: m.type,
        fileObjectId: m.fileObjectId,
        s3Key: m.fileObject?.s3Key ?? null,
        videoUrl: m.videoUrl,
        caption: m.caption,
        sortOrder: m.sortOrder,
        approvalStatus: m.approvalStatus,
      })),
      products: products.map((p) => this.mapOwn(p)),
    };
  }

  async getStoreDiffForAdmin(storeId: string) {
    const store = await this.prisma.supplierStore.findUnique({
      where: { id: storeId },
      include: STORE_INCLUDE,
    });
    if (!store) throw new NotFoundException('Gian hàng không tồn tại.');
    return {
      storeId: store.id,
      slug: store.slug,
      status: store.status,
      draftStatus: store.draftStatus,
      publishedAt: store.publishedAt,
      hasPendingDraft: store.draftData !== null && store.draftStatus !== 'NONE',
      changes: this.computeStoreDiff(store),
      pendingMedia: store.media
        .filter((m) => m.approvalStatus === 'PENDING')
        .map((m) => ({
          id: m.id,
          type: m.type,
          s3Key: m.fileObject?.s3Key ?? null,
          videoUrl: m.videoUrl,
          caption: m.caption,
        })),
    };
  }

  async reviewStore(actor: AccessPayload, storeId: string, input: ReviewSupplierStoreInput) {
    const store = await this.prisma.supplierStore.findUnique({
      where: { id: storeId },
      include: { supplier: { include: { accounts: { select: { userId: true } } } } },
    });
    if (!store) throw new NotFoundException('Gian hàng không tồn tại.');
    const now = new Date();
    const isLivePublished = store.status === 'APPROVED' && store.publishedAt !== null;
    const draft = (store.draftData as StoreDraftSnapshot | null) ?? null;

    let updateData: Prisma.SupplierStoreUncheckedUpdateInput;
    let eventName: string;

    if (input.decision === 'APPROVE') {
      const promoted = draft ?? {};
      updateData = {
        status: 'APPROVED',
        publishedAt: store.publishedAt ?? now,
        approvedAt: now,
        approvedById: actor.sub,
        rejectedAt: null,
        rejectionReason: null,
        draftData: Prisma.DbNull,
        draftStatus: 'NONE',
        ...(promoted.name !== undefined ? { name: promoted.name } : {}),
        ...(promoted.tagline !== undefined ? { tagline: promoted.tagline } : {}),
        ...(promoted.description !== undefined ? { description: promoted.description } : {}),
        ...(promoted.logoFileId !== undefined ? { logoFileId: promoted.logoFileId } : {}),
        ...(promoted.bannerFileId !== undefined ? { bannerFileId: promoted.bannerFileId } : {}),
        ...(promoted.province !== undefined ? { province: promoted.province } : {}),
        ...(promoted.country !== undefined ? { country: promoted.country } : {}),
        ...(promoted.establishedYear !== undefined
          ? { establishedYear: promoted.establishedYear }
          : {}),
        ...(promoted.factoryScale !== undefined ? { factoryScale: promoted.factoryScale } : {}),
        ...(promoted.moqSummary !== undefined ? { moqSummary: promoted.moqSummary } : {}),
        ...(promoted.leadTimeSummary !== undefined
          ? { leadTimeSummary: promoted.leadTimeSummary }
          : {}),
        ...(promoted.industrySummary !== undefined
          ? { industrySummary: promoted.industrySummary }
          : {}),
        ...(promoted.certificatesSummary !== undefined
          ? { certificatesSummary: promoted.certificatesSummary }
          : {}),
        ...(promoted.capabilities !== undefined
          ? { capabilities: promoted.capabilities as Prisma.InputJsonValue }
          : {}),
        ...(promoted.profileGroups !== undefined
          ? { profileGroups: promoted.profileGroups as unknown as Prisma.InputJsonValue }
          : {}),
        ...(promoted.videoUrl !== undefined ? { videoUrl: promoted.videoUrl } : {}),
        ...(promoted.tour360Url !== undefined ? { tour360Url: promoted.tour360Url } : {}),
        ...(input.verifiedBadge !== undefined ? { verifiedBadge: input.verifiedBadge } : {}),
      };
      eventName = 'supplier.store_approved';
    } else if (input.decision === 'RESTORE') {
      updateData = {
        status: 'APPROVED',
        publishedAt: store.publishedAt ?? now,
        approvedAt: store.approvedAt ?? now,
        approvedById: actor.sub,
        rejectedAt: null,
        rejectionReason: null,
      };
      eventName = 'supplier.store_restored';
    } else if (input.decision === 'SUSPEND') {
      updateData = {
        status: 'SUSPENDED',
        rejectedAt: now,
        rejectionReason: input.reason ?? 'Vi phạm quy chế gian hàng CVC.',
      };
      eventName = 'supplier.store_suspended';
    } else if (input.decision === 'REQUEST_CHANGES') {
      updateData = isLivePublished
        ? {
            // Keep live store online while requesting edits on the draft!
            status: 'APPROVED',
            draftStatus: 'CHANGES_REQUESTED',
            rejectedAt: now,
            rejectionReason: input.reason ?? 'Cần bổ sung/chỉnh sửa nội dung gian hàng.',
          }
        : {
            status: 'DRAFT',
            draftStatus: 'CHANGES_REQUESTED',
            rejectedAt: now,
            rejectionReason: input.reason ?? 'Cần bổ sung/chỉnh sửa nội dung gian hàng.',
          };
      eventName = 'supplier.store_changes_requested';
    } else {
      // REJECT
      updateData = isLivePublished
        ? {
            status: 'APPROVED',
            draftStatus: 'REJECTED',
            rejectedAt: now,
            rejectionReason: input.reason ?? 'Chưa đạt quy chuẩn nội dung gian hàng CVC.',
          }
        : {
            status: 'REJECTED',
            rejectedAt: now,
            rejectionReason: input.reason ?? 'Chưa đạt quy chuẩn nội dung gian hàng CVC.',
          };
      eventName = 'supplier.store_rejected';
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.supplierStore.update({
        where: { id: store.id },
        data: updateData,
      });
      if (input.decision === 'APPROVE') {
        await tx.supplierStoreMedia.updateMany({
          where: { storeId: store.id, approvalStatus: 'PENDING' },
          data: { approvalStatus: 'APPROVED' },
        });
      }
      await tx.supplierStoreReview.create({
        data: {
          storeId: store.id,
          reviewerId: actor.sub,
          decision: input.decision,
          reason: input.reason ?? null,
          checklist: input.checklist ? (input.checklist as Prisma.InputJsonValue) : Prisma.DbNull,
        },
      });
      return saved;
    });

    await this.indexStore(updated.id);
    await this.bustPublicStoreCache();
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: `supplier.store.${input.decision.toLowerCase()}`,
      entityType: 'SupplierStore',
      entityId: store.id,
      before: { status: store.status, draftStatus: store.draftStatus },
      after: {
        status: updated.status,
        draftStatus: updated.draftStatus,
        reason: updated.rejectionReason,
        checklist: input.checklist ?? null,
      },
    });
    for (const acc of store.supplier.accounts) {
      await this.notifications
        .emit(eventName, acc.userId, {
          storeId: store.id,
          slug: updated.slug,
          storeName: updated.name,
          reason: updated.rejectionReason,
        })
        .catch(() => undefined);
    }
    return updated;
  }

  async updateStoreSponsor(actor: AccessPayload, storeId: string, input: UpdateStoreSponsorInput) {
    const store = await this.prisma.supplierStore.findUnique({ where: { id: storeId } });
    if (!store) throw new NotFoundException('Gian hàng không tồn tại.');
    if (
      input.sponsoredStartsAt &&
      input.sponsoredEndsAt &&
      input.sponsoredEndsAt.getTime() <= input.sponsoredStartsAt.getTime()
    ) {
      throw new BadRequestException('Thời điểm kết thúc tài trợ phải sau thời điểm bắt đầu.');
    }

    const updated = await this.prisma.supplierStore.update({
      where: { id: storeId },
      data: {
        isSponsored: input.isSponsored,
        ...(input.sponsoredLabel !== undefined ? { sponsoredLabel: input.sponsoredLabel } : {}),
        ...(input.sponsoredOrder !== undefined ? { sponsoredOrder: input.sponsoredOrder } : {}),
        ...(input.sponsoredStartsAt !== undefined
          ? { sponsoredStartsAt: input.sponsoredStartsAt }
          : {}),
        ...(input.sponsoredEndsAt !== undefined ? { sponsoredEndsAt: input.sponsoredEndsAt } : {}),
      },
    });
    await this.bustPublicStoreCache();
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.store.sponsor_updated',
      entityType: 'SupplierStore',
      entityId: storeId,
      after: {
        isSponsored: updated.isSponsored,
        sponsoredOrder: updated.sponsoredOrder,
        sponsoredStartsAt: updated.sponsoredStartsAt,
        sponsoredEndsAt: updated.sponsoredEndsAt,
      },
    });
    return updated;
  }

  async listStoreReportsForAdmin(query: AdminStoreReportQueryInput) {
    const where: Prisma.SupplierStoreReportWhereInput = {
      ...(query.status ? { status: query.status } : {}),
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.supplierStoreReport.count({ where }),
      this.prisma.supplierStoreReport.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          store: {
            select: { id: true, slug: true, name: true, status: true, verifiedBadge: true },
          },
        },
      }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  async resolveStoreReport(actor: AccessPayload, reportId: string, input: ResolveStoreReportInput) {
    const report = await this.prisma.supplierStoreReport.findUnique({
      where: { id: reportId },
      include: { store: true },
    });
    if (!report) throw new NotFoundException('Báo cáo vi phạm không tồn tại.');

    const updated = await this.prisma.supplierStoreReport.update({
      where: { id: reportId },
      data: {
        status: input.decision,
        resolvedById: actor.sub,
        resolvedAt: new Date(),
        resolutionNote: input.resolutionNote ?? null,
      },
    });

    if (input.suspendStore && report.store.status !== 'SUSPENDED') {
      await this.reviewStore(actor, report.storeId, {
        decision: 'SUSPEND',
        reason: input.resolutionNote ?? `Tạm khóa theo báo cáo vi phạm (${report.reason}).`,
      });
    }

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.store_report.resolved',
      entityType: 'SupplierStoreReport',
      entityId: reportId,
      after: {
        decision: input.decision,
        suspendStore: Boolean(input.suspendStore),
        note: input.resolutionNote ?? null,
      },
    });
    return updated;
  }

  // -------------------------------------- G5 / G7 / G8: Public Storefront APIs

  async listPublicStores(query: PublicStoresQueryInput) {
    const key = `${PUBLIC_STORE_CACHE_PREFIX}list:${query.q ?? ''}:${query.category ?? ''}:${query.province ?? ''}:${query.capability ?? ''}:${query.page}:${query.limit}`;
    const hit = await this.redis.get(key);
    if (hit) return JSON.parse(hit) as unknown;

    let searchIds: string[] | null = null;
    let productSearchIds: string[] | null = null;
    if (query.q) {
      const [storeHits, productHits] = await Promise.all([
        this.search.search(query.q, { entityType: 'store', limit: 200 }),
        this.search.search(query.q, { entityType: 'product', limit: 200 }),
      ]);
      searchIds = storeHits.items.map((h) => h.entityId);
      productSearchIds = productHits.items.map((h) => h.entityId);
    }

    const where: Prisma.SupplierStoreWhereInput = {
      status: 'APPROVED',
      publishedAt: { not: null },
      supplier: { status: 'ACTIVE', deletedAt: null },
      ...(query.province ? { province: { contains: query.province } } : {}),
      ...(query.category
        ? {
            supplier: {
              status: 'ACTIVE',
              deletedAt: null,
              supplierProducts: {
                some: {
                  storeVisible: true,
                  approvedAt: { not: null },
                  product: {
                    status: 'PUBLISHED',
                    deletedAt: null,
                    category: { slug: query.category, deletedAt: null },
                  },
                },
              },
            },
          }
        : {}),
      ...(query.q
        ? {
            OR: [
              ...(searchIds && searchIds.length > 0 ? [{ id: { in: searchIds } }] : []),
              { name: { contains: query.q } },
              { tagline: { contains: query.q } },
              { industrySummary: { contains: query.q } },
              {
                supplier: {
                  status: 'ACTIVE',
                  deletedAt: null,
                  supplierProducts: {
                    some: {
                      storeVisible: true,
                      approvedAt: { not: null },
                      product: {
                        status: 'PUBLISHED',
                        deletedAt: null,
                        category: {
                          deletedAt: null,
                          ...(query.category ? { slug: query.category } : {}),
                        },
                        OR: [
                          ...(productSearchIds && productSearchIds.length > 0
                            ? [{ id: { in: productSearchIds } }]
                            : []),
                          { name: { contains: query.q } },
                        ],
                      },
                    },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const allMatchingRaw = await this.prisma.supplierStore.findMany({
      where,
      include: {
        logoFile: { select: { s3Key: true } },
        bannerFile: { select: { s3Key: true } },
        // H2 — factory photo preview on directory cards.
        media: {
          where: { type: 'GALLERY', approvalStatus: 'APPROVED' },
          orderBy: { sortOrder: 'asc' },
          take: 1,
          include: { fileObject: { select: { id: true, s3Key: true } } },
        },
        supplier: {
          select: {
            _count: {
              select: {
                supplierProducts: {
                  where: {
                    storeVisible: true,
                    approvedAt: { not: null },
                    product: {
                      status: 'PUBLISHED',
                      deletedAt: null,
                      category: { deletedAt: null },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const now = new Date();
    // H2 — capability filter ("Làm mẫu", "Theo bản vẽ", "In logo / nhãn riêng"…).
    const allMatching = query.capability
      ? allMatchingRaw.filter((row) =>
          normalizeCompanyCapabilities(row.capabilities).includes(query.capability!),
        )
      : allMatchingRaw;
    // G8: Active sponsored storefronts sort first by sponsoredOrder ASC; expired ones sort normally.
    allMatching.sort((a, b) => {
      const aSpon = this.isStoreSponsoredActive(a, now);
      const bSpon = this.isStoreSponsoredActive(b, now);
      if (aSpon !== bSpon) return aSpon ? -1 : 1;
      if (aSpon && bSpon && a.sponsoredOrder !== b.sponsoredOrder) {
        return a.sponsoredOrder - b.sponsoredOrder;
      }
      if (a.verifiedBadge !== b.verifiedBadge) return a.verifiedBadge ? -1 : 1;
      const aPub = a.publishedAt?.getTime() ?? 0;
      const bPub = b.publishedAt?.getTime() ?? 0;
      return bPub - aPub;
    });

    const total = allMatching.length;
    const slice = allMatching.slice((query.page - 1) * query.limit, query.page * query.limit);

    // H2 — up to 3 representative products per card (public-safe fields only).
    const previews = await Promise.all(
      slice.map((row) =>
        this.prisma.supplierProduct.findMany({
          where: {
            supplierId: row.supplierId,
            storeVisible: true,
            approvedAt: { not: null },
            product: { status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
          },
          orderBy: { approvedAt: 'desc' },
          take: 3,
          select: {
            product: {
              select: {
                id: true,
                sku: true,
                name: true,
                images: {
                  orderBy: { sortIndex: 'asc' },
                  take: 1,
                  select: {
                    fileObjectId: true,
                    sourceUrl: true,
                    fileObject: { select: { s3Key: true } },
                  },
                },
              },
            },
          },
        }),
      ),
    );

    const [storeTexts, previewTexts] = await Promise.all([
      variants(
        this.prisma,
        'store',
        slice.map((s) => s.id),
      ),
      variants(
        this.prisma,
        'product',
        previews.flat().map((sp) => sp.product.id),
      ),
    ]);
    // Strict public whitelist: NEVER include supplierId, contact, address, taxId, costPrice, draftData!
    const payload = {
      items: slice.map((row, index) => {
        const sponsored = this.isStoreSponsoredActive(row, now);
        const cover = row.media[0];
        return bilingual(
          {
            id: row.id,
            slug: row.slug,
            name: safePublicText(row.name) ?? '',
            tagline: safePublicText(row.tagline),
            introText: safePublicText(row.description)?.slice(0, 220) || null,
            logoS3Key: row.logoFile?.s3Key ?? null,
            bannerS3Key: row.bannerFile?.s3Key ?? null,
            coverS3Key: cover?.fileObject?.s3Key ?? null,
            coverFileObjectId: cover?.fileObject?.id ?? null,
            capabilities: normalizeCompanyCapabilities(row.capabilities),
            previewProducts: (previews[index] ?? []).map((sp) =>
              bilingual(
                {
                  sku: sp.product.sku,
                  name: isCatalogTextSafe(sp.product.name) ? sp.product.name : sp.product.sku,
                  imageS3Key:
                    sp.product.images[0]?.fileObject?.s3Key ??
                    sp.product.images[0]?.sourceUrl ??
                    null,
                  imageFileObjectId: sp.product.images[0]?.fileObjectId ?? null,
                },
                previewTexts.get(sp.product.id),
              ),
            ),
            province: safePublicText(row.province),
            country: safePublicText(row.country),
            establishedYear: row.establishedYear,
            factoryScale: safePublicText(row.factoryScale),
            moqSummary: safePublicText(row.moqSummary),
            leadTimeSummary: safePublicText(row.leadTimeSummary),
            industrySummary: safePublicText(row.industrySummary),
            verifiedBadge: row.verifiedBadge,
            isSponsored: sponsored,
            sponsoredLabel: sponsored
              ? (safePublicText(row.sponsoredLabel) ?? 'Đối tác tài trợ')
              : null,
            productCount: row.supplier._count.supplierProducts,
            publishedAt: row.publishedAt,
          },
          storeTexts.get(row.id),
        );
      }),
      total,
      page: query.page,
      limit: query.limit,
    };

    await this.redis.setWithTtl(key, JSON.stringify(payload), PUBLIC_STORE_CACHE_TTL_MS);
    return payload;
  }

  async getPublicStoreBySlug(slug: string, viewerIp?: string) {
    const cacheKey = `${PUBLIC_STORE_CACHE_PREFIX}detail:${slug}`;
    let payload: Record<string, unknown> | null = null;
    const hit = await this.redis.get(cacheKey);
    if (hit) {
      payload = JSON.parse(hit) as Record<string, unknown>;
    } else {
      const store = await this.prisma.supplierStore.findFirst({
        where: {
          slug,
          status: 'APPROVED',
          publishedAt: { not: null },
          supplier: { status: 'ACTIVE', deletedAt: null },
        },
        include: {
          logoFile: { select: { s3Key: true } },
          bannerFile: { select: { s3Key: true } },
          media: {
            where: { approvalStatus: 'APPROVED' },
            orderBy: { sortOrder: 'asc' },
            include: { fileObject: { select: { id: true, s3Key: true } } },
          },
          supplier: {
            select: {
              supplierProducts: {
                where: {
                  storeVisible: true,
                  approvedAt: { not: null },
                  product: { status: 'PUBLISHED', deletedAt: null, category: { deletedAt: null } },
                },
                select: {
                  product: {
                    select: {
                      id: true,
                      category: { select: { id: true, name: true, slug: true } },
                    },
                  },
                },
              },
            },
          },
        },
      });
      if (!store) throw new NotFoundException('Gian hàng không tồn tại.');

      const categoryMap = new Map<
        string,
        { id: string; name: string; slug: string; count: number }
      >();
      for (const sp of store.supplier.supplierProducts) {
        const cat = sp.product.category;
        if (!cat) continue;
        const existing = categoryMap.get(cat.slug);
        if (existing) existing.count += 1;
        else categoryMap.set(cat.slug, { id: cat.id, name: cat.name, slug: cat.slug, count: 1 });
      }

      const sponsored = this.isStoreSponsoredActive(store);
      // H2 — only non-empty sections/fields and public, clean attachments.
      const publicGroups = pruneCompanyProfileGroups(
        normalizeCompanyProfileGroups(store.profileGroups),
      );
      const attachmentMap = await this.loadProfileAttachments(collectAttachmentIds(publicGroups));
      const profileGroups = publicGroups
        .map((group) => ({
          key: group.key ?? null,
          title: safePublicText(group.title) ?? '',
          fields: group.fields.map((field) => ({
            key: field.key ?? null,
            label: safePublicText(field.label) ?? '',
            value: isCatalogTextSafe(field.label + ':') ? (safePublicText(field.value) ?? '') : '',
          })),
          attachments: group.attachmentFileIds
            .map((id) => attachmentMap.get(id))
            .filter((file): file is ProfileAttachment => Boolean(file?.isPublic))
            .map((file) => ({ fileObjectId: file.id, s3Key: file.s3Key, mime: file.mime })),
        }))
        .filter((group) => group.fields.length > 0 || group.attachments.length > 0);
      payload = bilingual(
        {
          id: store.id,
          slug: store.slug,
          name: safePublicText(store.name) ?? '',
          tagline: safePublicText(store.tagline),
          description: safePublicText(store.description),
          capabilities: normalizeCompanyCapabilities(store.capabilities),
          profileGroups,
          videoUrl: safeHttpsLink(store.videoUrl),
          tour360Url: safeHttpsLink(store.tour360Url),
          logoS3Key: store.logoFile?.s3Key ?? null,
          bannerS3Key: store.bannerFile?.s3Key ?? null,
          province: safePublicText(store.province),
          country: safePublicText(store.country),
          establishedYear: store.establishedYear,
          factoryScale: safePublicText(store.factoryScale),
          moqSummary: safePublicText(store.moqSummary),
          leadTimeSummary: safePublicText(store.leadTimeSummary),
          industrySummary: safePublicText(store.industrySummary),
          certificatesSummary: safePublicText(store.certificatesSummary),
          verifiedBadge: store.verifiedBadge,
          isSponsored: sponsored,
          sponsoredLabel: sponsored
            ? (safePublicText(store.sponsoredLabel) ?? 'Đối tác tài trợ')
            : null,
          publishedAt: store.publishedAt,
          productCount: store.supplier.supplierProducts.length,
          categories: [...categoryMap.values()],
          media: store.media.map((m) => ({
            id: m.id,
            type: m.type,
            fileObjectId: m.fileObject?.id ?? null,
            s3Key: m.fileObject?.s3Key ?? null,
            videoUrl: m.videoUrl,
            caption: safePublicText(m.caption),
            sortOrder: m.sortOrder,
          })),
        },
        (await variants(this.prisma, 'store', [store.id])).get(store.id),
      );
      await this.redis.setWithTtl(cacheKey, JSON.stringify(payload), PUBLIC_STORE_CACHE_TTL_MS);
    }

    // Increment viewCount asynchronously (throttled per IP+slug for 5 minutes).
    const ipTag = viewerIp || 'anon';
    const viewThrottleKey = `store:view:${slug}:${ipTag}`;
    const views = await this.redis.incrementWithTtl(viewThrottleKey, 300).catch(() => 1);
    if (views === 1) {
      await this.prisma.supplierStore
        .updateMany({
          where: { slug, status: 'APPROVED' },
          data: { viewCount: { increment: 1 } },
        })
        .catch(() => undefined);
    }

    return payload;
  }

  async listPublicStoreProducts(slug: string, query: PublicStoreProductsQueryInput) {
    const cacheKey = `${PUBLIC_STORE_CACHE_PREFIX}products:v2:${slug}:${query.q ?? ''}:${query.category ?? ''}:${query.page}:${query.limit}`;
    const hit = await this.redis.get(cacheKey);
    if (hit) return JSON.parse(hit) as unknown;

    const store = await this.prisma.supplierStore.findFirst({
      where: {
        slug,
        status: 'APPROVED',
        publishedAt: { not: null },
        supplier: { status: 'ACTIVE', deletedAt: null },
      },
      select: {
        id: true,
        slug: true,
        name: true,
        verifiedBadge: true,
        supplierId: true,
      },
    });
    if (!store) throw new NotFoundException('Gian hàng không tồn tại.');

    let searchProductIds: string[] | null = null;
    if (query.q) {
      const hits = await this.search.search(query.q, { entityType: 'product', limit: 200 });
      searchProductIds = hits.items.map((h) => h.entityId);
    }

    const where: Prisma.ProductWhereInput = {
      status: 'PUBLISHED',
      deletedAt: null,
      category: { deletedAt: null, ...(query.category ? { slug: query.category } : {}) },
      ...(query.q
        ? {
            OR: [
              ...(searchProductIds && searchProductIds.length > 0
                ? [{ id: { in: searchProductIds } }]
                : []),
              { name: { contains: query.q } },
            ],
          }
        : {}),
      supplierProducts: {
        some: {
          supplierId: store.supplierId,
          storeVisible: true,
          approvedAt: { not: null },
        },
      },
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: { publishedAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          category: true,
          specs: { orderBy: [{ sortIndex: 'asc' }, { id: 'asc' }] },
          images: { include: { fileObject: true } },
        },
      }),
    ]);

    const payload = {
      items: await bilingualProducts(
        this.prisma,
        rows.map((row) => ({
          ...this.publicCatalog.mapProduct(row),
          store: {
            slug: store.slug,
            name: safePublicText(store.name) ?? '',
            verifiedBadge: store.verifiedBadge,
          },
        })),
      ),
      total,
      page: query.page,
      limit: query.limit,
    };
    await this.redis.setWithTtl(cacheKey, JSON.stringify(payload), PUBLIC_STORE_CACHE_TTL_MS);
    return payload;
  }

  async reportPublicStore(slug: string, input: CreateStoreReportInput, reporterIp?: string) {
    if (input.website && input.website.trim().length > 0) {
      throw new BadRequestException({ code: 'SPAM_DETECTED', message: 'Yêu cầu không hợp lệ.' });
    }
    const store = await this.prisma.supplierStore.findFirst({
      where: { slug, status: 'APPROVED', publishedAt: { not: null } },
      select: { id: true, slug: true, name: true },
    });
    if (!store) throw new NotFoundException('Gian hàng không tồn tại.');

    const enrichedDetails = [
      sanitizeStorefrontText(input.details),
      input.reporterEmail ? `[Email: ${input.reporterEmail}]` : null,
      reporterIp ? `[IP: ${reporterIp}]` : null,
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1000);

    const report = await this.prisma.supplierStoreReport.create({
      data: {
        storeId: store.id,
        reason: input.reason,
        details: enrichedDetails,
        status: 'OPEN',
      },
    });

    await this.notifyAdmins('supplier.store_reported', {
      reportId: report.id,
      storeId: store.id,
      slug: store.slug,
      storeName: store.name,
      reason: report.reason,
      details: report.details,
    });

    return {
      id: report.id,
      status: report.status,
      message: 'CVC đã tiếp nhận báo cáo vi phạm và sẽ rà soát trong vòng 24 giờ.',
    };
  }

  // -------------------------------------- F46: Legal profile & bank account

  async getOwnProfile(userId: string) {
    const supplier = await this.resolveSupplier(userId);
    const userBank = await this.prisma.bankAccount.findFirst({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      select: {
        id: true,
        bankName: true,
        holderName: true,
        accountNoLast4: true,
        verificationStatus: true,
        verifiedAt: true,
        updatedAt: true,
      },
    });
    const hasSupplierBank = Boolean(supplier.bankName && supplier.bankAccountNoLast4);
    const bankAccount = hasSupplierBank
      ? {
          id: userBank?.id ?? null,
          bankName: supplier.bankName!,
          holderName: supplier.bankHolderName ?? supplier.name,
          accountNoLast4: supplier.bankAccountNoLast4!,
          accountNoMasked: `****${supplier.bankAccountNoLast4}`,
          currency: supplier.bankCurrency,
          verificationStatus: supplier.bankVerificationStatus,
          verifiedAt: supplier.bankVerifiedAt,
        }
      : userBank
        ? {
            id: userBank.id,
            bankName: userBank.bankName,
            holderName: userBank.holderName,
            accountNoLast4: userBank.accountNoLast4,
            accountNoMasked: `****${userBank.accountNoLast4}`,
            currency: supplier.bankCurrency,
            verificationStatus: userBank.verificationStatus,
            verifiedAt: userBank.verifiedAt,
          }
        : null;

    return {
      id: supplier.id,
      name: supplier.name,
      province: supplier.province,
      country: supplier.country,
      address: supplier.address,
      contactName: supplier.contactName,
      contactPhone: supplier.contactPhone,
      taxId: supplier.taxId,
      businessRegNo: supplier.businessRegNo,
      representativeName: supplier.representativeName,
      status: supplier.status,
      bankAccount,
    };
  }

  async updateOwnProfile(actor: AccessPayload, input: UpdateSupplierProfileInput) {
    const supplier = await this.resolveSupplier(actor.sub);
    await this.prisma.$transaction(async (tx) => {
      await tx.supplier.update({
        where: { id: supplier.id },
        data: {
          name: input.name,
          province: input.province !== undefined ? input.province : supplier.province,
          country: input.country ?? supplier.country,
          address: input.address !== undefined ? input.address : supplier.address,
          contactName: input.contactName !== undefined ? input.contactName : supplier.contactName,
          contactPhone:
            input.contactPhone !== undefined ? input.contactPhone : supplier.contactPhone,
          taxId: input.taxId !== undefined ? input.taxId : supplier.taxId,
          businessRegNo:
            input.businessRegNo !== undefined ? input.businessRegNo : supplier.businessRegNo,
          representativeName:
            input.representativeName !== undefined
              ? input.representativeName
              : supplier.representativeName,
        },
      });
      await tx.profile.upsert({
        where: { userId: actor.sub },
        create: {
          userId: actor.sub,
          orgType: 'COMPANY',
          displayName: input.name,
          representativeName: input.representativeName ?? undefined,
          address: input.address ? input.address.slice(0, 255) : undefined,
        },
        update: {
          displayName: input.name,
          representativeName: input.representativeName ?? undefined,
          address: input.address ? input.address.slice(0, 255) : undefined,
        },
      });
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.profile.updated',
      entityType: 'Supplier',
      entityId: supplier.id,
      after: { name: input.name, taxId: input.taxId, province: input.province },
    });
    return this.getOwnProfile(actor.sub);
  }

  async updateOwnBankAccount(actor: AccessPayload, input: UpdateSupplierBankAccountInput) {
    const supplier = await this.resolveSupplier(actor.sub);
    const normalizedNo = input.accountNo.replace(/\s+/g, '').trim();
    const last4 = normalizedNo.slice(-4);
    const hash = createHash('sha256').update(normalizedNo, 'utf8').digest('hex');
    const enc = encryptAccountNo(normalizedNo, this.encryptionKey);

    const supplierUserIds = (
      await this.prisma.supplierAccount.findMany({
        where: { supplierId: supplier.id },
        select: { userId: true },
      })
    ).map((row) => row.userId);

    const duplicateHash = await this.prisma.bankAccount.findUnique({
      where: { accountNoHash: hash },
      select: { id: true, userId: true },
    });
    if (
      duplicateHash &&
      (!duplicateHash.userId || !supplierUserIds.includes(duplicateHash.userId))
    ) {
      throw new ConflictException({
        code: 'BANK_ACCOUNT_ALREADY_REGISTERED',
        message: 'Số tài khoản nhận tiền này đã được đăng ký bởi một đơn vị khác.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      // Changing the receiving bank account ALWAYS resets verificationStatus to PENDING (F46 DoD).
      await tx.supplier.update({
        where: { id: supplier.id },
        data: {
          bankName: input.bankName,
          bankHolderName: input.holderName,
          bankAccountNoEnc: enc,
          bankAccountNoLast4: last4,
          bankCurrency: input.currency,
          bankVerificationStatus: 'PENDING',
          bankVerifiedAt: null,
        },
      });

      await tx.bankAccount.updateMany({
        where: { userId: actor.sub },
        data: { isDefault: false },
      });

      if (duplicateHash) {
        await tx.bankAccount.update({
          where: { id: duplicateHash.id },
          data: {
            userId: actor.sub,
            bankName: input.bankName,
            holderName: input.holderName,
            accountNoEnc: enc,
            accountNoLast4: last4,
            isDefault: true,
            verificationStatus: 'PENDING',
            verifiedAt: null,
            verifiedById: null,
          },
        });
      } else {
        const existingOwn = await tx.bankAccount.findFirst({
          where: { userId: actor.sub },
          orderBy: { updatedAt: 'desc' },
          select: { id: true },
        });
        if (existingOwn) {
          await tx.bankAccount.update({
            where: { id: existingOwn.id },
            data: {
              bankName: input.bankName,
              holderName: input.holderName,
              accountNoEnc: enc,
              accountNoLast4: last4,
              accountNoHash: hash,
              isDefault: true,
              verificationStatus: 'PENDING',
              verifiedAt: null,
              verifiedById: null,
            },
          });
        } else {
          await tx.bankAccount.create({
            data: {
              userId: actor.sub,
              bankName: input.bankName,
              holderName: input.holderName,
              accountNoEnc: enc,
              accountNoLast4: last4,
              accountNoHash: hash,
              isDefault: true,
              verificationStatus: 'PENDING',
              verifiedAt: null,
              verifiedById: null,
            },
          });
        }
      }
    });

    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.bank_account.changed',
      entityType: 'Supplier',
      entityId: supplier.id,
      before: {
        bankName: supplier.bankName,
        accountNoLast4: supplier.bankAccountNoLast4,
        verificationStatus: supplier.bankVerificationStatus,
      },
      after: {
        bankName: input.bankName,
        holderName: input.holderName,
        accountNoLast4: last4,
        currency: input.currency,
        verificationStatus: 'PENDING',
      },
    });
    await this.notifyAdmins('supplier.bank_verification_needed', {
      supplierId: supplier.id,
      supplierName: supplier.name,
      bankName: input.bankName,
      accountNoMasked: `****${last4}`,
    });
    return this.getOwnProfile(actor.sub);
  }

  async verifySupplierBank(
    actor: AccessPayload,
    supplierId: string,
    input: VerifySupplierBankInput,
  ) {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: supplierId, deletedAt: null },
      include: { accounts: { select: { userId: true } } },
    });
    if (!supplier) throw new NotFoundException('Nhà cung cấp không tồn tại.');
    const now = new Date();
    const userIds = supplier.accounts.map((row) => row.userId);

    await this.prisma.$transaction([
      this.prisma.supplier.update({
        where: { id: supplierId },
        data: {
          bankVerificationStatus: input.decision,
          bankVerifiedAt: input.decision === 'VERIFIED' ? now : null,
        },
      }),
      ...(userIds.length > 0
        ? [
            this.prisma.bankAccount.updateMany({
              where: { userId: { in: userIds }, isDefault: true },
              data: {
                verificationStatus: input.decision,
                verifiedAt: input.decision === 'VERIFIED' ? now : null,
                verifiedById: input.decision === 'VERIFIED' ? actor.sub : null,
              },
            }),
          ]
        : []),
    ]);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.bank_account.verified',
      entityType: 'Supplier',
      entityId: supplierId,
      after: { decision: input.decision, note: input.note },
    });
    return { supplierId, bankVerificationStatus: input.decision };
  }

  // ------------------------------------------------------- admin (P4.5 / F51)

  async listSuppliersForAdmin(query: AdminSupplierQueryInput) {
    const where: Prisma.SupplierWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.bankVerificationStatus
        ? { bankVerificationStatus: query.bankVerificationStatus }
        : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q } },
              { province: { contains: query.q } },
              { contactName: { contains: query.q } },
            ],
          }
        : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.supplier.count({ where }),
      this.prisma.supplier.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: {
          accounts: {
            include: { user: { select: { id: true, email: true, status: true } } },
          },
          store: { select: { id: true, slug: true, status: true, verifiedBadge: true } },
          _count: { select: { supplierProducts: true } },
        },
      }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        province: row.province,
        country: row.country,
        contactName: row.contactName,
        contactPhone: row.contactPhone,
        address: row.address,
        status: row.status,
        taxId: row.taxId,
        bankName: row.bankName,
        bankHolderName: row.bankHolderName,
        bankAccountNoMasked: row.bankAccountNoLast4 ? `****${row.bankAccountNoLast4}` : null,
        bankCurrency: row.bankCurrency,
        bankVerificationStatus: row.bankVerificationStatus,
        bankVerifiedAt: row.bankVerifiedAt,
        productCount: row._count.supplierProducts,
        store: row.store,
        accounts: row.accounts.map((acc) => ({
          id: acc.id,
          userId: acc.userId,
          email: acc.user.email,
          title: acc.title,
          isPrimary: acc.isPrimary,
          status: acc.status,
        })),
        createdAt: row.createdAt,
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async updateSupplierForAdmin(
    actor: AccessPayload,
    supplierId: string,
    input: UpdateSupplierAdminInput,
  ) {
    const existing = await this.prisma.supplier.findFirst({
      where: { id: supplierId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Nhà cung cấp không tồn tại.');
    const { updated, warehouse } = await this.prisma.$transaction(async (tx) => {
      await lockSupplier(tx, supplierId);
      const updated = await tx.supplier.update({
        where: { id: supplierId },
        data: {
          businessRegNo: input.businessRegNo,
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.province !== undefined ? { province: input.province } : {}),
          ...(input.country !== undefined ? { country: input.country } : {}),
          ...(input.contactName !== undefined ? { contactName: input.contactName } : {}),
          ...(input.contactPhone !== undefined ? { contactPhone: input.contactPhone } : {}),
          ...(input.contactWechat !== undefined ? { contactWechat: input.contactWechat } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
        },
      });
      const warehouse = await ensureSupplierWarehouse(tx, supplierId);
      return { updated, warehouse };
    });
    await this.auditWarehouse(actor, supplierId, warehouse);
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'supplier.admin_updated',
      entityType: 'Supplier',
      entityId: supplierId,
      before: { name: existing.name, status: existing.status },
      after: { name: updated.name, status: updated.status },
    });
    return updated;
  }

  async listAccountsForAdmin() {
    const rows = await this.prisma.supplierAccount.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        supplier: { select: { id: true, name: true, status: true } },
        user: { select: { id: true, email: true, status: true, createdAt: true } },
      },
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        supplierId: row.supplierId,
        supplierName: row.supplier.name,
        userId: row.userId,
        email: row.user.email,
        title: row.title,
        isPrimary: row.isPrimary,
        status: row.status,
        createdAt: row.createdAt,
      })),
    };
  }

  async createSupplier(actor: AccessPayload, input: CreateSupplierInput) {
    const supplier = await this.prisma.supplier.create({
      data: {
        name: input.name,
        province: input.province,
        country: input.country ?? 'CN',
        businessRegNo: input.businessRegNo,
        contactName: input.contactName,
        contactPhone: input.contactPhone,
        contactWechat: input.contactWechat,
        address: input.address,
        notes: input.notes,
      },
    });
    this.logger.log({ supplierId: supplier.id, actor: actor.sub }, 'supplier created');
    return supplier;
  }

  // Creates the login user, grants the supplier role, links the account and
  // emails an invite to set a password (reuses the reset-password flow).
  async createAccount(actor: AccessPayload, input: CreateSupplierAccountInput) {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: input.supplierId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!supplier) throw new NotFoundException('Nhà cung cấp không tồn tại.');

    const { account, user, warehouse } = await this.prisma.$transaction(async (tx) => {
      await lockSupplier(tx, supplier.id);
      // No password yet: the invite link below lets them choose one.
      const createdUser = await tx.user.create({
        data: {
          email: input.email,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
      await tx.userRole.create({
        data: { userId: createdUser.id, role: Role.Supplier },
      });
      const createdAccount = await tx.supplierAccount.create({
        data: {
          userId: createdUser.id,
          supplierId: supplier.id,
          title: input.title,
          isPrimary: input.isPrimary ?? false,
        },
      });
      const warehouse = await ensureSupplierWarehouse(tx, supplier.id);
      return { account: createdAccount, user: createdUser, warehouse };
    });
    await this.auditWarehouse(actor, supplier.id, warehouse);

    const token = randomBytes(32).toString('hex');
    await this.prisma.verificationToken.create({
      data: {
        userId: user.id,
        type: 'PASSWORD_RESET',
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + AUTH_LIMITS.resetTtlMinutes * 60_000),
      },
    });
    const link = `${this.config.get<string>('app.appUrl', 'http://localhost:5180')}/reset-password?token=${token}`;
    await this.mail.send({
      to: user.email,
      userId: user.id,
      event: 'auth.password_reset',
      category: 'SECURITY',
      mandatory: true,
      sensitive: true,
      subject: 'CVC – Lời mời tạo mật khẩu tài khoản nhà cung cấp',
      html: resetPasswordHtml(link, AUTH_LIMITS.resetTtlMinutes),
      text: resetPasswordText(link, AUTH_LIMITS.resetTtlMinutes),
    });
    this.logger.log(
      { accountId: account.id, supplierId: supplier.id, actor: actor.sub },
      'supplier account invited',
    );
    return {
      id: account.id,
      userId: user.id,
      email: user.email,
      supplierId: supplier.id,
      supplierName: supplier.name,
      status: account.status,
    };
  }

  // `toggleAccount`: suspended accounts cannot log in (user disabled + all
  // sessions revoked). Open quotes are filtered by account status in P4.10.
  async setAccountStatus(
    actor: AccessPayload,
    accountId: string,
    input: SupplierAccountStatusInput,
  ) {
    const account = await this.prisma.supplierAccount.findUnique({
      where: { id: accountId },
      include: { user: { select: { id: true, email: true } } },
    });
    if (!account) throw new NotFoundException('Tài khoản nhà cung cấp không tồn tại.');

    const suspended = input.status === 'SUSPENDED';
    const warehouse = await this.prisma.$transaction(async (tx) => {
      await lockSupplier(tx, account.supplierId);
      await tx.supplierAccount.update({
        where: { id: accountId },
        data: { status: input.status },
      });
      await tx.user.update({
        where: { id: account.userId },
        data: { status: suspended ? 'DISABLED' : 'ACTIVE' },
      });
      if (!suspended) return ensureSupplierWarehouse(tx, account.supplierId);
      await tx.session.updateMany({
        where: { userId: account.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return null;
    });
    await this.auditWarehouse(actor, account.supplierId, warehouse);
    this.logger.log(
      { accountId, status: input.status, actor: actor.sub },
      'supplier account status changed',
    );
    return { id: accountId, status: input.status, email: account.user.email };
  }

  // ---------------------------------------------------------------- helpers

  private async auditWarehouse(
    actor: AccessPayload,
    supplierId: string,
    result: Awaited<ReturnType<typeof ensureSupplierWarehouse>>,
  ) {
    if (!result) return;
    await this.audit.log({
      actorId: actor.sub,
      actorRole: actor.role,
      action: 'sourcing.warehouse.supplier.auto_link',
      entityType: 'WarehouseSupplier',
      entityId: result.id,
      before: { supplierId: result.previousId },
      after: { supplierId, action: result.action },
    });
  }

  private async resolveSupplierId(userId: string): Promise<string> {
    const account = await this.prisma.supplierAccount.findUnique({
      where: { userId },
      select: { supplierId: true, status: true },
    });
    if (!account) {
      throw new NotFoundException('Tài khoản chưa liên kết nhà cung cấp.');
    }
    if (account.status === 'SUSPENDED') {
      throw new ConflictException({
        code: 'SUPPLIER_ACCOUNT_SUSPENDED',
        message: 'Tài khoản nhà cung cấp đã bị khóa.',
      });
    }
    return account.supplierId;
  }

  private async resolveSupplier(userId: string) {
    const supplierId = await this.resolveSupplierId(userId);
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: supplierId, deletedAt: null },
    });
    if (!supplier) throw new NotFoundException('Nhà cung cấp không tồn tại.');
    return supplier;
  }

  private async ensureStoreRow(supplier: {
    id: string;
    name: string;
    province: string | null;
    country: string;
  }) {
    const existing = await this.prisma.supplierStore.findUnique({
      where: { supplierId: supplier.id },
      include: STORE_INCLUDE,
    });
    if (existing) return existing;
    const slug = `ncc-${supplier.id.slice(-8).toLowerCase()}-${randomBytes(2).toString('hex')}`;
    return this.prisma.supplierStore.create({
      data: {
        supplierId: supplier.id,
        slug,
        name: supplier.name,
        province: supplier.province,
        country: supplier.country || 'CN',
        status: 'DRAFT',
      },
      include: STORE_INCLUDE,
    });
  }

  private assertNoDirectContactInfo(fields: Record<string, string | null | undefined>): void {
    for (const [field, value] of Object.entries(fields)) {
      const violation = detectStorefrontContactViolation(value);
      if (violation) {
        throw new UnprocessableEntityException({
          code: 'STOREFRONT_CONTACT_INFO_FORBIDDEN',
          message:
            'Nội dung gian hàng không được chứa số điện thoại, email, liên kết ngoài hoặc tài khoản Zalo/WeChat. Khách hàng liên hệ qua CVC.',
          details: { field, violation },
        });
      }
    }
  }

  private async validateOwnedFiles(userId: string, fileObjectIds: string[]) {
    const files = await this.prisma.fileObject.findMany({
      where: { id: { in: fileObjectIds } },
      select: {
        id: true,
        ownerId: true,
        status: true,
        scanStatus: true,
        declaredMime: true,
        detectedMime: true,
      },
    });
    if (files.length !== fileObjectIds.length) {
      throw new BadRequestException('Một số tệp tải lên không tồn tại.');
    }
    for (const file of files) {
      if (file.ownerId !== userId) {
        throw new ForbiddenException('Bạn chỉ được sử dụng tệp do mình tải lên.');
      }
      if (file.status !== 'READY') {
        throw new BadRequestException('Tệp tải lên chưa hoàn tất xác nhận (chưa READY).');
      }
      if (file.scanStatus === 'INFECTED' || file.scanStatus === 'ERROR') {
        throw new BadRequestException('Tệp tải lên không vượt qua kiểm tra an toàn.');
      }
    }
    return files;
  }

  private extractLiveSnapshot(store: {
    name: string;
    tagline: string | null;
    description: string | null;
    logoFileId: string | null;
    bannerFileId: string | null;
    province: string | null;
    country: string;
    establishedYear: number | null;
    factoryScale: string | null;
    moqSummary: string | null;
    leadTimeSummary: string | null;
    industrySummary: string | null;
    certificatesSummary: string | null;
    capabilities?: Prisma.JsonValue | null;
    profileGroups?: Prisma.JsonValue | null;
    videoUrl?: string | null;
    tour360Url?: string | null;
  }): StoreDraftSnapshot {
    return {
      name: store.name,
      tagline: store.tagline,
      description: store.description,
      logoFileId: store.logoFileId,
      bannerFileId: store.bannerFileId,
      province: store.province,
      country: store.country,
      establishedYear: store.establishedYear,
      factoryScale: store.factoryScale,
      moqSummary: store.moqSummary,
      leadTimeSummary: store.leadTimeSummary,
      industrySummary: store.industrySummary,
      certificatesSummary: store.certificatesSummary,
      capabilities: normalizeCompanyCapabilities(store.capabilities),
      profileGroups: normalizeCompanyProfileGroups(store.profileGroups),
      videoUrl: store.videoUrl ?? null,
      tour360Url: store.tour360Url ?? null,
    };
  }

  /**
   * H2 — Validates + sanitizes the dynamic profile part of an update payload.
   * Returns `undefined` for fields the caller did not send (leave untouched).
   */
  private async prepareCompanyProfileInput(
    userId: string,
    input: UpdateSupplierStoreInput,
  ): Promise<{
    capabilities?: CompanyCapability[];
    profileGroups?: CompanyProfileGroup[];
    videoUrl?: string | null;
    tour360Url?: string | null;
  }> {
    let profileGroups: CompanyProfileGroup[] | undefined;
    if (input.profileGroups !== undefined) {
      profileGroups = normalizeCompanyProfileGroups(
        input.profileGroups.map((group) => ({
          ...group,
          title: sanitizeStorefrontText(group.title),
          fields: group.fields.map((field) => ({
            ...field,
            label: sanitizeStorefrontText(field.label),
            value: sanitizeStorefrontText(field.value),
          })),
        })),
      );
      const problems = findCompanyProfileProblems(profileGroups);
      if (problems.length > 0) {
        throw new BadRequestException({
          code: 'COMPANY_PROFILE_INVALID',
          message:
            problems[0]!.code === 'GROUP_TITLE_REQUIRED'
              ? 'Đặt tên cho mục hồ sơ mới.'
              : 'Đặt tên cho thông tin đã nhập.',
          details: { problems },
        });
      }
      this.assertProfileGroupsClean(profileGroups);

      const attachmentIds = collectAttachmentIds(profileGroups);
      if (attachmentIds.length > 0) {
        const files = await this.validateOwnedFiles(userId, attachmentIds);
        for (const file of files) {
          const mime = file.detectedMime ?? file.declaredMime;
          if (!mime.startsWith('image/') && mime !== 'application/pdf') {
            throw new BadRequestException({
              code: 'COMPANY_PROFILE_ATTACHMENT_TYPE',
              message: 'Tệp đính kèm hồ sơ chỉ nhận ảnh (JPG/PNG/WebP) hoặc PDF.',
            });
          }
        }
      }
    }
    return {
      capabilities:
        input.capabilities !== undefined
          ? normalizeCompanyCapabilities(input.capabilities)
          : undefined,
      profileGroups,
      videoUrl: input.videoUrl !== undefined ? safeHttpsLink(input.videoUrl) : undefined,
      tour360Url: input.tour360Url !== undefined ? safeHttpsLink(input.tour360Url) : undefined,
    };
  }

  /** Every title/label/value of the dynamic profile goes through the contact filter. */
  private assertProfileGroupsClean(groups: CompanyProfileGroup[]): void {
    groups.forEach((group, groupIndex) => {
      this.assertNoDirectContactInfo({ [`profileGroups.${groupIndex}.title`]: group.title });
      group.fields.forEach((field, fieldIndex) => {
        this.assertNoDirectContactInfo({
          [`profileGroups.${groupIndex}.fields.${fieldIndex}.label`]: field.label,
          [`profileGroups.${groupIndex}.fields.${fieldIndex}.value`]: field.value,
        });
      });
    });
  }

  private async loadProfileAttachments(ids: string[]): Promise<Map<string, ProfileAttachment>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const files = await this.prisma.fileObject.findMany({
      where: {
        id: { in: unique },
        status: 'READY',
        scanStatus: { notIn: ['INFECTED', 'ERROR'] },
      },
      select: { id: true, s3Key: true, declaredMime: true, detectedMime: true, isPublic: true },
    });
    return new Map(
      files.map((file) => [
        file.id,
        {
          id: file.id,
          s3Key: file.s3Key,
          mime: file.detectedMime ?? file.declaredMime,
          isPublic: file.isPublic,
        },
      ]),
    );
  }

  private computeStoreDiff(store: {
    name: string;
    tagline: string | null;
    description: string | null;
    logoFileId: string | null;
    bannerFileId: string | null;
    province: string | null;
    country: string;
    establishedYear: number | null;
    factoryScale: string | null;
    moqSummary: string | null;
    leadTimeSummary: string | null;
    industrySummary: string | null;
    certificatesSummary: string | null;
    capabilities?: Prisma.JsonValue | null;
    profileGroups?: Prisma.JsonValue | null;
    videoUrl?: string | null;
    tour360Url?: string | null;
    draftData: Prisma.JsonValue | null;
  }) {
    if (!store.draftData || typeof store.draftData !== 'object' || Array.isArray(store.draftData)) {
      return [];
    }
    const draft = store.draftData as StoreDraftSnapshot;
    const live = this.extractLiveSnapshot(store);
    const fields = Object.keys(live) as Array<keyof StoreDraftSnapshot>;
    const changes: Array<{ field: string; liveValue: unknown; draftValue: unknown }> = [];
    // H2 — arrays/objects (capabilities, profileGroups) compare structurally.
    const same = (a: unknown, b: unknown) =>
      typeof a === 'object' || typeof b === 'object'
        ? JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
        : a === b;
    for (const field of fields) {
      const draftValue =
        field === 'profileGroups'
          ? draft.profileGroups !== undefined
            ? normalizeCompanyProfileGroups(draft.profileGroups)
            : undefined
          : draft[field];
      if (draftValue !== undefined && !same(draftValue, live[field])) {
        changes.push({
          field,
          liveValue: live[field] ?? null,
          draftValue: draftValue ?? null,
        });
      }
    }
    return changes;
  }

  private isStoreSponsoredActive(
    store: {
      isSponsored: boolean;
      sponsoredStartsAt: Date | null;
      sponsoredEndsAt: Date | null;
    },
    now = new Date(),
  ): boolean {
    if (!store.isSponsored) return false;
    if (store.sponsoredStartsAt && store.sponsoredStartsAt.getTime() > now.getTime()) return false;
    if (store.sponsoredEndsAt && store.sponsoredEndsAt.getTime() < now.getTime()) return false;
    return true;
  }

  private async bustPublicStoreCache(): Promise<void> {
    await Promise.all([
      this.redis.deleteByPattern(`${PUBLIC_STORE_CACHE_PREFIX}*`),
      this.publicCatalog.bustCache(),
    ]);
  }

  async indexStore(storeId: string): Promise<void> {
    await this.translations.capture({ storeId });
    const store = await this.prisma.supplierStore.findUnique({
      where: { id: storeId },
      select: {
        id: true,
        name: true,
        tagline: true,
        description: true,
        province: true,
        industrySummary: true,
        status: true,
        publishedAt: true,
        supplier: { select: { status: true, deletedAt: true } },
      },
    });
    if (!store) return;
    const isLive =
      store.status === 'APPROVED' &&
      store.publishedAt !== null &&
      store.supplier.status === 'ACTIVE' &&
      store.supplier.deletedAt === null;
    await this.search.upsert('store', store.id, {
      title: store.name,
      keywords: [
        store.tagline ?? '',
        store.industrySummary ?? '',
        store.province ?? '',
        (store.description ?? '').slice(0, 200),
      ],
      status: isLive ? 'published' : 'unpublished',
    });
  }

  private async notifyAdmins(event: string, data: Record<string, unknown>) {
    const roles = await this.prisma.userRole.findMany({
      where: { role: { in: ['admin', 'admin_ops', 'admin_finance', 'admin_super'] } },
      select: { userId: true },
    });
    for (const userId of new Set(roles.map((row) => row.userId))) {
      await this.notifications.emit(event, userId, data).catch(() => undefined);
    }
  }

  // Ownership guard (DoD): a supplier can only touch rows joined to its own id.
  private async findOwn(userId: string, productId: string): Promise<OwnSupplierProduct> {
    const supplierId = await this.resolveSupplierId(userId);
    const row = await this.prisma.supplierProduct.findFirst({
      where: { productId, supplierId, product: { deletedAt: null } },
      include: OWN_PRODUCT_INCLUDE,
    });
    if (!row) throw new NotFoundException('Sản phẩm không tồn tại.');
    return row;
  }

  private async assertCategory(categoryId: string) {
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true },
    });
    if (!category) throw new NotFoundException('Danh mục không tồn tại.');
  }

  // Search index: drafts/unapproved listings are indexed as unpublished.
  private async indexProduct(productId: string) {
    await this.translations.capture({ productId });
    const product = await this.prisma.product.findFirst({
      where: { id: productId },
      select: {
        name: true,
        spec: true,
        status: true,
        deletedAt: true,
        category: { select: { name: true } },
      },
    });
    if (!product || product.deletedAt) return;
    await this.search.upsert('product', productId, {
      title: product.name,
      keywords: [product.category?.name ?? '', product.spec ?? ''],
      status: product.status === 'PUBLISHED' ? 'published' : 'unpublished',
    });
  }

  private mapOwn(row: {
    supplierSku: string | null;
    costPrice: unknown;
    currency: string;
    approvedAt: Date | null;
    storeVisible: boolean;
    product: {
      id: string;
      sku: string;
      name: string;
      spec: string | null;
      moq: number;
      leadTimeDays: number | null;
      status: ProductStatus | string;
      publishedAt: Date | null;
      category: { id: string; name: string; slug: string } | null;
      specs: Array<{ key: string; value: string; sortIndex: number }>;
      images: Array<{
        id: string;
        fileObjectId: string | null;
        alt: string | null;
        sortIndex: number;
        fileObject?: { s3Key: string } | null;
      }>;
    };
  }) {
    return {
      id: row.product.id,
      sku: row.product.sku,
      name: row.product.name,
      spec: row.product.spec,
      moq: row.product.moq,
      leadTimeDays: row.product.leadTimeDays,
      status: row.product.status,
      visible: row.product.status === 'PUBLISHED',
      storeVisible: row.storeVisible,
      approved: row.approvedAt !== null,
      approvedAt: row.approvedAt,
      publishedAt: row.product.publishedAt,
      category: row.product.category
        ? {
            id: row.product.category.id,
            name: row.product.category.name,
            slug: row.product.category.slug,
          }
        : null,
      specs: row.product.specs,
      images: row.product.images.map((img) => ({
        id: img.id,
        fileObjectId: img.fileObjectId,
        s3Key: img.fileObject?.s3Key ?? null,
        alt: img.alt,
        sortIndex: img.sortIndex,
      })),
      // Supplier-only cost data (never exposed by the public catalog).
      supplierSku: row.supplierSku,
      costPrice: row.costPrice,
      currency: row.currency,
    };
  }
}
