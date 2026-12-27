import { type Prisma } from '@prisma/client';
import { z } from 'zod';

import { proposalText } from './sourcing-data-access';

// Freeze only the fields used for comparison. No account, document or file identifiers.
export const comparisonSupplier = {
  legalNameZh: true,
  displayNameVi: true,
  legalNameEn: true,
  companyAddress: true,
  factoryScale: true,
  establishedYear: true,
  certificationsSummary: true,
  contactName: true,
  contactPhone: true,
  contactWechat: true,
} as const;
type Supplier = Prisma.WarehouseSupplierGetPayload<{ select: typeof comparisonSupplier }>;
const text = z.string().nullish();
const snapshot = z.object({
  legalNameZh: z.string(),
  displayNameVi: text,
  legalNameEn: text,
  companyAddress: text,
  factoryScale: text,
  establishedYear: z.number().nullish(),
  certificationsSummary: text,
  contactName: text,
  contactPhone: text,
  contactWechat: text,
});
const offer = z.object({
  title: z.string(),
  values: z.array(z.string()),
  requested: z.array(
    z.object({ key: z.string(), labelVi: z.string(), valueVi: z.string(), unit: text }),
  ),
});
const handoff = z.object({
  companySnapshot: snapshot.optional(),
  productNameVi: text,
  categoryVi: text,
});
export function vnComparison(
  fields: Prisma.JsonValue | undefined,
  product: Prisma.JsonValue,
  supplier: Supplier,
  secrets: (string | null | undefined)[],
) {
  const saved = handoff.safeParse(fields).data;
  // Earlier revisions stored individual submitted fields instead of a full profile.
  const legacy = snapshot.partial().safeParse(fields).data;
  const company = saved?.companySnapshot ?? { ...supplier, ...legacy };
  const data = offer.safeParse(product).data;
  const hidden = [
    ...secrets.filter((x) => x !== company.displayNameVi),
    company.legalNameZh,
    company.contactName,
    company.contactPhone,
    company.contactWechat,
    data?.title,
  ].filter((x) => x && x.trim().length >= 2);
  const clean = (value?: string | null) => proposalText(value, hidden);
  const display = company.displayNameVi || company.legalNameEn;
  const safeName = display && display !== company.legalNameZh ? clean(display) : null;
  const specs = (data?.requested ?? []).map((row, index) => ({
    key: row.key,
    label: row.labelVi,
    unit: row.unit,
    requested: row.valueVi,
    offered: data?.values[index] ?? null,
  }));
  return {
    company: {
      name: display,
      companyAddress: company.companyAddress,
      factoryScale: company.factoryScale,
      establishedYear: company.establishedYear,
      certificationsSummary: company.certificationsSummary,
    },
    productNameVi: saved?.productNameVi,
    categoryVi: saved?.categoryVi,
    specs,
    internal: {
      originalName: company.legalNameZh,
      originalProduct: data?.title,
      supplierContactName: company.contactName,
      supplierContactPhone: company.contactPhone,
      supplierContactWechat: company.contactWechat,
    },
    // Staff preview only. Never spread the internal object into a customer response.
    preview: {
      name: safeName,
      companyAddress: clean(company.companyAddress),
      factoryScale: clean(company.factoryScale),
      establishedYear: company.establishedYear,
      certificationsSummary: clean(company.certificationsSummary),
      productNameVi: clean(saved?.productNameVi),
      categoryVi: clean(saved?.categoryVi),
      specs: specs.map((row) => clean(row.offered)),
    },
  };
}
