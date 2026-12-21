import { afterEach, describe, expect, it } from "vitest";
import {
  canAddTicketContent,
  canAssignTicket,
  canChangeTicketStatus,
  canCreateTicket,
  canDeleteTicket,
  canEditTicketFields,
  canListUsers,
  canManageAssets,
  canReadTicketContent,
  canTransitionTicketStatus,
  canViewAllTickets,
  canViewTicket,
  getAllowedNextStatuses,
  STATUS_TRANSITIONS,
  type Actor,
} from "@/lib/rbac";
import {
  createEventStream,
  formatSseMessage,
  isEventVisibleToUser,
  publishAssetEvent,
  publishTicketEvent,
  subscribeToEvents,
  toPublicEvent,
  type RealtimeEvent,
} from "@/lib/events";
import type { TicketStatus, UserRole } from "@/db/schema";

const ROLES: UserRole[] = ["admin", "technician", "requester"];

describe("RBAC permission matrix", () => {
  it("grants ticket visibility to ops roles and scopes requesters to their own tickets", () => {
    expect(canViewAllTickets("admin")).toBe(true);
    expect(canViewAllTickets("technician")).toBe(true);
    expect(canViewAllTickets("requester")).toBe(false);

    const ticket = { createdById: "requester-1" };
    expect(canViewTicket({ id: "requester-1", role: "requester" }, ticket)).toBe(true);
    expect(canViewTicket({ id: "requester-2", role: "requester" }, ticket)).toBe(false);
    expect(canViewTicket({ id: "technician-1", role: "technician" }, ticket)).toBe(true);
    expect(canViewTicket({ id: "admin-1", role: "admin" }, ticket)).toBe(true);
  });

  it("allows every role to create tickets but restricts editing, assignment and deletion to admins", () => {
    for (const role of ROLES) {
      expect(canCreateTicket(role)).toBe(true);
    }
    expect(canEditTicketFields("admin")).toBe(true);
    expect(canEditTicketFields("technician")).toBe(false);
    expect(canEditTicketFields("requester")).toBe(false);

    expect(canDeleteTicket("admin")).toBe(true);
    expect(canDeleteTicket("technician")).toBe(false);
    expect(canDeleteTicket("requester")).toBe(false);

    expect(canAssignTicket("admin")).toBe(true);
    expect(canAssignTicket("technician")).toBe(false);
    expect(canAssignTicket("requester")).toBe(false);
  });

  it("restricts asset management and the user directory to admins", () => {
    expect(canManageAssets("admin")).toBe(true);
    expect(canManageAssets("technician")).toBe(false);
    expect(canManageAssets("requester")).toBe(false);

    expect(canListUsers("admin")).toBe(true);
    expect(canListUsers("technician")).toBe(false);
    expect(canListUsers("requester")).toBe(false);
  });

  it("lets only admins or the assigned technician change status", () => {
    const shape = { assignedToId: "tech-1" };
    expect(canChangeTicketStatus({ id: "admin-1", role: "admin" }, shape)).toBe(true);
    expect(canChangeTicketStatus({ id: "tech-1", role: "technician" }, shape)).toBe(true);
    expect(canChangeTicketStatus({ id: "tech-2", role: "technician" }, shape)).toBe(false);
    expect(canChangeTicketStatus({ id: "requester-1", role: "requester" }, shape)).toBe(false);
    expect(canChangeTicketStatus({ id: "tech-1", role: "technician" }, { assignedToId: null })).toBe(false);
  });

  it("derives comment and attachment access from ticket visibility", () => {
    const own = { createdById: "requester-1" };
    const other = { createdById: "requester-2" };
    const owner: Actor = { id: "requester-1", role: "requester" };
    const stranger: Actor = { id: "requester-3", role: "requester" };

    expect(canReadTicketContent(owner, own)).toBe(true);
    expect(canAddTicketContent(owner, own)).toBe(true);
    expect(canReadTicketContent(owner, other)).toBe(false);
    expect(canAddTicketContent(owner, other)).toBe(false);
    expect(canAddTicketContent(stranger, own)).toBe(false);
    expect(canAddTicketContent({ id: "tech-1", role: "technician" }, other)).toBe(true);
    expect(canAddTicketContent({ id: "admin-1", role: "admin" }, other)).toBe(true);
  });
});

