import { beforeEach, describe, expect, it } from "vitest";
import { GET as ticketsGET, POST as ticketsPOST } from "@/app/api/tickets/route";
import { GET as assetsGET, POST as assetsPOST } from "@/app/api/assets/route";
import { GET as eventsGET } from "@/app/api/events/route";
import { checkRateLimit } from "@/lib/rate-limit";
import { MAX_JSON_BODY_BYTES } from "@/lib/constants";
import type { AssetDTO, TicketDetailDTO } from "@/lib/types";
import {
  callHandler,
  createFixture,
  expectApiError,
  makeRequest,
  readStreamUntil,
  resetTestState,
  type Fixture,
} from "./helpers";

const ASSET_BODY = { name: "Rack UPS", code: "UPS-01", category: "Power" };

describe("request hardening", () => {
  let fixture: Fixture;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
  });

  it("rejects oversized JSON bodies before parsing or writing", async () => {
    const oversized = await callHandler(
      ticketsPOST,
      makeRequest("/api/tickets", {
        method: "POST",
        cookie: fixture.cookies.admin,
        rawBody: JSON.stringify({ title: "Big", description: "x".repeat(MAX_JSON_BODY_BYTES + 1024) }),
        headers: { "content-type": "application/json" },
      }),
    );
    await expectApiError(oversized, 413, "PAYLOAD_TOO_LARGE");

    const declared = await callHandler(
      ticketsPOST,
      makeRequest("/api/tickets", {
        method: "POST",
        cookie: fixture.cookies.admin,
        rawBody: "{}",
        headers: { "content-type": "application/json", "content-length": String(MAX_JSON_BODY_BYTES + 1) },
      }),
    );
    await expectApiError(declared, 413, "PAYLOAD_TOO_LARGE");

    const arrayBody = await callHandler(
      ticketsPOST,
      makeRequest("/api/tickets", {
        method: "POST",
        cookie: fixture.cookies.admin,
        rawBody: "[]",
        headers: { "content-type": "application/json" },
      }),
    );
    await expectApiError(arrayBody, 422, "VALIDATION_ERROR");

    const list = await callHandler(ticketsGET, makeRequest("/api/tickets", { cookie: fixture.cookies.admin }));
    expect(((await list.json()) as { total: number }).total).toBe(0);
  });

  it("blocks cross-site mutations and accepts same-origin or header-less clients", async () => {
    const attempts: Array<[Partial<Parameters<typeof makeRequest>[1]>, number, string]> = [
      [{ origin: "http://evil.example" }, 403, "CSRF_BLOCKED"],
      [{ origin: "http://localhost:3001" }, 403, "CSRF_BLOCKED"],
      [{ origin: "http://localhost:3000.evil.example" }, 403, "CSRF_BLOCKED"],
      [{ origin: "null" }, 403, "CSRF_BLOCKED"],
      [{ origin: "javascript:alert(1)" }, 403, "CSRF_BLOCKED"],
      [{ headers: { "sec-fetch-site": "cross-site" } }, 403, "CSRF_BLOCKED"],
      [{ headers: { "sec-fetch-site": "same-site" } }, 403, "CSRF_BLOCKED"],
    ];
    for (const [options, status, code] of attempts) {
      const response = await callHandler(
        assetsPOST,
        makeRequest("/api/assets", { method: "POST", cookie: fixture.cookies.admin, body: ASSET_BODY, ...options }),
      );
      await expectApiError(response, status, code);
    }

    const sameOrigin = await callHandler(
      assetsPOST,
      makeRequest("/api/assets", { method: "POST", cookie: fixture.cookies.admin, body: ASSET_BODY }),
    );
    expect(sameOrigin.status).toBe(201);

    const headerless = await callHandler(
      assetsPOST,
      makeRequest("/api/assets", {
        method: "POST",
        cookie: fixture.cookies.admin,
        body: { name: "Backup Generator", code: "GEN-01", category: "Power" },
        origin: null,
        headers: { "sec-fetch-site": "" },
      }),
    );
    expect(headerless.status).toBe(201);

    const publicHost = await callHandler(
      assetsPOST,
      makeRequest("/api/assets", {
        method: "POST",
        cookie: fixture.cookies.admin,
        body: { name: "Direct Host Asset", code: "HOST-01", category: "Power" },
        origin: "http://public.example:8080",
        headers: { host: "public.example:8080" },
      }),
    );
    expect(publicHost.status).toBe(201);

    const list = await callHandler(assetsGET, makeRequest("/api/assets", { cookie: fixture.cookies.admin }));
    expect(((await list.json()) as { total: number }).total).toBe(3);
  });

  it("rate-limits authenticated mutations per user", async () => {
    for (let index = 0; index < 120; index += 1) {
      expect(checkRateLimit(`mutation:${fixture.admin.id}`, 120, 60_000).allowed).toBe(true);
    }
    const limited = await callHandler(
      assetsPOST,
      makeRequest("/api/assets", { method: "POST", cookie: fixture.cookies.admin, body: ASSET_BODY }),
    );
    await expectApiError(limited, 429, "RATE_LIMITED");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);

    const otherUser = await callHandler(
      ticketsPOST,
      makeRequest("/api/tickets", {
        method: "POST",
        cookie: fixture.cookies.req1,
        body: { title: "Unaffected user", description: "Separate bucket." },
      }),
    );
    expect(otherUser.status).toBe(201);

    const assets = await callHandler(assetsGET, makeRequest("/api/assets", { cookie: fixture.cookies.admin }));
    expect(((await assets.json()) as { total: number }).total).toBe(0);
  });
});

