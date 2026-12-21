import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { tickets } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import { assertAssetExists, assertAssignableTechnician } from "@/lib/domain";
import { publishTicketEvent } from "@/lib/events";
import {
  ApiError,
  assertSameOrigin,
  enforceMutationLimit,
  parseJsonBody,
  withApi,
} from "@/lib/http";
import { canAssignTicket, canCreateTicket } from "@/lib/rbac";
import { getTicketDetail, listTickets } from "@/lib/tickets";
import {
  formatZodIssues,
  ticketCreateSchema,
  ticketListQuerySchema,
} from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (request: NextRequest) => {
  const { user } = await requireAuth(request);
  const parsed = ticketListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    throw new ApiError(422, "VALIDATION_ERROR", "Invalid query parameters.", formatZodIssues(parsed.error));
  }
  const result = await listTickets(user, parsed.data);
  return NextResponse.json(result);
});

export const POST = withApi(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  if (!canCreateTicket(user.role)) {
    throw new ApiError(403, "FORBIDDEN", "You cannot create tickets.");
  }
  enforceMutationLimit(user.id);

  const input = await parseJsonBody(request, ticketCreateSchema);
  if (input.assignedToId && !canAssignTicket(user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Only admins can assign tickets.");
  }
  await assertAssetExists(input.assetId);
  await assertAssignableTechnician(input.assignedToId);

  const inserted = await db
    .insert(tickets)
    .values({
      title: input.title,
      description: input.description,
      priority: input.priority,
      assetId: input.assetId ?? null,
      assignedToId: input.assignedToId ?? null,
      createdById: user.id,
      status: "open",
    })
    .returning({ id: tickets.id });
  const row = inserted[0];
  if (!row) throw new Error("Ticket insert returned no row");

  publishTicketEvent("ticket.created", row.id, user.id);
  const detail = await getTicketDetail(row.id);
  return NextResponse.json({ ticket: detail }, { status: 201 });
});
