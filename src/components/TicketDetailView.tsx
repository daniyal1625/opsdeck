"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  MapPin,
  MessageSquare,
  Package,
  Paperclip,
  Pencil,
  Ticket as TicketIcon,
  Trash2,
  Upload,
} from "lucide-react";
import type { TicketStatus, UserRole } from "@/db/schema";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTES,
  TICKET_STATUS_VALUES,
} from "@/lib/constants";
import { formatBytes, formatDateTime, TICKET_STATUS_LABELS, timeAgo, ticketRef } from "@/lib/format";
import { ApiClientError, apiFetch, postJson } from "@/lib/client";
import { cn } from "@/lib/cn";
import { REALTIME_POLL_MS } from "@/lib/realtime";
import {
  canChangeTicketStatus,
  canDeleteTicket,
  canEditTicketFields,
  getAllowedNextStatuses,
} from "@/lib/rbac";
import type { AttachmentDTO, CommentDTO, TicketDetailDTO } from "@/lib/types";
import { Avatar, PriorityBadge, RoleBadge, TicketStatusBadge } from "@/components/ui/Badges";
import {
  Button,
  buttonClasses,
  EmptyState,
  ErrorBanner,
  InfoBanner,
  Skeleton,
} from "@/components/ui/Primitives";
import { TicketFormDialog } from "@/components/TicketFormDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";

const ACCEPT_ATTR = [
  ...ALLOWED_ATTACHMENT_MIME_TYPES,
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".txt",
  ".csv",
].join(",");

const WORKFLOW_STEPS: readonly TicketStatus[] = TICKET_STATUS_VALUES;

function transitionLabel(current: TicketStatus, next: TicketStatus): string {
  if (next === "in_progress") return current === "resolved" ? "Reopen work" : "Start work";
  if (next === "resolved") return "Mark resolved";
  if (next === "closed") return "Close ticket";
  return "Reopen ticket";
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="pt-0.5 font-mono text-[10px] font-semibold tracking-[0.12em] text-muted-2 uppercase">{label}</dt>
      <dd className="min-w-0 text-right text-[13px] font-semibold text-ink/85">{children}</dd>
    </div>
  );
}

