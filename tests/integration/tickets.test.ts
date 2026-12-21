import { beforeEach, describe, expect, it } from "vitest";
import { pool } from "@/db";
import { POST as ticketsPOST, GET as ticketsGET } from "@/app/api/tickets/route";
import {
  GET as ticketGET,
  PATCH as ticketPATCH,
  DELETE as ticketDELETE,
} from "@/app/api/tickets/[id]/route";
import { PATCH as statusPATCH } from "@/app/api/tickets/[id]/status/route";
import { POST as commentsPOST } from "@/app/api/tickets/[id]/comments/route";
import { POST as attachmentsPOST } from "@/app/api/tickets/[id]/attachments/route";
import { GET as assetsGET, POST as assetsPOST } from "@/app/api/assets/route";
import { PATCH as assetPATCH, DELETE as assetDELETE } from "@/app/api/assets/[id]/route";
import { GET as usersGET } from "@/app/api/users/route";
import type { AssetDTO, TicketDetailDTO, TicketSummaryDTO } from "@/lib/types";
import {
  callHandler,
  createFixture,
  expectApiError,
  makeRequest,
  resetTestState,
  setUserActive,
  type Fixture,
} from "./helpers";

const RANDOM_UUID = "0f4a2c1e-7b3d-4f9a-8c2e-5d1b6a9f3e70";

const createAsset = (cookie: string, body: Record<string, unknown>) =>
  callHandler(assetsPOST, makeRequest("/api/assets", { method: "POST", cookie, body }));

const createTicket = (cookie: string, body: Record<string, unknown>) =>
  callHandler(ticketsPOST, makeRequest("/api/tickets", { method: "POST", cookie, body }));

const listTickets = (cookie: string, query = "") =>
  callHandler(ticketsGET, makeRequest(`/api/tickets${query}`, { cookie }));

const getTicket = (cookie: string, id: string) =>
  callHandler(ticketGET, makeRequest(`/api/tickets/${id}`, { cookie }), { id });

const patchTicket = (cookie: string, id: string, body: Record<string, unknown>) =>
  callHandler(ticketPATCH, makeRequest(`/api/tickets/${id}`, { method: "PATCH", cookie, body }), { id });

const deleteTicket = (cookie: string, id: string) =>
  callHandler(ticketDELETE, makeRequest(`/api/tickets/${id}`, { method: "DELETE", cookie }), { id });

const changeStatus = (cookie: string, id: string, body: unknown) =>
  callHandler(
    statusPATCH,
    makeRequest(`/api/tickets/${id}/status`, { method: "PATCH", cookie, body }),
    { id },
  );

const postComment = (cookie: string, id: string, body: unknown) =>
  callHandler(
    commentsPOST,
    makeRequest(`/api/tickets/${id}/comments`, { method: "POST", cookie, body }),
    { id },
  );

async function mustCreateAsset(fixture: Fixture, payload: Record<string, unknown>): Promise<AssetDTO> {
  const response = await createAsset(fixture.cookies.admin, payload);
  expect(response.status).toBe(201);
  return ((await response.json()) as { asset: AssetDTO }).asset;
}

async function mustCreateTicket(cookie: string, body: Record<string, unknown>): Promise<TicketDetailDTO> {
  const response = await createTicket(cookie, body);
  expect(response.status).toBe(201);
  return ((await response.json()) as { ticket: TicketDetailDTO }).ticket;
}

