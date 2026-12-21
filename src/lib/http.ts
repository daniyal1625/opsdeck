import { NextResponse, type NextRequest } from "next/server";
import type { z } from "zod";
import { getServerEnv } from "./env";
import { MAX_JSON_BODY_BYTES } from "./constants";
import { checkRateLimit } from "./rate-limit";
import { formatZodIssues } from "./validation";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function apiErrorResponse(error: unknown): NextResponse {
  if (error instanceof ApiError) {
    const headers = new Headers();
    if (error.retryAfterSeconds) headers.set("Retry-After", String(error.retryAfterSeconds));
    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      },
      { status: error.status, headers },
    );
  }
  console.error("[api] unhandled error:", error instanceof Error ? (error.stack ?? error.message) : "unknown");
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again." } },
    { status: 500 },
  );
}

/** Wraps a route handler so every thrown ApiError becomes a consistent, non-leaky JSON response. */
export function withApi<Ctx = unknown>(
  handler: (request: NextRequest, context: Ctx) => Promise<Response>,
): (request: NextRequest, context: Ctx) => Promise<Response> {
  return async (request: NextRequest, context: Ctx) => {
    try {
      return await handler(request, context);
    } catch (error) {
      return apiErrorResponse(error);
    }
  };
}

export async function parseJsonBody<T>(
  request: NextRequest,
  schema: z.ZodType<T>,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<T> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Expected an application/json request body.");
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    throw new ApiError(400, "INVALID_BODY", "Request body could not be read.");
  }
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.");
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError(422, "VALIDATION_ERROR", "Please check the highlighted fields.", formatZodIssues(parsed.error));
  }
  return parsed.data;
}

export function parseUuidParam(value: string, resource = "Resource"): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new ApiError(404, "NOT_FOUND", `${resource} not found.`);
  }
  return value;
}

/**
 * CSRF defence-in-depth for cookie-authenticated mutations. SameSite=Lax already blocks
 * cross-site form posts; this also rejects any mismatched browser Origin / Sec-Fetch-Site.
 */
export function assertSameOrigin(request: NextRequest): void {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new ApiError(403, "CSRF_BLOCKED", "Cross-site request blocked.");
  }
  const origin = request.headers.get("origin");
  if (!origin) return;
  let originHost: string;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("bad protocol");
    originHost = parsed.host.toLowerCase();
  } catch {
    throw new ApiError(403, "CSRF_BLOCKED", "Cross-site request blocked.");
  }
  const allowedHosts = new Set<string>([request.nextUrl.host.toLowerCase()]);
  // Next can report an internal bind host (e.g. 0.0.0.0) in nextUrl; the Host header
  // reflects the browser-visible authority that Origin is compared against.
  const hostHeader = request.headers.get("host")?.split(",")[0]?.trim().toLowerCase();
  if (hostHeader) allowedHosts.add(hostHeader);
  if (getServerEnv().trustProxy) {
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    if (forwardedHost) allowedHosts.add(forwardedHost);
  }
  if (!allowedHosts.has(originHost)) {
    throw new ApiError(403, "CSRF_BLOCKED", "Cross-site request blocked.");
  }
}

export function getClientIp(request: NextRequest): string {
  if (getServerEnv().trustProxy) {
    const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded;
  }
  return "direct";
}

/** Walks Drizzle's error cause chain to find a Postgres SQLSTATE code. */
export function isPgError(error: unknown, sqlState: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    if ((current as { code?: unknown }).code === sqlState) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export function enforceMutationLimit(userId: string): void {
  const result = checkRateLimit(`mutation:${userId}`, 120, 60_000);
  if (!result.allowed) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many changes at once. Please slow down and try again shortly.",
      undefined,
      result.retryAfterSeconds,
    );
  }
}