describe("SSE stream payload minimisation", () => {
  let fixture: Fixture;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
  });

  it("streams minimal ticket.created events to authenticated subscribers", async () => {
    const controller = new AbortController();
    const response = await callHandler(
      eventsGET,
      makeRequest("/api/events", { cookie: fixture.cookies.admin, signal: controller.signal }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    expect(response.body).not.toBeNull();
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();

    try {
      const initial = await readStreamUntil(reader, (text) => text.includes(": connected"));
      expect(initial).toContain("retry: 3000\n\n: connected\n\n");

      const created = await callHandler(
        ticketsPOST,
        makeRequest("/api/tickets", {
          method: "POST",
          cookie: fixture.cookies.req1,
          body: { title: "Confidential title", description: "Private description body" },
        }),
      );
      expect(created.status).toBe(201);
      const ticket = ((await created.json()) as { ticket: TicketDetailDTO }).ticket;

      const chunk = await readStreamUntil(reader, (text) => text.includes(ticket.id));
      expect(chunk).toContain("event: ticket");
      for (const forbidden of [
        "ownerId",
        "Confidential title",
        "Private description",
        "req1@example.com",
        "Riley Requester",
        "createdById",
      ]) {
        expect(chunk).not.toContain(forbidden);
      }
      const dataLine = chunk
        .split("\n")
        .find((line) => line.startsWith("data: ") && line.includes(ticket.id));
      expect(dataLine).toBeDefined();
      const event = JSON.parse((dataLine ?? "").slice("data: ".length)) as Record<string, unknown>;
      expect(Object.keys(event).sort()).toEqual(["at", "ticketId", "type"]);
      expect(event.type).toBe("ticket.created");
      expect(event.ticketId).toBe(ticket.id);
      expect(Number.isNaN(Date.parse(String(event.at)))).toBe(false);
    } finally {
      controller.abort();
      await reader.cancel().catch(() => undefined);
    }
  });

  it("delivers asset events and a requester's own ticket events without leaking content", async () => {
    const controller = new AbortController();
    const response = await callHandler(
      eventsGET,
      makeRequest("/api/events", { cookie: fixture.cookies.req1, signal: controller.signal }),
    );
    expect(response.status).toBe(200);
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();

    try {
      await readStreamUntil(reader, (text) => text.includes(": connected"));

      const assetResponse = await callHandler(
        assetsPOST,
        makeRequest("/api/assets", { method: "POST", cookie: fixture.cookies.admin, body: ASSET_BODY }),
      );
      expect(assetResponse.status).toBe(201);
      const asset = ((await assetResponse.json()) as { asset: AssetDTO }).asset;

      const assetChunk = await readStreamUntil(reader, (text) => text.includes(asset.id));
      expect(assetChunk).toContain("event: asset");
      expect(assetChunk).toContain('"type":"asset.created"');
      for (const forbidden of ["Rack UPS", "UPS-01", "Power", "name", "code"]) {
        expect(assetChunk).not.toContain(forbidden);
      }
      const assetData = assetChunk
        .split("\n")
        .find((line) => line.startsWith("data: ") && line.includes(asset.id));
      const assetEvent = JSON.parse((assetData ?? "").slice("data: ".length)) as Record<string, unknown>;
      expect(Object.keys(assetEvent).sort()).toEqual(["assetId", "at", "type"]);
      expect(assetEvent.assetId).toBe(asset.id);

      const ticketResponse = await callHandler(
        ticketsPOST,
        makeRequest("/api/tickets", {
          method: "POST",
          cookie: fixture.cookies.req1,
          body: { title: "Own ticket title", description: "Own ticket body" },
        }),
      );
      expect(ticketResponse.status).toBe(201);
      const ticket = ((await ticketResponse.json()) as { ticket: TicketDetailDTO }).ticket;
      const ticketChunk = await readStreamUntil(reader, (text) => text.includes(ticket.id));
      expect(ticketChunk).toContain("event: ticket");
      expect(ticketChunk).not.toContain("Own ticket title");
      expect(ticketChunk).not.toContain("ownerId");
      expect(ticketChunk).not.toContain(fixture.req1.id);
    } finally {
      controller.abort();
      await reader.cancel().catch(() => undefined);
    }
  });
});