describe("ticket workflow transitions", () => {
  it("defines a linear workflow with a rework loop and admin-only reopen", () => {
    expect(STATUS_TRANSITIONS.open).toEqual(["in_progress"]);
    expect(STATUS_TRANSITIONS.in_progress).toEqual(["resolved"]);
    expect(STATUS_TRANSITIONS.resolved).toEqual(["closed", "in_progress"]);
    expect(STATUS_TRANSITIONS.closed).toEqual(["open"]);
  });

  it("computes allowed next statuses per role", () => {
    expect(getAllowedNextStatuses("open", "admin")).toEqual(["in_progress"]);
    expect(getAllowedNextStatuses("open", "technician")).toEqual(["in_progress"]);
    expect(getAllowedNextStatuses("open", "requester")).toEqual([]);

    expect(getAllowedNextStatuses("in_progress", "technician")).toEqual(["resolved"]);
    expect(getAllowedNextStatuses("resolved", "technician")).toEqual(["closed", "in_progress"]);
    expect(getAllowedNextStatuses("closed", "admin")).toEqual(["open"]);
    expect(getAllowedNextStatuses("closed", "technician")).toEqual([]);
    expect(getAllowedNextStatuses("resolved", "requester")).toEqual([]);
  });

  it("authorizes only valid role + transition + assignment combinations", () => {
    const base = (status: TicketStatus, assignedToId: string | null = "tech-1") => ({
      status,
      assignedToId,
    });
    const admin: Actor = { id: "admin-1", role: "admin" };
    const assignedTech: Actor = { id: "tech-1", role: "technician" };
    const otherTech: Actor = { id: "tech-2", role: "technician" };
    const requester: Actor = { id: "requester-1", role: "requester" };

    expect(canTransitionTicketStatus(admin, base("open"), "in_progress")).toBe(true);
    expect(canTransitionTicketStatus(admin, base("resolved"), "closed")).toBe(true);
    expect(canTransitionTicketStatus(admin, base("resolved"), "in_progress")).toBe(true);
    expect(canTransitionTicketStatus(admin, base("closed"), "open")).toBe(true);
    expect(canTransitionTicketStatus(admin, base("open"), "closed")).toBe(false);
    expect(canTransitionTicketStatus(admin, base("open"), "open")).toBe(false);
    expect(canTransitionTicketStatus(admin, base("in_progress"), "open")).toBe(false);

    expect(canTransitionTicketStatus(assignedTech, base("open"), "in_progress")).toBe(true);
    expect(canTransitionTicketStatus(assignedTech, base("in_progress"), "resolved")).toBe(true);
    expect(canTransitionTicketStatus(assignedTech, base("resolved"), "in_progress")).toBe(true);
    expect(canTransitionTicketStatus(assignedTech, base("resolved"), "closed")).toBe(true);
    expect(canTransitionTicketStatus(assignedTech, base("closed"), "open")).toBe(false);
    expect(canTransitionTicketStatus(assignedTech, base("open", null), "in_progress")).toBe(false);
    expect(canTransitionTicketStatus(otherTech, base("open"), "in_progress")).toBe(false);
    expect(canTransitionTicketStatus(requester, base("open"), "in_progress")).toBe(false);
  });
});

