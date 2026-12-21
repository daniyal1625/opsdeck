import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool } from "@/db";
import { otpCodes, sessions } from "@/db/schema";
import { GET as healthGET } from "@/app/api/health/route";
import { POST as requestOtpPOST } from "@/app/api/auth/request-otp/route";
import { POST as verifyOtpPOST } from "@/app/api/auth/verify-otp/route";
import { POST as logoutPOST } from "@/app/api/auth/logout/route";
import { GET as meGET } from "@/app/api/auth/me/route";
import { GET as ticketsGET } from "@/app/api/tickets/route";
import { GET as ticketGET } from "@/app/api/tickets/[id]/route";
import { GET as assetsGET } from "@/app/api/assets/route";
import { GET as usersGET } from "@/app/api/users/route";
import { GET as eventsGET } from "@/app/api/events/route";
import { GET as downloadGET } from "@/app/api/attachments/[id]/download/route";
import { getOutbox } from "@/lib/email";
import { hashSessionToken } from "@/lib/security";
import {
  backdateOtpCooldown,
  callHandler,
  createFixture,
  expireOtps,
  expectApiError,
  latestOtpCode,
  makeRequest,
  resetTestState,
  setUserActive,
  type Fixture,
} from "./helpers";

const OTP_MESSAGE = "If that email belongs to an active account, a sign-in code is on its way.";
const RANDOM_UUID = "6b1f7f9e-2a4c-4d8b-9e3a-1c5d7f2b4a60";

function extractSessionCookie(response: Response): { header: string; value: string } {
  const header = response.headers.get("set-cookie") ?? "";
  const match = /opsdeck_session=([^;]+)/.exec(header);
  if (!match?.[1]) throw new Error(`No session cookie in response headers: ${header}`);
  return { header, value: match[1] };
}