export function TicketDetailView({
  ticketId,
  actor,
}: {
  ticketId: string;
  actor: { id: string; role: UserRole };
}) {
  const router = useRouter();
  const [ticket, setTicket] = useState<TicketDetailDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<TicketStatus | null>(null);
  const [connected, setConnected] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [commentBody, setCommentBody] = useState("");
  const [postingComment, setPostingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadTicket = useCallback(
    async (mode: "initial" | "silent" = "silent") => {
      if (mode === "initial") {
        setLoading(true);
        setLoadError(null);
      }
      try {
        const data = await apiFetch<{ ticket: TicketDetailDTO }>(`/api/tickets/${ticketId}`);
        setTicket(data.ticket);
        setNotFound(false);
        setLoadError(null);
      } catch (error) {
        if (error instanceof ApiClientError) {
          if (error.status === 401) return;
          if (error.status === 404) {
            setNotFound(true);
            setTicket(null);
            return;
          }
        }
        if (mode === "initial") {
          setLoadError(error instanceof Error ? error.message : "Could not load this ticket.");
        }
      } finally {
        if (mode === "initial") setLoading(false);
      }
    },
    [ticketId],
  );

  useEffect(() => {
    void loadTicket("initial");
  }, [loadTicket]);

  useEffect(() => {
    if (REALTIME_POLL_MS > 0) {
      setConnected(true);
      const interval = setInterval(() => void loadTicket("silent"), REALTIME_POLL_MS);
      return () => clearInterval(interval);
    }
    const source = new EventSource("/api/events");
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(String(event.data)) as { ticketId?: string };
        if (payload.ticketId !== ticketId) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void loadTicket("silent"), 180);
      } catch {
        // Ignore malformed event payloads.
      }
    };
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener("ticket", scheduleRefresh);
    return () => {
      source.close();
      if (timer) clearTimeout(timer);
    };
  }, [loadTicket, ticketId]);

  async function changeStatus(next: TicketStatus) {
    if (!ticket) return;
    setBusyAction(next);
    setActionError(null);
    try {
      const data = await apiFetch<{ ticket: TicketDetailDTO }>(`/api/tickets/${ticket.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      setTicket(data.ticket);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) return;
      setActionError(error instanceof Error ? error.message : "Could not update the ticket status.");
    } finally {
      setBusyAction(null);
    }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ticket || postingComment) return;
    const body = commentBody.trim();
    if (!body) {
      setCommentError("Write a comment before posting.");
      return;
    }
    setPostingComment(true);
    setCommentError(null);
    try {
      const data = await postJson<{ comment: CommentDTO }>(`/api/tickets/${ticket.id}/comments`, { body });
      setTicket((prev) => (prev ? { ...prev, comments: [...prev.comments, data.comment] } : prev));
      setCommentBody("");
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) return;
      setCommentError(error instanceof Error ? error.message : "Could not post the comment.");
    } finally {
      setPostingComment(false);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !ticket) return;

    setUploadError(null);
    if (file.size === 0) {
      setUploadError("That file is empty.");
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setUploadError("Attachments must be 5 MB or smaller.");
      return;
    }
    if (file.type && !(ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
      setUploadError("Unsupported file type. Upload a PDF, PNG, JPG, GIF, WebP, TXT or CSV file.");
      return;
    }

    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const data = await apiFetch<{ attachment: AttachmentDTO }>(`/api/tickets/${ticket.id}/attachments`, {
        method: "POST",
        body: form,
      });
      setTicket((prev) => (prev ? { ...prev, attachments: [data.attachment, ...prev.attachments] } : prev));
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) return;
      setUploadError(error instanceof Error ? error.message : "Could not upload the file.");
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete() {
    if (!ticket) return;
    setDeleting(true);
    setActionError(null);
    try {
      await apiFetch(`/api/tickets/${ticket.id}`, { method: "DELETE" });
      router.push("/tickets");
      router.refresh();
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) return;
      setDeleteOpen(false);
      setActionError(error instanceof Error ? error.message : "Could not delete the ticket.");
    } finally {
      setDeleting(false);
    }
  }

  const backLink = (
    <nav aria-label="Breadcrumb" className="mb-4 flex items-center gap-2 text-xs font-semibold text-muted">
      <Link href="/tickets" className="inline-flex items-center gap-1.5 rounded-md transition hover:text-ink">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Tickets
      </Link>
      <span className="text-muted-2" aria-hidden="true">
        /
      </span>
      <span className="font-mono text-[10.5px] font-bold tracking-[0.12em] text-muted-2">{ticketRef(ticketId)}</span>
    </nav>
  );

  if (notFound) {
    return (
      <div>
        {backLink}
        <div className="card">
          <EmptyState
            icon={TicketIcon}
            title="Ticket not found"
            description="It may have been deleted, or it isn't visible to your account."
            action={
              <Link href="/tickets" className={buttonClasses("secondary")}>
                Back to tickets
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (loading && !ticket) {
    return (
      <div>
        {backLink}
        <div className="mb-6 space-y-3">
          <Skeleton className="h-5 w-44 rounded-full" />
          <Skeleton className="h-9 w-3/4 max-w-xl" />
          <Skeleton className="h-3.5 w-72" />
        </div>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-5">
            <Skeleton className="h-24 w-full rounded-2xl" />
            <Skeleton className="h-44 w-full rounded-2xl" />
            <Skeleton className="h-64 w-full rounded-2xl" />
          </div>
          <Skeleton className="h-80 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (loadError && !ticket) {
    return (
      <div>
        {backLink}
        <ErrorBanner message={loadError} />
        <div className="mt-4">
          <Button variant="secondary" onClick={() => void loadTicket("initial")}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (!ticket) return <div>{backLink}</div>;

  const canEdit = canEditTicketFields(actor.role);
  const canDelete = canDeleteTicket(actor.role);
  const canChangeStatus = canChangeTicketStatus(actor, { assignedToId: ticket.assignedToId });
  const allowedNext = canChangeStatus ? getAllowedNextStatuses(ticket.status, actor.role) : [];
  const currentStep = WORKFLOW_STEPS.indexOf(ticket.status);

  const workflowHint =
    actor.role === "requester"
      ? "Only the ops team can move this ticket through the workflow."
      : ticket.status === "closed"
        ? "Closed tickets can only be reopened by an admin."
        : "Only the assigned technician or an admin can change status.";

  return (
    <div>
      {backLink}

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-bold tracking-[0.14em] text-muted">
              {ticketRef(ticket.id)}
            </span>
            <TicketStatusBadge status={ticket.status} />
            <PriorityBadge priority={ticket.priority} />
          </div>
          <h1 className="mt-2.5 text-[26px] leading-[1.12] font-extrabold tracking-[-0.035em] break-words text-ink sm:text-[32px]">
            {ticket.title}
          </h1>
          <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
            <span>
              Opened {formatDateTime(ticket.createdAt)} by{" "}
              <strong className="font-bold text-ink/80">{ticket.createdBy.name}</strong>
            </span>
            <span aria-hidden="true" className="text-muted-2">
              ·
            </span>
            <span title={ticket.updatedAt}>Updated {timeAgo(ticket.updatedAt)}</span>
            <span aria-hidden="true" className="text-muted-2">
              ·
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-[11.5px] font-bold",
                connected ? "text-teal" : "text-muted-2",
              )}
              title={
                connected
                  ? REALTIME_POLL_MS > 0
                    ? "Connected to live ticket updates"
                    : "Connected to the live event stream"
                  : "Reconnecting to the live event stream"
              }
            >
              <span
                className={cn("h-1.5 w-1.5 rounded-full", connected ? "live-dot bg-teal" : "animate-pulse bg-muted-2")}
                aria-hidden="true"
              />
              {connected ? "Live" : "Offline"}
            </span>
          </p>
        </div>

        {(canEdit || canDelete) && (
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <button type="button" onClick={() => setEditOpen(true)} className={buttonClasses("secondary")}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
                Edit ticket
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => setDeleteOpen(true)}
                className={buttonClasses("ghost", "md", "text-danger hover:bg-danger-soft hover:text-danger")}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Delete
              </button>
            )}
          </div>
        )}
      </div>

      {actor.role === "requester" && (
        <InfoBanner className="mb-5">
          You&apos;re viewing your own request. Only the ops team can change its status or assignment.
        </InfoBanner>
      )}

      <ErrorBanner message={actionError} className="mb-5" />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="min-w-0 space-y-5">
          <section className="card p-4 sm:p-5" aria-label="Workflow">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
              <ol className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
                {WORKFLOW_STEPS.map((step, index) => {
                  const done = index < currentStep;
                  const active = index === currentStep;
                  return (
                    <li
                      key={step}
                      className="flex items-center gap-2"
                      aria-current={active ? "step" : undefined}
                    >
                      <span
                        className={cn(
                          "grid h-6 w-6 shrink-0 place-items-center rounded-full border font-mono text-[10px] font-bold",
                          done && "border-ink bg-ink text-paper",
                          active && "border-accent bg-accent-soft text-accent-dark",
                          !done && !active && "border-line-strong bg-paper text-muted-2",
                        )}
                        aria-hidden="true"
                      >
                        {done ? <Check className="h-3 w-3" /> : index + 1}
                      </span>
                      <span
                        className={cn(
                          "text-xs font-bold whitespace-nowrap",
                          active ? "text-ink" : done ? "text-ink/70" : "text-muted-2",
                        )}
                      >
                        {TICKET_STATUS_LABELS[step]}
                      </span>
                      {index < WORKFLOW_STEPS.length - 1 && (
                        <span
                          className={cn("hidden h-px w-5 sm:block", index < currentStep ? "bg-ink/40" : "bg-line-strong")}
                          aria-hidden="true"
                        />
                      )}
                    </li>
                  );
                })}
              </ol>

              <div className="flex flex-wrap items-center gap-2">
                {allowedNext.length > 0 ? (
                  allowedNext.map((next, index) => (
                    <Button
                      key={next}
                      variant={index === 0 ? "accent" : "primary"}
                      loading={busyAction === next}
                      disabled={busyAction !== null && busyAction !== next}
                      onClick={() => void changeStatus(next)}
                    >
                      {busyAction !== next && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                      {transitionLabel(ticket.status, next)}
                    </Button>
                  ))
                ) : (
                  <span className="text-xs font-semibold text-muted-2">{workflowHint}</span>
                )}
              </div>
            </div>
          </section>

          <section className="card p-5 sm:p-6" aria-label="Description">
            <h2 className="eyebrow mb-3">Description</h2>
            <p className="text-[14.5px] leading-relaxed break-words whitespace-pre-wrap text-ink/90">
              {ticket.description}
            </p>
          </section>

          <section className="card overflow-hidden" aria-label="Attachments">
            <div className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-extrabold tracking-tight text-ink">
                  Attachments
                  <span className="ml-1.5 font-mono text-[11px] font-semibold text-muted-2">{ticket.attachments.length}</span>
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  PDF, PNG, JPG, GIF, WebP, TXT or CSV · up to 5 MB each
                </p>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPT_ATTR}
                  onChange={(event) => void handleFileChange(event)}
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  loading={uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {!uploading && <Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                  {uploading ? "Uploading…" : "Upload file"}
                </Button>
              </div>
            </div>

            {uploadError && <ErrorBanner message={uploadError} className="m-4" />}

            {ticket.attachments.length === 0 ? (
              <div className="flex items-center gap-3 px-5 py-6 text-sm text-muted">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-dashed border-line-strong bg-paper text-muted-2">
                  <Paperclip className="h-4 w-4" aria-hidden="true" />
                </span>
                No files attached yet. Screenshots, logs or documents help the ops team resolve this faster.
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {ticket.attachments.map((attachment) => (
                  <li key={attachment.id} className="flex items-center gap-3 px-5 py-3.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-line bg-paper text-muted">
                      {attachment.mimeType.startsWith("image/") ? (
                        <ImageIcon className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <FileText className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-bold text-ink" title={attachment.originalName}>
                        {attachment.originalName}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        {formatBytes(attachment.sizeBytes)} · {attachment.uploadedBy.name} ·{" "}
                        <span title={formatDateTime(attachment.createdAt)}>{timeAgo(attachment.createdAt)}</span>
                      </p>
                    </div>
                    <a
                      href={`/api/attachments/${attachment.id}/download`}
                      className={buttonClasses("secondary", "sm", "shrink-0")}
                      aria-label={`Download ${attachment.originalName}`}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card overflow-hidden" aria-label="Comments">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <h2 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink">
                <MessageSquare className="h-4 w-4 text-muted" aria-hidden="true" />
                Activity &amp; comments
                <span className="font-mono text-[11px] font-semibold text-muted-2">{ticket.comments.length}</span>
              </h2>
            </div>

            {ticket.comments.length === 0 ? (
              <p className="px-5 py-6 text-sm text-muted">
                No comments yet. Add context, questions or hand-off notes below.
              </p>
            ) : (
              <ol className="divide-y divide-line">
                {ticket.comments.map((comment) => (
                  <li key={comment.id} className="flex gap-3.5 px-5 py-4">
                    <Avatar name={comment.author.name} size="sm" className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-extrabold text-ink">{comment.author.name}</span>
                        <RoleBadge role={comment.author.role} />
                        <span
                          className="ml-auto text-[11px] font-semibold text-muted-2"
                          title={formatDateTime(comment.createdAt)}
                        >
                          {timeAgo(comment.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap text-ink/85">
                        {comment.body}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            <form onSubmit={(event) => void submitComment(event)} className="border-t border-line bg-paper-2/40 p-4 sm:p-5">
              <label htmlFor="comment-body" className="field-label">
                Add a comment
              </label>
              <textarea
                id="comment-body"
                rows={3}
                maxLength={2000}
                value={commentBody}
                onChange={(event) => setCommentBody(event.target.value)}
                placeholder="Share an update, ask a question or note what you checked…"
                className={`textarea ${commentError ? "border-danger/60" : ""}`}
              />
              <ErrorBanner message={commentError} className="mt-3" />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono text-[10.5px] text-muted-2">{commentBody.length}/2000</span>
                <Button
                  type="submit"
                  variant="accent"
                  loading={postingComment}
                  disabled={commentBody.trim().length === 0}
                >
                  Post comment
                </Button>
              </div>
            </form>
          </section>
        </div>

        <aside className="space-y-4">
          <section className="card p-5" aria-label="Ticket details">
            <h2 className="eyebrow mb-4">Details</h2>
            <dl className="space-y-3.5">
              <DetailRow label="Status">
                <TicketStatusBadge status={ticket.status} />
              </DetailRow>
              <DetailRow label="Priority">
                <PriorityBadge priority={ticket.priority} />
              </DetailRow>
              <DetailRow label="Asset">
                {ticket.asset ? (
                  <span className="inline-flex flex-col items-end gap-0.5">
                    <span className="inline-flex items-center gap-1.5">
                      <Package className="h-3.5 w-3.5 text-muted-2" aria-hidden="true" />
                      <span className="font-mono text-[10.5px] font-bold text-muted">{ticket.asset.code}</span>
                    </span>
                    <span className="text-[13px] font-bold text-ink/85">{ticket.asset.name}</span>
                    {ticket.asset.location && (
                      <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted">
                        <MapPin className="h-3 w-3" aria-hidden="true" />
                        {ticket.asset.location}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-[13px] font-medium text-muted-2">None linked</span>
                )}
              </DetailRow>
              <DetailRow label="Assignee">
                {ticket.assignee ? (
                  <span className="inline-flex items-center gap-2" title={ticket.assignee.email}>
                    <Avatar name={ticket.assignee.name} size="xs" />
                    <span className="text-[13px] font-bold text-ink/85">{ticket.assignee.name}</span>
                  </span>
                ) : (
                  <span className="text-[13px] font-semibold text-muted-2">Unassigned</span>
                )}
              </DetailRow>
              <DetailRow label="Requester">
                <span className="inline-flex items-center gap-2" title={ticket.createdBy.email}>
                  <Avatar name={ticket.createdBy.name} size="xs" />
                  <span className="text-[13px] font-bold text-ink/85">{ticket.createdBy.name}</span>
                </span>
              </DetailRow>
              <div className="border-t border-line pt-3.5">
                <DetailRow label="Opened">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Clock className="h-3 w-3 text-muted-2" aria-hidden="true" />
                    {formatDateTime(ticket.createdAt)}
                  </span>
                </DetailRow>
              </div>
              <DetailRow label="Updated">
                <span className="font-medium">{formatDateTime(ticket.updatedAt)}</span>
              </DetailRow>
              {ticket.resolvedAt && (
                <DetailRow label="Resolved">
                  <span className="font-medium">{formatDateTime(ticket.resolvedAt)}</span>
                </DetailRow>
              )}
              {ticket.closedAt && (
                <DetailRow label="Closed">
                  <span className="font-medium">{formatDateTime(ticket.closedAt)}</span>
                </DetailRow>
              )}
            </dl>
          </section>
        </aside>
      </div>

      {editOpen && (
        <TicketFormDialog
          mode="edit"
          actor={actor}
          ticket={ticket}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setTicket(updated);
            setEditOpen(false);
          }}
        />
      )}

      <ConfirmDialog
        open={deleteOpen}
        title="Delete ticket"
        confirmLabel="Delete ticket"
        busy={deleting}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void handleDelete()}
      >
        <p>
          This permanently deletes <strong className="font-bold text-ink">{ticketRef(ticket.id)}</strong>, its comments,
          and its attachments. This can&apos;t be undone.
        </p>
      </ConfirmDialog>
    </div>
  );
}
