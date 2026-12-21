import type { ReactNode } from "react";
import type { AssetStatus, TicketPriority, TicketStatus, UserRole } from "@/db/schema";
import {
  ASSET_STATUS_LABELS,
  initials,
  ROLE_LABELS,
  TICKET_PRIORITY_LABELS,
  TICKET_STATUS_LABELS,
} from "@/lib/format";
import { cn } from "@/lib/cn";

export type Tone = "neutral" | "accent" | "teal" | "amber" | "danger" | "blue" | "violet" | "ink";

const toneClasses: Record<Tone, string> = {
  neutral: "bg-paper-2 text-muted",
  accent: "bg-accent-soft text-accent-dark",
  teal: "bg-teal-soft text-teal",
  amber: "bg-amber-soft text-amber",
  danger: "bg-danger-soft text-danger",
  blue: "bg-blue-soft text-blue",
  violet: "bg-violet-soft text-violet",
  ink: "bg-ink text-paper",
};

const dotClasses: Record<Tone, string> = {
  neutral: "bg-muted-2",
  accent: "bg-accent",
  teal: "bg-teal",
  amber: "bg-amber",
  danger: "bg-danger",
  blue: "bg-blue",
  violet: "bg-violet",
  ink: "bg-paper",
};

export function Badge({
  tone = "neutral",
  dot = false,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn("chip", toneClasses[tone], className)}>
      {dot && <span className={cn("h-1.5 w-1.5 rounded-full", dotClasses[tone])} />}
      {children}
    </span>
  );
}

const TICKET_STATUS_TONE: Record<TicketStatus, Tone> = {
  open: "blue",
  in_progress: "amber",
  resolved: "teal",
  closed: "neutral",
};

const PRIORITY_TONE: Record<TicketPriority, Tone> = {
  low: "neutral",
  medium: "blue",
  high: "amber",
  urgent: "danger",
};

const ASSET_STATUS_TONE: Record<AssetStatus, Tone> = {
  active: "teal",
  in_maintenance: "amber",
  retired: "neutral",
};

const ROLE_TONE: Record<UserRole, Tone> = {
  admin: "accent",
  technician: "blue",
  requester: "neutral",
};

export function TicketStatusBadge({ status, className }: { status: TicketStatus; className?: string }) {
  return (
    <Badge tone={TICKET_STATUS_TONE[status]} dot className={className}>
      {TICKET_STATUS_LABELS[status]}
    </Badge>
  );
}

export function PriorityBadge({ priority, className }: { priority: TicketPriority; className?: string }) {
  return (
    <Badge tone={PRIORITY_TONE[priority]} className={className}>
      {TICKET_PRIORITY_LABELS[priority]}
    </Badge>
  );
}

export function AssetStatusBadge({ status, className }: { status: AssetStatus; className?: string }) {
  return (
    <Badge tone={ASSET_STATUS_TONE[status]} dot className={className}>
      {ASSET_STATUS_LABELS[status]}
    </Badge>
  );
}

export function RoleBadge({ role, className }: { role: UserRole; className?: string }) {
  return (
    <Badge tone={ROLE_TONE[role]} className={cn("px-2 py-0.5 text-[10px]", className)}>
      {ROLE_LABELS[role]}
    </Badge>
  );
}

const AVATAR_PALETTES = [
  "bg-ink text-paper",
  "bg-accent-soft text-accent-dark",
  "bg-teal-soft text-teal",
  "bg-blue-soft text-blue",
  "bg-amber-soft text-amber",
  "bg-violet-soft text-violet",
];

function paletteFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTES[hash % AVATAR_PALETTES.length] ?? AVATAR_PALETTES[0];
}

export function Avatar({
  name,
  size = "md",
  className,
}: {
  name: string;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const sizes = {
    xs: "h-6 w-6 text-[9px]",
    sm: "h-7 w-7 text-[10px]",
    md: "h-9 w-9 text-xs",
    lg: "h-11 w-11 text-sm",
  };
  return (
    <span
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-full font-extrabold tracking-wide select-none",
        sizes[size],
        paletteFor(name),
        className,
      )}
      aria-hidden="true"
    >
      {initials(name) || "?"}
    </span>
  );
}

export const COLUMN_TONE: Record<TicketStatus, { bar: string; dot: string; text: string }> = {
  open: { bar: "bg-blue", dot: "bg-blue", text: "text-blue" },
  in_progress: { bar: "bg-amber", dot: "bg-amber", text: "text-amber" },
  resolved: { bar: "bg-teal", dot: "bg-teal", text: "text-teal" },
  closed: { bar: "bg-muted-2", dot: "bg-muted-2", text: "text-muted" },
};
