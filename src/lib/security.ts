import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import path from "node:path";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  ATTACHMENT_EXTENSIONS,
  MAX_ATTACHMENT_BYTES,
  type AllowedAttachmentMime,
} from "./constants";

export class AttachmentValidationError extends Error {
  constructor(
    public readonly code: "EMPTY_FILE" | "TOO_LARGE" | "UNSUPPORTED_TYPE" | "CONTENT_MISMATCH",
    message: string,
  ) {
    super(message);
    this.name = "AttachmentValidationError";
  }
}

export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function hashOtp(code: string, otpId: string, secret: string): string {
  return createHmac("sha256", secret).update(`${otpId}:${code}`).digest("hex");
}

export function verifyOtpHash(code: string, otpId: string, expectedHex: string, secret: string): boolean {
  const actual = Buffer.from(hashOtp(code, otpId, secret), "hex");
  let expected: Buffer;
  try {
    expected = Buffer.from(expectedHex, "hex");
  } catch {
    return false;
  }
  return actual.length === expected.length && expected.length > 0 && timingSafeEqual(actual, expected);
}

export function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function signSessionToken(token: string, secret: string): string {
  const signature = createHmac("sha256", secret).update(`session:${token}`).digest("base64url");
  return `${token}.${signature}`;
}

export function verifySignedSessionCookie(value: string | undefined | null, secret: string): string | null {
  if (!value || value.length > 200) return null;
  const separator = value.indexOf(".");
  if (separator === -1) return null;
  const token = value.slice(0, separator);
  const providedSignature = value.slice(separator + 1);
  if (!TOKEN_PATTERN.test(token) || providedSignature.length !== 43) return null;

  const expectedSignature = createHmac("sha256", secret).update(`session:${token}`).digest("base64url");
  const a = Buffer.from(providedSignature);
  const b = Buffer.from(expectedSignature);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return token;
}

const STORAGE_KEY_PATTERN = /^[a-f0-9]{32}\.(pdf|png|jpg|gif|webp|txt|csv)$/;

export function createStorageKey(mimeType: AllowedAttachmentMime): string {
  return `${randomBytes(16).toString("hex")}.${ATTACHMENT_EXTENSIONS[mimeType]}`;
}

/**
 * Resolves a storage key inside the upload directory. Keys are validated against a strict
 * pattern (flat, random, generated server-side) and the resolved path must stay in the root.
 */
export function resolveStoragePath(storageDir: string, storageKey: string): string {
  if (!STORAGE_KEY_PATTERN.test(storageKey)) {
    throw new Error("Invalid storage key");
  }
  const root = path.resolve(storageDir);
  const resolved = path.resolve(root, storageKey);
  const relative = path.relative(root, resolved);
  if (relative !== storageKey || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Storage path escaped upload directory");
  }
  return resolved;
}

export function sanitizeFilename(input: string): string {
  const base = input.replace(/\\/g, "/").split("/").pop() ?? "";
  let name = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._()\- ]+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim();
  if (!name) name = "attachment";
  if (name.length > 180) {
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
    name = `${name.slice(0, 180 - extension.length)}${extension}`;
  }
  return name;
}

function startsWithBytes(buffer: Buffer, signature: number[], offset = 0): boolean {
  if (buffer.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (buffer[offset + i] !== signature[i]) return false;
  }
  return true;
}

const MAGIC_CHECKS: Record<Exclude<AllowedAttachmentMime, "text/plain" | "text/csv">, (b: Buffer) => boolean> = {
  "application/pdf": (b) => b.subarray(0, 1024).includes(Buffer.from("%PDF-")),
  "image/png": (b) => startsWithBytes(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/jpeg": (b) => startsWithBytes(b, [0xff, 0xd8, 0xff]),
  "image/gif": (b) => {
    const header = b.subarray(0, 6).toString("ascii");
    return header === "GIF87a" || header === "GIF89a";
  },
  "image/webp": (b) => {
    return (
      b.length >= 12 &&
      b.subarray(0, 4).toString("ascii") === "RIFF" &&
      b.subarray(8, 12).toString("ascii") === "WEBP"
    );
  },
};

const MARKUP_PATTERN = /^\s*<(!doctype|html|svg|\?xml|script|body|iframe)/i;

function validateTextContent(buffer: Buffer): void {
  if (buffer.includes(0)) {
    throw new AttachmentValidationError("CONTENT_MISMATCH", "File content does not match its declared type.");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    throw new AttachmentValidationError("CONTENT_MISMATCH", "File content does not match its declared type.");
  }
  if (MARKUP_PATTERN.test(text)) {
    throw new AttachmentValidationError("CONTENT_MISMATCH", "Markup and HTML content are not accepted.");
  }
}

/**
 * Validates attachment size, declared MIME allowlist and actual file signature.
 * The returned extension is derived from the verified type, never from the user's filename.
 */
export function validateAttachmentContent(input: {
  buffer: Buffer;
  declaredMime: string;
  filename: string;
}): { mimeType: AllowedAttachmentMime; extension: string; safeName: string; sizeBytes: number } {
  const { buffer } = input;
  if (buffer.length === 0) {
    throw new AttachmentValidationError("EMPTY_FILE", "The file is empty.");
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentValidationError("TOO_LARGE", "Attachments must be 5 MB or smaller.");
  }
  const declaredMime = (input.declaredMime.split(";")[0] ?? "").trim().toLowerCase();
  if (!(ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(declaredMime)) {
    throw new AttachmentValidationError(
      "UNSUPPORTED_TYPE",
      "Unsupported file type. Allowed: PDF, PNG, JPEG, GIF, WebP, plain text, CSV.",
    );
  }
  const mimeType = declaredMime as AllowedAttachmentMime;

  if (mimeType === "text/plain" || mimeType === "text/csv") {
    validateTextContent(buffer);
  } else if (!MAGIC_CHECKS[mimeType](buffer)) {
    throw new AttachmentValidationError("CONTENT_MISMATCH", "File content does not match its declared type.");
  }

  return {
    mimeType,
    extension: ATTACHMENT_EXTENSIONS[mimeType],
    safeName: sanitizeFilename(input.filename),
    sizeBytes: buffer.length,
  };
}

export function buildContentDisposition(filename: string): string {
  const safe = sanitizeFilename(filename);
  const asciiFallback = safe.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(safe).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}
