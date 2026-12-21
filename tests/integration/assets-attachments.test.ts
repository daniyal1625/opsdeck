import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { pool } from "@/db";
import { GET as assetsGET, POST as assetsPOST } from "@/app/api/assets/route";
import { PATCH as assetPATCH, DELETE as assetDELETE } from "@/app/api/assets/[id]/route";
import { POST as ticketsPOST } from "@/app/api/tickets/route";
import { GET as ticketGET, DELETE as ticketDELETE } from "@/app/api/tickets/[id]/route";
import { POST as attachmentsPOST } from "@/app/api/tickets/[id]/attachments/route";
import { GET as downloadGET } from "@/app/api/attachments/[id]/download/route";
import { MAX_ATTACHMENT_BYTES } from "@/lib/constants";
import { getServerEnv } from "@/lib/env";
import type { AssetDTO, TicketDetailDTO } from "@/lib/types";
import {
  callHandler,
  createFixture,
  expectApiError,
  makeRequest,
  resetTestState,
  type Fixture,
  type RequestOptions,
} from "./helpers";

const RANDOM_UUID = "8c2d4e6f-1a3b-4c5d-9e7f-2b4d6f8a0c1e";
const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];

const createAsset = (cookie: string, body: Record<string, unknown>) =>
  callHandler(assetsPOST, makeRequest("/api/assets", { method: "POST", cookie, body }));

const patchAsset = (cookie: string, id: string, body: Record<string, unknown>) =>
  callHandler(assetPATCH, makeRequest(`/api/assets/${id}`, { method: "PATCH", cookie, body }), { id });

const deleteAsset = (cookie: string, id: string) =>
  callHandler(assetDELETE, makeRequest(`/api/assets/${id}`, { method: "DELETE", cookie }), { id });

const listAssets = (cookie: string, query = "") =>
  callHandler(assetsGET, makeRequest(`/api/assets${query}`, { cookie }));

const createTicket = (cookie: string, body: Record<string, unknown>) =>
  callHandler(ticketsPOST, makeRequest("/api/tickets", { method: "POST", cookie, body }));

async function mustCreateTicket(cookie: string, body: Record<string, unknown>): Promise<TicketDetailDTO> {
  const response = await createTicket(cookie, body);
  expect(response.status).toBe(201);
  return ((await response.json()) as { ticket: TicketDetailDTO }).ticket;
}

async function mustCreateAsset(fixture: Fixture, body: Record<string, unknown>): Promise<AssetDTO> {
  const response = await createAsset(fixture.cookies.admin, body);
  expect(response.status).toBe(201);
  return ((await response.json()) as { asset: AssetDTO }).asset;
}

function uploadFile(
  cookie: string | undefined,
  ticketId: string,
  content: string | Uint8Array | number[],
  filename: string,
  type: string,
  extra: Partial<RequestOptions> = {},
): Promise<Response> {
  const bytes = typeof content === "string" ? content : Uint8Array.from(content);
  const form = new FormData();
  form.set("file", new File([bytes], filename, { type }));
  return callHandler(
    attachmentsPOST,
    makeRequest(`/api/tickets/${ticketId}/attachments`, {
      method: "POST",
      cookie,
      body: form,
      ...extra,
    }),
    { id: ticketId },
  );
}

function downloadAttachment(cookie: string | undefined, id: string): Promise<Response> {
  return callHandler(
    downloadGET,
    makeRequest(`/api/attachments/${id}/download`, { cookie }),
    { id },
  );
}