describe("ticket creation and assignment rules", () => {
  let fixture: Fixture;
  let assetA: AssetDTO;
  let assetB: AssetDTO;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
    assetA = await mustCreateAsset(fixture, {
      name: "Rooftop HVAC Unit",
      code: "HVAC-100",
      category: "HVAC",
      location: "Roof North",
    });
    assetB = await mustCreateAsset(fixture, {
      name: "Chiller Pump",
      code: "HVAC-200",
      category: "HVAC",
      location: "Basement",
    });
  });

  it("lets every role create tickets but only admins assign them", async () => {
    const requesterAssign = await createTicket(fixture.cookies.req1, {
      title: "Leaking valve",
      description: "Coolant dripping near the pump.",
      assignedToId: fixture.tech1.id,
    });
    await expectApiError(requesterAssign, 403, "FORBIDDEN");

    const requesterTicket = await mustCreateTicket(fixture.cookies.req1, {
      title: "Leaking valve",
      description: "Coolant dripping near the pump.",
      priority: "high",
      assetId: assetA.id,
    });
    expect(requesterTicket.status).toBe("open");
    expect(requesterTicket.priority).toBe("high");
    expect(requesterTicket.createdById).toBe(fixture.req1.id);
    expect(requesterTicket.createdBy).toEqual({
      id: fixture.req1.id,
      name: "Riley Requester",
      email: "req1@example.com",
      role: "requester",
    });
    expect(requesterTicket.assignedToId).toBeNull();
    expect(requesterTicket.assignee).toBeNull();
    expect(requesterTicket.asset).toEqual({
      id: assetA.id,
      name: "Rooftop HVAC Unit",
      code: "HVAC-100",
      location: "Roof North",
    });
    expect(requesterTicket.resolvedAt).toBeNull();
    expect(requesterTicket.closedAt).toBeNull();
    expect(requesterTicket.comments).toEqual([]);
    expect(requesterTicket.attachments).toEqual([]);

    const techAssign = await createTicket(fixture.cookies.tech1, {
      title: "Tech self assign",
      description: "Should not be allowed.",
      assignedToId: fixture.tech1.id,
    });
    await expectApiError(techAssign, 403, "FORBIDDEN");

    const techTicket = await mustCreateTicket(fixture.cookies.tech1, {
      title: "Noisy bearing",
      description: "Grinding noise on startup.",
    });
    expect(techTicket.createdById).toBe(fixture.tech1.id);
    expect(techTicket.assignedToId).toBeNull();
    expect(techTicket.priority).toBe("medium");

    const secondRequesterTicket = await mustCreateTicket(fixture.cookies.req2, {
      title: "Flickering light",
      description: "Lobby light flickers every evening.",
    });
    expect(secondRequesterTicket.createdById).toBe(fixture.req2.id);

    const adminTicket = await mustCreateTicket(fixture.cookies.admin, {
      title: "Quarterly inspection",
      description: "Schedule the quarterly inspection.",
      priority: "urgent",
      assetId: assetB.id,
      assignedToId: fixture.tech1.id,
    });
    expect(adminTicket.assignedToId).toBe(fixture.tech1.id);
    expect(adminTicket.assignee).toEqual({
      id: fixture.tech1.id,
      name: "Tessa Tech",
      email: "tech1@example.com",
    });
    expect(adminTicket.asset?.id).toBe(assetB.id);
  });

  it("only allows assignment to active technicians and links to existing assets", async () => {
    const toRequester = await createTicket(fixture.cookies.admin, {
      title: "Bad assignment",
      description: "Requesters cannot be assignees.",
      assignedToId: fixture.req1.id,
    });
    await expectApiError(toRequester, 422, "VALIDATION_ERROR", "assignedToId");

    await setUserActive(fixture.tech2.id, false);
    const toInactive = await createTicket(fixture.cookies.admin, {
      title: "Inactive assignment",
      description: "Inactive technicians cannot be assignees.",
      assignedToId: fixture.tech2.id,
    });
    await expectApiError(toInactive, 422, "VALIDATION_ERROR", "assignedToId");

    const badAsset = await createTicket(fixture.cookies.admin, {
      title: "Missing asset",
      description: "Asset does not exist.",
      assetId: RANDOM_UUID,
    });
    await expectApiError(badAsset, 422, "VALIDATION_ERROR", "assetId");

    const badAssigneeId = await createTicket(fixture.cookies.admin, {
      title: "Malformed assignee",
      description: "Not a uuid.",
      assignedToId: "not-a-uuid",
    });
    await expectApiError(badAssigneeId, 422, "VALIDATION_ERROR", "assignedToId");
  });

  it("validates ticket payloads, media types, and field caps", async () => {
    const missingTitle = await createTicket(fixture.cookies.req1, { description: "No title" });
    await expectApiError(missingTitle, 422, "VALIDATION_ERROR", "title");

    const longTitle = await createTicket(fixture.cookies.req1, {
      title: "a".repeat(141),
      description: "Too long",
    });
    await expectApiError(longTitle, 422, "VALIDATION_ERROR", "title");

    const longDescription = await createTicket(fixture.cookies.req1, {
      title: "Long description",
      description: "b".repeat(5001),
    });
    await expectApiError(longDescription, 422, "VALIDATION_ERROR", "description");

    const blankTitle = await createTicket(fixture.cookies.req1, {
      title: "   ",
      description: "Blank title",
    });
    await expectApiError(blankTitle, 422, "VALIDATION_ERROR", "title");

    const badPriority = await createTicket(fixture.cookies.req1, {
      title: "Bad priority",
      description: "Unknown priority",
      priority: "critical",
    });
    await expectApiError(badPriority, 422, "VALIDATION_ERROR", "priority");

    const extraField = await createTicket(fixture.cookies.req1, {
      title: "Extra field",
      description: "Unexpected property",
      status: "closed",
    });
    await expectApiError(extraField, 422, "VALIDATION_ERROR");

    const wrongType = await callHandler(
      ticketsPOST,
      makeRequest("/api/tickets", {
        method: "POST",
        cookie: fixture.cookies.req1,
        rawBody: JSON.stringify({ title: "x", description: "y" }),
        headers: { "content-type": "text/plain" },
      }),
    );
    await expectApiError(wrongType, 415, "UNSUPPORTED_MEDIA_TYPE");

    const badJson = await callHandler(
      ticketsPOST,
      makeRequest("/api/tickets", {
        method: "POST",
        cookie: fixture.cookies.req1,
        rawBody: "{not json",
        headers: { "content-type": "application/json" },
      }),
    );
    await expectApiError(badJson, 400, "INVALID_JSON");

    const created = await mustCreateTicket(fixture.cookies.req1, {
      title: "  Trimmed title  ",
      description: "  Trimmed description  ",
    });
    expect(created.title).toBe("Trimmed title");
    expect(created.description).toBe("Trimmed description");
  });
});

