import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { ticketComments, tickets } from "@/db/schema";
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
import { canAddTicketContent, canViewTicket } from "@/lib/rbac";
import { commentCreateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (request: NextRequest, { params }) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  enforceMutationLimit(user.id);

  const { id: rawId } = await params;
  const ticketId = parseUuidParam(rawId, "Ticket");
  const { body } = await parseJsonBody(request, commentCreateSchema);

  const ticketRows = await db
    .select({ id: tickets.id, createdById: tickets.createdById })
    .from(tickets)
    .where(eq(tickets.id, ticketId))
    .limit(1);
  const ticket = ticketRows[0];
  if (!ticket || !canViewTicket(user, ticket) || !canAddTicketContent(user, ticket)) {
    throw new ApiError(404, "NOT_FOUND", "Ticket not found.");
  }

  const inserted = await db
    .insert(ticketComments)
    .values({ ticketId, authorId: user.id, body })
    .returning({ id: ticketComments.id, body: ticketComments.body, createdAt: ticketComments.createdAt });
  const row = inserted[0];
  if (!row) throw new Error("Comment insert returned no row");

  publishTicketEvent("comment.created", ticketId, ticket.createdById);
  return NextResponse.json(
    {
      comment: {
        id: row.id,
        body: row.body,
        createdAt: row.createdAt.toISOString(),
        author: { id: user.id, name: user.name, role: user.role },
      },
    },
    { status: 201 },
  );
});
