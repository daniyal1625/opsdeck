#!/usr/bin/env node
/**
 * Production preflight. Fails fast (exit 1) when required configuration is missing,
 * placeholder-like, or insecure. Never prints secret values.
 */

const PLACEHOLDER_PATTERN =
  /(replace|change[-_ ]?me|placeholder|your[-_ ]|example|generate|todo|secret-here|xxx)/i;

const issues = [];
const env = process.env;
const nodeEnv = env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";

function strongSecret(name) {
  const value = env[name];
  if (typeof value !== "string" || value.length < 32 || PLACEHOLDER_PATTERN.test(value)) {
    issues.push(`${name} must be a random value of at least 32 characters (placeholders are rejected)`);
    return false;
  }
  return true;
}

function parseUrl(name, protocols) {
  let url;
  try {
    url = new URL(env[name] || "");
  } catch {
    issues.push(`${name} must be a valid URL`);
    return null;
  }
  if (!protocols.includes(url.protocol)) {
    issues.push(`${name} must use one of: ${protocols.join(", ")}`);
    return null;
  }
  return url;
}

const dbUrl = parseUrl("DATABASE_URL", ["postgres:", "postgresql:"]);
if (dbUrl) {
  let dbPassword = "";
  try {
    dbPassword = decodeURIComponent(dbUrl.password || "");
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

const sessionOk = strongSecret("SESSION_SECRET");
const otpOk = strongSecret("OTP_HASH_SECRET");
if (sessionOk && otpOk && env.SESSION_SECRET === env.OTP_HASH_SECRET) {
  issues.push("SESSION_SECRET and OTP_HASH_SECRET must be different values");
}

if (isProduction) {
  if (!env.APP_URL) {
    issues.push("APP_URL is required in production");
  } else {
    const appUrl = parseUrl("APP_URL", ["http:", "https:"]);
    if (appUrl) {
      const loopback = ["localhost", "127.0.0.1", "::1"].includes(appUrl.hostname);
      if (appUrl.protocol !== "https:" && !loopback) {
        issues.push("APP_URL must use https:// outside localhost");
      }
    }
  }
  if (!env.SMTP_HOST) issues.push("SMTP_HOST is required in production");
  if ((env.EMAIL_TRANSPORT || "smtp").toLowerCase() !== "smtp") {
    issues.push("EMAIL_TRANSPORT must be smtp in production");
  }
  if (!env.STORAGE_DIR) issues.push("STORAGE_DIR is required in production");
}

const smtpPort = Number(env.SMTP_PORT || (isProduction ? "587" : "1025"));
if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
  issues.push("SMTP_PORT must be an integer between 1 and 65535");
}

if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
  issues.push("SMTP_USER and SMTP_PASSWORD must be provided together");
}

if (issues.length > 0) {
  console.error("OpsDeck preflight failed. Fix the following before starting:");
  for (const issue of issues) console.error(`  - ${issue}`);
  process.exit(1);
}

if (isProduction && (env.DEMO_LOGIN_HINTS || "").toLowerCase() === "true") {
  console.warn("OpsDeck preflight note: DEMO_LOGIN_HINTS is enabled. Disable it for real deployments.");
}

console.log(`OpsDeck preflight passed (${nodeEnv}).`);