describe("ticket visibility scoping", () => {
  let fixture: Fixture;
  let asset: AssetDTO;
  let req1Ticket: TicketDetailDTO;
  let req2Ticket: TicketDetailDTO;
  let adminTicket: TicketDetailDTO;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
    asset = await mustCreateAsset(fixture, {
      name: "Boiler Unit",
      code: "BLR-010",
      category: "HVAC",
    });
    req1Ticket = await mustCreateTicket(fixture.cookies.req1, {
      title: "Req1 leak",
      description: "Water on the floor.",
      priority: "high",
    });
    req2Ticket = await mustCreateTicket(fixture.cookies.req2, {
      title: "Second issue",
      description: "Lights flicker in hallway.",
      priority: "low",
    });
    adminTicket = await mustCreateTicket(fixture.cookies.admin, {
      title: "Inspection round",
      description: "Quarterly walkthrough.",
      priority: "urgent",
      assetId: asset.id,
      assignedToId: fixture.tech1.id,
    });
  });

  it("scopes ticket lists and detail by role", async () => {
    const req1List = (await (await listTickets(fixture.cookies.req1)).json()) as {
      items: TicketSummaryDTO[];
      total: number;
    };
    expect(req1List.total).toBe(1);
    expect(req1List.items.map((item) => item.id)).toEqual([req1Ticket.id]);
    expect(req1List.items[0]?.createdBy?.id).toBe(fixture.req1.id);
    expect(req1List.items[0]?.commentCount).toBe(0);
    expect(req1List.items[0]?.attachmentCount).toBe(0);

    const req2List = (await (await listTickets(fixture.cookies.req2)).json()) as {
      items: TicketSummaryDTO[];
      total: number;
    };
    expect(req2List.total).toBe(1);
    expect(req2List.items.map((item) => item.id)).toEqual([req2Ticket.id]);

    const adminList = (await (await listTickets(fixture.cookies.admin)).json()) as {
      items: TicketSummaryDTO[];
      total: number;
    };
    expect(adminList.total).toBe(3);
    const techList = (await (await listTickets(fixture.cookies.tech1)).json()) as { total: number };
    expect(techList.total).toBe(3);

    await expectApiError(await getTicket(fixture.cookies.req1, req2Ticket.id), 404, "NOT_FOUND");
    await expectApiError(await getTicket(fixture.cookies.req1, adminTicket.id), 404, "NOT_FOUND");
    await expectApiError(await getTicket(fixture.cookies.req2, req1Ticket.id), 404, "NOT_FOUND");

    expect((await getTicket(fixture.cookies.req1, req1Ticket.id)).status).toBe(200);
    expect((await getTicket(fixture.cookies.admin, req1Ticket.id)).status).toBe(200);
    expect((await getTicket(fixture.cookies.tech1, req2Ticket.id)).status).toBe(200);

    const scopedSearch = (await (
      await listTickets(fixture.cookies.req1, "?q=Second")
    ).json()) as { total: number; items: TicketSummaryDTO[] };
    expect(scopedSearch.total).toBe(0);
    expect(scopedSearch.items).toEqual([]);
  });

  it("supports filters and pagination for privileged roles", async () => {
    const asList = async (query: string) =>
      (await (await listTickets(fixture.cookies.admin, query)).json()) as {
        items: TicketSummaryDTO[];
        total: number;
        page: number;
        pageSize: number;
      };

    const byPriority = await asList("?priority=urgent");
    expect(byPriority.total).toBe(1);
    expect(byPriority.items[0]?.id).toBe(adminTicket.id);

    const byLowPriority = await asList("?priority=low");
    expect(byLowPriority.items.map((item) => item.id)).toEqual([req2Ticket.id]);

    const byStatus = await asList("?status=open");
    expect(byStatus.total).toBe(3);
    expect((await asList("?status=closed")).total).toBe(0);

    const bySearch = await asList("?q=leak");
    expect(bySearch.items.map((item) => item.id)).toEqual([req1Ticket.id]);

    const byAsset = await asList(`?assetId=${asset.id}`);
    expect(byAsset.items.map((item) => item.id)).toEqual([adminTicket.id]);

    const firstPage = await asList("?pageSize=2&page=1");
    expect(firstPage.total).toBe(3);
    expect(firstPage.items).toHaveLength(2);
    expect(firstPage.page).toBe(1);
    expect(firstPage.pageSize).toBe(2);

    const secondPage = await asList("?pageSize=2&page=2");
    expect(secondPage.total).toBe(3);
    expect(secondPage.items).toHaveLength(1);

    await expectApiError(await listTickets(fixture.cookies.admin, "?status=bogus"), 422, "VALIDATION_ERROR", "status");
    await expectApiError(
      await listTickets(fixture.cookies.admin, "?pageSize=101"),
      422,
      "VALIDATION_ERROR",
      "pageSize",
    );
    await expectApiError(
      await listTickets(fixture.cookies.admin, "?assetId=not-a-uuid"),
      422,
      "VALIDATION_ERROR",
      "assetId",
    );
  });

  it("escapes LIKE wildcards and treats SQL metacharacters as plain text", async () => {
    await mustCreateTicket(fixture.cookies.admin, {
      title: "Disk 100% full",
      description: "Nightly capacity check.",
    });
    await mustCreateTicket(fixture.cookies.admin, {
      title: "Disk 100 percent",
      description: "Other capacity note.",
    });

    const percent = (await (
      await listTickets(fixture.cookies.admin, "?q=100%25")
    ).json()) as { items: TicketSummaryDTO[]; total: number };
    expect(percent.total).toBe(1);
    expect(percent.items[0]?.title).toBe("Disk 100% full");

    const underscore = (await (
      await listTickets(fixture.cookies.admin, "?q=_")
    ).json()) as { items: TicketSummaryDTO[]; total: number };
    expect(underscore.total).toBe(0);

    const injection = (await (
      await listTickets(fixture.cookies.admin, `?q=${encodeURIComponent("'; DROP TABLE tickets; --")}`)
    ).json()) as { items: TicketSummaryDTO[]; total: number };
    expect(injection.total).toBe(0);
    expect(injection.items).toEqual([]);

    const all = (await (await listTickets(fixture.cookies.admin)).json()) as { total: number };
    expect(all.total).toBe(5);
  });

  it("blocks requesters from other users' comments, uploads, and status changes", async () => {
    const otherComment = await postComment(fixture.cookies.req1, req2Ticket.id, { body: "Sneaky" });
    await expectApiError(otherComment, 404, "NOT_FOUND");

    const form = new FormData();
    form.set("file", new File(["hello"], "note.txt", { type: "text/plain" }));
    const otherUpload = await callHandler(
      attachmentsPOST,
      makeRequest(`/api/tickets/${req2Ticket.id}/attachments`, {
        method: "POST",
        cookie: fixture.cookies.req1,
        body: form,
      }),
      { id: req2Ticket.id },
    );
    await expectApiError(otherUpload, 404, "NOT_FOUND");

    const otherStatus = await changeStatus(fixture.cookies.req1, req2Ticket.id, { status: "in_progress" });
    await expectApiError(otherStatus, 404, "NOT_FOUND");

    const ownComment = await postComment(fixture.cookies.req1, req1Ticket.id, { body: "Still leaking." });
    expect(ownComment.status).toBe(201);
    const commentPayload = (await ownComment.json()) as {
      comment: { body: string; author: { id: string; name: string; role: string } };
    };
    expect(commentPayload.comment.body).toBe("Still leaking.");
    expect(commentPayload.comment.author).toEqual({
      id: fixture.req1.id,
      name: "Riley Requester",
      role: "requester",
    });

    await expectApiError(
      await postComment(fixture.cookies.req1, req1Ticket.id, { body: "   " }),
      422,
      "VALIDATION_ERROR",
      "body",
    );
    await expectApiError(
      await postComment(fixture.cookies.req1, req1Ticket.id, { body: "c".repeat(2001) }),
      422,
      "VALIDATION_ERROR",
      "body",
    );

    const detail = (await (await getTicket(fixture.cookies.req1, req1Ticket.id)).json()) as {
      ticket: TicketDetailDTO;
    };
    expect(detail.ticket.comments).toHaveLength(1);
    expect(detail.ticket.comments[0]?.body).toBe("Still leaking.");

    const techComment = await postComment(fixture.cookies.tech1, req2Ticket.id, { body: "On it." });
    expect(techComment.status).toBe(201);
  });

  it("rejects admin-only and workflow actions for requesters and technicians", async () => {
    const reqPatch = await patchTicket(fixture.cookies.req1, req1Ticket.id, { title: "Hijacked" });
    await expectApiError(reqPatch, 403, "FORBIDDEN");

    const reqDelete = await deleteTicket(fixture.cookies.req1, req1Ticket.id);
    await expectApiError(reqDelete, 403, "FORBIDDEN");

    const reqStatus = await changeStatus(fixture.cookies.req1, req1Ticket.id, { status: "in_progress" });
    await expectApiError(reqStatus, 403, "FORBIDDEN");

    const reqAssetCreate = await createAsset(fixture.cookies.req1, {
      name: "Rogue asset",
      code: "ROGUE-1",
      category: "Misc",
    });
    await expectApiError(reqAssetCreate, 403, "FORBIDDEN");
    await expectApiError(
      await callHandler(
        assetPATCH,
        makeRequest(`/api/assets/${asset.id}`, {
          method: "PATCH",
          cookie: fixture.cookies.req1,
          body: { name: "Renamed" },
        }),
        { id: asset.id },
      ),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      await callHandler(
        assetDELETE,
        makeRequest(`/api/assets/${asset.id}`, { method: "DELETE", cookie: fixture.cookies.req1 }),
        { id: asset.id },
      ),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      await callHandler(usersGET, makeRequest("/api/users", { cookie: fixture.cookies.req1 })),
      403,
      "FORBIDDEN",
    );

    const techPatch = await patchTicket(fixture.cookies.tech1, req1Ticket.id, { title: "Tech edit" });
    await expectApiError(techPatch, 403, "FORBIDDEN");
    const techDelete = await deleteTicket(fixture.cookies.tech1, req1Ticket.id);
    await expectApiError(techDelete, 403, "FORBIDDEN");
    const techAssetCreate = await createAsset(fixture.cookies.tech1, {
      name: "Tech asset",
      code: "TECH-1",
      category: "Misc",
    });
    await expectApiError(techAssetCreate, 403, "FORBIDDEN");
    await expectApiError(
      await callHandler(
        assetDELETE,
        makeRequest(`/api/assets/${asset.id}`, { method: "DELETE", cookie: fixture.cookies.tech1 }),
        { id: asset.id },
      ),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      await callHandler(usersGET, makeRequest("/api/users", { cookie: fixture.cookies.tech1 })),
      403,
      "FORBIDDEN",
    );

    const detail = (await (await getTicket(fixture.cookies.admin, req1Ticket.id)).json()) as {
      ticket: TicketDetailDTO;
    };
    expect(detail.ticket.title).toBe("Req1 leak");
    expect(detail.ticket.status).toBe("open");

    const readable = await callHandler(assetsGET, makeRequest("/api/assets", { cookie: fixture.cookies.req1 }));
    expect(readable.status).toBe(200);
  });
});

