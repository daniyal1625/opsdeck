import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { tickets } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { publishTicketEvent } from "@/lib/events";
import {
  ApiError,
  assertSameOrigin,
  enforceMutationLimit,
  parseJsonBody,
  parseUuidParam,
  withApi,
} from "@/lib/http";
import {
  canChangeTicketStatus,
  canTransitionTicketStatus,
  canViewTicket,
  getAllowedNextStatuses,
} from "@/lib/rbac";
import { getTicketDetail } from "@/lib/tickets";
import { ticketStatusSchema } from "@/lib/validation";
import { TICKET_STATUS_LABELS } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (request: NextRequest, { params }) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  enforceMutationLimit(user.id);

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId, "Ticket");
  const { status: nextStatus } = await parseJsonBody(request, ticketStatusSchema);

  const rows = await db
    .select({
      id: tickets.id,
      status: tickets.status,
      assignedToId: tickets.assignedToId,
      createdById: tickets.createdById,
    })
    .from(tickets)
    .where(eq(tickets.id, id))
    .limit(1);
  const ticket = rows[0];
  if (!ticket || !canViewTicket(user, ticket)) {
    throw new ApiError(404, "NOT_FOUND", "Ticket not found.");
  }
  if (!canChangeTicketStatus(user, ticket)) {
    throw new ApiError(403, "FORBIDDEN", "Only admins or the assigned technician can change ticket status.");
  }
  if (!canTransitionTicketStatus(user, ticket, nextStatus)) {
    const allowed = getAllowedNextStatuses(ticket.status, user.role);
    const allowedMessage =
      allowed.length > 0
        ? `Allowed next: ${allowed.map((value) => TICKET_STATUS_LABELS[value]).join(", ")}.`
        : "No further transitions are available to your role.";
    throw new ApiError(
      409,
      "INVALID_TRANSITION",
      `Cannot move a ticket from ${TICKET_STATUS_LABELS[ticket.status]} to ${TICKET_STATUS_LABELS[nextStatus]}. ${allowedMessage}`,
    );
  }

  const now = new Date();
  const timestamps =
    nextStatus === "resolved"
      ? { resolvedAt: now, closedAt: null }
      : nextStatus === "closed"
        ? { closedAt: now }
        : { resolvedAt: null, closedAt: null };

  await db
    .update(tickets)
    .set({ status: nextStatus, updatedAt: now, ...timestamps })
    .where(eq(tickets.id, id));

  publishTicketEvent("ticket.status_changed", id, ticket.createdById);
  const detail = await getTicketDetail(id);
  if (!detail) throw new ApiError(404, "NOT_FOUND", "Ticket not found.");
  return NextResponse.json({ ticket: detail });
});
