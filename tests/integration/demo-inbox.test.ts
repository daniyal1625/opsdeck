import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pool } from "@/db";
import { POST as requestOtpPOST } from "@/app/api/auth/request-otp/route";
import { POST as verifyOtpPOST } from "@/app/api/auth/verify-otp/route";
import { GET as demoInboxGET } from "@/app/api/demo/inbox/route";
import { resetEnvCacheForTests } from "@/lib/env";
import {
  callHandler,
  createFixture,
  expectApiError,
  makeRequest,
  resetTestState,
  type Fixture,
} from "./helpers";

const ORIGINAL_TRANSPORT = process.env.EMAIL_TRANSPORT;
const ORIGINAL_DEMO_INBOX = process.env.DEMO_INBOX_ENABLED;

function enableDemoInbox(): void {
  process.env.EMAIL_TRANSPORT = "demo";
  process.env.DEMO_INBOX_ENABLED = "true";
  resetEnvCacheForTests();
}

function restoreEnv(): void {
  if (ORIGINAL_TRANSPORT === undefined) delete process.env.EMAIL_TRANSPORT;
  else process.env.EMAIL_TRANSPORT = ORIGINAL_TRANSPORT;
  if (ORIGINAL_DEMO_INBOX === undefined) delete process.env.DEMO_INBOX_ENABLED;
  else process.env.DEMO_INBOX_ENABLED = ORIGINAL_DEMO_INBOX;
  resetEnvCacheForTests();
}

describe("hosted demo inbox", () => {
  let fixture: Fixture;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
  });

  afterEach(() => restoreEnv());

  it("stays disabled by default", async () => {
    const response = await callHandler(demoInboxGET, makeRequest("/api/demo/inbox?email=admin@example.com"));
    await expectApiError(response, 404, "NOT_FOUND");
  });

  it("captures codes only for demo accounts and completes OTP sign-in", async () => {
    enableDemoInbox();
    const request = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", { method: "POST", body: { email: "admin@example.com" } }),
    );
    expect(request.status).toBe(200);

    const inbox = await callHandler(demoInboxGET, makeRequest("/api/demo/inbox?email=admin@example.com"));
    expect(inbox.status).toBe(200);
    const payload = (await inbox.json()) as { email: string; code: string | null; receivedAt: string | null };
    expect(payload.email).toBe("admin@example.com");
    expect(payload.code).toMatch(/^\d{6}$/);
    expect(payload.receivedAt).toBeTruthy();

    const verify = await callHandler(
      verifyOtpPOST,
      makeRequest("/api/auth/verify-otp", {
        method: "POST",
        body: { email: "admin@example.com", code: payload.code },
      }),
    );
    expect(verify.status).toBe(200);

    const otherRequest = await callHandler(
      requestOtpPOST,
      makeRequest("/api/auth/request-otp", { method: "POST", body: { email: fixture.tech1.email } }),
    );
    expect(otherRequest.status).toBe(200);
    const denied = await callHandler(
      demoInboxGET,
      makeRequest(`/api/demo/inbox?email=${encodeURIComponent(fixture.tech1.email)}`),
    );
    await expectApiError(denied, 404, "NOT_FOUND");

    const stored = await pool.query<{ to_email: string }>("SELECT to_email FROM demo_outbox");
    expect(stored.rows.map((row) => row.to_email)).toEqual(["admin@example.com"]);
  });

  it("returns no code until one has been requested and validates input", async () => {
    enableDemoInbox();
    const empty = await callHandler(demoInboxGET, makeRequest("/api/demo/inbox?email=requester@example.com"));
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ email: "requester@example.com", code: null, receivedAt: null });

    const invalid = await callHandler(demoInboxGET, makeRequest("/api/demo/inbox?email=not-an-email"));
    await expectApiError(invalid, 422, "VALIDATION_ERROR");
  });
});
