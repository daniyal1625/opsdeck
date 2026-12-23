import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTES,
} from "@/lib/constants";
import { validateEnv } from "@/lib/env";
import { checkRateLimit, resetRateLimitsForTests } from "@/lib/rate-limit";
import {
  AttachmentValidationError,
  buildContentDisposition,
  createSessionToken,
  createStorageKey,
  generateOtp,
  hashOtp,
  hashSessionToken,
  resolveStoragePath,
  sanitizeFilename,
  signSessionToken,
  validateAttachmentContent,
  verifyOtpHash,
  verifySignedSessionCookie,
} from "@/lib/security";

const SECRET = "unit-test-signing-key-1f2e3d4c5b6a79887766554433221100";
const OTP_SECRET = "unit-test-otp-key-00112233445566778899aabbccddeeff";

describe("OTP primitives", () => {
  it("generates six-digit numeric codes", () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateOtp()).toMatch(/^\d{6}$/);
    }
  });

  it("hashes OTPs bound to id and secret and verifies in constant time", () => {
    const hash = hashOtp("123456", "otp-id-1", OTP_SECRET);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashOtp("123456", "otp-id-2", OTP_SECRET)).not.toBe(hash);
    expect(hashOtp("123457", "otp-id-1", OTP_SECRET)).not.toBe(hash);
    expect(hashOtp("123456", "otp-id-1", SECRET)).not.toBe(hash);

    expect(verifyOtpHash("123456", "otp-id-1", hash, OTP_SECRET)).toBe(true);
    expect(verifyOtpHash("654321", "otp-id-1", hash, OTP_SECRET)).toBe(false);
    expect(verifyOtpHash("123456", "otp-id-2", hash, OTP_SECRET)).toBe(false);
    expect(verifyOtpHash("123456", "otp-id-1", "", OTP_SECRET)).toBe(false);
    expect(verifyOtpHash("123456", "otp-id-1", "not-hex", OTP_SECRET)).toBe(false);
  });
});

describe("session tokens and signed cookies", () => {
  it("creates random 256-bit tokens and hashes them with SHA-256", () => {
    const first = createSessionToken();
    const second = createSessionToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
    const hash = hashSessionToken(first);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toBe(first);
    expect(hashSessionToken(first)).toBe(hash);
  });

  it("round-trips a signed cookie and rejects tampering", () => {
    const token = createSessionToken();
    const signed = signSessionToken(token, SECRET);
    expect(verifySignedSessionCookie(signed, SECRET)).toBe(token);

    expect(verifySignedSessionCookie(signed, `${SECRET}-other`)).toBeNull();
    expect(verifySignedSessionCookie(`${token}x.${signed.split(".")[1]}`, SECRET)).toBeNull();
    const signature = signed.split(".")[1] ?? "";
    const firstChar = signature[0] === "A" ? "B" : "A";
    expect(verifySignedSessionCookie(`${token}.${firstChar}${signature.slice(1)}`, SECRET)).toBeNull();
    expect(verifySignedSessionCookie(`${token}.${signature.slice(0, -1)}`, SECRET)).toBeNull();
    expect(verifySignedSessionCookie(token, SECRET)).toBeNull();
    expect(verifySignedSessionCookie(undefined, SECRET)).toBeNull();
    expect(verifySignedSessionCookie("", SECRET)).toBeNull();
    expect(verifySignedSessionCookie(`${"a".repeat(200)}.${"b".repeat(43)}`, SECRET)).toBeNull();
  });
});

