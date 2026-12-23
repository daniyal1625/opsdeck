"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  Package,
  Paperclip,
  Plus,
  Search,
  Ticket,
  X,
} from "lucide-react";
import type { TicketPriority, TicketStatus, UserRole } from "@/db/schema";
import {
  TICKET_PRIORITY_VALUES,
  TICKET_STATUS_VALUES,
} from "@/lib/constants";
import {
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
  timeAgo,
  ticketRef,
} from "@/lib/format";
import { ApiClientError, apiFetch } from "@/lib/client";
import { cn } from "@/lib/cn";
import { REALTIME_POLL_MS } from "@/lib/realtime";
import type { Paginated, TicketSummaryDTO } from "@/lib/types";
import { Avatar, PriorityBadge, TicketStatusBadge } from "@/components/ui/Badges";
import {
  buttonClasses,
  EmptyState,
  ErrorBanner,
  PageHeader,
  Skeleton,
} from "@/components/ui/Primitives";
import { TicketFormDialog } from "@/components/TicketFormDialog";

const PAGE_SIZE = 10;

export function TicketsView({ actor }: { actor: { id: string; role: UserRole } }) {
  const router = useRouter();
  const [tickets, setTickets] = useState<TicketSummaryDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [status, setStatus] = useState<"all" | TicketStatus>("all");
  const [priority, setPriority] = useState<"all" | TicketPriority>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (debouncedQuery.trim()) params.set("q", debouncedQuery.trim());
    if (status !== "all") params.set("status", status);
    if (priority !== "all") params.set("priority", priority);

    setLoading(true);
    setError(null);
    apiFetch<Paginated<TicketSummaryDTO>>(`/api/tickets?${params.toString()}`, { signal: controller.signal })
      .then((data) => {
        setTickets(data.items);
        setTotal(data.total);
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return;
        if (loadError instanceof ApiClientError && loadError.status === 401) return;
        setError(loadError instanceof Error ? loadError.message : "Could not load tickets.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, debouncedQuery, status, priority, refreshTick]);

  useEffect(() => {
    const schedule = () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => setRefreshTick((value) => value + 1), 220);
    };
    if (REALTIME_POLL_MS > 0) {
      const interval = setInterval(schedule, REALTIME_POLL_MS);
      return () => {
        clearInterval(interval);
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
      };
    }
    const source = new EventSource("/api/events");
    source.addEventListener("ticket", schedule);
    source.addEventListener("asset", schedule);
    return () => {
      source.close();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);

  const hasFilters = query.trim().length > 0 || status !== "all" || priority !== "all";
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, page * PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const stats = useMemo(
    () => ({
      comments: tickets.reduce((sum, ticket) => sum + ticket.commentCount, 0),
      files: tickets.reduce((sum, ticket) => sum + ticket.attachmentCount, 0),
    }),
    [tickets],
  );

  function clearFilters() {
    setQuery("");
    setStatus("all");
    setPriority("all");
    setPage(1);
  }

  function goToPage(next: number) {
    setPage(Math.min(Math.max(1, next), totalPages));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div>
      <PageHeader
        eyebrow="Work queue"
        title="Tickets"
        description="Every request, searchable and scoped to what your role can see."
        actions={
          <button type="button" onClick={() => setFormOpen(true)} className={buttonClasses("accent")}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New ticket
          </button>
        }
      />

      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-2" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search ticket titles and descriptions…"
            aria-label="Search tickets"
            maxLength={100}
            className="input pl-10"
          />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as "all" | TicketStatus);
              setPage(1);
            }}
            aria-label="Filter by status"
            className="select sm:w-44"
          >
            <option value="all">All statuses</option>
            {TICKET_STATUS_VALUES.map((value) => (
              <option key={value} value={value}>
                {TICKET_STATUS_LABELS[value]}
              </option>
            ))}
          </select>
          <select
            value={priority}
            onChange={(event) => {
              setPriority(event.target.value as "all" | TicketPriority);
              setPage(1);
            }}
            aria-label="Filter by priority"
            className="select sm:w-44"
          >
            <option value="all">All priorities</option>
            {TICKET_PRIORITY_VALUES.map((value) => (
              <option key={value} value={value}>
                {TICKET_PRIORITY_LABELS[value]}
              </option>
            ))}
          </select>
          {hasFilters && (
            <button type="button" onClick={clearFilters} className={buttonClasses("ghost", "sm", "sm:px-3")}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      </div>

      <ErrorBanner message={error} className="mb-4" />

      <div className="card overflow-hidden">
        {loading && tickets.length === 0 ? (
          <div className="divide-y divide-line">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 px-5 py-4">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="hidden h-6 w-16 rounded-full sm:block" />
              </div>
            ))}
          </div>
        ) : tickets.length === 0 ? (
          <EmptyState
            icon={Ticket}
            title={hasFilters ? "No tickets match those filters" : "No tickets yet"}
            description={
              hasFilters
                ? "Try a different search term or clear the filters to see the full queue."
                : "Raise the first request and it will show up here and on the live board."
            }
            action={
              hasFilters ? (
                <button type="button" onClick={clearFilters} className={buttonClasses("secondary")}>
                  Clear filters
                </button>
              ) : (
                <button type="button" onClick={() => setFormOpen(true)} className={buttonClasses("accent")}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  New ticket
                </button>
              )
            }
          />
        ) : (
          <>
            {/* Mobile card list */}
            <div className={cn("divide-y divide-line md:hidden", loading && "opacity-60")}>
              {tickets.map((ticket) => (
                <Link key={ticket.id} href={`/tickets/${ticket.id}`} className="block px-4 py-4 transition hover:bg-paper/60">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted">{ticketRef(ticket.id)}</span>
                    <TicketStatusBadge status={ticket.status} />
                  </div>
                  <p className="mt-2 text-[14.5px] leading-snug font-extrabold text-ink">{ticket.title}</p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <PriorityBadge priority={ticket.priority} />
                    {ticket.asset && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted">
                        <Package className="h-3.5 w-3.5" aria-hidden="true" />
                        {ticket.asset.code}
                      </span>
                    )}
                    <span className="ml-auto text-[11px] text-muted-2">{timeAgo(ticket.updatedAt)}</span>
                  </div>
                </Link>
              ))}
            </div>

            {/* Desktop table */}
            <div className={cn("scroll-slim hidden overflow-x-auto md:block", loading && "opacity-60")}>
              <table className="w-full min-w-[760px] text-left">
                <thead>
                  <tr className="border-b border-line bg-paper-2/60 font-mono text-[10px] tracking-[0.14em] text-muted uppercase">
                    <th className="px-5 py-3 font-semibold">Ticket</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Priority</th>
                    <th className="hidden px-4 py-3 font-semibold lg:table-cell">Asset</th>
                    <th className="px-4 py-3 font-semibold">Assignee</th>
                    <th className="hidden px-5 py-3 text-right font-semibold xl:table-cell">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {tickets.map((ticket) => (
                    <tr key={ticket.id} className="group transition hover:bg-paper/55">
                      <td className="px-5 py-4 align-middle">
                        <Link href={`/tickets/${ticket.id}`} className="block max-w-[400px]">
                          <span className="flex items-center gap-2 font-mono text-[10px] font-bold tracking-[0.1em] text-muted">
                            {ticketRef(ticket.id)}
                            {ticket.commentCount > 0 && (
                              <span className="inline-flex items-center gap-1 font-sans text-[10.5px] font-semibold tracking-normal text-muted-2">
                                <MessageSquare className="h-3 w-3" aria-hidden="true" />
                                {ticket.commentCount}
                              </span>
                            )}
                            {ticket.attachmentCount > 0 && (
                              <span className="inline-flex items-center gap-1 font-sans text-[10.5px] font-semibold tracking-normal text-muted-2">
                                <Paperclip className="h-3 w-3" aria-hidden="true" />
                                {ticket.attachmentCount}
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block text-[14.5px] leading-snug font-extrabold tracking-[-0.01em] text-ink transition group-hover:text-accent-dark">
                            {ticket.title}
                          </span>
                        </Link>
                      </td>
                      <td className="px-4 py-4 align-middle">
                        <TicketStatusBadge status={ticket.status} />
                      </td>
                      <td className="px-4 py-4 align-middle">
                        <PriorityBadge priority={ticket.priority} />
                      </td>
                      <td className="hidden px-4 py-4 align-middle lg:table-cell">
                        {ticket.asset ? (
                          <span className="block max-w-[190px]">
                            <span className="block font-mono text-[10px] font-bold text-muted">{ticket.asset.code}</span>
                            <span className="block truncate text-[13px] font-semibold text-ink/85">{ticket.asset.name}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted-2">—</span>
                        )}
                      </td>
                      <td className="px-4 py-4 align-middle">
                        {ticket.assignee ? (
                          <span className="flex items-center gap-2">
                            <Avatar name={ticket.assignee.name} size="sm" />
                            <span className="text-[13px] font-bold text-ink/85">{ticket.assignee.name}</span>
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-muted-2">Unassigned</span>
                        )}
                      </td>
                      <td className="hidden px-5 py-4 text-right align-middle xl:table-cell">
                        <span className="text-xs font-semibold text-muted" title={ticket.updatedAt}>
                          {timeAgo(ticket.updatedAt)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-3 border-t border-line px-4 py-3.5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <p>
                Showing <span className="font-bold text-ink">{rangeStart}</span>–
                <span className="font-bold text-ink">{rangeEnd}</span> of{" "}
                <span className="font-bold text-ink">{total}</span> tickets
                {hasFilters ? " matching your filters" : ""}
                <span className="hidden sm:inline">
                  {" "}
                  · {stats.comments} comments · {stats.files} files on this page
                </span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => goToPage(page - 1)}
                  disabled={page <= 1}
                  className={buttonClasses("secondary", "sm")}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <span className="px-1 font-mono text-[11px] text-muted">
                  {page}/{totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => goToPage(page + 1)}
                  disabled={page >= totalPages}
                  className={buttonClasses("secondary", "sm")}
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {formOpen && (
        <TicketFormDialog
          mode="create"
          actor={actor}
          onClose={() => setFormOpen(false)}
          onSaved={(ticket) => {
            setFormOpen(false);
            router.push(`/tickets/${ticket.id}`);
          }}
        />
      )}
    </div>
  );
}
