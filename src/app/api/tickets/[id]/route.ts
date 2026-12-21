import { unlink } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { ticketAttachments, tickets } from "@/db/schema";
import { requireAuth, requireRole } from "@/lib/auth";
import { assertAssetExists, assertAssignableTechnician } from "@/lib/domain";
import { getServerEnv } from "@/lib/env";
import { publishTicketEvent } from "@/lib/events";
import {
  ApiError,
  assertSameOrigin,
  enforceMutationLimit,
  parseJsonBody,
  parseUuidParam,
  withApi,
} from "@/lib/http";
import { canAssignTicket, canViewTicket } from "@/lib/rbac";
import { resolveStoragePath } from "@/lib/security";
import { getTicketDetail } from "@/lib/tickets";
import { ticketUpdateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApi<Ctx>(async (request: NextRequest, { params }) => {
  const { user } = await requireAuth(request);
  const { id: rawId } = await params;
  const id = parseUuidParam(rawId, "Ticket");

  const detail = await getTicketDetail(id);
  // Hide existence of tickets outside the caller's scope.
  if (!detail || !canViewTicket(user, detail)) {
    throw new ApiError(404, "NOT_FOUND", "Ticket not found.");
  }
  return NextResponse.json({ ticket: detail });
});

export const PATCH = withApi<Ctx>(async (request: NextRequest, { params }) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  requireRole(user, ["admin"], "Only admins can edit ticket details or assignments.");
  enforceMutationLimit(user.id);

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId, "Ticket");
  const input = await parseJsonBody(request, ticketUpdateSchema);

  const existingRows = await db
    .select({ id: tickets.id, createdById: tickets.createdById })
    .from(tickets)
    .where(eq(tickets.id, id))
    .limit(1);
  const existing = existingRows[0];
  if (!existing) throw new ApiError(404, "NOT_FOUND", "Ticket not found.");

  if ("assignedToId" in input && !canAssignTicket(user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Only admins can assign tickets.");
  }
  await assertAssetExists(input.assetId);
  await assertAssignableTechnician(input.assignedToId);

  await db
    .update(tickets)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(tickets.id, id));

  publishTicketEvent("ticket.updated", id, existing.createdById);
  const detail = await getTicketDetail(id);
  if (!detail) throw new ApiError(404, "NOT_FOUND", "Ticket not found.");
  return NextResponse.json({ ticket: detail });
});

export const DELETE = withApi<Ctx>(async (request: NextRequest, { params }) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  requireRole(user, ["admin"], "Only admins can delete tickets.");
  enforceMutationLimit(user.id);

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId, "Ticket");

  const existingRows = await db
    .select({ id: tickets.id, createdById: tickets.createdById })
    .from(tickets)
    .where(eq(tickets.id, id))
    .limit(1);
  const existing = existingRows[0];
  if (!existing) throw new ApiError(404, "NOT_FOUND", "Ticket not found.");

  const attachmentRows = await db
    .select({ storageKey: ticketAttachments.storageKey })
    .from(ticketAttachments)
    .where(eq(ticketAttachments.ticketId, id));

  await db.delete(tickets).where(eq(tickets.id, id));

  const { storageDir } = getServerEnv();
  for (const attachment of attachmentRows) {
    try {
      await unlink(resolveStoragePath(storageDir, attachment.storageKey));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.error("[tickets] Failed to remove attachment file after delete:", error instanceof Error ? error.name : "unknown");
      }
    }
  }

  publishTicketEvent("ticket.deleted", id, existing.createdById);
  return NextResponse.json({ ok: true });
});
