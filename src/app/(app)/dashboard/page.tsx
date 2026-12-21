import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import {
  AlertTriangle,
  ArrowRight,
  Archive,
  CheckCircle2,
  Inbox,
  Package,
  Ticket as TicketIcon,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { db } from "@/db";
import { assets, tickets, type TicketStatus, type UserRole } from "@/db/schema";
import { getAuthFromCookies } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { formatDateTime, timeAgo, ticketRef } from "@/lib/format";
import { getOrganizationName } from "@/lib/org";
import { canViewAllTickets } from "@/lib/rbac";
import { listTickets } from "@/lib/tickets";
import { PriorityBadge, RoleBadge, TicketStatusBadge } from "@/components/ui/Badges";
import {
  buttonClasses,
  EmptyState,
  PageHeader,
} from "@/components/ui/Primitives";

export const metadata: Metadata = {
  title: "Overview",
};

export const dynamic = "force-dynamic";

const ACCESS_NOTES: Record<UserRole, string> = {
  admin:
    "Full access: every ticket, the asset registry, technician assignments, and ticket or asset management.",
  technician:
    "View every ticket. Move tickets assigned to you through the workflow, and add comments or attachments.",
  requester:
    "See and follow your own requests: create tickets, comment and attach files. Other requesters' tickets stay hidden.",
};

function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  hint: string;
  icon: LucideIcon;
  tone: "blue" | "amber" | "teal" | "neutral";
}) {
  const toneClass = {
    blue: "bg-blue-soft text-blue",
    amber: "bg-amber-soft text-amber",
    teal: "bg-teal-soft text-teal",
    neutral: "bg-paper-2 text-muted",
  }[tone];

  return (
    <section className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="eyebrow">{label}</p>
        <span className={cn("grid h-8 w-8 place-items-center rounded-xl", toneClass)}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-3 font-mono text-[32px] leading-none font-bold tracking-[-0.04em] text-ink">{value}</p>
      <p className="mt-2 text-xs font-semibold text-muted">{hint}</p>
    </section>
  );
}

