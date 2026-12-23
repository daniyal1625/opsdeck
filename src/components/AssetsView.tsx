"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  MapPin,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { AssetStatus, UserRole } from "@/db/schema";
import { ASSET_STATUS_VALUES } from "@/lib/constants";
import { ASSET_STATUS_LABELS, timeAgo } from "@/lib/format";
import { ApiClientError, apiFetch } from "@/lib/client";
import { cn } from "@/lib/cn";
import { REALTIME_POLL_MS } from "@/lib/realtime";
import { canManageAssets } from "@/lib/rbac";
import type { AssetDTO, Paginated } from "@/lib/types";
import { AssetStatusBadge } from "@/components/ui/Badges";
import {
  buttonClasses,
  EmptyState,
  ErrorBanner,
  InfoBanner,
  PageHeader,
  Skeleton,
} from "@/components/ui/Primitives";
import { AssetFormDialog } from "@/components/AssetFormDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";

const PAGE_SIZE = 10;

type AssetListResponse = Paginated<AssetDTO> & { categories: string[] };

export function AssetsView({
  actor,
  initialStatus = "all",
}: {
  actor: { id: string; role: UserRole };
  initialStatus?: "all" | AssetStatus;
}) {
  const isAdmin = canManageAssets(actor.role);
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [status, setStatus] = useState<"all" | AssetStatus>(initialStatus);
  const [category, setCategory] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<AssetDTO | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AssetDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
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
    if (category !== "all") params.set("category", category);

    setLoading(true);
    setError(null);
    apiFetch<AssetListResponse>(`/api/assets?${params.toString()}`, { signal: controller.signal })
      .then((data) => {
        setAssets(data.items);
        setTotal(data.total);
        setCategories(data.categories);
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return;
        if (loadError instanceof ApiClientError && loadError.status === 401) return;
        setError(loadError instanceof Error ? loadError.message : "Could not load assets.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, debouncedQuery, status, category, refreshTick]);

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
    source.addEventListener("asset", schedule);
    return () => {
      source.close();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);

  const hasFilters = query.trim().length > 0 || status !== "all" || category !== "all";
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, page * PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function clearFilters() {
    setQuery("");
    setStatus("all");
    setCategory("all");
    setPage(1);
  }

  function goToPage(next: number) {
    setPage(Math.min(Math.max(1, next), totalPages));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function refresh() {
    setRefreshTick((value) => value + 1);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionError(null);
    try {
      await apiFetch(`/api/assets/${deleteTarget.id}`, { method: "DELETE" });
      setDeleteTarget(null);
      refresh();
    } catch (deleteError) {
      if (deleteError instanceof ApiClientError && deleteError.status === 401) return;
      setDeleteTarget(null);
      setActionError(deleteError instanceof Error ? deleteError.message : "Could not delete the asset.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Registry"
        title="Assets"
        description="Equipment, locations and maintenance status across the organization."
        actions={
          isAdmin ? (
            <button type="button" onClick={() => setFormOpen(true)} className={buttonClasses("accent")}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add asset
            </button>
          ) : undefined
        }
      />

      {!isAdmin && (
        <InfoBanner className="mb-5">
          You have read-only access to the asset registry. Only admins can add, edit or remove assets.
        </InfoBanner>
      )}

      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-2" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, code, location or category…"
            aria-label="Search assets"
            maxLength={100}
            className="input pl-10"
          />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as "all" | AssetStatus);
              setPage(1);
            }}
            aria-label="Filter by status"
            className="select sm:w-44"
          >
            <option value="all">All statuses</option>
            {ASSET_STATUS_VALUES.map((value) => (
              <option key={value} value={value}>
                {ASSET_STATUS_LABELS[value]}
              </option>
            ))}
          </select>
          <select
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
              setPage(1);
            }}
            aria-label="Filter by category"
            className="select sm:w-44"
          >
            <option value="all">All categories</option>
            {categories.map((value) => (
              <option key={value} value={value}>
                {value}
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

      <ErrorBanner message={error ?? actionError} className="mb-4" />

      <div className="card overflow-hidden">
        {loading && assets.length === 0 ? (
          <div className="divide-y divide-line">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4 px-5 py-4">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
                <Skeleton className="h-6 w-24 rounded-full" />
                <Skeleton className="hidden h-4 w-24 sm:block" />
              </div>
            ))}
          </div>
        ) : assets.length === 0 ? (
          <EmptyState
            icon={Package}
            title={hasFilters ? "No assets match those filters" : "No assets yet"}
            description={
              hasFilters
                ? "Try a different search term or clear the filters to see the full registry."
                : isAdmin
                  ? "Add the first piece of equipment or location so tickets can reference it."
                  : "Once an admin adds equipment or locations, it will show up here."
            }
            action={
              hasFilters ? (
                <button type="button" onClick={clearFilters} className={buttonClasses("secondary")}>
                  Clear filters
                </button>
              ) : isAdmin ? (
                <button type="button" onClick={() => setFormOpen(true)} className={buttonClasses("accent")}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add asset
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Mobile card list */}
            <div className={cn("divide-y divide-line md:hidden", loading && "opacity-60")}>
              {assets.map((asset) => (
                <article key={asset.id} className="px-4 py-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted">{asset.code}</span>
                    <AssetStatusBadge status={asset.status} />
                  </div>
                  <p className="mt-1.5 text-[14.5px] leading-snug font-extrabold text-ink">{asset.name}</p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <span className="chip bg-paper-2 text-muted">{asset.category}</span>
                    {asset.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" aria-hidden="true" />
                        {asset.location}
                      </span>
                    )}
                  </p>
                  {asset.notes && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted">{asset.notes}</p>}
                  {isAdmin && (
                    <div className="mt-3 flex items-center gap-2 border-t border-line/80 pt-3">
                      <button
                        type="button"
                        onClick={() => setEditingAsset(asset)}
                        className={buttonClasses("secondary", "sm")}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(asset)}
                        className={buttonClasses("ghost", "sm", "text-danger hover:bg-danger-soft hover:text-danger")}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </button>
                      <span className="ml-auto text-[11px] text-muted-2">{timeAgo(asset.updatedAt)}</span>
                    </div>
                  )}
                </article>
              ))}
            </div>

            {/* Desktop table */}
            <div className={cn("scroll-slim hidden overflow-x-auto md:block", loading && "opacity-60")}>
              <table className="w-full min-w-[760px] text-left">
                <thead>
                  <tr className="border-b border-line bg-paper-2/60 font-mono text-[10px] tracking-[0.14em] text-muted uppercase">
                    <th className="px-5 py-3 font-semibold">Asset</th>
                    <th className="hidden px-4 py-3 font-semibold lg:table-cell">Category</th>
                    <th className="hidden px-4 py-3 font-semibold xl:table-cell">Location</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="hidden px-4 py-3 text-right font-semibold xl:table-cell">Updated</th>
                    {isAdmin && <th className="px-5 py-3 text-right font-semibold">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {assets.map((asset) => (
                    <tr key={asset.id} className="transition hover:bg-paper/55">
                      <td className="px-5 py-4 align-top">
                        <span className="flex items-center gap-2">
                          <span className="font-mono text-[10px] font-bold tracking-[0.1em] text-muted">{asset.code}</span>
                          <span className="chip bg-paper-2 text-muted lg:hidden">{asset.category}</span>
                        </span>
                        <span className="mt-1 block text-[14.5px] leading-snug font-extrabold tracking-[-0.01em] text-ink">
                          {asset.name}
                        </span>
                        {asset.notes && (
                          <span className="mt-1 block max-w-[420px] truncate text-xs text-muted" title={asset.notes}>
                            {asset.notes}
                          </span>
                        )}
                      </td>
                      <td className="hidden px-4 py-4 align-middle lg:table-cell">
                        <span className="chip bg-paper-2 text-muted">{asset.category}</span>
                      </td>
                      <td className="hidden px-4 py-4 align-middle text-[13px] font-semibold text-ink/80 xl:table-cell">
                        {asset.location ? (
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-2" aria-hidden="true" />
                            {asset.location}
                          </span>
                        ) : (
                          <span className="text-muted-2">—</span>
                        )}
                      </td>
                      <td className="px-4 py-4 align-middle">
                        <AssetStatusBadge status={asset.status} />
                      </td>
                      <td className="hidden px-4 py-4 text-right align-middle xl:table-cell">
                        <span className="text-xs font-semibold text-muted" title={asset.updatedAt}>
                          {timeAgo(asset.updatedAt)}
                        </span>
                      </td>
                      {isAdmin && (
                        <td className="px-5 py-4 text-right align-middle">
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingAsset(asset)}
                              className={buttonClasses("ghost", "icon")}
                              aria-label={`Edit ${asset.name}`}
                              title="Edit asset"
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(asset)}
                              className={buttonClasses("ghost", "icon", "text-danger hover:bg-danger-soft hover:text-danger")}
                              aria-label={`Delete ${asset.name}`}
                              title="Delete asset"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-3 border-t border-line px-4 py-3.5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <p>
                Showing <span className="font-bold text-ink">{rangeStart}</span>–
                <span className="font-bold text-ink">{rangeEnd}</span> of{" "}
                <span className="font-bold text-ink">{total}</span> assets
                {hasFilters ? " matching your filters" : ""}
                <span className="hidden sm:inline">
                  {" "}
                  · {categories.length} {categories.length === 1 ? "category" : "categories"}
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
        <AssetFormDialog
          mode="create"
          categories={categories}
          onClose={() => setFormOpen(false)}
          onSaved={() => {
            setFormOpen(false);
            refresh();
          }}
        />
      )}

      {editingAsset && (
        <AssetFormDialog
          mode="edit"
          asset={editingAsset}
          categories={categories}
          onClose={() => setEditingAsset(null)}
          onSaved={() => {
            setEditingAsset(null);
            refresh();
          }}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete asset"
        confirmLabel="Delete asset"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      >
        {deleteTarget && (
          <p>
            This removes <strong className="font-bold text-ink">{deleteTarget.code}</strong> ·{" "}
            <strong className="font-bold text-ink">{deleteTarget.name}</strong> from the registry. Existing tickets keep
            their history but lose the asset link.
          </p>
        )}
      </ConfirmDialog>
    </div>
  );
}
