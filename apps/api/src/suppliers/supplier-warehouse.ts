import type { Prisma } from '@prisma/client';

// Acquire the parent lock before inserting account FKs, including concurrent invitations.
export async function lockSupplier(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ${id} FOR UPDATE`;
}

export async function ensureSupplierWarehouse(tx: Prisma.TransactionClient, supplierId: string) {
  const company = await tx.supplier.findFirst({
    where: {
      id: supplierId,
      deletedAt: null,
      status: 'ACTIVE',
      warehouseSupplier: null,
      accounts: {
        some: {
          status: 'ACTIVE',
          user: {
            status: 'ACTIVE',
            emailVerifiedAt: { not: null },
            userRoles: { some: { role: 'supplier' } },
          },
        },
      },
    },
    select: {
      name: true,
      country: true,
      businessRegNo: true,
      taxId: true,
      province: true,
      contactName: true,
      contactPhone: true,
      contactWechat: true,
    },
  });
  if (!company) return null;
  const codes = [
    ...new Set(
      [company.businessRegNo, company.taxId]
        .map((value) => value?.trim().toUpperCase())
        .filter((value): value is string => !!value),
    ),
  ];
  const name = company.name.trim();
  if (!name || codes.length > 1) return null;
  const code = company.country === 'CN' ? codes[0] : undefined;
  if (code) {
    const existing = await tx.warehouseSupplier.findUnique({
      where: { unifiedSocialCreditCode: code },
      select: { id: true },
    });
    if (existing) {
      const candidate = await linkCandidate(tx, existing.id);
      if (candidate?.companyId !== supplierId || candidate.creditCode !== code) return null;
      const result = await tx.warehouseSupplier.updateMany({
        where: {
          id: existing.id,
          supplierId: candidate.previousId,
          unifiedSocialCreditCode: code,
          identityReviewRequired: false,
          legalVerificationStatus: { not: 'FLAGGED' },
        },
        data: { supplierId },
      });
      return result.count === 1
        ? { id: existing.id, action: 'linked', previousId: candidate.previousId }
        : null;
    }
    const ambiguous = await tx.supplier.findFirst({
      where: {
        id: { not: supplierId },
        deletedAt: null,
        country: 'CN',
        OR: [{ businessRegNo: code }, { taxId: code }],
      },
      select: { id: true },
    });
    if (ambiguous) return null;
  }
  // A name alone is not proof. Keep a possible match available for manual review.
  const possible = await tx.warehouseSupplier.findFirst({
    where: { OR: [{ legalNameZh: name }, { displayNameVi: name }] },
    select: { id: true },
  });
  if (possible) return null;
  const row = await tx.warehouseSupplier.create({
    data: {
      supplierId,
      legalNameZh: name,
      unifiedSocialCreditCode: code,
      firstSourceChannel: 'INTERNAL_DB',
      legalVerificationStatus: 'PENDING',
      province: company.province,
      contactName: company.contactName,
      contactPhone: company.contactPhone,
      contactWechat: company.contactWechat,
    },
    select: { id: true },
  });
  return { id: row.id, action: 'created', previousId: null };
}

// A Deal Room may have created an order-only supplier. Never replace an actual account.
export async function linkCandidate(db: Prisma.TransactionClient, id: string) {
  const row = await db.warehouseSupplier.findUnique({
    where: { id },
    select: {
      identityReviewRequired: true,
      legalVerificationStatus: true,
      unifiedSocialCreditCode: true,
      supplierId: true,
      supplier: { select: { _count: { select: { accounts: true } } } },
    },
  });
  const code = row?.unifiedSocialCreditCode?.trim().toUpperCase();
  if (
    !row ||
    !code ||
    row.identityReviewRequired ||
    row.legalVerificationStatus === 'FLAGGED' ||
    row.supplier?._count.accounts
  )
    return null;
  if (row.supplierId) {
    const guestOrder = await db.sourcingOptionProposal.findFirst({
      where: {
        warehouseSupplierId: id,
        status: 'SELECTED',
        request: { dealRoom: { order: { supplierId: row.supplierId } } },
      },
      select: { id: true },
    });
    if (!guestOrder) return null;
  }
  const companies = await db.supplier.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      country: 'CN',
      OR: [{ businessRegNo: code }, { taxId: code }],
      accounts: {
        some: {
          status: 'ACTIVE',
          user: {
            status: 'ACTIVE',
            emailVerifiedAt: { not: null },
            userRoles: { some: { role: 'supplier' } },
          },
        },
      },
    },
    select: {
      id: true,
      name: true,
      businessRegNo: true,
      taxId: true,
      warehouseSupplier: { select: { id: true } },
    },
    take: 2,
  });
  const company = companies[0];
  if (
    companies.length !== 1 ||
    !company ||
    company.warehouseSupplier ||
    ![company.businessRegNo, company.taxId].some((v) => v?.trim().toUpperCase() === code)
  )
    return null;
  return {
    previousId: row.supplierId,
    companyId: company.id,
    name: company.name,
    creditCode: code,
  };
}