describe("asset registry CRUD and filtering", () => {
  let fixture: Fixture;
  let storageDir: string;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
    storageDir = getServerEnv().storageDir;
  });

  it("uppercases codes, rejects duplicates case-insensitively, and validates fields", async () => {
    const created = await createAsset(fixture.cookies.admin, {
      name: "Rooftop HVAC Unit",
      code: "hvac-100",
      category: "HVAC",
      location: "Roof North",
    });
    expect(created.status).toBe(201);
    const asset = ((await created.json()) as { asset: AssetDTO }).asset;
    expect(asset.code).toBe("HVAC-100");
    expect(asset.name).toBe("Rooftop HVAC Unit");
    expect(asset.category).toBe("HVAC");
    expect(asset.location).toBe("Roof North");
    expect(asset.status).toBe("active");
    expect(asset.notes).toBe("");
    expect(typeof asset.createdAt).toBe("string");
    expect(typeof asset.updatedAt).toBe("string");

    await expectApiError(
      await createAsset(fixture.cookies.admin, { name: "Dup", code: "HVAC-100", category: "HVAC" }),
      409,
      "ASSET_CODE_TAKEN",
    );
    await expectApiError(
      await createAsset(fixture.cookies.admin, { name: "Dup lower", code: "hvac-100", category: "HVAC" }),
      409,
      "ASSET_CODE_TAKEN",
    );

    await expectApiError(
      await createAsset(fixture.cookies.admin, { name: "Bad code", code: "has space", category: "HVAC" }),
      422,
      "VALIDATION_ERROR",
      "code",
    );
    await expectApiError(
      await createAsset(fixture.cookies.admin, { code: "NO-NAME", category: "HVAC" }),
      422,
      "VALIDATION_ERROR",
      "name",
    );
    await expectApiError(
      await createAsset(fixture.cookies.admin, {
        name: "x".repeat(101),
        code: "LONG-NAME",
        category: "HVAC",
      }),
      422,
      "VALIDATION_ERROR",
      "name",
    );
    await expectApiError(
      await createAsset(fixture.cookies.admin, { name: "No category", code: "NO-CAT" }),
      422,
      "VALIDATION_ERROR",
      "category",
    );
    await expectApiError(
      await createAsset(fixture.cookies.admin, {
        name: "Long notes",
        code: "LONG-NOTES",
        category: "HVAC",
        notes: "n".repeat(2001),
      }),
      422,
      "VALIDATION_ERROR",
      "notes",
    );
    await expectApiError(
      await createAsset(fixture.cookies.admin, {
        name: "Bad status",
        code: "BAD-STATUS",
        category: "HVAC",
        status: "broken",
      }),
      422,
      "VALIDATION_ERROR",
      "status",
    );
    await expectApiError(
      await createAsset(fixture.cookies.admin, {
        name: "Extra field",
        code: "EXTRA-1",
        category: "HVAC",
        serialNumber: "123",
      }),
      422,
      "VALIDATION_ERROR",
    );

    const updated = await patchAsset(fixture.cookies.admin, asset.id, {
      status: "in_maintenance",
      location: "Roof South",
      notes: "Filter change due",
    });
    expect(updated.status).toBe(200);
    const updatedAsset = ((await updated.json()) as { asset: AssetDTO }).asset;
    expect(updatedAsset.status).toBe("in_maintenance");
    expect(updatedAsset.location).toBe("Roof South");
    expect(updatedAsset.notes).toBe("Filter change due");
    expect(updatedAsset.code).toBe("HVAC-100");

    const second = await mustCreateAsset(fixture, {
      name: "Forklift Battery",
      code: "FLT-010",
      category: "Fleet",
    });
    await expectApiError(
      await patchAsset(fixture.cookies.admin, asset.id, { code: "flt-010" }),
      409,
      "ASSET_CODE_TAKEN",
    );

    const sameCode = await patchAsset(fixture.cookies.admin, asset.id, { code: "hvac-100" });
    expect(sameCode.status).toBe(200);
    expect(((await sameCode.json()) as { asset: AssetDTO }).asset.code).toBe("HVAC-100");

    await expectApiError(await patchAsset(fixture.cookies.admin, asset.id, {}), 422, "VALIDATION_ERROR");
    await expectApiError(
      await patchAsset(fixture.cookies.admin, asset.id, { status: "broken" }),
      422,
      "VALIDATION_ERROR",
      "status",
    );
    await expectApiError(
      await patchAsset(fixture.cookies.admin, RANDOM_UUID, { name: "Ghost" }),
      404,
      "NOT_FOUND",
    );
    await expectApiError(
      await patchAsset(fixture.cookies.admin, "not-a-uuid", { name: "Ghost" }),
      404,
      "NOT_FOUND",
    );

    const deleted = await deleteAsset(fixture.cookies.admin, second.id);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });
    await expectApiError(await deleteAsset(fixture.cookies.admin, second.id), 404, "NOT_FOUND");
  });

  it("searches, filters, and paginates assets for any authenticated role", async () => {
    await mustCreateAsset(fixture, {
      name: "Rooftop HVAC Unit",
      code: "HVAC-100",
      category: "HVAC",
      location: "Roof North",
    });
    await mustCreateAsset(fixture, {
      name: "Chiller Pump",
      code: "HVAC-200",
      category: "HVAC",
      location: "Basement",
      status: "in_maintenance",
    });
    await mustCreateAsset(fixture, {
      name: "Forklift Battery",
      code: "FLT-010",
      category: "Fleet",
      location: "Warehouse",
      status: "retired",
    });

    const asRequester = async (query: string) => {
      const response = await listAssets(fixture.cookies.req1, query);
      expect(response.status).toBe(200);
      return (await response.json()) as {
        items: AssetDTO[];
        total: number;
        page: number;
        pageSize: number;
        categories: string[];
      };
    };

    const all = await asRequester("");
    expect(all.total).toBe(3);
    expect(all.items.map((asset) => asset.name)).toEqual([
      "Chiller Pump",
      "Forklift Battery",
      "Rooftop HVAC Unit",
    ]);
    expect(all.categories).toEqual(["Fleet", "HVAC"]);

    expect((await asRequester("?q=hvac")).items.map((asset) => asset.code).sort()).toEqual([
      "HVAC-100",
      "HVAC-200",
    ]);
    expect((await asRequester("?q=warehouse")).items.map((asset) => asset.code)).toEqual(["FLT-010"]);
    expect((await asRequester("?q=fleet")).items.map((asset) => asset.code)).toEqual(["FLT-010"]);
    expect((await asRequester("?status=in_maintenance")).items.map((asset) => asset.code)).toEqual([
      "HVAC-200",
    ]);
    expect((await asRequester("?status=retired")).items.map((asset) => asset.code)).toEqual(["FLT-010"]);
    expect((await asRequester("?category=HVAC")).total).toBe(2);
    expect((await asRequester("?category=Fleet&status=active")).total).toBe(0);

    const secondPage = await asRequester("?pageSize=2&page=2");
    expect(secondPage.total).toBe(3);
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.page).toBe(2);
    expect(secondPage.pageSize).toBe(2);

    await expectApiError(
      await listAssets(fixture.cookies.req1, "?status=broken"),
      422,
      "VALIDATION_ERROR",
      "status",
    );
    await expectApiError(
      await listAssets(fixture.cookies.req1, "?pageSize=101"),
      422,
      "VALIDATION_ERROR",
      "pageSize",
    );
  });

  it("unlinks assets from tickets when an asset is deleted", async () => {
    const asset = await mustCreateAsset(fixture, {
      name: "Boiler Unit",
      code: "BLR-010",
      category: "HVAC",
    });
    const ticket = await mustCreateTicket(fixture.cookies.admin, {
      title: "Inspection round",
      description: "Check the boiler.",
      assetId: asset.id,
    });
    expect(ticket.asset?.id).toBe(asset.id);

    expect((await deleteAsset(fixture.cookies.admin, asset.id)).status).toBe(200);

    const response = await callHandler(
      ticketGET,
      makeRequest(`/api/tickets/${ticket.id}`, { cookie: fixture.cookies.admin }),
      { id: ticket.id },
    );
    expect(response.status).toBe(200);
    const detail = ((await response.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(detail.assetId).toBeNull();
    expect(detail.asset).toBeNull();
  });

  it("keeps the upload directory clean between tests", async () => {
    expect(await readdir(storageDir)).toEqual([]);
  });
});

