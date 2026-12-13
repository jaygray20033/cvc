import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).optional();

export const sendContractSchema = z.object({
  // Existing private FileObject produced by P5.4. Preferred in production.
  documentFileId: z.string().min(1).optional(),
  // UAT/manual bridge while P5.4 renders on the server. Must be a real PDF.
  pdfBase64: z.string().min(1).optional(),
  documentFileName: z.string().trim().max(191).optional(),
  autoStart: z.boolean().optional().default(false),
});
export type SendContractInput = z.infer<typeof sendContractSchema>;

export const startSigningSchema = z.object({
  autoStart: z.boolean().optional(),
});
export type StartSigningInput = z.infer<typeof startSigningSchema>;

export const signedFileSchema = z.object({
  fileId: z.string().min(1),
  note: optionalText(500),
});
export type SignedFileInput = z.infer<typeof signedFileSchema>;

export const confirmPartySchema = z.object({
  note: optionalText(500),
});
export type ConfirmPartyInput = z.infer<typeof confirmPartySchema>;

export const rejectContractSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
export type RejectContractInput = z.infer<typeof rejectContractSchema>;

export const cancelContractSchema = z.object({
  reason: optionalText(500),
});
export type CancelContractInput = z.infer<typeof cancelContractSchema>;

// External parties (foreign suppliers) cannot be read from a user profile.
// The admin fills the exact fields vContract needs once; they are reused.
export const updatePartySchema = z.object({
  displayName: z.string().trim().min(2).max(191).optional(),
  partyType: z.enum(['organization', 'individual']).optional(),
  documentNumber: z
    .string()
    .trim()
    .max(20)
    .regex(/^\S+$/, 'Số giấy tờ/MST không được có khoảng trắng.')
    .optional(),
  contactAddress: optionalText(255),
  contactPhone: optionalText(20),
  contactEmail: z.string().email().max(191).optional(),
  identityIssuedAt: z.coerce.date().optional(),
  identityIssuedPlace: optionalText(191),
  taxCode: z
    .string()
    .trim()
    .max(14)
    .regex(/^\S+$/, 'Mã số thuế không được có khoảng trắng.')
    .optional(),
  signOrder: z.number().int().min(1).max(100).optional(),
  signFree: z.boolean().optional(),
  signerUsername: optionalText(64),
  cvcSigns: z.boolean().optional(),
});
export type UpdatePartyInput = z.infer<typeof updatePartySchema>;

export const listContractsQuerySchema = z.object({
  status: z
    .enum([
      'DRAFT',
      'PENDING_SIGNATURE',
      'PARTIALLY_SIGNED',
      'SIGNED',
      'REJECTED',
      'DECLINED',
      'EXPIRED',
      'CANCELLED',
    ])
    .optional(),
  ownerType: z.string().trim().max(32).optional(),
  ownerId: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListContractsQueryInput = z.infer<typeof listContractsQuerySchema>;

export const listProviderEventsQuerySchema = z.object({
  processStatus: z.enum(['RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED']).optional(),
  contractCode: z.string().trim().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListProviderEventsQueryInput = z.infer<typeof listProviderEventsQuerySchema>;

export const retryProviderEventSchema = z.object({
  eventId: z.string().min(1),
});
export type RetryProviderEventInput = z.infer<typeof retryProviderEventSchema>;

export const catalogQuerySchema = z.object({
  cityCode: z.string().trim().max(20).optional(),
  districtCode: z.string().trim().max(20).optional(),
});
export type CatalogQueryInput = z.infer<typeof catalogQuerySchema>;

export const signLinkQuerySchema = z.object({
  partyId: z.string().trim().min(1).optional(),
});
export type SignLinkQueryInput = z.infer<typeof signLinkQuerySchema>;

// P5.4 — template admin. A new row is a new version; content and the fixed
// signature layout are immutable once a contract has used the template.
const signatureSlotSchema = z.object({
  role: z.string().trim().min(1).max(32),
  // 1-based page inside the signature block (the block starts on a fresh page).
  page: z.number().int().min(1).max(50),
  x: z.number().min(0).max(1000),
  y: z.number().min(0).max(1000),
  width: z.number().positive().max(1000),
  height: z.number().positive().max(1000),
  label: z.string().trim().max(120).optional(),
});

export const listContractTemplatesQuerySchema = z.object({
  type: z.enum(['SOURCING', 'PARTICIPATION', 'RETAIL']).optional(),
});
export type ListContractTemplatesQueryInput = z.infer<typeof listContractTemplatesQuerySchema>;

export const createContractTemplateSchema = z.object({
  type: z.enum(['SOURCING', 'PARTICIPATION', 'RETAIL']),
  version: z.number().int().min(1).max(1_000_000).optional(),
  title: z.string().trim().min(2).max(200),
  locale: z.enum(['vi', 'vi-en']).optional().default('vi'),
  content: z.string().trim().min(20),
  bilingualContent: z.string().trim().min(20).optional(),
  signatureLayout: z.array(signatureSlotSchema).max(20).optional(),
  isActive: z.boolean().optional().default(false),
});
export type CreateContractTemplateInput = z.infer<typeof createContractTemplateSchema>;

export const approveContractTemplateSchema = z.object({
  note: optionalText(500),
});
export type ApproveContractTemplateInput = z.infer<typeof approveContractTemplateSchema>;

export const activateContractTemplateSchema = z.object({
  active: z.boolean(),
});
export type ActivateContractTemplateInput = z.infer<typeof activateContractTemplateSchema>;

export const renderContractSchema = z.object({
  reviewVersion: z.number().int().positive().optional(),
  // Optional override for UAT/typo fixes; the rendered content is persisted in
  // ContractVersion either way.
  content: z.string().trim().min(20).optional(),
  bilingual: z.boolean().optional(),
  locale: z.enum(['vi', 'vi-en']).optional(),
});
export type RenderContractInput = z.infer<typeof renderContractSchema>;

// P5.4 — creates the contract row from the owner (order/participation/retail)
// so the document is filled from real data, never from hand-typed variables.
export const createContractFromOwnerSchema = z.object({
  ownerType: z.enum(['sourcing_order', 'participation', 'retail_registration']),
  ownerId: z.string().trim().min(1).max(64),
  templateId: z.string().trim().min(1).optional(),
  autoRender: z.boolean().optional().default(true),
  bilingual: z.boolean().optional(),
  locale: z.enum(['vi', 'vi-en']).optional(),
});
export type CreateContractFromOwnerInput = z.infer<typeof createContractFromOwnerSchema>;