describe("ticket workflow and management", () => {
  let fixture: Fixture;
  let asset: AssetDTO;
  let req1Ticket: TicketDetailDTO;
  let assignedTicket: TicketDetailDTO;

  beforeEach(async () => {
    await resetTestState();
    fixture = await createFixture();
    asset = await mustCreateAsset(fixture, {
      name: "Chiller Pump",
      code: "HVAC-200",
      category: "HVAC",
    });
    req1Ticket = await mustCreateTicket(fixture.cookies.req1, {
      title: "Leaking valve",
      description: "Coolant dripping near the pump.",
      priority: "high",
    });
    assignedTicket = await mustCreateTicket(fixture.cookies.admin, {
      title: "Quarterly inspection",
      description: "Schedule the quarterly inspection.",
      priority: "urgent",
      assetId: asset.id,
      assignedToId: fixture.tech1.id,
    });
  });

  it("restricts status changes to admins and the assigned technician and enforces the workflow", async () => {
    await expectApiError(
      await changeStatus(fixture.cookies.tech2, assignedTicket.id, { status: "in_progress" }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      await changeStatus(fixture.cookies.tech1, req1Ticket.id, { status: "in_progress" }),
      403,
      "FORBIDDEN",
    );

    const started = await changeStatus(fixture.cookies.tech1, assignedTicket.id, { status: "in_progress" });
    expect(started.status).toBe(200);
    const startedTicket = ((await started.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(startedTicket.status).toBe("in_progress");
    expect(startedTicket.resolvedAt).toBeNull();

    const adminStart = await changeStatus(fixture.cookies.admin, req1Ticket.id, { status: "in_progress" });
    expect(adminStart.status).toBe(200);
    expect(((await adminStart.json()) as { ticket: TicketDetailDTO }).ticket.status).toBe("in_progress");

    const skipping = await changeStatus(fixture.cookies.admin, assignedTicket.id, { status: "closed" });
    const skippingPayload = await expectApiError(skipping, 409, "INVALID_TRANSITION");
    expect(skippingPayload.error.message).toContain("Allowed next: Resolved.");

    await expectApiError(
      await changeStatus(fixture.cookies.admin, assignedTicket.id, { status: "open" }),
      409,
      "INVALID_TRANSITION",
    );
    await expectApiError(
      await changeStatus(fixture.cookies.admin, assignedTicket.id, { status: "in_progress" }),
      409,
      "INVALID_TRANSITION",
    );

    const resolved = await changeStatus(fixture.cookies.tech1, assignedTicket.id, { status: "resolved" });
    expect(resolved.status).toBe(200);
    const resolvedTicket = ((await resolved.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(resolvedTicket.status).toBe("resolved");
    expect(resolvedTicket.resolvedAt).not.toBeNull();
    expect(resolvedTicket.closedAt).toBeNull();

    const rework = await changeStatus(fixture.cookies.tech1, assignedTicket.id, { status: "in_progress" });
    expect(rework.status).toBe(200);
    const reworkTicket = ((await rework.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(reworkTicket.status).toBe("in_progress");
    expect(reworkTicket.resolvedAt).toBeNull();
    expect(reworkTicket.closedAt).toBeNull();

    expect((await changeStatus(fixture.cookies.tech1, assignedTicket.id, { status: "resolved" })).status).toBe(200);
    const closed = await changeStatus(fixture.cookies.tech1, assignedTicket.id, { status: "closed" });
    expect(closed.status).toBe(200);
    const closedTicket = ((await closed.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(closedTicket.status).toBe("closed");
    expect(closedTicket.closedAt).not.toBeNull();
    expect(closedTicket.resolvedAt).not.toBeNull();

    const techReopen = await changeStatus(fixture.cookies.tech1, assignedTicket.id, { status: "open" });
    const techReopenPayload = await expectApiError(techReopen, 409, "INVALID_TRANSITION");
    expect(techReopenPayload.error.message).toContain("No further transitions are available to your role.");

    const adminReopen = await changeStatus(fixture.cookies.admin, assignedTicket.id, { status: "open" });
    expect(adminReopen.status).toBe(200);
    const reopened = ((await adminReopen.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(reopened.status).toBe("open");
    expect(reopened.resolvedAt).toBeNull();
    expect(reopened.closedAt).toBeNull();

    await expectApiError(
      await changeStatus(fixture.cookies.admin, assignedTicket.id, { status: "done" }),
      422,
      "VALIDATION_ERROR",
      "status",
    );
    await expectApiError(
      await changeStatus(fixture.cookies.admin, RANDOM_UUID, { status: "in_progress" }),
      404,
      "NOT_FOUND",
    );
    await expectApiError(
      await changeStatus(fixture.cookies.admin, "not-a-uuid", { status: "in_progress" }),
      404,
      "NOT_FOUND",
    );
  });

  it("lets admins edit fields and reassign tickets, transferring status permissions", async () => {
    const updated = await patchTicket(fixture.cookies.admin, assignedTicket.id, {
      title: "Updated inspection",
      description: "Updated inspection details.",
      priority: "low",
      assetId: asset.id,
      assignedToId: fixture.tech2.id,
    });
    expect(updated.status).toBe(200);
    const updatedTicket = ((await updated.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(updatedTicket.title).toBe("Updated inspection");
    expect(updatedTicket.description).toBe("Updated inspection details.");
    expect(updatedTicket.priority).toBe("low");
    expect(updatedTicket.assignedToId).toBe(fixture.tech2.id);
    expect(updatedTicket.assignee?.email).toBe("tech2@example.com");
    expect(updatedTicket.asset?.code).toBe("HVAC-200");

    await expectApiError(
      await changeStatus(fixture.cookies.tech1, assignedTicket.id, { status: "in_progress" }),
      403,
      "FORBIDDEN",
    );
    expect((await changeStatus(fixture.cookies.tech2, assignedTicket.id, { status: "in_progress" })).status).toBe(200);

    const unlinked = await patchTicket(fixture.cookies.admin, assignedTicket.id, {
      assetId: null,
      assignedToId: null,
    });
    expect(unlinked.status).toBe(200);
    const unlinkedTicket = ((await unlinked.json()) as { ticket: TicketDetailDTO }).ticket;
    expect(unlinkedTicket.assetId).toBeNull();
    expect(unlinkedTicket.asset).toBeNull();
    expect(unlinkedTicket.assignedToId).toBeNull();
    expect(unlinkedTicket.assignee).toBeNull();

    await expectApiError(
      await changeStatus(fixture.cookies.tech2, assignedTicket.id, { status: "resolved" }),
      403,
      "FORBIDDEN",
    );

    await expectApiError(
      await patchTicket(fixture.cookies.admin, assignedTicket.id, {}),
      422,
      "VALIDATION_ERROR",
    );
    await expectApiError(
      await patchTicket(fixture.cookies.admin, assignedTicket.id, { assignedToId: fixture.req1.id }),
      422,
      "VALIDATION_ERROR",
      "assignedToId",
    );
    await expectApiError(
      await patchTicket(fixture.cookies.admin, assignedTicket.id, { assetId: RANDOM_UUID }),
      422,
      "VALIDATION_ERROR",
      "assetId",
    );
    await expectApiError(
      await patchTicket(fixture.cookies.admin, RANDOM_UUID, { title: "Ghost" }),
      404,
      "NOT_FOUND",
    );
    await expectApiError(
      await patchTicket(fixture.cookies.admin, "not-a-uuid", { title: "Ghost" }),
      404,
      "NOT_FOUND",
    );
  });

  it("lets admins delete tickets and cascades comments", async () => {
    expect((await postComment(fixture.cookies.req1, req1Ticket.id, { body: "First note" })).status).toBe(201);
    const deleted = await deleteTicket(fixture.cookies.admin, req1Ticket.id);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    await expectApiError(await getTicket(fixture.cookies.admin, req1Ticket.id), 404, "NOT_FOUND");
    await expectApiError(await deleteTicket(fixture.cookies.admin, req1Ticket.id), 404, "NOT_FOUND");

    const remaining = await pool.query(
      "SELECT count(*)::int AS value FROM ticket_comments WHERE ticket_id = $1",
      [req1Ticket.id],
    );
    expect(remaining.rows[0].value).toBe(0);
  });

  it("lists only active users and only for admins", async () => {
    const response = await callHandler(usersGET, makeRequest("/api/users", { cookie: fixture.cookies.admin }));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      items: Array<{ id: string; name: string; email: string; role: string }>;
    };
    expect(payload.items).toHaveLength(5);
    expect(payload.items.map((item) => item.name)).toEqual([
      "Avery Admin",
      "Riley Requester",
      "Robin Requester",
      "Tessa Tech",
      "Theo Tech",
    ]);
    for (const item of payload.items) {
      expect(Object.keys(item).sort()).toEqual(["email", "id", "name", "role"]);
    }
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("isActive");
    expect(serialized).not.toContain("createdAt");

    const technicians = await callHandler(
      usersGET,
      makeRequest("/api/users?role=technician", { cookie: fixture.cookies.admin }),
    );
    const techPayload = (await technicians.json()) as { items: Array<{ role: string }> };
    expect(techPayload.items).toHaveLength(2);
    expect(techPayload.items.every((item) => item.role === "technician")).toBe(true);

    await setUserActive(fixture.tech2.id, false);
    const afterDeactivation = await callHandler(
      usersGET,
      makeRequest("/api/users?role=technician", { cookie: fixture.cookies.admin }),
    );
    const afterPayload = (await afterDeactivation.json()) as {
      items: Array<{ name: string; role: string }>;
    };
    expect(afterPayload.items).toHaveLength(1);
    expect(afterPayload.items[0]?.name).toBe("Tessa Tech");

    await expectApiError(
      await callHandler(usersGET, makeRequest("/api/users?role=owner", { cookie: fixture.cookies.admin })),
      422,
      "VALIDATION_ERROR",
      "role",
    );
  });
});
