import { z } from 'zod';

import configuration from './configuration';

// Env schema. Boot fails fast and names the missing/invalid variables.
// Integration keys stay empty until a provider is wired (Backlog, D13 manual ops).
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    APP_URL: z.string().url().default('http://localhost:5173'),
    API_URL: z.string().url().default('http://localhost:3000'),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

    JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be >= 16 chars'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be >= 16 chars'),
    JWT_ACCESS_TTL: z.string().default('15m'),
    JWT_REFRESH_TTL: z.string().default('30d'),
    ENCRYPTION_KEY: z.string().min(16, 'ENCRYPTION_KEY must be >= 16 chars'),

    S3_ENDPOINT: z.string().min(1),
    S3_REGION: z.string().default('us-east-1'),
    S3_BUCKET_PUBLIC: z.string().min(1),
    S3_BUCKET_PRIVATE: z.string().min(1),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    // P5.23: Nginx public-media base path/URL for cvc-public responsive variants,
    // optional S3 server-side encryption header, and off-host backup encryption key.
    S3_PUBLIC_BASE_URL: z.string().trim().optional().default('/public-media'),
    S3_PRESIGN_ENDPOINT: z.string().trim().optional().default(''),
    S3_SSE_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .default('false')
      .transform((value) => value === 'true'),
    STORAGE_BACKUP_KEY: z.string().optional().default(''),

    // P5.19 / B2 — Transactional SMTP mail (`MAIL_*` primary; legacy `SMTP_*` /
    // `EMAIL_FROM` accepted as fallback during transition so existing deployments
    // keep booting without code changes). Port 465 uses implicit TLS (`secure: true`).
    MAIL_HOST: z.string().trim().optional().default(''),
    MAIL_PORT: z.preprocess(
      (v) => (v === '' || v === undefined || v === null ? undefined : v),
      z.coerce.number().int().positive().optional(),
    ),
    MAIL_USER: z.string().optional().default(''),
    MAIL_PASS: z.string().optional().default(''),
    MAIL_FROM: z.string().trim().optional().default(''),

    // Legacy aliases (fallback only when MAIL_* is omitted).
    SMTP_HOST: z.string().trim().optional().default(''),
    SMTP_PORT: z.preprocess(
      (v) => (v === '' || v === undefined || v === null ? undefined : v),
      z.coerce.number().int().positive().optional(),
    ),
    SMTP_USER: z.string().optional().default(''),
    SMTP_PASS: z.string().optional().default(''),
    EMAIL_FROM: z.string().trim().optional().default(''),

    // Password breach check (HIBP k-anonymity). Third-party HTTP call, so it is
    // disabled by default outside production (CLAUDE.md: no real 3rd-party calls
    // in dev/test).
    PASSWORD_BREACH_CHECK: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),

    // P5.17 / P5.18 / P5.20 / P5.21 / P5.22 (D13): SMS/ZNS are permanently removed;
    // eKYC, e-invoice, and shipping default to `manual`, and auto-translation defaults
    // to `off` (manual translation in Deal Room). Adapter interfaces remain for Backlog.
    EKYC_PROVIDER: z.enum(['manual']).default('manual'),
    INVOICE_PROVIDER: z.enum(['manual']).default('manual'),
    INVOICE_PROVIDER_KEY: z.string().optional().default(''),
    SHIPPING_PROVIDER: z.enum(['manual']).default('manual'),
    TRANSLATE_PROVIDER: z.enum(['off', 'stub']).default('off'),
    CATALOG_TRANSLATE_PROVIDER: z.enum(['off', 'stub', 'google', 'free']).default('off'),
    CATALOG_GEMINI_FREE_API_KEY: z.string().trim().default(''),
    CATALOG_GEMINI_UNBILLED_PROJECT: z.enum(['true', 'false']).default('false'),
    CATALOG_OPENROUTER_FREE_API_KEY: z.string().trim().default(''),
    CATALOG_TRANSLATE_DAILY_CHARS: z.coerce.number().int().min(0).max(100000000).default(100000),
    TRANSLATION_PROVIDER_KEY: z.string().optional().default(''),

    // P5.1/P5.3 — e-contract adapter. `manual` stays the default until the
    // vContract account is renewed, cpCode/IP are registered and UAT passes.
    CONTRACT_PROVIDER: z.enum(['manual', 'vcontract']).default('manual'),
    VCONTRACT_BASE_URL: z.string().optional().default(''),
    VCONTRACT_USERNAME: z.string().optional().default(''),
    VCONTRACT_PASSWORD: z.string().optional().default(''),
    VCONTRACT_CP_CODE: z.string().optional().default(''),
    // VCONTRACT = authenticated session, SCONTRACT = no-login signing.
    VCONTRACT_CP_ACCOUNT_CODE: z.enum(['', 'VCONTRACT', 'SCONTRACT']).default(''),
    VCONTRACT_CONTRACT_TYPE_SOURCING: z.string().optional().default(''),
    VCONTRACT_CONTRACT_TYPE_PARTICIPATION: z.string().optional().default(''),
    VCONTRACT_CONTRACT_TYPE_RETAIL: z.string().optional().default(''),
    VCONTRACT_CALLBACK_TOKEN: z.string().optional().default(''),
    // If the callback carries a timestamp, older events are rejected (replay).
    VCONTRACT_CALLBACK_MAX_SKEW_SECONDS: z.coerce.number().int().min(30).max(86_400).default(300),
    VCONTRACT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
    VCONTRACT_RETRY_ATTEMPTS: z.coerce.number().int().min(0).max(5).default(2),
    VCONTRACT_CIRCUIT_FAILURES: z.coerce.number().int().min(1).max(50).default(5),
    VCONTRACT_CIRCUIT_RESET_MS: z.coerce.number().int().min(1000).max(600_000).default(60_000),
    VCONTRACT_CREATOR_NAME: z.string().optional().default('CVC'),
    VCONTRACT_CREATOR_DOCUMENT: z.string().optional().default(''),
    VCONTRACT_CREATOR_EMAIL: z.string().optional().default(''),
    VCONTRACT_CREATOR_PHONE: z.string().optional().default(''),

    // KYC (P2.14). slaHours: review SLA shown to the user (moves to SystemSetting
    // in P2.22). cccdHashSalt: salt for the salted HMAC of the CCCD number, used
    // only for cross-account duplicate detection; rotate = re-hash stored rows.
    KYC_SLA_HOURS: z.coerce.number().int().positive().default(48),
    KYC_CCCD_HASH_SALT: z.string().min(16).default('dev-kyc-cccd-salt-change-me-32'),

    // ClamAV TCP daemon for the file service (P2.17). Empty host disables the
    // remote scan and falls back to local EICAR signature checking in dev.
    CLAMAV_HOST: z.string().optional().default(''),
    CLAMAV_PORT: z.coerce.number().int().positive().default(3310),

    // P4.21 — demo automation routes. Always false by default; production is
    // forced off in configuration() regardless of this flag.
    ENABLE_SIMULATION: z
      .enum(['true', 'false'])
      .optional()
      .default('false')
      .transform((value) => value === 'true'),
  })
  .superRefine((data, ctx) => {
    const host = data.MAIL_HOST || data.SMTP_HOST;
    if (!host) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MAIL_HOST'],
        message: 'MAIL_HOST is required (e.g. smtp.gmail.com in production or mailpit in dev)',
      });
    }
    const from = data.MAIL_FROM || data.EMAIL_FROM;
    if (!from) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MAIL_FROM'],
        message: 'MAIL_FROM is required (e.g. "CVC <no-reply@example.com>")',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

// Returns the structured config (app/database/...) consumed via ConfigService.get('app.port').
export function validateEnv(config: Record<string, unknown>) {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return configuration(parsed.data);
}