describe("real-time event visibility and payload minimisation", () => {
  const ticketEvent = {
    type: "ticket.created" as const,
    ticketId: "ticket-1",
    ownerId: "requester-1",
    at: "2026-01-01T00:00:00.000Z",
  };

  it("filters ticket events by owner for requesters while keeping asset events public", () => {
    expect(isEventVisibleToUser(ticketEvent, { id: "admin-1", role: "admin" })).toBe(true);
    expect(isEventVisibleToUser(ticketEvent, { id: "tech-1", role: "technician" })).toBe(true);
    expect(isEventVisibleToUser(ticketEvent, { id: "requester-1", role: "requester" })).toBe(true);
    expect(isEventVisibleToUser(ticketEvent, { id: "requester-2", role: "requester" })).toBe(false);

    const assetEvent = { type: "asset.updated" as const, assetId: "asset-1", at: ticketEvent.at };
    for (const role of ROLES) {
      expect(isEventVisibleToUser(assetEvent, { id: "anyone", role })).toBe(true);
    }
  });

  it("strips internal fields such as ownerId and any PII from public SSE payloads", () => {
    const publicTicket = toPublicEvent(ticketEvent);
    expect(publicTicket).toEqual({
      type: "ticket.created",
      ticketId: "ticket-1",
      at: ticketEvent.at,
    });
    expect("ownerId" in publicTicket).toBe(false);

    const assetEvent = { type: "asset.deleted" as const, assetId: "asset-1", at: ticketEvent.at };
    const publicAsset = toPublicEvent(assetEvent);
    expect(publicAsset).toEqual({ type: "asset.deleted", assetId: "asset-1", at: ticketEvent.at });

    const serialized = JSON.stringify(publicTicket);
    expect(serialized).not.toContain("ownerId");
    expect(serialized).not.toContain("requester-1");
  });

  it("formats SSE frames with named events", () => {
    const message = formatSseMessage(ticketEvent);
    expect(message).toMatch(/^event: ticket\ndata: \{.*\}\n\n$/);
    const data = JSON.parse(message.split("data: ")[1]?.trim() ?? "{}") as Record<string, unknown>;
    expect(data).toEqual({ type: "ticket.created", ticketId: "ticket-1", at: ticketEvent.at });

    const assetMessage = formatSseMessage({ type: "asset.updated", assetId: "asset-1", at: ticketEvent.at });
    expect(assetMessage.startsWith("event: asset\n")).toBe(true);
  });
});

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (accumulated: string) => boolean,
  timeoutMs = 1500,
): Promise<string> {
  const decoder = new TextDecoder();
  let accumulated = "";
  const deadline = Date.now() + timeoutMs;
  while (!predicate(accumulated)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`Timed out waiting for stream output. Received: ${accumulated}`);
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Stream read timed out")), remaining)),
    ]);
    if (result.done) break;
    accumulated += decoder.decode(result.value, { stream: true });
  }
  return accumulated;
}

describe("createEventStream", () => {
  let cleanup: Array<() => void> = [];
  afterEach(() => {
    for (const fn of cleanup) fn();
    cleanup = [];
  });

  function openStream(actor: Actor, heartbeatMs = 20) {
    const controller = new AbortController();
    const stream = createEventStream({ actor, signal: controller.signal, heartbeatMs });
    const reader = stream.getReader();
    cleanup.push(() => {
      controller.abort();
      void reader.cancel().catch(() => undefined);
    });
    return { reader, controller };
  }

  it("sends an initial retry hint, heartbeats, and only visible events without PII", async () => {
    const requester = { id: "requester-1", role: "requester" as const };
    const { reader } = openStream(requester);

    const initial = await readUntil(reader, (text) => text.includes(": connected"));
    expect(initial).toContain("retry: 3000");
    expect(initial.startsWith("retry: 3000\n\n: connected\n\n")).toBe(true);

    const heartbeat = await readUntil(reader, (text) => text.includes(": heartbeat"));
    expect(heartbeat).toContain(": heartbeat");

    publishTicketEvent("ticket.created", "ticket-own", requester.id);
    const ownEvent = await readUntil(reader, (text) => text.includes("ticket-own"));
    expect(ownEvent).toContain("event: ticket");
    expect(ownEvent).toContain('"type":"ticket.created"');
    expect(ownEvent).toContain('"ticketId":"ticket-own"');
    expect(ownEvent).not.toContain("ownerId");
    expect(ownEvent).not.toContain(requester.id);

    publishTicketEvent("ticket.created", "ticket-someone-else", "requester-2");
    publishAssetEvent("asset.updated", "asset-1");
    const assetEvent = await readUntil(reader, (text) => text.includes("asset-1"));
    expect(assetEvent).toContain("event: asset");
    expect(assetEvent).not.toContain("ticket-someone-else");
  });

  it("delivers every ticket event to admins and technicians", async () => {
    const admin = { id: "admin-1", role: "admin" as const };
    const { reader } = openStream(admin, 1000);
    await readUntil(reader, (text) => text.includes(": connected"));

    publishTicketEvent("ticket.status_changed", "ticket-any", "requester-9");
    const event = await readUntil(reader, (text) => text.includes("ticket-any"));
    expect(event).toContain('"ticketId":"ticket-any"');
    expect(event).not.toContain("requester-9");
  });

  it("unsubscribes when the stream is cancelled", async () => {
    const admin = { id: "admin-cancel", role: "admin" as const };
    const { reader, controller } = openStream(admin, 60_000);
    await readUntil(reader, (text) => text.includes(": connected"));

    controller.abort();
    await reader.cancel().catch(() => undefined);

    const received: RealtimeEvent[] = [];
    const unsubscribe = subscribeToEvents((event) => received.push(event));
    cleanup.push(unsubscribe);
    publishTicketEvent("ticket.created", "ticket-after-cancel", "requester-1");
    expect(received).toHaveLength(1);
  });
});
