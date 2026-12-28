import { z } from "zod";

const postgresUrlSchema = z.string().trim().min(1).refine((value) => {
  try {
    const uri = new URL(value);
    return (uri.protocol === "postgres:" || uri.protocol === "postgresql:") && uri.hostname.length > 0;
  } catch {
    return false;
  }
}, "must be a valid PostgreSQL URL");
const webOriginSchema = z.string().trim().url().refine((value) => {
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === "http:" || url.protocol === "https:");
  } catch {
    return false;
  }
}, "must be an HTTP or HTTPS origin without a path");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.string().regex(/^\d+$/, "must be a whole number").default("4000")
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535)),
  DATABASE_URL: postgresUrlSchema,
  MEDIA_STORAGE_PROVIDER: z.enum(["unconfigured", "cloudinary"]).default("unconfigured"),
  CLOUDINARY_CLOUD_NAME: z.string().trim().min(1).max(255).optional(),
  CLOUDINARY_API_KEY: z.string().trim().min(1).max(255).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).max(512).optional(),
  CLOUDINARY_PRIVATE_DELIVERY_VERIFIED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  PAYMENTS_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  RAZORPAY_MODE: z.enum(["test", "live"]).default("test"),
  RAZORPAY_KEY_ID: z.string().trim().min(1).max(255).optional(),
  RAZORPAY_KEY_SECRET: z.string().min(1).max(512).optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(1).max(512).optional(),
  RESEND_API_KEY: z.string().trim().min(1).max(512).optional(),
  RESEND_FROM_EMAIL: z.string().trim().email().max(254).optional(),
  PLATFORM_FEE_BPS: z.string().regex(/^\d+$/, "must be a whole number").default("0").transform(Number).pipe(z.number().int().min(0).max(2500)),
  WEB_ORIGIN: webOriginSchema.default("http://localhost:5173"),
  SESSION_IDLE_TIMEOUT_SECONDS: z.string().regex(/^\d+$/).default("1800").transform(Number).pipe(z.number().int().min(60).max(2592000)),
  SESSION_ABSOLUTE_TIMEOUT_SECONDS: z.string().regex(/^\d+$/).default("1209600").transform(Number).pipe(z.number().int().min(300).max(7776000)),
  PLATFORM_ADMIN_MFA_MAX_AGE_SECONDS: z.string().regex(/^\d+$/).default("43200").transform(Number).pipe(z.number().int().min(60).max(604800)),
  PLATFORM_ADMIN_SENSITIVE_MFA_MAX_AGE_SECONDS: z.string().regex(/^\d+$/).default("300").transform(Number).pipe(z.number().int().min(30).max(3600)),
  MFA_ENCRYPTION_KEY: z.string().regex(/^[A-Za-z0-9_-]{43,44}$/, "must be a base64url-encoded 32-byte key").refine((value) => {
    try { return Buffer.from(value, "base64url").length === 32; } catch { return false; }
  }, "must encode exactly 32 bytes"),
}).superRefine((config, context) => {
  if (config.NODE_ENV === "production" && !config.WEB_ORIGIN.startsWith("https://")) {
    context.addIssue({
      code: "custom",
      path: ["WEB_ORIGIN"],
      message: "must use HTTPS in production",
    });
  }
  if (config.SESSION_IDLE_TIMEOUT_SECONDS > config.SESSION_ABSOLUTE_TIMEOUT_SECONDS) {
    context.addIssue({ code: "custom", path: ["SESSION_IDLE_TIMEOUT_SECONDS"], message: "must not exceed absolute session timeout" });
  }
  if (config.PLATFORM_ADMIN_SENSITIVE_MFA_MAX_AGE_SECONDS > config.PLATFORM_ADMIN_MFA_MAX_AGE_SECONDS) {
    context.addIssue({ code: "custom", path: ["PLATFORM_ADMIN_SENSITIVE_MFA_MAX_AGE_SECONDS"], message: "must not exceed platform admin MFA max age" });
  }
  if (config.MEDIA_STORAGE_PROVIDER === "cloudinary") {
    for (const name of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const) {
      if (!config[name]) context.addIssue({ code: "custom", path: [name], message: "is required when Cloudinary storage is enabled" });
    }
  }
  if (config.RAZORPAY_MODE === "live") context.addIssue({ code: "custom", path: ["RAZORPAY_MODE"], message: "live payment processing is not enabled in this release" });
  if (config.PAYMENTS_ENABLED && (!config.RAZORPAY_KEY_ID?.startsWith("rzp_test_") || !config.RAZORPAY_KEY_SECRET || !config.RAZORPAY_WEBHOOK_SECRET)) context.addIssue({ code: "custom", path: ["PAYMENTS_ENABLED"], message: "requires Razorpay test credentials and webhook secret" });
});

