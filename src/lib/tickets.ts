import { and, asc, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { assets, ticketAttachments, ticketComments, tickets, users } from "@/db/schema";
import type { Actor } from "./rbac";
import { canViewAllTickets } from "./rbac";
import type {
  CommentDTO,
  TicketDetailDTO,
  TicketSummaryDTO,
  Paginated,
} from "./types";
import type { TicketListQuery } from "./validation";

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function listTickets(actor: Actor, query: TicketListQuery): Promise<Paginated<TicketSummaryDTO>> {
  const conditions = [];
  if (!canViewAllTickets(actor.role)) {
    conditions.push(eq(tickets.createdById, actor.id));
  }
  if (query.q) {
    const pattern = `%${escapeLikePattern(query.q)}%`;
    conditions.push(or(ilike(tickets.title, pattern), ilike(tickets.description, pattern)));
  }
  if (query.status) conditions.push(eq(tickets.status, query.status));
  if (query.priority) conditions.push(eq(tickets.priority, query.priority));
  if (query.assetId) conditions.push(eq(tickets.assetId, query.assetId));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const assignee = alias(users, "assignee");
  const creator = alias(users, "creator");

  const [totalRow, rows] = await Promise.all([
    db.select({ value: count() }).from(tickets).where(whereClause),
    db
      .select({
        id: tickets.id,
        title: tickets.title,
        priority: tickets.priority,
        status: tickets.status,
        createdAt: tickets.createdAt,
        updatedAt: tickets.updatedAt,
        assetId: assets.id,
        assetName: assets.name,
        assetCode: assets.code,
        assigneeId: assignee.id,
        assigneeName: assignee.name,
        creatorId: creator.id,
        creatorName: creator.name,
        commentCount: sql<number>`(select count(*)::int from ${ticketComments} where ${ticketComments.ticketId} = ${tickets.id})`,
        attachmentCount: sql<number>`(select count(*)::int from ${ticketAttachments} where ${ticketAttachments.ticketId} = ${tickets.id})`,
      })
      .from(tickets)
      .leftJoin(assets, eq(tickets.assetId, assets.id))
      .leftJoin(assignee, eq(tickets.assignedToId, assignee.id))
      .leftJoin(creator, eq(tickets.createdById, creator.id))
      .where(whereClause)
      .orderBy(desc(tickets.updatedAt), desc(tickets.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
  ]);

  const items: TicketSummaryDTO[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    priority: row.priority,
    status: row.status,
    asset:
      row.assetId && row.assetName && row.assetCode
        ? { id: row.assetId, name: row.assetName, code: row.assetCode }
        : null,
    assignee: row.assigneeId && row.assigneeName ? { id: row.assigneeId, name: row.assigneeName } : null,
    createdBy: row.creatorId && row.creatorName ? { id: row.creatorId, name: row.creatorName } : null,
    commentCount: Number(row.commentCount ?? 0),
    attachmentCount: Number(row.attachmentCount ?? 0),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));

  return {
    items,
    total: Number(totalRow[0]?.value ?? 0),
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function getTicketDetail(ticketId: string): Promise<TicketDetailDTO | null> {
  const assignee = alias(users, "assignee");
  const creator = alias(users, "creator");

  const rows = await db
    .select({
      id: tickets.id,
      title: tickets.title,
      description: tickets.description,
      priority: tickets.priority,
      status: tickets.status,
      assetId: tickets.assetId,
      assignedToId: tickets.assignedToId,
      createdById: tickets.createdById,
      resolvedAt: tickets.resolvedAt,
      closedAt: tickets.closedAt,
      createdAt: tickets.createdAt,
      updatedAt: tickets.updatedAt,
      assetName: assets.name,
      assetCode: assets.code,
      assetLocation: assets.location,
      assigneeName: assignee.name,
      assigneeEmail: assignee.email,
      creatorName: creator.name,
      creatorEmail: creator.email,
      creatorRole: creator.role,
    })
    .from(tickets)
    .leftJoin(assets, eq(tickets.assetId, assets.id))
    .leftJoin(assignee, eq(tickets.assignedToId, assignee.id))
    .leftJoin(creator, eq(tickets.createdById, creator.id))
    .where(eq(tickets.id, ticketId))
    .limit(1);

  const row = rows[0];
  if (!row || !row.creatorName || !row.creatorEmail || !row.creatorRole) return null;

  const [commentRows, attachmentRows] = await Promise.all([
    db
      .select({
        id: ticketComments.id,
        body: ticketComments.body,
        createdAt: ticketComments.createdAt,
        authorId: users.id,
        authorName: users.name,
        authorRole: users.role,
      })
      .from(ticketComments)
      .innerJoin(users, eq(ticketComments.authorId, users.id))
      .where(eq(ticketComments.ticketId, ticketId))
      .orderBy(asc(ticketComments.createdAt), asc(ticketComments.id)),
    db
      .select({
        id: ticketAttachments.id,
        originalName: ticketAttachments.originalName,
        mimeType: ticketAttachments.mimeType,
        sizeBytes: ticketAttachments.sizeBytes,
        createdAt: ticketAttachments.createdAt,
        uploaderId: users.id,
        uploaderName: users.name,
      })
      .from(ticketAttachments)
      .innerJoin(users, eq(ticketAttachments.uploadedById, users.id))
      .where(eq(ticketAttachments.ticketId, ticketId))
      .orderBy(desc(ticketAttachments.createdAt), desc(ticketAttachments.id)),
  ]);

  const comments: CommentDTO[] = commentRows.map((comment) => ({
    id: comment.id,
    body: comment.body,
    createdAt: comment.createdAt.toISOString(),
    author: { id: comment.authorId, name: comment.authorName, role: comment.authorRole },
  }));

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    status: row.status,
    assetId: row.assetId,
    assignedToId: row.assignedToId,
    createdById: row.createdById,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    asset:
      row.assetId && row.assetName && row.assetCode
        ? { id: row.assetId, name: row.assetName, code: row.assetCode, location: row.assetLocation ?? "" }
        : null,
    assignee:
      row.assignedToId && row.assigneeName && row.assigneeEmail
        ? { id: row.assignedToId, name: row.assigneeName, email: row.assigneeEmail }
        : null,
    createdBy: {
      id: row.createdById,
      name: row.creatorName,
      email: row.creatorEmail,
      role: row.creatorRole,
    },
    comments,
    attachments: attachmentRows.map((attachment) => ({
      id: attachment.id,
      originalName: attachment.originalName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      createdAt: attachment.createdAt.toISOString(),
      uploadedBy: { id: attachment.uploaderId, name: attachment.uploaderName },
    })),
  };
}
