import { and, eq, gt, lt } from "drizzle-orm";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { db } from "@/db";
import { sessions, users, type UserRole } from "@/db/schema";
import { SESSION_COOKIE, SESSION_TTL_DAYS } from "./constants";
import { getServerEnv } from "./env";
import { ApiError } from "./http";
import {
  createSessionToken,
  hashSessionToken,
  signSessionToken,
  verifySignedSessionCookie,
} from "./security";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthContext {
  user: AuthUser;
  sessionId: string;
}

const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;

export async function getAuthFromCookieValue(cookieValue: string | undefined): Promise<AuthContext | null> {
  const token = verifySignedSessionCookie(cookieValue, getServerEnv().sessionSecret);
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const rows = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      isActive: users.isActive,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row || !row.isActive) return null;
  return {
    sessionId: row.sessionId,
    user: { id: row.userId, email: row.email, name: row.name, role: row.role },
  };
}

export async function getAuthFromRequest(request: { cookies: { get(name: string): { value: string } | undefined } }): Promise<AuthContext | null> {
  return getAuthFromCookieValue(request.cookies.get(SESSION_COOKIE)?.value);
}

export async function getAuthFromCookies(): Promise<AuthContext | null> {
  const store = await cookies();
  return getAuthFromCookieValue(store.get(SESSION_COOKIE)?.value);
}

export async function requireAuth(request: {
  cookies: { get(name: string): { value: string } | undefined };
}): Promise<AuthContext> {
  const auth = await getAuthFromRequest(request);
  if (!auth) {
    throw new ApiError(401, "UNAUTHENTICATED", "Sign in to continue.");
  }
  return auth;
}

export function requireRole(user: AuthUser, roles: UserRole[], message = "You do not have permission to do that."): void {
  if (!roles.includes(user.role)) {
    throw new ApiError(403, "FORBIDDEN", message);
  }
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const now = new Date();
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, now)));
  const token = createSessionToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    userId,
    tokenHash: hashSessionToken(token),
    expiresAt,
  });
  return { token, expiresAt };
}

export function isCookieSecure(): boolean {
  return getServerEnv().isProduction || (process.env.COOKIE_SECURE ?? "").toLowerCase() === "true";
}

export function setSessionCookie(response: NextResponse, token: string): void {
  response.cookies.set(SESSION_COOKIE, signSessionToken(token, getServerEnv().sessionSecret), {
    httpOnly: true,
    secure: isCookieSecure(),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_DAYS * 24 * 60 * 60,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: isCookieSecure(),
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function destroySession(cookieValue: string | undefined): Promise<void> {
  const token = verifySignedSessionCookie(cookieValue, getServerEnv().sessionSecret);
  if (!token) return;
  await db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
}
