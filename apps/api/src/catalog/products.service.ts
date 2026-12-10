import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, ProductStatus } from '@prisma/client';

import type { AccessPayload } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { SearchService } from '../search/search.service';
import type {
  CreateCategoryInput,
  CreateProductInput,
  ProductImagesInput,
  PublishCaseInput,
  ReplaceSpecsInput,
  UpdateCategoryInput,
  UpdateProductInput,
  VisibilityInput,
} from './catalog.dto';
import { normalizeProductOptions, PublicCatalogService } from './public-catalog.service';

const MAX_IMAGES_PER_PRODUCT = 20;

// H1.4 — optional detail-page content; `undefined` leaves the column untouched
// on update, an empty string clears it.
function productDetailContentData(input: {
  description?: string;
  options?: Array<{ label: string; values: string[] }>;
  packagingInfo?: string;
  deliveryInfo?: string;
  certificationInfo?: string;
  videoUrl?: string;
}) {
  const text = (value: string | undefined) => (value === undefined ? undefined : value || null);
  return {
    description: text(input.description),
    packagingInfo: text(input.packagingInfo),
    deliveryInfo: text(input.deliveryInfo),
    certificationInfo: text(input.certificationInfo),
    videoUrl: text(input.videoUrl),
    options:
      input.options === undefined
        ? undefined
        : input.options.length
          ? (input.options as Prisma.InputJsonValue)
          : Prisma.DbNull,
  };
}

const ADMIN_PRODUCT_INCLUDE = Prisma.validator<Prisma.ProductInclude>()({
  category: true,
  specs: { orderBy: { sortIndex: 'asc' } },
  images: {
    orderBy: { sortIndex: 'asc' },
    include: { fileObject: { select: { s3Key: true } } },
  },
  supplierProducts: {
    take: 1,
    include: { supplier: { select: { id: true, name: true } } },
  },
});

