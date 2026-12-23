import { z } from "zod";

const PLACEHOLDER_PATTERN =
  /(replace|change[-_ ]?me|placeholder|your[-_ ]|example|generate|todo|secret-here|xxx)/i;

export interface ServerEnv {
  nodeEnv: "development" | "production" | "test";
  isProduction: boolean;
  databaseUrl: string;
  sessionSecret: string;
  otpHashSecret: string;
  appUrl: string;
  orgName: string;
  emailTransport: "smtp" | "console" | "memory" | "demo";
  smtpHost?: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser?: string;
  smtpPassword?: string;
  mailFrom: string;
  storageDir: string;
  storageDriver: "fs" | "vercel-blob";
  blobReadWriteToken?: string;
  demoLoginHints: boolean;
  demoInboxEnabled: boolean;
  trustProxy: boolean;
}

const nodeEnvSchema = z.enum(["development", "production", "test"]);

function isStrongSecret(value: string | undefined): value is string {
  return typeof value === "string" && value.length >= 32 && !PLACEHOLDER_PATTERN.test(value);
}

function isPostgresUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "postgres:" || url.protocol === "postgresql:";
  } catch {
    return false;
  }
}

function isHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Validates runtime configuration without ever echoing secret values.
 * Production is strict: strong unique secrets, SMTP delivery and an explicit APP_URL.
 */
