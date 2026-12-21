import { NextResponse, type NextRequest } from "next/server";
import { clearSessionCookie, destroySession } from "@/lib/auth";
import { SESSION_COOKIE } from "@/lib/constants";
import { assertSameOrigin, withApi } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi(async (request: NextRequest) => {
  assertSameOrigin(request);
  await destroySession(request.cookies.get(SESSION_COOKIE)?.value);
  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response);
  return response;
});
