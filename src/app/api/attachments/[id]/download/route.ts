import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { type NextRequest } from "next/server";
import { db } from "@/db";
import { ticketAttachments, tickets } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  type AllowedAttachmentMime,
} from "@/lib/constants";
import { getServerEnv } from "@/lib/env";
import { ApiError, parseUuidParam, withApi } from "@/lib/http";
import { canViewTicket } from "@/lib/rbac";
import { buildContentDisposition, resolveStoragePath } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApi<Ctx>(async (request: NextRequest, { params }) => {
  const { user } = await requireAuth(request);
  const { id: rawId } = await params;
  const id = parseUuidParam(rawId, "Attachment");

  const rows = await db
    .select({
      id: ticketAttachments.id,
      originalName: ticketAttachments.originalName,
      mimeType: ticketAttachments.mimeType,
      storageKey: ticketAttachments.storageKey,
      ticketCreatedById: tickets.createdById,
    })
    .from(ticketAttachments)
    .innerJoin(tickets, eq(ticketAttachments.ticketId, tickets.id))
    .where(eq(ticketAttachments.id, id))
    .limit(1);
  const attachment = rows[0];
  // Unauthorized requesters get the same 404 as a missing attachment.
  if (!attachment || !canViewTicket(user, { createdById: attachment.ticketCreatedById })) {
    throw new ApiError(404, "NOT_FOUND", "Attachment not found.");
  }
  if (!(ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(attachment.mimeType)) {
    throw new ApiError(404, "NOT_FOUND", "Attachment not found.");
  }

  let filePath: string;
  try {
    filePath = resolveStoragePath(getServerEnv().storageDir, attachment.storageKey);
  } catch {
    throw new ApiError(404, "NOT_FOUND", "Attachment not found.");
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    throw new ApiError(404, "NOT_FOUND", "Attachment not found.");
  }

  const headers = new Headers({
    "Content-Type": attachment.mimeType as AllowedAttachmentMime,
    "Content-Length": String(bytes.length),
    "Content-Disposition": buildContentDisposition(attachment.originalName),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, no-store",
    "Cross-Origin-Resource-Policy": "same-origin",
  });

  return new Response(new Uint8Array(bytes), { status: 200, headers });
});
