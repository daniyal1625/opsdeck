import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL must be set to run the test suite.");
}

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: testDatabaseUrl,
  EMAIL_TRANSPORT: "memory",
});
process.env.SESSION_SECRET ||= "test-session-key-4f8c2a91b7de40c3a6f1d9e2c5b8a7f3";
process.env.OTP_HASH_SECRET ||= "test-otp-key-9d3e7b1a5c2f48e6b0a4d8c1f7e3a9b5";
process.env.APP_URL = "http://localhost:3000";
process.env.STORAGE_DIR = fileURLToPath(new URL("./.tmp/uploads", import.meta.url));
process.env.DEMO_LOGIN_HINTS = "false";
process.env.TRUST_PROXY = "false";

rmSync(process.env.STORAGE_DIR, { recursive: true, force: true });
mkdirSync(process.env.STORAGE_DIR, { recursive: true });

const { resetEnvCacheForTests } = await import("@/lib/env");
const { resetRateLimitsForTests } = await import("@/lib/rate-limit");
const { clearOutbox } = await import("@/lib/email");

resetEnvCacheForTests();
resetRateLimitsForTests();
clearOutbox();
