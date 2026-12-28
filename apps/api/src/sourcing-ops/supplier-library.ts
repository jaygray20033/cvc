import type { Prisma, PrismaClient } from '@prisma/client';

const active = {
  status: 'ACTIVE',
  deletedAt: null,
  accounts: { some: { status: 'ACTIVE' } },
} as const;
const published = { status: 'PUBLISHED', deletedAt: null } as const;
const visible = { listingStatus: 'APPROVED', storeVisible: true, product: published } as const;
const approved = { status: 'APPROVED', publishedAt: { not: null } } as const;
const clean = { status: 'READY', scanStatus: 'CLEAN', isPublic: true } as const;

export async function supplierKeywords(
  db: PrismaClient,
  text: string,
): Promise<Prisma.WarehouseSupplierWhereInput[]> {
  const contains = text.replace(/[\\%_]/g, '\\$&');
  const pattern = '%' + text.replace(/[!%_]/g, '!$&') + '%';
  const matches = await db.$queryRaw<
    { id: string }[]
  >`SELECT id FROM warehouse_product_specs WHERE JSON_SEARCH(canonicalSpecs,'one',${pattern},'!') IS NOT NULL`;
  return [
    { id: text },
    { legalNameZh: { contains } },
    { displayNameVi: { contains } },
    { city: { contains } },
    { province: { contains } },
    { industrialCluster: { contains } },
    { unifiedSocialCreditCode: { contains } },
    {
      quoteHistories: {
        some: {
          warehouseProduct: {
            OR: [
              { id: { in: matches.map((r) => r.id) } },
              { nameVi: { contains } },
              { nameZh: { contains } },
              { searchKeywords: { contains } },
            ],
          },
        },
      },
    },
    {
      supplier: {
        ...active,
        OR: [
          { name: { contains } },
          {
            supplierProducts: {
              some: {
                ...visible,
                OR: [
                  { supplierSku: { contains } },
                  {
                    product: {
                      OR: [
                        { sku: { contains } },
                        { name: { contains } },
                        { spec: { contains } },
                        { specs: { some: { value: { contains } } } },
                      ],
                    },
                  },
                ],
              },
            },
          },
        ],
      },
    },
  ];
}

export async function supplierLibrary(db: PrismaClient, id: string, page: number, limit: number) {
  const scope = { ...active, warehouseSupplier: { id } };
  const where = { ...visible, supplier: scope };
  const [store, products, total] = await db.$transaction([
    db.supplierStore.findFirst({
      where: { ...approved, supplier: scope },
      select: {
        certificatesSummary: true,
        videoUrl: true,
        logoFile: { select: { id: true, status: true, scanStatus: true, isPublic: true } },
        bannerFile: { select: { id: true, status: true, scanStatus: true, isPublic: true } },
        media: {
          where: { approvalStatus: 'APPROVED' },
          orderBy: { sortOrder: 'asc' },
          select: {
            type: true,
            videoUrl: true,
            fileObject: { select: { id: true, status: true, scanStatus: true, isPublic: true } },
          },
        },
      },
    }),
    db.supplierProduct.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: {
        supplierSku: true,
        product: {
          select: {
            sku: true,
            name: true,
            spec: true,
            certificationInfo: true,
            videoUrl: true,
            specs: { select: { key: true, value: true }, orderBy: { sortIndex: 'asc' } },
            images: {
              where: { fileObject: clean },
              select: { fileObjectId: true },
              orderBy: { sortIndex: 'asc' },
            },
          },
        },
      },
    }),
    db.supplierProduct.count({ where }),
  ]);
  const media = store
    ? [
        { type: 'LOGO', fileObject: store.logoFile, videoUrl: null },
        { type: 'BANNER', fileObject: store.bannerFile, videoUrl: null },
        ...store.media,
      ]
    : [];
  return {
    certificates: store?.certificatesSummary ?? null,
    videoUrl: store?.videoUrl ?? null,
    media: media
      .map(({ type, fileObject: file, videoUrl }) => ({
        type,
        videoUrl,
        fileId:
          file?.status === 'READY' && file.scanStatus === 'CLEAN' && file.isPublic ? file.id : null,
      }))
      .filter((m) => m.fileId || m.videoUrl),
    total,
    products: products.map(({ supplierSku, product: { images, ...rest } }) => ({
      ...rest,
      supplierSku,
      images: images.flatMap((img) => (img.fileObjectId ? [img.fileObjectId] : [])),
    })),
  };
}

// Recheck the supplier relationship on every request, including after unpublishing.
export async function supplierMediaAllowed(db: PrismaClient, id: string, fileId: string) {
  const supplier = { ...active, warehouseSupplier: { id } };
  const file = await db.fileObject.findUnique({
    where: { id: fileId },
    select: {
      status: true,
      scanStatus: true,
      isPublic: true,
      purpose: true,
      ownerId: true,
      ownerType: true,
    },
  });
  if (!file || file.status !== 'READY' || file.scanStatus !== 'CLEAN') return false;
  if (!file.isPublic)
    return (
      file.ownerType === 'user' &&
      !!file.ownerId &&
      (file.purpose === 'general' || file.purpose === 'cn_company') &&
      !!(await db.warehouseQuoteHistory.findFirst({
        where: {
          warehouseSupplierId: id,
          quotedByUserId: file.ownerId,
          OR: [
            { quoteAttachmentFileIds: { array_contains: [fileId] } },
            { companyFiles: { array_contains: [{ id: fileId }] } },
          ],
        },
        select: { id: true },
      }))
    );
  return !!(await db.supplier.findFirst({
    where: {
      ...supplier,
      OR: [
        {
          store: {
            ...approved,
            OR: [
              { logoFileId: fileId },
              { bannerFileId: fileId },
              { media: { some: { approvalStatus: 'APPROVED', fileObjectId: fileId } } },
            ],
          },
        },
        {
          supplierProducts: {
            some: {
              ...visible,
              product: { ...published, images: { some: { fileObjectId: fileId } } },
            },
          },
        },
      ],
    },
    select: { id: true },
  }));
}