export type AppConfig = Readonly<{
  nodeEnv: "development" | "test" | "production";
  apiPort: number;
  databaseUrl: string;
  mediaStorageProvider: "unconfigured" | "cloudinary";
  cloudinaryCloudName?: string;
  cloudinaryApiKey?: string;
  cloudinaryApiSecret?: string;
  cloudinaryPrivateDeliveryVerified: boolean;
  paymentsEnabled: boolean;
  razorpayMode: "test";
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  resendApiKey?: string;
  resendFromEmail?: string;
  platformFeeBps: number;
  webOrigin: string;
  sessionIdleTimeoutSeconds: number;
  sessionAbsoluteTimeoutSeconds: number;
  platformAdminMfaMaxAgeSeconds: number;
  platformAdminSensitiveMfaMaxAgeSeconds: number;
  mfaEncryptionKey: Buffer;
}>;

export class ConfigurationError extends Error {
  constructor(fields: readonly string[]) {
    super(`Invalid API configuration: ${fields.join(", ")}`);
    this.name = "ConfigurationError";
  }
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".") || "environment"))];
    throw new ConfigurationError(fields);
  }

  return Object.freeze({
    nodeEnv: result.data.NODE_ENV,
    apiPort: result.data.API_PORT,
    databaseUrl: result.data.DATABASE_URL,
    mediaStorageProvider: result.data.MEDIA_STORAGE_PROVIDER,
    cloudinaryPrivateDeliveryVerified: result.data.CLOUDINARY_PRIVATE_DELIVERY_VERIFIED,
    paymentsEnabled: result.data.PAYMENTS_ENABLED,
    razorpayMode: "test",
    platformFeeBps: result.data.PLATFORM_FEE_BPS,
    ...(result.data.PAYMENTS_ENABLED ? { razorpayKeyId: result.data.RAZORPAY_KEY_ID, razorpayKeySecret: result.data.RAZORPAY_KEY_SECRET, razorpayWebhookSecret: result.data.RAZORPAY_WEBHOOK_SECRET } : {}),
    ...(result.data.RESEND_API_KEY ? { resendApiKey: result.data.RESEND_API_KEY, resendFromEmail: result.data.RESEND_FROM_EMAIL ?? "LearnSphere <onboarding@resend.dev>" } : {}),
    ...(result.data.MEDIA_STORAGE_PROVIDER === "cloudinary" ? { cloudinaryCloudName: result.data.CLOUDINARY_CLOUD_NAME, cloudinaryApiKey: result.data.CLOUDINARY_API_KEY, cloudinaryApiSecret: result.data.CLOUDINARY_API_SECRET } : {}),
    webOrigin: result.data.WEB_ORIGIN,
    sessionIdleTimeoutSeconds: result.data.SESSION_IDLE_TIMEOUT_SECONDS,
    sessionAbsoluteTimeoutSeconds: result.data.SESSION_ABSOLUTE_TIMEOUT_SECONDS,
    platformAdminMfaMaxAgeSeconds: result.data.PLATFORM_ADMIN_MFA_MAX_AGE_SECONDS,
    platformAdminSensitiveMfaMaxAgeSeconds: result.data.PLATFORM_ADMIN_SENSITIVE_MFA_MAX_AGE_SECONDS,
    mfaEncryptionKey: Buffer.from(result.data.MFA_ENCRYPTION_KEY, "base64url"),
  });
}

export function allowedWebOrigins(config: Pick<AppConfig, "nodeEnv" | "webOrigin">): ReadonlySet<string> {
  const origins = new Set([config.webOrigin]);
  if (config.nodeEnv !== "production") {
    origins.add("http://localhost:5173");
    origins.add("http://127.0.0.1:5173");
  }
  return origins;
}
