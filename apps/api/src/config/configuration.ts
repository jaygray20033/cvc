import type { Env } from './env.validation';

// P5.19 / B2: ensure the sender display name is always branded as CVC even if
// an operator supplies a bare address or a legacy project display name.
export function normalizeCvcMailFrom(rawFrom: string): string {
  const trimmed = rawFrom.trim();
  const angleMatch = /^([^<]*)<([^>]+)>$/.exec(trimmed);
  if (angleMatch) {
    const rawName = angleMatch[1]
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim();
    const address = angleMatch[2].trim();
    if (/^cvc\b/i.test(rawName)) {
      return `${rawName} <${address}>`;
    }
    return `CVC <${address}>`;
  }
  return `CVC <${trimmed}>`;
}

// Structured config grouped by concern; read via ConfigService.get('app.port') etc.
export default (env: Env) => ({
  app: {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    appUrl: env.APP_URL,
    apiUrl: env.API_URL,
    isProduction: env.NODE_ENV === 'production',
    // P4.21: simulation is never available in production.
    enableSimulation: env.NODE_ENV !== 'production' && env.ENABLE_SIMULATION,
  },
  database: { url: env.DATABASE_URL },
  redis: { url: env.REDIS_URL },
  jwt: {
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.JWT_ACCESS_TTL,
    refreshTtl: env.JWT_REFRESH_TTL,
  },
  encryption: { key: env.ENCRYPTION_KEY },
  s3: {
    endpoint: env.S3_ENDPOINT,
    presignEndpoint: env.S3_PRESIGN_ENDPOINT || '',
    region: env.S3_REGION,
    bucketPublic: env.S3_BUCKET_PUBLIC,
    bucketPrivate: env.S3_BUCKET_PRIVATE,
    accessKey: env.S3_ACCESS_KEY,
    secretKey: env.S3_SECRET_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    publicBaseUrl: (env.S3_PUBLIC_BASE_URL || '/public-media').replace(/\/+$/, ''),
    sseEnabled: env.S3_SSE_ENABLED,
    backupKey: env.STORAGE_BACKUP_KEY || env.ENCRYPTION_KEY,
  },
  invoice: {
    provider: env.INVOICE_PROVIDER,
    providerKey: env.INVOICE_PROVIDER_KEY,
  },
  shipping: {
    provider: env.SHIPPING_PROVIDER,
  },
  catalogTranslate: {
    provider: env.CATALOG_TRANSLATE_PROVIDER,
    geminiKey: env.CATALOG_GEMINI_FREE_API_KEY,
    geminiUnbilled: env.CATALOG_GEMINI_UNBILLED_PROJECT === 'true',
    openrouterKey: env.CATALOG_OPENROUTER_FREE_API_KEY,
    dailyChars: env.CATALOG_TRANSLATE_DAILY_CHARS,
  },
  translate: {
    provider: env.TRANSLATE_PROVIDER,
    providerKey: env.TRANSLATION_PROVIDER_KEY,
  },
  mail: (() => {
    const host = env.MAIL_HOST || env.SMTP_HOST;
    const defaultPort = env.NODE_ENV === 'production' ? 465 : 1025;
    const port = env.MAIL_PORT ?? env.SMTP_PORT ?? defaultPort;
    const user = env.MAIL_USER || env.SMTP_USER;
    const pass = env.MAIL_PASS || env.SMTP_PASS;
    const from = normalizeCvcMailFrom(env.MAIL_FROM || env.EMAIL_FROM);
    return {
      host,
      port,
      secure: port === 465,
      user,
      pass,
      from,
    };
  })(),
  password: {
    // Breach check (HIBP) defaults on in production only.
    breachCheck: env.PASSWORD_BREACH_CHECK ?? env.NODE_ENV === 'production',
  },
  kyc: {
    provider: env.EKYC_PROVIDER,
    slaHours: env.KYC_SLA_HOURS,
    cccdHashSalt: env.KYC_CCCD_HASH_SALT,
  },
  clamav: { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT },
  contract: {
    // P5.3 — manual is the safe default; switch to vcontract only when the
    // account/IP/cpCode checklist in docs/integrations/vcontract.md is done.
    provider: env.CONTRACT_PROVIDER,
    vcontract: {
      baseUrl: env.VCONTRACT_BASE_URL.replace(/\/+$/, ''),
      username: env.VCONTRACT_USERNAME,
      password: env.VCONTRACT_PASSWORD,
      cpCode: env.VCONTRACT_CP_CODE,
      cpAccountCode: env.VCONTRACT_CP_ACCOUNT_CODE,
      contractTypes: {
        SOURCING: env.VCONTRACT_CONTRACT_TYPE_SOURCING,
        PARTICIPATION: env.VCONTRACT_CONTRACT_TYPE_PARTICIPATION,
        RETAIL: env.VCONTRACT_CONTRACT_TYPE_RETAIL,
      },
      callbackToken: env.VCONTRACT_CALLBACK_TOKEN,
      callbackMaxSkewSeconds: env.VCONTRACT_CALLBACK_MAX_SKEW_SECONDS,
      timeoutMs: env.VCONTRACT_TIMEOUT_MS,
      retryAttempts: env.VCONTRACT_RETRY_ATTEMPTS,
      circuitFailures: env.VCONTRACT_CIRCUIT_FAILURES,
      circuitResetMs: env.VCONTRACT_CIRCUIT_RESET_MS,
      creator: {
        name: env.VCONTRACT_CREATOR_NAME,
        documentNumber: env.VCONTRACT_CREATOR_DOCUMENT,
        email: env.VCONTRACT_CREATOR_EMAIL,
        phone: env.VCONTRACT_CREATOR_PHONE,
      },
    },
  },
});