describe("attachment storage and content validation", () => {
  it("creates random flat storage keys with extensions derived from MIME type", () => {
    const keys = new Set<string>();
    for (const mime of ALLOWED_ATTACHMENT_MIME_TYPES) {
      const key = createStorageKey(mime);
      expect(key).toMatch(/^[a-f0-9]{32}\.[a-z0-9]{2,5}$/);
      keys.add(key);
    }
    expect(keys.size).toBe(ALLOWED_ATTACHMENT_MIME_TYPES.length);
    expect(createStorageKey("image/png")).toMatch(/^[a-f0-9]{32}\.png$/);
    expect(createStorageKey("application/pdf")).toMatch(/\.pdf$/);
  });

  it("resolves valid storage keys inside the upload root only", () => {
    const root = path.resolve("data", "uploads");
    const key = createStorageKey("text/plain");
    expect(resolveStoragePath(root, key)).toBe(path.join(root, key));

    const hostileKeys = [
      "../secret.txt",
      "..\\secret.txt",
      "sub/dir/file.txt",
      "sub\\file.txt",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      `${"a".repeat(32)}.txt/../../x`,
      `${"a".repeat(32)}.html`,
      `${"A".repeat(32)}.txt`,
      "short.txt",
      "",
      `${"a".repeat(31)}.txt`,
    ];
    for (const hostile of hostileKeys) {
      expect(() => resolveStoragePath(root, hostile)).toThrow(/Invalid storage key|escaped/);
    }
  });

  it("sanitizes filenames and builds attachment-only content disposition", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("..\\..\\windows\\system32\\cmd.exe")).toBe("cmd.exe");
    expect(sanitizeFilename("....")).toBe("attachment");
    expect(sanitizeFilename("")).toBe("attachment");
    expect(sanitizeFilename("report<\u0000>\r\n.html")).toBe("report_.html");
    expect(sanitizeFilename("résumé final (2).pdf")).toBe("r_sum_ final (2).pdf");
    expect(sanitizeFilename("  spaced   name.txt ")).toBe("spaced name.txt");

    const long = `${"a".repeat(220)}.pdf`;
    const truncated = sanitizeFilename(long);
    expect(truncated.length).toBeLessThanOrEqual(180);
    expect(truncated.endsWith(".pdf")).toBe(true);

    const disposition = buildContentDisposition('he"llo\r\nworld.txt');
    expect(disposition.startsWith("attachment; ")).toBe(true);
    expect(disposition).toContain('filename="he_lloworld.txt"');
    expect(disposition).not.toContain("\r");
    expect(disposition).not.toContain("\n");

    const encoded = buildContentDisposition("résumé.pdf");
    expect(encoded).toContain("filename*=UTF-8''r_sum_.pdf");
  });

  const expectValidationError = (code: string, input: { buffer: Buffer; declaredMime: string; filename: string }) => {
    try {
      validateAttachmentContent(input);
      throw new Error("Expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(AttachmentValidationError);
      expect((error as AttachmentValidationError).code).toBe(code);
    }
  };

  it("accepts valid content for every allowlisted type", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const gif = Buffer.from("GIF89a-rest", "ascii");
    const webp = Buffer.concat([Buffer.from("RIFF", "ascii"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP", "ascii"), Buffer.from([1, 2])]);
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n", "ascii");

    const cases: Array<[string, Buffer]> = [
      ["image/png", png],
      ["image/jpeg", jpeg],
      ["image/gif", gif],
      ["image/webp", webp],
      ["application/pdf", pdf],
      ["text/plain", Buffer.from("Plain text log line\nsecond line", "utf8")],
      ["text/csv", Buffer.from("asset,status\nHVAC-1,active\n", "utf8")],
    ];

    for (const [mime, buffer] of cases) {
      const result = validateAttachmentContent({
        buffer,
        declaredMime: mime,
        filename: "..\\..\\report.bin",
      });
      expect(result.mimeType).toBe(mime);
      expect(result.sizeBytes).toBe(buffer.length);
      expect(result.safeName).toBe("report.bin");
      expect(result.extension).not.toContain("/");
    }

    const jpegResult = validateAttachmentContent({
      buffer: jpeg,
      declaredMime: "image/jpeg; charset=binary",
      filename: "photo.txt",
    });
    expect(jpegResult.mimeType).toBe("image/jpeg");
    expect(jpegResult.extension).toBe("jpg");
  });

  it("rejects empty, oversized, unsupported and mismatched content", () => {
    expectValidationError("EMPTY_FILE", { buffer: Buffer.alloc(0), declaredMime: "text/plain", filename: "a.txt" });
    expectValidationError("TOO_LARGE", {
      buffer: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 0x61),
      declaredMime: "text/plain",
      filename: "big.txt",
    });
    expectValidationError("UNSUPPORTED_TYPE", {
      buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
      declaredMime: "image/svg+xml",
      filename: "x.svg",
    });
    expectValidationError("UNSUPPORTED_TYPE", {
      buffer: Buffer.from("<html></html>"),
      declaredMime: "text/html",
      filename: "x.html",
    });
    expectValidationError("CONTENT_MISMATCH", {
      buffer: Buffer.from("<html><script>alert(1)</script></html>"),
      declaredMime: "application/pdf",
      filename: "x.pdf",
    });
    expectValidationError("CONTENT_MISMATCH", {
      buffer: Buffer.from("plain text pretending to be a png"),
      declaredMime: "image/png",
      filename: "x.png",
    });
    expectValidationError("CONTENT_MISMATCH", {
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      declaredMime: "image/jpeg",
      filename: "x.jpg",
    });
  });

  it("rejects NUL bytes, invalid UTF-8 and leading markup in text files", () => {
    const hostileTexts = [
      Buffer.from("hello\u0000world", "utf8"),
      Buffer.from([0xc3, 0x28, 0x41]),
      Buffer.from("<!DOCTYPE html><html><body>x</body></html>"),
      Buffer.from("   \n<HTML><script>alert(1)</script>"),
      Buffer.from("<svg onload=alert(1)>"),
      Buffer.from("<script>alert(1)</script>"),
      Buffer.from("<?xml version='1.0'?><root/>"),
      Buffer.from("<iframe src='javascript:alert(1)'></iframe>"),
    ];
    for (const buffer of hostileTexts) {
      for (const mime of ["text/plain", "text/csv"]) {
        expectValidationError("CONTENT_MISMATCH", { buffer, declaredMime: mime, filename: "note.txt" });
      }
    }
    const safe = validateAttachmentContent({
      buffer: Buffer.from("Line with <b>markup</b> not at the start", "utf8"),
      declaredMime: "text/plain",
      filename: "note.txt",
    });
    expect(safe.mimeType).toBe("text/plain");
  });
});