export default async function DashboardPage() {
  const auth = await getAuthFromCookies();
  if (!auth) redirect("/login");
  const { user } = auth;

  const ownerScope = canViewAllTickets(user.role) ? undefined : eq(tickets.createdById, user.id);

  const [orgName, statusRows, assetStatusRows, recent, maintenanceAssets, attention] = await Promise.all([
    getOrganizationName(),
    db
      .select({ status: tickets.status, value: count() })
      .from(tickets)
      .where(ownerScope)
      .groupBy(tickets.status),
    db.select({ status: assets.status, value: count() }).from(assets).groupBy(assets.status),
    listTickets(user, { page: 1, pageSize: 5 }),
    db
      .select({
        id: assets.id,
        code: assets.code,
        name: assets.name,
        location: assets.location,
        category: assets.category,
      })
      .from(assets)
      .where(eq(assets.status, "in_maintenance"))
      .orderBy(desc(assets.updatedAt))
      .limit(4),
    db
      .select({
        id: tickets.id,
        title: tickets.title,
        status: tickets.status,
        priority: tickets.priority,
        updatedAt: tickets.updatedAt,
      })
      .from(tickets)
      .where(
        and(
          ownerScope,
          inArray(tickets.status, ["open", "in_progress"]),
          inArray(tickets.priority, ["high", "urgent"]),
        ),
      )
      .orderBy(desc(tickets.updatedAt))
      .limit(4),
  ]);

  const ticketCounts: Record<TicketStatus, number> = {
    open: 0,
    in_progress: 0,
    resolved: 0,
    closed: 0,
  };
  for (const row of statusRows) ticketCounts[row.status] = Number(row.value);

  const assetCounts = { active: 0, in_maintenance: 0, retired: 0 };
  for (const row of assetStatusRows) assetCounts[row.status] = Number(row.value);

  const firstName = user.name.split(/\s+/)[0] || user.name;
  const scopeLabel = user.role === "requester" ? "Your requests" : "Organization";

  return (
    <div>
      <PageHeader
        eyebrow="Overview"
        title={`Welcome back, ${firstName}`}
        description={`Live operational picture for ${orgName}. Work moves here the moment tickets or assets change.`}
        actions={
          <>
            <Link href="/board" className={buttonClasses("accent")}>
              Open live board
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link href="/tickets" className={buttonClasses("secondary")}>
              <TicketIcon className="h-4 w-4" aria-hidden="true" />
              All tickets
            </Link>
          </>
        }
      />

      <section aria-label={`${scopeLabel} ticket pipeline`}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="eyebrow">{scopeLabel} · ticket pipeline</h2>
          <span className="text-[11px] font-semibold text-muted-2">
            {user.role === "requester" ? "Only tickets you created" : "Across the whole organization"}
          </span>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Open" value={ticketCounts.open} hint="Waiting for triage" icon={Inbox} tone="blue" />
          <StatCard label="In progress" value={ticketCounts.in_progress} hint="Work underway" icon={Wrench} tone="amber" />
          <StatCard label="Resolved" value={ticketCounts.resolved} hint="Ready to close" icon={CheckCircle2} tone="teal" />
          <StatCard label="Closed" value={ticketCounts.closed} hint="Completed work" icon={Archive} tone="neutral" />
        </div>
      </section>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] xl:items-start">
        <div className="min-w-0 space-y-5">
          <section className="card overflow-hidden" aria-label="Recent tickets">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <h2 className="text-sm font-extrabold tracking-tight text-ink">Recent tickets</h2>
              <Link
                href="/tickets"
                className="inline-flex items-center gap-1 rounded-md text-xs font-bold text-accent-dark transition hover:text-ink"
              >
                View all
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            {recent.items.length === 0 ? (
              <EmptyState
                icon={TicketIcon}
                title="No tickets yet"
                description={
                  user.role === "requester"
                    ? "Raise your first request and follow its progress from here and on the live board."
                    : "Raise the first request and it will show up here and on the live board."
                }
                action={
                  <Link href="/tickets" className={buttonClasses("accent")}>
                    Go to tickets
                  </Link>
                }
                className="py-10"
              />
            ) : (
              <ul className="divide-y divide-line">
                {recent.items.map((ticket) => (
                  <li key={ticket.id}>
                    <Link
                      href={`/tickets/${ticket.id}`}
                      className="group flex flex-col gap-2.5 px-5 py-4 transition hover:bg-paper/55 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="min-w-0">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] font-bold tracking-[0.12em] text-muted">
                          {ticketRef(ticket.id)}
                          {ticket.asset && (
                            <span className="font-sans tracking-normal text-muted-2">· {ticket.asset.code}</span>
                          )}
                          {ticket.assignee && (
                            <span className="font-sans font-semibold tracking-normal text-muted-2">
                              · {ticket.assignee.name}
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-[14px] leading-snug font-extrabold tracking-[-0.01em] text-ink transition group-hover:text-accent-dark sm:truncate sm:max-w-[440px]">
                          {ticket.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <PriorityBadge priority={ticket.priority} />
                        <TicketStatusBadge status={ticket.status} />
                        <span
                          className="hidden w-20 text-right text-[11px] font-semibold text-muted-2 lg:inline"
                          title={formatDateTime(ticket.updatedAt)}
                        >
                          {timeAgo(ticket.updatedAt)}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {attention.length > 0 && (
            <section className="card overflow-hidden" aria-label="Needs attention">
              <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
                <h2 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink">
                  <AlertTriangle className="h-4 w-4 text-amber" aria-hidden="true" />
                  Needs attention
                </h2>
                <span className="font-mono text-[10px] tracking-wide text-muted-2 uppercase">
                  High &amp; urgent · active
                </span>
              </div>
              <ul className="divide-y divide-line">
                {attention.map((ticket) => (
                  <li key={ticket.id}>
                    <Link
                      href={`/tickets/${ticket.id}`}
                      className="group flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-paper/55"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted">
                          {ticketRef(ticket.id)}
                        </span>
                        <span className="mt-0.5 block text-[13.5px] leading-snug font-bold text-ink transition group-hover:text-accent-dark sm:truncate">
                          {ticket.title}
                        </span>
                      </div>
                      <span className="flex shrink-0 items-center gap-2">
                        <PriorityBadge priority={ticket.priority} />
                        <TicketStatusBadge status={ticket.status} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="min-w-0 space-y-5">
          <section className="card overflow-hidden" aria-label="Asset snapshot">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <h2 className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink">
                <Package className="h-4 w-4 text-muted" aria-hidden="true" />
                Asset snapshot
              </h2>
              <Link
                href="/assets"
                className="inline-flex items-center gap-1 rounded-md text-xs font-bold text-accent-dark transition hover:text-ink"
              >
                Registry
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="grid grid-cols-3 gap-px border-b border-line bg-line">
              {(
                [
                  { label: "Active", value: assetCounts.active },
                  { label: "In maintenance", value: assetCounts.in_maintenance },
                  { label: "Retired", value: assetCounts.retired },
                ] as const
              ).map((item) => (
                <div key={item.label} className="bg-surface px-4 py-3.5">
                  <p className="font-mono text-[22px] leading-none font-bold tracking-[-0.03em] text-ink">
                    {item.value}
                  </p>
                  <p className="mt-1.5 text-[11px] font-semibold text-muted">{item.label}</p>
                </div>
              ))}
            </div>
            <div className="px-5 py-4">
              <p className="eyebrow mb-3 flex items-center gap-1.5">
                <Wrench className="h-3 w-3" aria-hidden="true" />
                In maintenance
              </p>
              {maintenanceAssets.length === 0 ? (
                <p className="text-[13px] text-muted">No assets are currently marked in maintenance.</p>
              ) : (
                <ul className="space-y-2.5">
                  {maintenanceAssets.map((asset) => (
                    <li
                      key={asset.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-line bg-paper/50 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] font-bold tracking-[0.1em] text-muted">{asset.code}</p>
                        <p className="mt-0.5 truncate text-[13px] font-bold text-ink">{asset.name}</p>
                        {asset.location && <p className="mt-0.5 truncate text-[11.5px] text-muted">{asset.location}</p>}
                      </div>
                      <span className="chip shrink-0 bg-paper-2 text-muted">{asset.category}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 border-t border-line pt-3">
                <Link
                  href="/assets?status=in_maintenance"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-muted transition hover:text-ink"
                >
                  Browse all assets
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </section>

          <section className="card p-5" aria-label="Your access">
            <div className="flex items-center justify-between gap-3">
              <h2 className="eyebrow">Your access</h2>
              <RoleBadge role={user.role} />
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-muted">{ACCESS_NOTES[user.role]}</p>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
              <Link href="/board" className={buttonClasses("secondary", "sm")}>
                Live board
              </Link>
              <Link href="/tickets" className={buttonClasses("secondary", "sm")}>
                Tickets
              </Link>
              <Link href="/assets" className={buttonClasses("secondary", "sm")}>
                Assets
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
