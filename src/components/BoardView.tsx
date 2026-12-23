"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Kanban,
  LoaderCircle,
  MessageSquare,
  Package,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type { TicketPriority, TicketStatus, UserRole } from "@/db/schema";
import { TICKET_PRIORITY_VALUES, TICKET_STATUS_VALUES } from "@/lib/constants";
import { TICKET_PRIORITY_LABELS, TICKET_STATUS_LABELS, timeAgo, ticketRef } from "@/lib/format";
import { ApiClientError, apiFetch } from "@/lib/client";
import { cn } from "@/lib/cn";
import { getAllowedNextStatuses } from "@/lib/rbac";
import { REALTIME_POLL_MS } from "@/lib/realtime";
import type { Paginated, TicketSummaryDTO } from "@/lib/types";
import { Avatar, COLUMN_TONE, PriorityBadge } from "@/components/ui/Badges";
import {
  buttonClasses,
  EmptyState,
  ErrorBanner,
  InfoBanner,
  PageHeader,
  Skeleton,
} from "@/components/ui/Primitives";
import { TicketFormDialog } from "@/components/TicketFormDialog";

const NEXT_ACTION_LABELS: Record<TicketStatus, string> = {
  open: "Reopen ticket",
  in_progress: "Start work",
  resolved: "Mark resolved",
  closed: "Close ticket",
};

