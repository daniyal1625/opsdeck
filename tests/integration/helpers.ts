import { mkdir, rm } from "node:fs/promises";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { organizations, users, type User } from "@/db/schema";
import { createSession } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/constants";
import { clearOutbox, getOutbox } from "@/lib/email";
import { getServerEnv } from "@/lib/env";
import { resetRateLimitsForTests } from "@/lib/rate-limit";
import { signSessionToken } from "@/lib/security";
import type { ApiErrorPayload } from "@/lib/types";

export const BASE_URL = "http://localhost:3000";

export interface Fixture {
  orgId: string;
  admin: User;
  tech1: User;
  tech2: User;
  req1: User;
  req2: User;
  cookies: Record<FixtureRoleKey, string>;
}

export type FixtureRoleKey = "admin" | "tech1" | "tech2" | "req1" | "req2";

export async function resetTestState(): Promise<void> {
  await pool.query(
    "TRUNCATE TABLE ticket_attachments, ticket_comments, tickets, assets, otp_codes, sessions, demo_outbox, users, organizations RESTART IDENTITY CASCADE",
  );
  const dir = getServerEnv().storageDir;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  resetRateLimitsForTests();
  clearOutbox();
}

export function cookieForToken(token: string): string {
  const signed = signSessionToken(token, getServerEnv().sessionSecret);
  return `${SESSION_COOKIE}=${signed}`;
}

export async function createCookieForUser(userId: string): Promise<string> {
  const session = await createSession(userId);
  return cookieForToken(session.token);
}

export async function createFixture(): Promise<Fixture> {
  const orgRows = await db
    .insert(organizations)
    .values({ name: "Test Org" })
    .returning({ id: organizations.id });
  const orgId = orgRows[0]?.id;
  if (!orgId) throw new Error("Failed to insert test organization");

  const inserted = await db
    .insert(users)
    .values([
      { email: "admin@example.com", name: "Avery Admin", role: "admin" },
      { email: "tech1@example.com", name: "Tessa Tech", role: "technician" },
      { email: "tech2@example.com", name: "Theo Tech", role: "technician" },
      { email: "req1@example.com", name: "Riley Requester", role: "requester" },
      { email: "req2@example.com", name: "Robin Requester", role: "requester" },
    ])
    .returning();
  const byEmail = new Map(inserted.map((row) => [row.email, row]));
  const pick = (email: string): User => {
    const row = byEmail.get(email);
    if (!row) throw new Error(`Missing fixture user ${email}`);
    return row;
  };
  const admin = pick("admin@example.com");
  const tech1 = pick("tech1@example.com");
  const tech2 = pick("tech2@example.com");
  const req1 = pick("req1@example.com");
  const req2 = pick("req2@example.com");

  const cookies: Record<FixtureRoleKey, string> = {
    admin: await createCookieForUser(admin.id),
    tech1: await createCookieForUser(tech1.id),
    tech2: await createCookieForUser(tech2.id),
    req1: await createCookieForUser(req1.id),
    req2: await createCookieForUser(req2.id),
  };

  return { orgId, admin, tech1, tech2, req1, req2, cookies };
}

export interface RequestOptions {
  method?: string;
  cookie?: string;
  body?: unknown;
  rawBody?: string;
  origin?: string | null;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export function makeRequest(pathname: string, options: RequestOptions = {}): NextRequest {
  const method = options.method ?? "GET";
  const headers = new Headers(options.headers);
  if (options.cookie) headers.set("cookie", options.cookie);
  if (method !== "GET" && method !== "HEAD") {
    if (options.origin !== null) headers.set("origin", options.origin ?? BASE_URL);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
  }
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.rawBody !== undefined) {
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(options.body);
  }
  return new NextRequest(`${BASE_URL}${pathname}`, {
    method,
    headers,
    body,
    signal: options.signal,
  });
}

type AnyHandler = (request: NextRequest, context: unknown) => Promise<Response>;

export function callHandler(
  handler: unknown,
  request: NextRequest,
  params?: Record<string, string>,
): Promise<Response> {
  const fn = handler as AnyHandler;
  return params ? fn(request, { params: Promise.resolve(params) }) : fn(request, undefined);
}

export async function expectApiError(
  response: Response,
  status: number,
  code: string,
  fieldPath?: string,
): Promise<ApiErrorPayload> {
  const payload = (await response.json()) as ApiErrorPayload;
  if (response.status !== status) {
    throw new Error(`Expected HTTP ${status}, received ${response.status}: ${JSON.stringify(payload)}`);
  }
  if (payload.error.code !== code) {
    throw new Error(`Expected error code ${code}, received ${payload.error.code}: ${JSON.stringify(payload)}`);
  }
  if (fieldPath !== undefined) {
    const details = Array.isArray(payload.error.details) ? payload.error.details : [];
    const paths = details.map((detail) => (detail as { path?: string }).path);
    if (!paths.includes(fieldPath)) {
      throw new Error(`Expected validation detail for "${fieldPath}", received: ${JSON.stringify(details)}`);
    }
  }
  return payload;
}

export function latestOtpCode(email: string): string {
  const messages = getOutbox().filter((message) => message.to === email);
  const last = messages[messages.length - 1];
  if (!last) throw new Error(`No OTP email found for ${email}`);
  const match = /code is: (\d{6})/.exec(last.text);
  if (!match?.[1]) throw new Error(`Could not parse OTP code from email: ${last.text}`);
  return match[1];
}

export async function backdateOtpCooldown(userId: string): Promise<void> {
  await pool.query("UPDATE otp_codes SET created_at = now() - interval '61 seconds' WHERE user_id = $1", [
    userId,
  ]);
}

export async function expireOtps(userId: string): Promise<void> {
  await pool.query("UPDATE otp_codes SET expires_at = now() - interval '1 second' WHERE user_id = $1", [
    userId,
  ]);
}

export async function setUserActive(userId: string, active: boolean): Promise<void> {
  await db.update(users).set({ isActive: active }).where(eq(users.id, userId));
}

export async function readStreamUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (accumulated: string) => boolean,
  timeoutMs = 2000,
): Promise<string> {
  const decoder = new TextDecoder();
  let accumulated = "";
  const deadline = Date.now() + timeoutMs;
  while (!predicate(accumulated)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`Timed out waiting for stream output. Received: ${accumulated}`);
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Stream read timed out")), remaining)),
    ]);
    if (result.done) break;
    accumulated += decoder.decode(result.value, { stream: true });
  }
  return accumulated;
}