// Admin product management (P4.1) + publishing completed sourcing cases
// (P4.3). Port of the demo vendor catalog / publishSourcingCase flows.
@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly search: SearchService,
    private readonly redis: RedisService,
    private readonly publicCatalog: PublicCatalogService,
  ) {}

  // ------------------------------------------------------------------ create

  async create(actor: AccessPayload, input: CreateProductInput) {
    await this.assertCategory(input.categoryId);
    const product = await this.prisma.product.create({
      data: {
        sku: input.sku,
        name: input.name,
        spec: input.spec,
        moq: input.moq,
        leadTimeDays: input.leadTimeDays,
        priceRef: input.priceRef,
        currency: input.currency ?? 'VND',
        categoryId: input.categoryId,
        ...productDetailContentData(input),
        specs: input.specs
          ? { create: input.specs.map((spec, index) => ({ ...spec, sortIndex: index })) }
          : undefined,
      },
      include: ADMIN_PRODUCT_INCLUDE,
    });
    await this.indexProduct(product.id);
    await this.publicCatalog.bustCache();
    this.logger.log({ productId: product.id, actor: actor.sub }, 'product created');
    return this.mapAdmin(product);
  }

  // -------------------------------------------------------------------- read

  async list(query: {
    status?: string;
    q?: string;
    category?: string;
    supplierPending?: boolean;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status as ProductStatus } : {}),
      ...(query.category ? { category: { slug: query.category } } : {}),
      ...(query.q
        ? {
            OR: [{ sku: { contains: query.q } }, { name: { contains: query.q } }],
          }
        : {}),
      ...(query.supplierPending ? { supplierProducts: { some: { approvedAt: null } } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: ADMIN_PRODUCT_INCLUDE,
      }),
    ]);
    return { items: rows.map((row) => this.mapAdmin(row)), page, limit, total };
  }

  async getById(id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: ADMIN_PRODUCT_INCLUDE,
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    return this.mapAdmin(product);
  }

  // --------------------------------------------------------------- categories (F51)

  async listCategories() {
    const rows = await this.prisma.category.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortIndex: 'asc' }, { name: 'asc' }],
      include: {
        _count: {
          select: { products: { where: { deletedAt: null } } },
        },
      },
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        sortIndex: row.sortIndex,
        productCount: row._count.products,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
    };
  }

  async createCategory(actor: AccessPayload, input: CreateCategoryInput) {
    const existing = await this.prisma.category.findFirst({
      where: { slug: input.slug, deletedAt: null },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Slug danh mục đã tồn tại.');
    }
    const created = await this.prisma.category.create({
      data: {
        name: input.name,
        slug: input.slug,
        sortIndex: input.sortIndex ?? 0,
      },
    });
    await this.publicCatalog.bustCache();
    this.logger.log({ categoryId: created.id, actor: actor.sub }, 'category created');
    return created;
  }

  async updateCategory(id: string, input: UpdateCategoryInput) {
    const category = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!category) throw new NotFoundException('Danh mục không tồn tại.');
    if (input.slug) {
      const conflict = await this.prisma.category.findFirst({
        where: { slug: input.slug, id: { not: id }, deletedAt: null },
        select: { id: true },
      });
      if (conflict) throw new ConflictException('Slug danh mục đã tồn tại.');
    }
    const updated = await this.prisma.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.slug !== undefined ? { slug: input.slug } : {}),
        ...(input.sortIndex !== undefined ? { sortIndex: input.sortIndex } : {}),
      },
    });
    await this.publicCatalog.bustCache();
    return updated;
  }

  async removeCategory(id: string) {
    const category = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!category) throw new NotFoundException('Danh mục không tồn tại.');
    await this.prisma.category.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    await this.publicCatalog.bustCache();
    return { id, deleted: true };
  }

  // ------------------------------------------------------------------ update

  async update(id: string, input: UpdateProductInput) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    if (input.categoryId) await this.assertCategory(input.categoryId);
    const updated = await this.prisma.product.update({
      where: { id },
      data: {
        name: input.name,
        spec: input.spec,
        moq: input.moq,
        leadTimeDays: input.leadTimeDays,
        priceRef: input.priceRef,
        currency: input.currency,
        categoryId: input.categoryId,
        ...productDetailContentData(input),
      },
      include: ADMIN_PRODUCT_INCLUDE,
    });
    await this.indexProduct(id);
    await this.publicCatalog.bustCache();
    return this.mapAdmin(updated);
  }

  // Soft delete: keep the row (orders/cases reference products) but hide it.
  async softDelete(id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    await this.prisma.product.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'ARCHIVED' },
    });
    await this.search.remove('product', id);
    await this.publicCatalog.bustCache();
    return { message: 'Đã xóa sản phẩm.' };
  }

  // Toggle visibility (demo `toggleProduct`): published products show up in
  // the public catalog, drafts/archived ones do not.
  async setVisibility(id: string, input: VisibilityInput) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, publishedAt: true },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    await this.prisma.product.update({
      where: { id },
      data: {
        status: input.visible ? 'PUBLISHED' : 'DRAFT',
        publishedAt: input.visible ? (product.publishedAt ?? new Date()) : product.publishedAt,
      },
    });
    // Admin publishing a supplier listing doubles as D12 approval (P4.4).
    if (input.visible) {
      await this.prisma.supplierProduct.updateMany({
        where: { productId: id, approvedAt: null },
        data: { approvedAt: new Date() },
      });
    }
    await this.indexProduct(id);
    await this.publicCatalog.bustCache();
    return { id, visible: input.visible };
  }

  // ------------------------------------------------------------------ images

  async addImages(id: string, input: ProductImagesInput) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, _count: { select: { images: true } } },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    const files = await this.validateFiles(input.fileObjectIds);
    if (product._count.images + files.length > MAX_IMAGES_PER_PRODUCT) {
      throw new BadRequestException(`Tối đa ${MAX_IMAGES_PER_PRODUCT} ảnh mỗi sản phẩm.`);
    }
    const base = product._count.images;
    const verifiedAt =
      input.licenseVerifiedAt ??
      (input.licenseType || input.sourceUrl || input.licenseHolder ? new Date() : null);
    await this.prisma.productImage.createMany({
      data: files.map((file, index) => ({
        productId: id,
        fileObjectId: file.id,
        sortIndex: base + index,
        sourceUrl: input.sourceUrl ?? null,
        licenseType: input.licenseType ?? null,
        licenseHolder: input.licenseHolder ?? null,
        licenseVerifiedAt: verifiedAt,
      })),
    });
    await this.indexProduct(id);
    await this.publicCatalog.bustCache();
    return { added: files.length };
  }

  async removeImage(productId: string, imageId: string) {
    const image = await this.prisma.productImage.findFirst({
      where: { id: imageId, productId },
      select: { id: true },
    });
    if (!image) throw new NotFoundException('Ảnh không tồn tại.');
    await this.prisma.productImage.delete({ where: { id: imageId } });
    await this.publicCatalog.bustCache();
    return { message: 'Đã xóa ảnh.' };
  }

  // ------------------------------------------------------------------- specs

  // Specs are replaced wholesale (key-value pairs, demo `spec` editor).
  async replaceSpecs(id: string, input: ReplaceSpecsInput) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Sản phẩm không tồn tại.');
    await this.prisma.$transaction([
      this.prisma.productSpec.deleteMany({ where: { productId: id } }),
      this.prisma.productSpec.createMany({
        data: input.specs.map((spec, index) => ({ ...spec, productId: id, sortIndex: index })),
      }),
    ]);
    await this.indexProduct(id);
    await this.publicCatalog.bustCache();
    return { replaced: input.specs.length };
  }

  // ------------------------------------------------------------ sourcing case

  // Publish a completed sourcing order as a public catalog case (P4.3, port
  // of demo `publishSourcingCase`): the case product is a sanitized copy of
  // the source product — no buyer, supplier or price anywhere.
  async publishSourcingCase(orderId: string, input: PublishCaseInput, actor: AccessPayload) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new NotFoundException('Đơn hàng không tồn tại.');
    if (order.status !== 'COMPLETED') {
      throw new UnprocessableEntityException('Chỉ publish được đơn đã hoàn tất (COMPLETED).');
    }

    // Idempotent publish.
    const existing = await this.prisma.sourcingCase.findUnique({
      where: { orderId },
      include: {
        caseProduct: {
          include: { category: true, specs: true, images: { include: { fileObject: true } } },
        },
      },
    });
    if (existing) return this.publicCatalog.mapCaseProduct(existing.caseProduct);

    const source = await this.prisma.product.findFirst({
      where: { id: input.productId, deletedAt: null },
      include: { images: true, specs: true },
    });
    if (!source) throw new NotFoundException('Sản phẩm gốc không tồn tại.');

    // Copy sku suffix from the order number (demo: CVC-CASE-<order tail>).
    const caseProduct = await this.prisma.$transaction(async (tx) => {
      const copy = await tx.product.create({
        data: {
          sku: `CVC-CASE-${orderId.slice(-8)}`,
          name: input.name,
          spec: input.spec ?? source.spec,
          moq: source.moq,
          leadTimeDays: source.leadTimeDays,
          // No priceRef / supplier: public case items are price-less.
          categoryId: source.categoryId,
          status: 'PUBLISHED',
          publishedAt: new Date(),
          images: {
            create: source.images
              .filter((image) => image.fileObjectId)
              .map((image) => ({
                fileObjectId: image.fileObjectId,
                alt: image.alt,
                sortIndex: image.sortIndex,
                sourceUrl: image.sourceUrl,
                licenseType: image.licenseType,
                licenseHolder: image.licenseHolder,
                licenseVerifiedAt: image.licenseVerifiedAt,
              })),
          },
          specs: {
            create: source.specs.map((spec) => ({
              key: spec.key,
              value: spec.value,
              sortIndex: spec.sortIndex,
            })),
          },
        },
        include: { images: true },
      });
      await tx.sourcingCase.create({
        data: {
          orderId,
          sourceProductId: source.id,
          caseProductId: copy.id,
          publishedById: actor.sub,
        },
      });
      return copy;
    });
    await this.indexProduct(caseProduct.id);
    await this.publicCatalog.bustCache();
    this.logger.log({ orderId, caseProductId: caseProduct.id }, 'sourcing case published');
    return { id: caseProduct.id, sku: caseProduct.sku, publishedAt: caseProduct.publishedAt };
  }

  // ----------------------------------------------------------------- helpers

  private async assertCategory(categoryId: string) {
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!category) throw new NotFoundException('Danh mục không tồn tại.');
    return category;
  }

  // Images must reference confirmed file objects (READY, scan not failed).
  private async validateFiles(fileObjectIds: string[]) {
    const files = await this.prisma.fileObject.findMany({
      where: { id: { in: fileObjectIds } },
      select: { id: true, status: true, scanStatus: true },
    });
    if (files.length !== fileObjectIds.length) {
      throw new BadRequestException('Một số file không tồn tại.');
    }
    for (const file of files) {
      if (file.status !== 'READY') {
        throw new BadRequestException('Ảnh chưa hoàn tất upload (chưa READY).');
      }
      if (file.scanStatus === 'INFECTED' || file.scanStatus === 'ERROR') {
        throw new BadRequestException('Ảnh không qua được quét virus.');
      }
    }
    return files;
  }

  // Search index for a product: title + category name + spec text. Drafts are
  // indexed as 'unpublished' so public search skips them.
  private async indexProduct(id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id },
      select: {
        name: true,
        spec: true,
        status: true,
        category: { select: { name: true } },
      },
    });
    if (!product) return;
    await this.search.upsert('product', id, {
      title: product.name,
      keywords: [product.category?.name ?? '', product.spec ?? ''],
      status: product.status === 'PUBLISHED' ? 'published' : 'unpublished',
    });
  }

  private mapAdmin(product: {
    id: string;
    sku: string;
    name: string;
    spec: string | null;
    moq: number;
    leadTimeDays: number | null;
    priceRef: unknown;
    currency: string;
    status: string;
    publishedAt: Date | null;
    deletedAt: Date | null;
    description?: string | null;
    options?: unknown;
    packagingInfo?: string | null;
    deliveryInfo?: string | null;
    certificationInfo?: string | null;
    videoUrl?: string | null;
    category: { id: string; name: string; slug: string } | null;
    specs: Array<{ key: string; value: string; sortIndex: number }>;
    images: Array<{
      id: string;
      fileObjectId: string | null;
      alt: string | null;
      sourceUrl?: string | null;
      licenseType?: string | null;
      licenseHolder?: string | null;
      licenseVerifiedAt?: Date | null;
      sortIndex: number;
      fileObject?: { s3Key: string } | null;
    }>;
    supplierProducts?: Array<{
      supplierId: string;
      supplierSku: string | null;
      costPrice: unknown;
      currency: string;
      approvedAt: Date | null;
      storeVisible: boolean;
      supplier: { id: string; name: string };
    }>;
  }) {
    const sup = product.supplierProducts?.[0] ?? null;
    return {
      id: product.id,
      sku: product.sku,
      name: product.name,
      spec: product.spec,
      moq: product.moq,
      leadTimeDays: product.leadTimeDays,
      priceRef: product.priceRef,
      currency: product.currency,
      status: product.status,
      publishedAt: product.publishedAt,
      deletedAt: product.deletedAt,
      description: product.description ?? null,
      options: normalizeProductOptions(product.options),
      packagingInfo: product.packagingInfo ?? null,
      deliveryInfo: product.deliveryInfo ?? null,
      certificationInfo: product.certificationInfo ?? null,
      videoUrl: product.videoUrl ?? null,
      category: product.category
        ? { id: product.category.id, name: product.category.name, slug: product.category.slug }
        : null,
      specs: product.specs,
      images: product.images.map((img) => ({
        id: img.id,
        fileObjectId: img.fileObjectId,
        s3Key: img.fileObject?.s3Key ?? null,
        alt: img.alt,
        sourceUrl: img.sourceUrl ?? null,
        licenseType: img.licenseType ?? null,
        licenseHolder: img.licenseHolder ?? null,
        licenseVerifiedAt: img.licenseVerifiedAt ?? null,
        sortIndex: img.sortIndex,
      })),
      supplierSubmission: sup
        ? {
            supplierId: sup.supplierId,
            supplierName: sup.supplier.name,
            supplierSku: sup.supplierSku,
            costPrice: sup.costPrice,
            currency: sup.currency,
            approved: sup.approvedAt !== null,
            approvedAt: sup.approvedAt,
            storeVisible: sup.storeVisible,
          }
        : null,
    };
  }
}