export function BoardView({ actor }: { actor: { id: string; role: UserRole } }) {
  const router = useRouter();
  const [tickets, setTickets] = useState<TicketSummaryDTO[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<"all" | TicketPriority>("all");
  const [formOpen, setFormOpen] = useState(false);
  const [advancingId, setAdvancingId] = useState<string | null>(null);

  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadTickets = useCallback(async (mode: "initial" | "silent" = "silent") => {
    if (mode === "initial") setLoading(true);
    try {
      const data = await apiFetch<Paginated<TicketSummaryDTO>>("/api/tickets?pageSize=100");
      setTickets(data.items);
      setLoadError(null);
      setLastSync(new Date());
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) return;
      setLoadError(error instanceof Error ? error.message : "Could not load the board.");
    } finally {
      if (mode === "initial") setLoading(false);
    }
  }, []);

  const scheduleReload = useCallback(() => {
    if (reloadTimer.current) clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(() => {
      void loadTickets("silent");
    }, 160);
  }, [loadTickets]);

  useEffect(() => {
    void loadTickets("initial");
    if (REALTIME_POLL_MS > 0) {
      setConnected(true);
      const interval = setInterval(scheduleReload, REALTIME_POLL_MS);
      return () => {
        clearInterval(interval);
        if (reloadTimer.current) clearTimeout(reloadTimer.current);
      };
    }
    const source = new EventSource("/api/events");
    source.onopen = () => {
      setConnected(true);
      // Catch up on anything missed while disconnected.
      scheduleReload();
    };
    source.addEventListener("ticket", scheduleReload);
    source.addEventListener("asset", scheduleReload);
    source.onerror = () => setConnected(false);
    return () => {
      source.close();
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
    };
  }, [loadTickets, scheduleReload]);

  const filteredTickets = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (tickets ?? []).filter((ticket) => {
      if (priorityFilter !== "all" && ticket.priority !== priorityFilter) return false;
      if (!needle) return true;
      return [ticket.title, ticketRef(ticket.id), ticket.asset?.name, ticket.asset?.code, ticket.assignee?.name]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(needle));
    });
  }, [tickets, priorityFilter, query]);

  const grouped = useMemo(() => {
    const result = {} as Record<TicketStatus, TicketSummaryDTO[]>;
    for (const status of TICKET_STATUS_VALUES) {
      result[status] = filteredTickets.filter((ticket) => ticket.status === status);
    }
    return result;
  }, [filteredTickets]);

  async function advance(ticket: TicketSummaryDTO, next: TicketStatus) {
    setAdvancingId(ticket.id);
    setActionError(null);
    try {
      await apiFetch(`/api/tickets/${ticket.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      await loadTickets("silent");
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Could not update ticket status.");
    } finally {
      setAdvancingId(null);
    }
  }

  const hasFilters = query.trim().length > 0 || priorityFilter !== "all";
  const totalVisible = filteredTickets.length;

  return (
    <div>
      <PageHeader
        eyebrow="Real-time"
        title="Live board"
        description="Every ticket by status. Cards update the moment work moves — no refresh needed."
        actions={
          <>
            <span
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-extrabold",
                connected
                  ? "border-teal/25 bg-teal-soft text-teal"
                  : "border-amber/25 bg-amber-soft text-amber",
              )}
              title={
                connected
                  ? REALTIME_POLL_MS > 0
                    ? "Connected to live board updates"
                    : "Connected to the live event stream"
                  : "Reconnecting to the live event stream"
              }
            >
              <span
                className={cn("h-2 w-2 rounded-full", connected ? "live-dot bg-teal" : "animate-pulse bg-amber")}
                aria-hidden="true"
              />
              {connected ? "Live" : "Connecting…"}
            </span>
            <button
              type="button"
              onClick={() => void loadTickets("silent")}
              className={buttonClasses("secondary", "icon")}
              aria-label="Refresh board"
              title="Refresh board"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setFormOpen(true)} className={buttonClasses("accent")}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New ticket
            </button>
          </>
        }
      />

      {actor.role === "requester" && (
        <InfoBanner className="mb-5">
          You&apos;re viewing tickets you created. Tickets from other requesters stay private to them and the ops team.
        </InfoBanner>
      )}

      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-2" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search title, ticket ref, asset or assignee…"
            aria-label="Search board"
            maxLength={100}
            className="input pl-10"
          />
        </div>
        <select
          value={priorityFilter}
          onChange={(event) => setPriorityFilter(event.target.value as "all" | TicketPriority)}
          aria-label="Filter by priority"
          className="select sm:w-44"
        >
          <option value="all">All priorities</option>
          {TICKET_PRIORITY_VALUES.map((priority) => (
            <option key={priority} value={priority}>
              {TICKET_PRIORITY_LABELS[priority]} priority
            </option>
          ))}
        </select>
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setPriorityFilter("all");
            }}
            className={buttonClasses("ghost", "sm")}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear
          </button>
        )}
        <p className="hidden shrink-0 px-1 font-mono text-[10px] tracking-wide text-muted-2 uppercase xl:block">
          {hasFilters ? `${totalVisible} shown` : `${tickets?.length ?? 0} tickets`}
          {lastSync ? ` · synced ${lastSync.toISOString().slice(11, 19)} UTC` : ""}
        </p>
      </div>

      <ErrorBanner message={loadError} className="mb-4" />
      <ErrorBanner message={actionError} className="mb-4" />

      {loading && !tickets ? (
        <div className="grid grid-flow-col auto-cols-[minmax(275px,1fr)] gap-4 overflow-x-auto pb-4 xl:grid-flow-row xl:grid-cols-4 xl:overflow-visible">
          {TICKET_STATUS_VALUES.map((status) => (
            <div key={status} className="rounded-2xl border border-line bg-paper-2/60 p-3">
              <Skeleton className="mb-3 h-6 w-32" />
              <div className="space-y-3">
                <Skeleton className="h-36 w-full rounded-2xl" />
                <Skeleton className="h-36 w-full rounded-2xl" />
              </div>
            </div>
          ))}
        </div>
      ) : tickets && tickets.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Kanban}
            title="The board is clear"
            description="No tickets have been raised yet. Create the first one and it will appear in the Open column instantly."
            action={
              <button type="button" onClick={() => setFormOpen(true)} className={buttonClasses("accent")}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                New ticket
              </button>
            }
          />
        </div>
      ) : (
        <div className="grid grid-flow-col auto-cols-[minmax(278px,1fr)] gap-4 overflow-x-auto pb-4 xl:grid-flow-row xl:grid-cols-4 xl:overflow-visible">
          {TICKET_STATUS_VALUES.map((status) => {
            const tone = COLUMN_TONE[status];
            const columnTickets = grouped[status] ?? [];
            return (
              <section
                key={status}
                aria-label={`${TICKET_STATUS_LABELS[status]} tickets`}
                className="flex min-h-[440px] flex-col overflow-hidden rounded-2xl border border-line bg-paper-2/65"
              >
                <div className={cn("h-1.5 w-full", tone.bar)} aria-hidden="true" />
                <div className="flex items-center justify-between gap-2 px-4 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className={cn("h-2 w-2 rounded-full", tone.dot)} aria-hidden="true" />
                    <h2 className="text-[13.5px] font-extrabold tracking-tight text-ink">{TICKET_STATUS_LABELS[status]}</h2>
                  </div>
                  <span className="rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-[10.5px] font-bold text-muted">
                    {columnTickets.length}
                  </span>
                </div>

                <div className="scroll-slim flex flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3">
                  {columnTickets.length === 0 ? (
                    <div className="mt-1 flex flex-1 items-center justify-center rounded-xl border border-dashed border-line-strong/70 px-4 py-8 text-center text-xs font-semibold text-muted-2">
                      {hasFilters ? "No matching tickets" : "Nothing here yet"}
                    </div>
                  ) : (
                    columnTickets.map((ticket) => {
                      const allowed = getAllowedNextStatuses(ticket.status, actor.role);
                      const canAdvance =
                        actor.role === "admin" || (actor.role === "technician" && ticket.assignee?.id === actor.id);
                      const next = canAdvance ? allowed[0] : undefined;
                      return (
                        <article
                          key={ticket.id}
                          className="group relative rounded-2xl border border-line bg-surface p-4 shadow-card transition duration-150 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[0_14px_30px_-18px_rgba(18,35,46,0.4)] focus-within:ring-2 focus-within:ring-accent/40"
                        >
                          <Link
                            href={`/tickets/${ticket.id}`}
                            className="block after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted">
                                {ticketRef(ticket.id)}
                              </span>
                              <PriorityBadge priority={ticket.priority} />
                            </div>
                            <h3 className="mt-2.5 text-[14.5px] leading-snug font-extrabold tracking-[-0.015em] text-ink">
                              {ticket.title}
                            </h3>
                            {ticket.asset && (
                              <p className="mt-2.5 flex items-center gap-1.5 text-xs text-muted">
                                <Package className="h-3.5 w-3.5 shrink-0 text-muted-2" aria-hidden="true" />
                                <span className="shrink-0 font-mono text-[10px] font-bold text-ink/65">{ticket.asset.code}</span>
                                <span className="truncate">{ticket.asset.name}</span>
                              </p>
                            )}
                            <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line/80 pt-3">
                              {ticket.assignee ? (
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <Avatar name={ticket.assignee.name} size="xs" />
                                  <span className="truncate text-[11.5px] font-bold text-ink/80">{ticket.assignee.name}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-2">
                                  <span className="grid h-6 w-6 place-items-center rounded-full border border-dashed border-line-strong text-[11px]">
                                    –
                                  </span>
                                  Unassigned
                                </span>
                              )}
                              <span className="flex shrink-0 items-center gap-2.5 font-mono text-[10px] text-muted-2">
                                {ticket.commentCount > 0 && (
                                  <span className="inline-flex items-center gap-1" title={`${ticket.commentCount} comments`}>
                                    <MessageSquare className="h-3 w-3" aria-hidden="true" />
                                    {ticket.commentCount}
                                  </span>
                                )}
                                {ticket.attachmentCount > 0 && (
                                  <span className="inline-flex items-center gap-1" title={`${ticket.attachmentCount} attachments`}>
                                    <Paperclip className="h-3 w-3" aria-hidden="true" />
                                    {ticket.attachmentCount}
                                  </span>
                                )}
                                <span title={ticket.updatedAt}>{timeAgo(ticket.updatedAt)}</span>
                              </span>
                            </div>
                          </Link>
                          {next && (
                            <div className="relative z-10 mt-3 flex justify-end">
                              <button
                                type="button"
                                onClick={() => void advance(ticket, next)}
                                disabled={advancingId === ticket.id}
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line-strong bg-paper px-2.5 py-1.5 text-[11px] font-extrabold text-ink transition hover:border-ink/30 hover:bg-paper-2 disabled:cursor-wait disabled:opacity-60"
                              >
                                {advancingId === ticket.id ? (
                                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                {NEXT_ACTION_LABELS[next]}
                              </button>
                            </div>
                          )}
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {formOpen && (
        <TicketFormDialog
          mode="create"
          actor={actor}
          onClose={() => setFormOpen(false)}
          onSaved={() => {
            setFormOpen(false);
            void loadTickets("silent");
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
