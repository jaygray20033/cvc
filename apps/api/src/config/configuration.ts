import type { Env } from './env.validation';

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
    region: env.S3_REGION,
    bucketPublic: env.S3_BUCKET_PUBLIC,
    bucketPrivate: env.S3_BUCKET_PRIVATE,
    accessKey: env.S3_ACCESS_KEY,
    secretKey: env.S3_SECRET_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  },
  mail: {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.EMAIL_FROM,
  },
  password: {
    // Breach check (HIBP) defaults on in production only.
    breachCheck: env.PASSWORD_BREACH_CHECK ?? env.NODE_ENV === 'production',
  },
  kyc: {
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
