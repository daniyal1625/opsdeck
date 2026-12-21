export const SESSION_COOKIE = "opsdeck_session";
export const SESSION_TTL_DAYS = 7;
export const OTP_TTL_MINUTES = 10;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_JSON_BODY_BYTES = 32 * 1024;
export const MAX_UPLOAD_OVERHEAD_BYTES = 64 * 1024;

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "text/plain",
  "text/csv",
] as const;

export type AllowedAttachmentMime = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

export const ATTACHMENT_EXTENSIONS: Record<AllowedAttachmentMime, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "text/plain": "txt",
  "text/csv": "csv",
};

export const ROLE_VALUES = ["admin", "technician", "requester"] as const;
export const ASSET_STATUS_VALUES = ["active", "in_maintenance", "retired"] as const;
export const TICKET_PRIORITY_VALUES = ["low", "medium", "high", "urgent"] as const;
export const TICKET_STATUS_VALUES = ["open", "in_progress", "resolved", "closed"] as const;

export const DEMO_ACCOUNTS = [
  { email: "admin@example.com", role: "admin", label: "Admin" },
  { email: "technician@example.com", role: "technician", label: "Technician" },
  { email: "requester@example.com", role: "requester", label: "Requester" },
] as const;
