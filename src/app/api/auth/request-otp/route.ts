import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { otpCodes, users } from "@/db/schema";
import {
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_TTL_MINUTES,
} from "@/lib/constants";
import { sendOtpEmail } from "@/lib/email";
import { getServerEnv } from "@/lib/env";
import { ApiError, assertSameOrigin, getClientIp, parseJsonBody, withApi } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { generateOtp, hashOtp } from "@/lib/security";
import { requestOtpSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GENERIC_RESPONSE = {
  ok: true,
  message: "If that email belongs to an active account, a sign-in code is on its way.",
  cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
  expiresInMinutes: OTP_TTL_MINUTES,
};

export const POST = withApi(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { email } = await parseJsonBody(request, requestOtpSchema);

  const emailLimit = checkRateLimit(`otp:request:email:${email}`, 5, 15 * 60 * 1000);
  if (!emailLimit.allowed) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many code requests. Please wait a few minutes and try again.",
      undefined,
      emailLimit.retryAfterSeconds,
    );
  }
  const ipLimit = checkRateLimit(`otp:request:ip:${getClientIp(request)}`, 60, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many code requests. Please wait a few minutes and try again.",
      undefined,
      ipLimit.retryAfterSeconds,
    );
  }

  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email), eq(users.isActive, true)))
    .limit(1);
  const user = userRows[0];
  // Unknown or inactive emails receive the exact same response and never trigger an email.
  if (!user) {
    return NextResponse.json(GENERIC_RESPONSE);
  }

  const now = new Date();
  await db
    .delete(otpCodes)
    .where(and(eq(otpCodes.userId, user.id), lt(otpCodes.expiresAt, now)));

  const latestRows = await db
    .select({ createdAt: otpCodes.createdAt })
    .from(otpCodes)
    .where(eq(otpCodes.userId, user.id))
    .orderBy(desc(otpCodes.createdAt))
    .limit(1);
  const latest = latestRows[0];
  if (latest && now.getTime() - latest.createdAt.getTime() < OTP_RESEND_COOLDOWN_SECONDS * 1000) {
    return NextResponse.json(GENERIC_RESPONSE);
  }

  // Only the newest code remains usable.
  await db
    .update(otpCodes)
    .set({ consumedAt: now })
    .where(and(eq(otpCodes.userId, user.id), isNull(otpCodes.consumedAt)));

  const id = randomUUID();
  const code = generateOtp();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES * 60 * 1000);
  await db.insert(otpCodes).values({
    id,
    userId: user.id,
    codeHash: hashOtp(code, id, getServerEnv().otpHashSecret),
    maxAttempts: OTP_MAX_ATTEMPTS,
    expiresAt,
    createdAt: now,
  });

  try {
    await sendOtpEmail(email, code);
  } catch (error) {
    // Never log the code; surface only the failure type.
    console.error("[auth] OTP email delivery failed:", error instanceof Error ? error.name : "unknown");
  }

  return NextResponse.json(GENERIC_RESPONSE);
});
