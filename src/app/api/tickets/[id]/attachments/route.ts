import { mkdir, unlink, writeFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { ticketAttachments, tickets } from "@/db/schema";
import { requireAuth } from "@/lib/auth";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_UPLOAD_OVERHEAD_BYTES,
} from "@/lib/constants";
import { getServerEnv } from "@/lib/env";
import { publishTicketEvent } from "@/lib/events";
import {
  ApiError,
  assertSameOrigin,
  enforceMutationLimit,
  parseUuidParam,
  withApi,
} from "@/lib/http";
import { canAddTicketContent, canViewTicket } from "@/lib/rbac";
import {
  AttachmentValidationError,
  createStorageKey,
  resolveStoragePath,
  validateAttachmentContent,
} from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

interface UploadedFileLike {
  name?: unknown;
  type?: unknown;
  size?: unknown;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function isUploadedFile(value: unknown): value is UploadedFileLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as UploadedFileLike).arrayBuffer === "function" &&
    typeof (value as UploadedFileLike).size === "number"
  );
}

export const POST = withApi<Ctx>(async (request: NextRequest, { params }) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  enforceMutationLimit(user.id);

  const { id: rawId } = await params;
  const ticketId = parseUuidParam(rawId, "Ticket");

  const ticketRows = await db
    .select({ id: tickets.id, createdById: tickets.createdById })
    .from(tickets)
    .where(eq(tickets.id, ticketId))
    .limit(1);
  const ticket = ticketRows[0];
  if (!ticket || !canViewTicket(user, ticket) || !canAddTicketContent(user, ticket)) {
    throw new ApiError(404, "NOT_FOUND", "Ticket not found.");
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("multipart/form-data")) {
    throw new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "Uploads must use multipart/form-data.");
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_ATTACHMENT_BYTES + MAX_UPLOAD_OVERHEAD_BYTES) {
    throw new ApiError(413, "ATTACHMENT_TOO_LARGE", "Attachments must be 5 MB or smaller.");
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    throw new ApiError(400, "INVALID_BODY", "The upload could not be read.");
  }
  const file = formData.get("file");
  if (!isUploadedFile(file)) {
    throw new ApiError(422, "VALIDATION_ERROR", "Choose a file to upload.", [
      { path: "file", message: "A file is required." },
    ]);
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new ApiError(413, "ATTACHMENT_TOO_LARGE", "Attachments must be 5 MB or smaller.");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new ApiError(413, "ATTACHMENT_TOO_LARGE", "Attachments must be 5 MB or smaller.");
  }

  let validated: ReturnType<typeof validateAttachmentContent>;
  try {
    validated = validateAttachmentContent({
      buffer,
      declaredMime: typeof file.type === "string" ? file.type : "",
      filename: typeof file.name === "string" ? file.name : "attachment",
    });
  } catch (error) {
    if (error instanceof AttachmentValidationError) {
      const status = error.code === "TOO_LARGE" ? 413 : error.code === "EMPTY_FILE" ? 422 : 415;
      const code =
        error.code === "TOO_LARGE"
          ? "ATTACHMENT_TOO_LARGE"
          : error.code === "EMPTY_FILE"
            ? "EMPTY_FILE"
            : error.code === "UNSUPPORTED_TYPE"
              ? "UNSUPPORTED_TYPE"
              : "CONTENT_MISMATCH";
      throw new ApiError(status, code, error.message);
    }
    throw error;
  }

  const { storageDir } = getServerEnv();
  await mkdir(storageDir, { recursive: true });
  const storageKey = createStorageKey(validated.mimeType);
  const targetPath = resolveStoragePath(storageDir, storageKey);
  await writeFile(targetPath, buffer, { flag: "wx", mode: 0o600 });

  try {
    const inserted = await db
      .insert(ticketAttachments)
      .values({
        ticketId,
        uploadedById: user.id,
        originalName: validated.safeName,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        storageKey,
      })
      .returning({
        id: ticketAttachments.id,
        originalName: ticketAttachments.originalName,
        mimeType: ticketAttachments.mimeType,
        sizeBytes: ticketAttachments.sizeBytes,
        createdAt: ticketAttachments.createdAt,
      });
    const row = inserted[0];
    if (!row) throw new Error("Attachment insert returned no row");

    publishTicketEvent("attachment.created", ticketId, ticket.createdById);
    return NextResponse.json(
      {
        attachment: {
          id: row.id,
          originalName: row.originalName,
          mimeType: row.mimeType,
          sizeBytes: row.sizeBytes,
          createdAt: row.createdAt.toISOString(),
          uploadedBy: { id: user.id, name: user.name },
        },
      },
      { status: 201 },
    );
  } catch (error) {
    try {
      await unlink(targetPath);
    } catch {
      // best-effort cleanup
    }
    throw error;
  }
});