describe("health and OTP authentication", () => {
  let fixture: Fixture;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
  });

  it("reports database health", async () => {
    const response = await callHandler(healthGET, makeRequest("/api/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", db: "ok" });
  });

  it("returns identical generic responses for known and unknown emails", async () => {
    const known = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", {
        method: "POST",
        body: { email: fixture.req1.email },
      }),
    );
    expect(known.status).toBe(200);
    const knownPayload = await known.json();
    expect(knownPayload.message).toBe(OTP_MESSAGE);
    expect(knownPayload.expiresInMinutes).toBe(10);
    expect(knownPayload.cooldownSeconds).toBe(60);

    const unknown = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", {
        method: "POST",
        body: { email: "nobody@example.com" },
      }),
    );
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toEqual(knownPayload);

    const outbox = getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.to).toBe(fixture.req1.email);
    expect(outbox[0]?.text).toMatch(/code is: \d{6}/);

    const rows = await db.select().from(otpCodes).where(eq(otpCodes.userId, fixture.req1.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.codeHash).toMatch(/^[a-f0-9]{64}$/);
    const code = latestOtpCode(fixture.req1.email);
    expect(rows[0]?.codeHash).not.toBe(code);
    expect(rows[0]?.attempts).toBe(0);
    expect(rows[0]?.maxAttempts).toBe(5);
    expect(rows[0]?.consumedAt).toBeNull();
  });

  it("never emails inactive accounts and rejects their existing sessions", async () => {
    await setUserActive(fixture.req1.id, false);
    const response = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", {
        method: "POST",
        body: { email: fixture.req1.email },
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).message).toBe(OTP_MESSAGE);
    expect(getOutbox()).toHaveLength(0);
    expect(await db.select().from(otpCodes).where(eq(otpCodes.userId, fixture.req1.id))).toHaveLength(0);

    const me = await callHandler(meGET, makeRequest("/api/auth/me", { cookie: fixture.cookies.req1 }));
    await expectApiError(me, 401, "UNAUTHENTICATED");
  });

  it("enforces the resend cooldown and only keeps the newest code usable", async () => {
    const post = () =>
      callHandler(
        requestOtpPOST,
        makeRequest("/api/auth/request-otp", { method: "POST", body: { email: fixture.req1.email } }),
      );

    expect((await post()).status).toBe(200);
    expect(getOutbox()).toHaveLength(1);
    const firstCode = latestOtpCode(fixture.req1.email);

    const second = await post();
    expect(second.status).toBe(200);
    expect((await second.json()).message).toBe(OTP_MESSAGE);
    expect(getOutbox()).toHaveLength(1);

    await backdateOtpCooldown(fixture.req1.id);
    expect((await post()).status).toBe(200);
    expect(getOutbox()).toHaveLength(2);
    const secondCode = latestOtpCode(fixture.req1.email);

    const oldVerify = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: fixture.req1.email, code: firstCode },
      }),
    );
    if (firstCode !== secondCode) {
      await expectApiError(oldVerify, 401, "INVALID_CODE");
    }

    const newVerify = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: fixture.req1.email, code: secondCode },
      }),
    );
    expect(newVerify.status).toBe(200);
  });

  it("issues a signed httpOnly session cookie, stores only its hash, and authenticates /me", async () => {
    await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", { method: "POST", body: { email: fixture.req1.email } }),
    );
    const code = latestOtpCode(fixture.req1.email);
    const verify = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: fixture.req1.email, code },
      }),
    );
    expect(verify.status).toBe(200);
    const payload = (await verify.json()) as {
      user: { id: string; email: string; name: string; role: string };
      expiresAt: string;
    };
    expect(payload.user).toEqual({
      id: fixture.req1.id,
      email: fixture.req1.email,
      name: fixture.req1.name,
      role: "requester",
    });
    expect(new Date(payload.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const { header, value } = extractSessionCookie(verify);
    const lowered = header.toLowerCase();
    expect(lowered).toContain("httponly");
    expect(lowered).toContain("samesite=lax");
    expect(lowered).toContain("path=/");
    expect(lowered).toContain("max-age=604800");
    expect(lowered).not.toContain("secure");

    const [tokenPart, signature] = value.split(".");
    expect(tokenPart).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const sessionRows = await db.select().from(sessions).where(eq(sessions.userId, fixture.req1.id));
    expect(sessionRows.length).toBeGreaterThan(0);
    expect(sessionRows.some((row) => row.tokenHash === hashSessionToken(tokenPart ?? ""))).toBe(true);
    for (const row of sessionRows) {
      expect(row.tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(row.tokenHash).not.toBe(tokenPart);
    }

    const otpRows = await db.select().from(otpCodes).where(eq(otpCodes.userId, fixture.req1.id));
    expect(otpRows[0]?.consumedAt).not.toBeNull();

    const cookie = `opsdeck_session=${value}`;
    const me = await callHandler(meGET, makeRequest("/api/auth/me", { cookie }));
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      user: payload.user,
      org: { name: "Test Org" },
    });

    // The code is single-use.
    const replay = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: fixture.req1.email, code },
      }),
    );
    await expectApiError(replay, 401, "INVALID_CODE");
  });

  it("locks out an OTP after five wrong attempts", async () => {
    await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", { method: "POST", body: { email: fixture.req1.email } }),
    );
    const code = latestOtpCode(fixture.req1.email);
    const wrongCode = code === "000000" ? "111111" : "000000";

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await callHandler(
        verifyOtpPOST,
        makeRequest("/api/auth/verify-otp", {
          method: "POST",
          body: { email: fixture.req1.email, code: wrongCode },
        }),
      );
      await expectApiError(response, 401, "INVALID_CODE");
    }

    const rows = await db.select().from(otpCodes).where(eq(otpCodes.userId, fixture.req1.id));
    expect(rows[0]?.attempts).toBe(5);
    expect(rows[0]?.consumedAt).not.toBeNull();

    const correctAfterLockout = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: fixture.req1.email, code },
      }),
    );
    await expectApiError(correctAfterLockout, 401, "INVALID_CODE");
  });

  it("rejects expired codes, unknown emails, and malformed payloads", async () => {
    await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", { method: "POST", body: { email: fixture.req1.email } }),
    );
    const code = latestOtpCode(fixture.req1.email);
    await expireOtps(fixture.req1.id);

    const expired = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: fixture.req1.email, code },
      }),
    );
    await expectApiError(expired, 401, "INVALID_CODE");

    const unknown = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: "nobody@example.com", code: "123456" },
      }),
    );
    await expectApiError(unknown, 401, "INVALID_CODE");

    const badCode = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: fixture.req1.email, code: "12" },
      }),
    );
    await expectApiError(badCode, 422, "VALIDATION_ERROR", "code");

    const badEmail = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", { method: "POST", body: { email: "not-an-email" } }),
    );
    await expectApiError(badEmail, 422, "VALIDATION_ERROR", "email");

    const extraField = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", {
        method: "POST",
        body: { email: fixture.req1.email, role: "admin" },
      }),
    );
    await expectApiError(extraField, 422, "VALIDATION_ERROR");
  });

  it("rate-limits OTP requests per email, including unknown emails", async () => {
    const email = "nobody@example.com";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await callHandler(
        requestOtpPOST,
        makeRequest("/api/auth/request-otp", { method: "POST", body: { email } }),
      );
      expect(response.status).toBe(200);
    }
    const limited = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", { method: "POST", body: { email } }),
    );
    await expectApiError(limited, 429, "RATE_LIMITED");
    const retryAfter = Number(limited.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(900);
  });

  it("revokes the session on logout and clears the cookie", async () => {
    const before = await pool.query("SELECT count(*)::int AS value FROM sessions WHERE user_id = $1", [
      fixture.req1.id,
    ]);
    const logout = await callHandler(
      logoutPOST,
      makeRequest("/api/auth/logout", { method: "POST", cookie: fixture.cookies.req1 }),
    );
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    const cleared = logout.headers.get("set-cookie") ?? "";
    expect(cleared).toMatch(/opsdeck_session=;/);
    expect(cleared.toLowerCase()).toContain("max-age=0");

    const after = await pool.query("SELECT count(*)::int AS value FROM sessions WHERE user_id = $1", [
      fixture.req1.id,
    ]);
    expect(after.rows[0].value).toBe(before.rows[0].value - 1);

    const me = await callHandler(meGET, makeRequest("/api/auth/me", { cookie: fixture.cookies.req1 }));
    await expectApiError(me, 401, "UNAUTHENTICATED");
  });

  it("rejects tampered, missing, and expired session cookies", async () => {
    const missing = await callHandler(meGET, makeRequest("/api/auth/me"));
    await expectApiError(missing, 401, "UNAUTHENTICATED");

    const tampered = fixture.cookies.req1.replace(/.$/, (char) => (char === "A" ? "B" : "A"));
    const tamperedMe = await callHandler(meGET, makeRequest("/api/auth/me", { cookie: tampered }));
    await expectApiError(tamperedMe, 401, "UNAUTHENTICATED");

    const tokenOnly = fixture.cookies.req1.split("=")[1]?.split(".")[0] ?? "";
    const unsignedMe = await callHandler(
      meGET,
      makeRequest("/api/auth/me", { cookie: `opsdeck_session=${tokenOnly}` }),
    );
    await expectApiError(unsignedMe, 401, "UNAUTHENTICATED");

    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [
      fixture.req1.id,
    ]);
    const expiredMe = await callHandler(meGET, makeRequest("/api/auth/me", { cookie: fixture.cookies.req1 }));
    await expectApiError(expiredMe, 401, "UNAUTHENTICATED");
  });

  it("requires authentication on every protected API route", async () => {
    const checks: Array<[unknown, string, Record<string, string> | undefined]> = [
      [ticketsGET, "/api/tickets", undefined],
      [ticketGET, `/api/tickets/${RANDOM_UUID}`, { id: RANDOM_UUID }],
      [assetsGET, "/api/assets", undefined],
      [usersGET, "/api/users", undefined],
      [eventsGET, "/api/events", undefined],
      [downloadGET, `/api/attachments/${RANDOM_UUID}/download`, { id: RANDOM_UUID }],
    ];
    for (const [handler, pathname, params] of checks) {
      const response = await callHandler(handler, makeRequest(pathname), params);
      await expectApiError(response, 401, "UNAUTHENTICATED");
    }
  });

  it("blocks cross-origin auth requests", async () => {
    const evilRequest = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", {
        method: "POST",
        origin: "http://evil.example",
        body: { email: fixture.req1.email },
      }),
    );
    await expectApiError(evilRequest, 403, "CSRF_BLOCKED");
    expect(getOutbox()).toHaveLength(0);

    const crossSite = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
        body: { email: fixture.req1.email },
      }),
    );
    await expectApiError(crossSite, 403, "CSRF_BLOCKED");

    const crossSiteLogout = await callHandler(
      logoutPOST,
      makeRequest("/api/auth/logout", { method: "POST", cookie: fixture.cookies.req1, origin: "http://evil.example" }),
    );
    await expectApiError(crossSiteLogout, 403, "CSRF_BLOCKED");

    const me = await callHandler(meGET, makeRequest("/api/auth/me", { cookie: fixture.cookies.req1 }));
    expect(me.status).toBe(200);
  });
});