describe("attachments", () => {
  let fixture: Fixture;
  let ticket1: TicketDetailDTO;
  let ticket2: TicketDetailDTO;
  let storageDir: string;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
    storageDir = getServerEnv().storageDir;
    ticket1 = await mustCreateTicket(fixture.cookies.req1, {
      title: "Leaking valve",
      description: "Coolant dripping near the pump.",
    });
    ticket2 = await mustCreateTicket(fixture.cookies.req2, {
      title: "Flickering light",
      description: "Lobby light flickers every evening.",
    });
  });

  it("stores uploads under random keys and serves them as hardened attachments", async () => {
    const upload = await uploadFile(fixture.cookies.req1, ticket1.id, PNG_BYTES, "diagram.png", "image/png");
    expect(upload.status).toBe(201);
    const payload = (await upload.json()) as {
      attachment: {
        id: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
        createdAt: string;
        uploadedBy: { id: string; name: string };
      };
    };
    const attachment = payload.attachment;
    expect(attachment.originalName).toBe("diagram.png");
    expect(attachment.mimeType).toBe("image/png");
    expect(attachment.sizeBytes).toBe(PNG_BYTES.length);
    expect(attachment.uploadedBy).toEqual({ id: fixture.req1.id, name: "Riley Requester" });
    expect("storageKey" in (attachment as unknown as Record<string, unknown>)).toBe(false);
    expect(JSON.stringify(payload)).not.toContain("storageKey");

    const rows = await pool.query<{
      storage_key: string;
      original_name: string;
      mime_type: string;
      uploaded_by_id: string;
    }>(
      "SELECT storage_key, original_name, mime_type, uploaded_by_id FROM ticket_attachments WHERE id = $1",
      [attachment.id],
    );
    expect(rows.rowCount).toBe(1);
    const row = rows.rows[0];
    expect(row?.storage_key).toMatch(/^[a-f0-9]{32}\.png$/);
    expect(row?.storage_key).not.toContain("diagram");
    expect(row?.original_name).toBe("diagram.png");
    expect(row?.mime_type).toBe("image/png");
    expect(row?.uploaded_by_id).toBe(fixture.req1.id);

    expect(await readdir(storageDir)).toEqual([row?.storage_key]);
    const onDisk = await readFile(path.join(storageDir, row?.storage_key ?? ""));
    expect([...onDisk]).toEqual(PNG_BYTES);

    const download = await downloadAttachment(fixture.cookies.req1, attachment.id);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("image/png");
    expect(download.headers.get("content-disposition")).toBe(
      `attachment; filename="diagram.png"; filename*=UTF-8''diagram.png`,
    );
    expect(download.headers.get("x-content-type-options")).toBe("nosniff");
    expect(download.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    expect(download.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(download.headers.get("content-length")).toBe(String(PNG_BYTES.length));
    expect([...new Uint8Array(await download.arrayBuffer())]).toEqual(PNG_BYTES);

    expect((await downloadAttachment(fixture.cookies.admin, attachment.id)).status).toBe(200);
    expect((await downloadAttachment(fixture.cookies.tech1, attachment.id)).status).toBe(200);
    await expectApiError(await downloadAttachment(fixture.cookies.req2, attachment.id), 404, "NOT_FOUND");
    await expectApiError(await downloadAttachment(undefined, attachment.id), 401, "UNAUTHENTICATED");
    await expectApiError(await downloadAttachment(fixture.cookies.admin, RANDOM_UUID), 404, "NOT_FOUND");
    await expectApiError(await downloadAttachment(fixture.cookies.admin, "not-a-uuid"), 404, "NOT_FOUND");

    const detailResponse = await callHandler(
      ticketGET,
      makeRequest(`/api/tickets/${ticket1.id}`, { cookie: fixture.cookies.req1 }),
      { id: ticket1.id },
    );
    const detail = ((await detailResponse.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(detail.attachments).toHaveLength(1);
    expect(detail.attachments[0]?.originalName).toBe("diagram.png");
    expect(detail.attachments[0]?.uploadedBy).toEqual({ id: fixture.req1.id, name: "Riley Requester" });
  });

  it("sanitizes hostile filenames and keeps every file inside the upload root", async () => {
    const hostile = await uploadFile(
      fixture.cookies.req2,
      ticket2.id,
      "plain status log\n",
      "..\\..\\..\\evil report.txt",
      "text/plain",
    );
    expect(hostile.status).toBe(201);
    const hostileAttachment = ((await hostile.json()) as { attachment: { id: string; originalName: string } })
      .attachment;
    expect(hostileAttachment.originalName).toBe("evil report.txt");

    const traversal = await uploadFile(
      fixture.cookies.req2,
      ticket2.id,
      "another log line\n",
      "../../etc/passwd.txt",
      "text/plain",
    );
    expect(traversal.status).toBe(201);
    const traversalAttachment = ((await traversal.json()) as { attachment: { id: string; originalName: string } })
      .attachment;
    expect(traversalAttachment.originalName).toBe("passwd.txt");

    const rows = await pool.query<{ id: string; storage_key: string }>(
      "SELECT id, storage_key FROM ticket_attachments WHERE ticket_id = $1 ORDER BY created_at",
      [ticket2.id],
    );
    expect(rows.rowCount).toBe(2);
    for (const row of rows.rows) {
      expect(row.storage_key).toMatch(/^[a-f0-9]{32}\.txt$/);
    }

    const stored = await readdir(storageDir);
    expect(stored.sort()).toEqual(rows.rows.map((row) => row.storage_key).sort());
    const parentEntries = await readdir(path.resolve(storageDir, ".."));
    expect(parentEntries.filter((entry) => entry.toLowerCase().includes("evil"))).toEqual([]);

    const download = await downloadAttachment(fixture.cookies.req2, hostileAttachment.id);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("text/plain");
    expect(download.headers.get("content-disposition")).toContain('attachment; filename="evil report.txt"');
    expect(await download.text()).toBe("plain status log\n");

    const traversalDownload = await downloadAttachment(fixture.cookies.req2, traversalAttachment.id);
    expect(traversalDownload.status).toBe(200);
    expect(traversalDownload.headers.get("content-disposition")).toContain('filename="passwd.txt"');
    expect(await traversalDownload.text()).toBe("another log line\n");
  });

  it("refuses to serve tampered or missing storage keys", async () => {
    const upload = await uploadFile(fixture.cookies.req1, ticket1.id, PNG_BYTES, "diagram.png", "image/png");
    const attachment = ((await upload.json()) as { attachment: { id: string } }).attachment;

    await pool.query("UPDATE ticket_attachments SET storage_key = $1 WHERE id = $2", [
      "../../package.json",
      attachment.id,
    ]);
    await expectApiError(await downloadAttachment(fixture.cookies.req1, attachment.id), 404, "NOT_FOUND");

    await pool.query("UPDATE ticket_attachments SET storage_key = $1 WHERE id = $2", [
      `${"a".repeat(32)}.png`,
      attachment.id,
    ]);
    await expectApiError(await downloadAttachment(fixture.cookies.req1, attachment.id), 404, "NOT_FOUND");
  });

  it("removes attachment files from disk when a ticket is deleted", async () => {
    const upload = await uploadFile(fixture.cookies.req1, ticket1.id, PNG_BYTES, "diagram.png", "image/png");
    const attachment = ((await upload.json()) as { attachment: { id: string } }).attachment;
    const rows = await pool.query<{ storage_key: string }>(
      "SELECT storage_key FROM ticket_attachments WHERE id = $1",
      [attachment.id],
    );
    const filePath = path.join(storageDir, rows.rows[0]?.storage_key ?? "");
    await access(filePath);

    const deleted = await callHandler(
      ticketDELETE,
      makeRequest(`/api/tickets/${ticket1.id}`, { method: "DELETE", cookie: fixture.cookies.admin }),
      { id: ticket1.id },
    );
    expect(deleted.status).toBe(200);

    await expect(access(filePath)).rejects.toThrow();
    const remaining = await pool.query("SELECT count(*)::int AS value FROM ticket_attachments WHERE id = $1", [
      attachment.id,
    ]);
    expect(remaining.rows[0].value).toBe(0);
    expect(await readdir(storageDir)).toEqual([]);
    await expectApiError(await downloadAttachment(fixture.cookies.admin, attachment.id), 404, "NOT_FOUND");
  });

  it("rejects unsupported, mismatched, empty, and oversized uploads without writing files", async () => {
    const cases: Array<[string | Uint8Array | number[], string, string, number, string]> = [
      ["<html><script>alert(1)</script></html>", "note.txt", "text/plain", 415, "CONTENT_MISMATCH"],
      ["<svg xmlns='http://www.w3.org/2000/svg'></svg>", "note.txt", "text/plain", 415, "CONTENT_MISMATCH"],
      ["<svg onload=alert(1)>", "x.svg", "image/svg+xml", 415, "UNSUPPORTED_TYPE"],
      ["<html></html>", "x.html", "text/html", 415, "UNSUPPORTED_TYPE"],
      [PNG_BYTES, "fake.pdf", "application/pdf", 415, "CONTENT_MISMATCH"],
      ["plain text pretending to be a png", "x.png", "image/png", 415, "CONTENT_MISMATCH"],
      ["hello\u0000world", "bin.txt", "text/plain", 415, "CONTENT_MISMATCH"],
      [[0xc3, 0x28, 0x41], "bad.txt", "text/plain", 415, "CONTENT_MISMATCH"],
      ["", "empty.txt", "text/plain", 422, "EMPTY_FILE"],
      ["a".repeat(MAX_ATTACHMENT_BYTES + 1), "big.txt", "text/plain", 413, "ATTACHMENT_TOO_LARGE"],
    ];

    for (const [content, filename, type, status, code] of cases) {
      const response = await uploadFile(fixture.cookies.req1, ticket1.id, content, filename, type);
      await expectApiError(response, status, code);
    }

    const count = await pool.query("SELECT count(*)::int AS value FROM ticket_attachments");
    expect(count.rows[0].value).toBe(0);
    expect(await readdir(storageDir)).toEqual([]);

    const txt = await uploadFile(fixture.cookies.req1, ticket1.id, "Line one\nLine two\n", "notes.txt", "text/plain");
    expect(txt.status).toBe(201);
    const csv = await uploadFile(
      fixture.cookies.req1,
      ticket1.id,
      "asset,status\nHVAC-1,active\n",
      "assets.csv",
      "text/csv",
    );
    expect(csv.status).toBe(201);
    const csvAttachment = ((await csv.json()) as { attachment: { mimeType: string; id: string } }).attachment;
    expect(csvAttachment.mimeType).toBe("text/csv");

    const storedRows = await pool.query<{ id: string; storage_key: string }>(
      "SELECT id, storage_key FROM ticket_attachments",
    );
    const storedKey = storedRows.rows.find((row) => row.id === csvAttachment.id)?.storage_key;
    expect(storedKey).toMatch(/^[a-f0-9]{32}\.csv$/);
  });

  it("requires an authenticated, same-origin multipart upload", async () => {
    const jsonAttempt = await callHandler(
      attachmentsPOST,
      makeRequest(`/api/tickets/${ticket1.id}/attachments`, {
        method: "POST",
        cookie: fixture.cookies.req1,
        body: { file: "not multipart" },
      }),
      { id: ticket1.id },
    );
    await expectApiError(jsonAttempt, 415, "UNSUPPORTED_MEDIA_TYPE");

    const missingFileForm = new FormData();
    missingFileForm.set("note", "no file here");
    const missingFile = await callHandler(
      attachmentsPOST,
      makeRequest(`/api/tickets/${ticket1.id}/attachments`, {
        method: "POST",
        cookie: fixture.cookies.req1,
        body: missingFileForm,
      }),
      { id: ticket1.id },
    );
    await expectApiError(missingFile, 422, "VALIDATION_ERROR", "file");

    const unauthenticated = await uploadFile(undefined, ticket1.id, "hello", "note.txt", "text/plain");
    await expectApiError(unauthenticated, 401, "UNAUTHENTICATED");

    const crossOrigin = await uploadFile(
      fixture.cookies.req1,
      ticket1.id,
      "hello",
      "note.txt",
      "text/plain",
      { origin: "http://evil.example" },
    );
    await expectApiError(crossOrigin, 403, "CSRF_BLOCKED");

    const count = await pool.query("SELECT count(*)::int AS value FROM ticket_attachments");
    expect(count.rows[0].value).toBe(0);
    expect(await readdir(storageDir)).toEqual([]);
  });
});
