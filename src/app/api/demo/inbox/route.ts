import { NextResponse, type NextRequest } from "next/server";
import { getLatestDemoCode, isDemoAccountEmail } from "@/lib/demo-inbox";
import { getServerEnv } from "@/lib/env";
import { ApiError, getClientIp, withApi } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { emailSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (request: NextRequest) => {
  if (!getServerEnv().demoInboxEnabled) {
    throw new ApiError(404, "NOT_FOUND", "Demo inbox is not enabled.");
  }

  const ipLimit = checkRateLimit(`demo:inbox:ip:${getClientIp(request)}`, 120, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many demo inbox requests. Please wait a few minutes and try again.",
      undefined,
      ipLimit.retryAfterSeconds,
    );
  }

  const parsed = emailSchema.safeParse(request.nextUrl.searchParams.get("email") ?? "");
  if (!parsed.success) {
    throw new ApiError(422, "VALIDATION_ERROR", "Provide a valid demo account email.");
  }
  const email = parsed.data;
  if (!isDemoAccountEmail(email)) {
    throw new ApiError(404, "NOT_FOUND", "That address is not a demo account.");
  }

  const latest = await getLatestDemoCode(email);
  return NextResponse.json({
    email,
    code: latest?.code ?? null,
    receivedAt: latest?.receivedAt ?? null,
  });
});