export function validateEnv(raw: NodeJS.ProcessEnv = process.env): ServerEnv {
  const issues: string[] = [];

  const envResult = nodeEnvSchema.safeParse(raw.NODE_ENV ?? "development");
  const nodeEnv = envResult.success ? envResult.data : "development";
  if (!envResult.success) issues.push("NODE_ENV must be development, production, or test");
  const isProduction = nodeEnv === "production";

  if (!isPostgresUrl(raw.DATABASE_URL)) {
    issues.push("DATABASE_URL must be a valid postgres:// connection string");
  } else {
    let dbPassword = "";
    try {
      dbPassword = decodeURIComponent(new URL(raw.DATABASE_URL as string).password);
    } catch {
      issues.push("DATABASE_URL contains invalid password encoding");
    }
    if (dbPassword.length > 0 && PLACEHOLDER_PATTERN.test(dbPassword)) {
      issues.push("DATABASE_URL must not contain a placeholder password");
    }
    if (isProduction && dbPassword.length < 16) {
      issues.push("DATABASE_URL must include a database password of at least 16 characters");
    }
  }

  if (!isStrongSecret(raw.SESSION_SECRET)) {
    issues.push("SESSION_SECRET must be a random value of at least 32 characters (placeholders rejected)");
  }
  if (!isStrongSecret(raw.OTP_HASH_SECRET)) {
    issues.push("OTP_HASH_SECRET must be a random value of at least 32 characters (placeholders rejected)");
  }
  if (
    isStrongSecret(raw.SESSION_SECRET) &&
    isStrongSecret(raw.OTP_HASH_SECRET) &&
    raw.SESSION_SECRET === raw.OTP_HASH_SECRET
  ) {
    issues.push("SESSION_SECRET and OTP_HASH_SECRET must be different values");
  }

  const rawAppUrl = raw.APP_URL?.trim() || (isProduction ? undefined : "http://localhost:3000");
  if (!isHttpUrl(rawAppUrl)) {
    issues.push("APP_URL must be a valid http(s) URL");
  } else if (isProduction && new URL(rawAppUrl).protocol !== "https:") {
    // Plain HTTP is tolerated only for localhost/loopback development stacks.
    const host = new URL(rawAppUrl).hostname;
    const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
    if (!isLoopback) issues.push("APP_URL must use https:// outside localhost");
  }

  const demoInboxEnabled = (raw.DEMO_INBOX_ENABLED ?? "").toLowerCase() === "true";
  const transportRaw = (raw.EMAIL_TRANSPORT ?? (nodeEnv === "test" ? "memory" : "smtp")).toLowerCase();
  const allowedTransports =
    nodeEnv === "test"
      ? ["smtp", "console", "memory", "demo"]
      : isProduction
        ? ["smtp", "demo"]
        : ["smtp", "console", "demo"];
  if (!allowedTransports.includes(transportRaw)) {
    issues.push(
      isProduction
        ? "EMAIL_TRANSPORT must be smtp (or demo for the hosted demo) in production"
        : "EMAIL_TRANSPORT must be smtp, console, memory, or demo in test mode",
    );
  }
  const emailTransport = (allowedTransports.includes(transportRaw) ? transportRaw : "smtp") as ServerEnv["emailTransport"];
  if (emailTransport === "demo" && !demoInboxEnabled) {
    issues.push("DEMO_INBOX_ENABLED=true is required when EMAIL_TRANSPORT=demo");
  }

  const smtpHost = raw.SMTP_HOST?.trim() || undefined;
  if (emailTransport === "smtp" && !smtpHost) {
    issues.push("SMTP_HOST is required when EMAIL_TRANSPORT=smtp");
  }
  const smtpPortRaw = raw.SMTP_PORT?.trim() || (isProduction ? "587" : "1025");
  const smtpPort = Number(smtpPortRaw);
  const smtpUser = raw.SMTP_USER?.trim() || undefined;
  const smtpPassword = raw.SMTP_PASSWORD || undefined;
  if (emailTransport === "smtp") {
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
      issues.push("SMTP_PORT must be an integer between 1 and 65535");
    }
    if (Boolean(smtpUser) !== Boolean(smtpPassword)) {
      issues.push("SMTP_USER and SMTP_PASSWORD must be provided together");
    }
  }
  const smtpSecure = ["true", "1"].includes((raw.SMTP_SECURE ?? "").toLowerCase());

  const mailFrom = raw.MAIL_FROM?.trim() || "OpsDeck <no-reply@opsdeck.local>";
  if (/[\r\n]/.test(mailFrom) || mailFrom.length > 200) {
    issues.push("MAIL_FROM must be a single-line address under 200 characters");
  }

  const storageDriverRaw = (raw.STORAGE_DRIVER ?? "fs").trim().toLowerCase();
  if (storageDriverRaw !== "fs" && storageDriverRaw !== "vercel-blob") {
    issues.push("STORAGE_DRIVER must be fs or vercel-blob");
  }
  const storageDriver: ServerEnv["storageDriver"] = storageDriverRaw === "vercel-blob" ? "vercel-blob" : "fs";
  const blobReadWriteToken = raw.BLOB_READ_WRITE_TOKEN?.trim() || undefined;
  const storageDirRaw = raw.STORAGE_DIR?.trim();
  if (storageDriver === "fs") {
    if (isProduction && !storageDirRaw) {
      issues.push("STORAGE_DIR is required in production when STORAGE_DRIVER=fs");
    }
  } else if (!blobReadWriteToken) {
    issues.push("BLOB_READ_WRITE_TOKEN is required when STORAGE_DRIVER=vercel-blob");
  }
  const storageDir = storageDirRaw || "./data/uploads";
  if (storageDir.length > 300 || storageDir.includes("\0")) {
    issues.push("STORAGE_DIR is invalid");
  }

  const orgName = raw.ORG_NAME?.trim() || "OpsDeck";
  if (orgName.length < 1 || orgName.length > 80) {
    issues.push("ORG_NAME must be between 1 and 80 characters");
  }

  if (issues.length > 0) {
    throw new Error(`Invalid server configuration:\n- ${issues.join("\n- ")}`);
  }

  return {
    nodeEnv,
    isProduction,
    databaseUrl: raw.DATABASE_URL as string,
    sessionSecret: raw.SESSION_SECRET as string,
    otpHashSecret: raw.OTP_HASH_SECRET as string,
    appUrl: rawAppUrl as string,
    orgName,
    emailTransport,
    smtpHost,
    smtpPort: Number.isFinite(smtpPort) ? smtpPort : 1025,
    smtpSecure,
    smtpUser,
    smtpPassword,
    mailFrom,
    storageDir,
    storageDriver,
    blobReadWriteToken,
    demoLoginHints: (raw.DEMO_LOGIN_HINTS ?? "").toLowerCase() === "true",
    demoInboxEnabled,
    trustProxy: (raw.TRUST_PROXY ?? "").toLowerCase() === "true",
  };
}

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = validateEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCacheForTests(): void {
  cachedEnv = null;
}