describe("environment validation", () => {
  const productionEnv = (): NodeJS.ProcessEnv => ({
    NODE_ENV: "production",
    DATABASE_URL: "postgres://opsdeck:DBPassphrase9173xQ@db:5432/opsdeck",
    SESSION_SECRET: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4",
    OTP_HASH_SECRET: "f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1",
    APP_URL: "https://opsdeck.internal.test",
    EMAIL_TRANSPORT: "smtp",
    SMTP_HOST: "smtp.internal.test",
    STORAGE_DIR: "/data/uploads",
  });

  const expectFailure = (raw: NodeJS.ProcessEnv, pattern: RegExp) => {
    expect(() => validateEnv(raw)).toThrow(pattern);
  };

  it("accepts a complete production configuration", () => {
    const env = validateEnv(productionEnv());
    expect(env.isProduction).toBe(true);
    expect(env.emailTransport).toBe("smtp");
    expect(env.smtpPort).toBe(587);
    expect(env.trustProxy).toBe(false);
    expect(env.demoLoginHints).toBe(false);
  });

  it("rejects missing, short, placeholder, or identical secrets in production", () => {
    expectFailure({ ...productionEnv(), SESSION_SECRET: undefined }, /SESSION_SECRET/);
    expectFailure({ ...productionEnv(), OTP_HASH_SECRET: undefined }, /OTP_HASH_SECRET/);
    expectFailure({ ...productionEnv(), SESSION_SECRET: "short" }, /SESSION_SECRET/);
    expectFailure({ ...productionEnv(), OTP_HASH_SECRET: "replace-with-a-long-random-value-0123456789" }, /OTP_HASH_SECRET/);
    expectFailure(
      { ...productionEnv(), OTP_HASH_SECRET: productionEnv().SESSION_SECRET },
      /must be different/,
    );
  });

  it("rejects placeholder, weak or non-postgres database URLs", () => {
    expectFailure(
      { ...productionEnv(), DATABASE_URL: "postgres://opsdeck:change-me@db:5432/opsdeck" },
      /placeholder password/,
    );
    expectFailure(
      { ...productionEnv(), DATABASE_URL: "postgres://opsdeck:short@db:5432/opsdeck" },
      /database password/,
    );
    expectFailure({ ...productionEnv(), DATABASE_URL: "mysql://root@db:3306/opsdeck" }, /DATABASE_URL/);
    expectFailure({ ...productionEnv(), DATABASE_URL: undefined }, /DATABASE_URL/);
  });

  it("requires https and explicit APP_URL outside localhost in production", () => {
    expectFailure({ ...productionEnv(), APP_URL: undefined }, /APP_URL/);
    expectFailure({ ...productionEnv(), APP_URL: "http://opsdeck.internal.test" }, /https/);
    expectFailure({ ...productionEnv(), APP_URL: "javascript:alert(1)" }, /APP_URL/);
    expect(validateEnv({ ...productionEnv(), APP_URL: "https://localhost:3000" }).appUrl).toBe(
      "https://localhost:3000",
    );
  });

  it("requires SMTP delivery in production and validates SMTP pairing", () => {
    expectFailure({ ...productionEnv(), EMAIL_TRANSPORT: "memory" }, /smtp/);
    expectFailure({ ...productionEnv(), EMAIL_TRANSPORT: "console" }, /smtp/);
    expectFailure({ ...productionEnv(), SMTP_HOST: undefined }, /SMTP_HOST/);
    expectFailure({ ...productionEnv(), SMTP_PORT: "not-a-port" }, /SMTP_PORT/);
    expectFailure({ ...productionEnv(), SMTP_USER: "mailer" }, /SMTP_USER and SMTP_PASSWORD/);
    expectFailure({ ...productionEnv(), SMTP_PASSWORD: "value" }, /SMTP_USER and SMTP_PASSWORD/);
    expectFailure({ ...productionEnv(), MAIL_FROM: "OpsDeck <a@b.test>\r\nBcc: x@y.test" }, /MAIL_FROM/);
    expectFailure({ ...productionEnv(), STORAGE_DIR: undefined }, /STORAGE_DIR/);
  });

  it("allows the gated hosted-demo email transport and blob storage only with explicit configuration", () => {
    const demo = validateEnv({
      ...productionEnv(),
      EMAIL_TRANSPORT: "demo",
      DEMO_INBOX_ENABLED: "true",
      SMTP_HOST: undefined,
    });
    expect(demo.emailTransport).toBe("demo");
    expect(demo.demoInboxEnabled).toBe(true);
    expectFailure({ ...productionEnv(), EMAIL_TRANSPORT: "demo" }, /DEMO_INBOX_ENABLED/);

    const blob = validateEnv({
      ...productionEnv(),
      STORAGE_DIR: undefined,
      STORAGE_DRIVER: "vercel-blob",
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_unit_test_token",
    });
    expect(blob.storageDriver).toBe("vercel-blob");
    expectFailure(
      { ...productionEnv(), STORAGE_DIR: undefined, STORAGE_DRIVER: "vercel-blob" },
      /BLOB_READ_WRITE_TOKEN/,
    );
    expectFailure({ ...productionEnv(), STORAGE_DRIVER: "ftp" }, /STORAGE_DRIVER/);
  });

  it("allows development defaults without leaking production relaxations", () => {
    const dev = validateEnv({
      NODE_ENV: "development",
      DATABASE_URL: "postgres://opsdeck:dev@localhost:5433/opsdeck",
      SESSION_SECRET: productionEnv().SESSION_SECRET,
      OTP_HASH_SECRET: productionEnv().OTP_HASH_SECRET,
      EMAIL_TRANSPORT: "console",
    });
    expect(dev.isProduction).toBe(false);
    expect(dev.appUrl).toBe("http://localhost:3000");
    expect(dev.emailTransport).toBe("console");
    expect(dev.storageDir).toBe("./data/uploads");
  });

  it("allows the memory email transport only in test mode", () => {
    const testEnv = validateEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgres://opsdeck:test@localhost:5433/opsdeck_test",
      SESSION_SECRET: productionEnv().SESSION_SECRET,
      OTP_HASH_SECRET: productionEnv().OTP_HASH_SECRET,
      EMAIL_TRANSPORT: "memory",
    });
    expect(testEnv.emailTransport).toBe("memory");
    expectFailure(
      { ...productionEnv(), NODE_ENV: "production", EMAIL_TRANSPORT: "memory" },
      /smtp/,
    );
  });
});

describe("in-memory rate limiter", () => {
  it("allows up to the limit inside a window, then blocks with retryAfter", () => {
    resetRateLimitsForTests();
    const now = 1_000_000;
    const results = Array.from({ length: 4 }, () => checkRateLimit("key-a", 3, 60_000, now));
    expect(results.map((result) => result.allowed)).toEqual([true, true, true, false]);
    expect(results[3]?.remaining).toBe(0);
    expect(results[3]?.retryAfterSeconds).toBe(60);

    expect(checkRateLimit("key-b", 3, 60_000, now).allowed).toBe(true);
    expect(checkRateLimit("key-a", 3, 60_000, now + 60_000).allowed).toBe(true);
  });
});
