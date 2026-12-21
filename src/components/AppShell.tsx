"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  Kanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Ticket,
  X,
  type LucideIcon,
} from "lucide-react";
import type { AuthUser } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { Avatar, RoleBadge } from "./ui/Badges";
import { Logo } from "./Logo";

const NAV_ITEMS: Array<{ href: string; label: string; icon: LucideIcon; hint: string }> = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, hint: "Pulse of the operation" },
  { href: "/board", label: "Live board", icon: Kanban, hint: "Real-time ticket flow" },
  { href: "/tickets", label: "Tickets", icon: Ticket, hint: "Requests and work orders" },
  { href: "/assets", label: "Assets", icon: Package, hint: "Registry and locations" },
];

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function SidebarContent({
  user,
  orgName,
  pathname,
  onNavigate,
  onSignOut,
  signingOut,
}: {
  user: AuthUser;
  orgName: string;
  pathname: string;
  onNavigate?: () => void;
  onSignOut: () => void;
  signingOut: boolean;
}) {
  return (
    <div className="relative flex h-full flex-col">
      <div className="pattern-blueprint pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
      <div
        className="pointer-events-none absolute -top-24 -left-24 h-64 w-64 rounded-full bg-accent/25 blur-3xl"
        aria-hidden="true"
      />

      <div className="relative flex items-center justify-between px-5 pt-6 pb-5">
        <Logo className="text-paper" />
        {onNavigate && (
          <button
            type="button"
            onClick={onNavigate}
            className="grid h-9 w-9 place-items-center rounded-lg text-paper/70 hover:bg-white/10 hover:text-paper lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4.5 w-4.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="relative px-4">
        <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.055] px-3 py-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/10 text-paper">
            <Building2 className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-bold text-paper">{orgName}</p>
            <p className="font-mono text-[9px] tracking-[0.14em] text-paper/45 uppercase">Operations workspace</p>
          </div>
        </div>
      </div>

      <nav className="scroll-slim relative flex-1 overflow-y-auto px-3 py-6" aria-label="Main navigation">
        <p className="px-3 pb-2 font-mono text-[9.5px] font-semibold tracking-[0.2em] text-paper/35 uppercase">
          Workspace
        </p>
        <ul className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-all",
                    active
                      ? "bg-paper text-ink shadow-[0_10px_24px_-14px_rgba(0,0,0,0.7)]"
                      : "text-paper/65 hover:bg-white/[0.07] hover:text-paper",
                  )}
                >
                  <Icon
                    className={cn("h-[18px] w-[18px] shrink-0", active ? "text-accent" : "text-paper/45 group-hover:text-paper/80")}
                    aria-hidden="true"
                  />
                  <span className="flex-1">{item.label}</span>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="mt-7 rounded-xl border border-white/8 px-3.5 py-3">
          <p className="font-mono text-[9px] tracking-[0.18em] text-paper/35 uppercase">Access level</p>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-paper/60">
            {user.role === "admin" && "Full control: assets, tickets, assignments and the workflow."}
            {user.role === "technician" && "Work assigned tickets, add updates, and keep the board current."}
            {user.role === "requester" && "Raise requests, follow your tickets, and add comments or files."}
          </p>
        </div>
      </nav>

      <div className="relative border-t border-white/10 p-3.5">
        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <Avatar name={user.name} size="md" className="ring-2 ring-white/15" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-bold text-paper">{user.name}</p>
            <p className="truncate text-[11px] text-paper/45">{user.email}</p>
          </div>
          <RoleBadge role={user.role} />
        </div>
        <button
          type="button"
          onClick={onSignOut}
          disabled={signingOut}
          className="mt-1 flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-bold text-paper/60 transition hover:bg-white/[0.07] hover:text-paper disabled:opacity-50"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </div>
  );
}

export function AppShell({
  user,
  orgName,
  children,
}: {
  user: AuthUser;
  orgName: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch {
      // Even if the request fails, return the user to the login screen.
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-paper">
      {mobileOpen && (
        <button
          type="button"
          className="fixed inset-0 z-40 cursor-default bg-ink/55 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation overlay"
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-[256px] overflow-hidden bg-ink text-paper transition-transform duration-200 ease-out lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <SidebarContent
          user={user}
          orgName={orgName}
          pathname={pathname}
          onNavigate={mobileOpen ? () => setMobileOpen(false) : undefined}
          onSignOut={handleSignOut}
          signingOut={signingOut}
        />
      </aside>

      <div className="flex min-h-screen flex-col lg:pl-[256px]">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-paper/90 px-4 py-2.5 backdrop-blur-md lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="grid h-10 w-10 place-items-center rounded-xl border border-line-strong bg-surface text-ink"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <Logo compact className="text-ink" />
          <Avatar name={user.name} size="sm" />
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-9">{children}</main>
      </div>
    </div>
  );
}
