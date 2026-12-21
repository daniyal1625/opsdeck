import { and, desc, eq, gt, isNull, lt, ne } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { otpCodes, users } from "@/db/schema";
import { createSession, setSessionCookie } from "@/lib/auth";
import { getServerEnv } from "@/lib/env";
import { ApiError, assertSameOrigin, getClientIp, parseJsonBody, withApi } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { verifyOtpHash } from "@/lib/security";
import { verifyOtpSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const INVALID_MESSAGE = "That code is invalid or has expired. Request a new one.";

export const POST = withApi(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { email, code } = await parseJsonBody(request, verifyOtpSchema);

  const ipLimit = checkRateLimit(`otp:verify:ip:${getClientIp(request)}`, 60, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many attempts. Please wait a few minutes and try again.",
      undefined,
      ipLimit.retryAfterSeconds,
    );
  }

  const userRows = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role })
    .from(users)
    .where(and(eq(users.email, email), eq(users.isActive, true)))
    .limit(1);
  const user = userRows[0];
  if (!user) {
    throw new ApiError(401, "INVALID_CODE", INVALID_MESSAGE);
  }

  const now = new Date();
  const otpRows = await db
    .select()
    .from(otpCodes)
    .where(
      and(
        eq(otpCodes.userId, user.id),
        isNull(otpCodes.consumedAt),
        gt(otpCodes.expiresAt, now),
        lt(otpCodes.attempts, otpCodes.maxAttempts),
      ),
    )
    .orderBy(desc(otpCodes.createdAt))
    .limit(1);
  const otp = otpRows[0];
  if (!otp) {
    throw new ApiError(401, "INVALID_CODE", INVALID_MESSAGE);
  }

  const secret = getServerEnv().otpHashSecret;
  if (!verifyOtpHash(code, otp.id, otp.codeHash, secret)) {
    const nextAttempts = otp.attempts + 1;
    const exhausted = nextAttempts >= otp.maxAttempts;
    await db
      .update(otpCodes)
      .set({ attempts: nextAttempts, ...(exhausted ? { consumedAt: now } : {}) })
      .where(and(eq(otpCodes.id, otp.id), isNull(otpCodes.consumedAt)));
    throw new ApiError(401, "INVALID_CODE", INVALID_MESSAGE);
  }

  // Single-use claim: only one concurrent request can consume the code.
  const claimed = await db
    .update(otpCodes)
    .set({ consumedAt: now })
    .where(
      and(
        eq(otpCodes.id, otp.id),
        isNull(otpCodes.consumedAt),
        gt(otpCodes.expiresAt, now),
        lt(otpCodes.attempts, otpCodes.maxAttempts),
      ),
    )
    .returning({ id: otpCodes.id });
  if (claimed.length === 0) {
    throw new ApiError(401, "INVALID_CODE", INVALID_MESSAGE);
  }

  // Retire any other outstanding codes for this account.
  await db
    .update(otpCodes)
    .set({ consumedAt: now })
    .where(and(eq(otpCodes.userId, user.id), isNull(otpCodes.consumedAt), ne(otpCodes.id, otp.id)));

  const session = await createSession(user.id);
  const response = NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
    expiresAt: session.expiresAt.toISOString(),
  });
  setSessionCookie(response, session.token);
  return response;
});
