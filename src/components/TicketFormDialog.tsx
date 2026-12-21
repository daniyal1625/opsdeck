"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import type { TicketPriority, UserRole } from "@/db/schema";
import { TICKET_PRIORITY_VALUES } from "@/lib/constants";
import { TICKET_PRIORITY_LABELS } from "@/lib/format";
import { ApiClientError, apiFetch, postJson } from "@/lib/client";
import type { AssetDTO, TicketDetailDTO, UserDTO } from "@/lib/types";
import { Button, ErrorBanner } from "./ui/Primitives";
import { Modal } from "./ui/Modal";

const inputClass = (hasError: boolean) => `input ${hasError ? "border-danger/60" : ""}`;

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1.5 text-xs font-semibold text-danger">{message}</p>;
}

export interface TicketFormInitial {
  id?: string;
  title: string;
  description: string;
  priority: TicketPriority;
  assetId: string | null;
  assignedToId: string | null;
}

/**
 * Shared create/edit dialog. Render only while open so form state re-initialises cleanly.
 */
export function TicketFormDialog({
  mode,
  actor,
  ticket,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  actor: { id: string; role: UserRole };
  ticket?: TicketDetailDTO;
  onClose: () => void;
  onSaved: (ticket: TicketDetailDTO) => void;
}) {
  const [title, setTitle] = useState(ticket?.title ?? "");
  const [description, setDescription] = useState(ticket?.description ?? "");
  const [priority, setPriority] = useState<TicketPriority>(ticket?.priority ?? "medium");
  const [assetId, setAssetId] = useState(ticket?.assetId ?? "");
  const [assignedToId, setAssignedToId] = useState(ticket?.assignedToId ?? "");
  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [technicians, setTechnicians] = useState<UserDTO[]>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    async function loadOptions() {
      try {
        const assetPromise = apiFetch<{ items: AssetDTO[] }>("/api/assets?pageSize=100");
        const technicianPromise =
          actor.role === "admin"
            ? apiFetch<{ items: UserDTO[] }>("/api/users?role=technician")
            : Promise.resolve({ items: [] as UserDTO[] });
        const [assetResult, technicianResult] = await Promise.all([assetPromise, technicianPromise]);
        if (cancelled) return;
        setAssets(assetResult.items);
        setTechnicians(technicianResult.items);
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Could not load form options.");
        }
      } finally {
        if (!cancelled) setOptionsLoading(false);
      }
    }
    void loadOptions();
    return () => {
      cancelled = true;
    };
  }, [actor.role]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    const payload: Record<string, unknown> = {
      title: title.trim(),
      description: description.trim(),
      priority,
      assetId: assetId || null,
    };
    if (actor.role === "admin") {
      payload.assignedToId = assignedToId || null;
    }

    try {
      const result =
        mode === "create"
          ? await postJson<{ ticket: TicketDetailDTO }>("/api/tickets", payload)
          : await apiFetch<{ ticket: TicketDetailDTO }>(`/api/tickets/${ticket?.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
      onSaved(result.ticket);
    } catch (submitError) {
      if (submitError instanceof ApiClientError) {
        setError(submitError.message);
        setFieldErrors(submitError.fieldErrors);
      } else {
        setError("Could not save the ticket. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={mode === "create" ? "New ticket" : "Edit ticket"}
      description={
        mode === "create"
          ? "Describe the issue. New tickets start in the Open column."
          : "Update ticket details or assignment. Status is changed from the workflow controls."
      }
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <ErrorBanner message={error} />

        <div>
          <label htmlFor="ticket-title" className="field-label">
            Title
          </label>
          <input
            id="ticket-title"
            type="text"
            required
            autoFocus
            maxLength={140}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Short summary of the issue"
            className={inputClass(Boolean(fieldErrors.title))}
            aria-invalid={Boolean(fieldErrors.title)}
          />
          <FieldError message={fieldErrors.title} />
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="ticket-description" className="field-label">
              Description
            </label>
            <span className="font-mono text-[10px] text-muted-2">{description.length}/5000</span>
          </div>
          <textarea
            id="ticket-description"
            required
            rows={5}
            maxLength={5000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What happened, where, and what have you noticed so far?"
            className={`textarea ${fieldErrors.description ? "border-danger/60" : ""}`}
            aria-invalid={Boolean(fieldErrors.description)}
          />
          <FieldError message={fieldErrors.description} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ticket-priority" className="field-label">
              Priority
            </label>
            <select
              id="ticket-priority"
              value={priority}
              onChange={(event) => setPriority(event.target.value as TicketPriority)}
              className="select"
            >
              {TICKET_PRIORITY_VALUES.map((value) => (
                <option key={value} value={value}>
                  {TICKET_PRIORITY_LABELS[value]}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors.priority} />
          </div>

          <div>
            <label htmlFor="ticket-asset" className="field-label">
              Linked asset <span className="font-normal text-muted">(optional)</span>
            </label>
            <select
              id="ticket-asset"
              value={assetId}
              onChange={(event) => setAssetId(event.target.value)}
              className="select"
              disabled={optionsLoading}
            >
              <option value="">No asset linked</option>
              {assets.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.code} · {asset.name}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors.assetId} />
          </div>
        </div>

        {actor.role === "admin" && (
          <div>
            <label htmlFor="ticket-assignee" className="field-label">
              Assign technician <span className="font-normal text-muted">(optional)</span>
            </label>
            <select
              id="ticket-assignee"
              value={assignedToId}
              onChange={(event) => setAssignedToId(event.target.value)}
              className="select"
              disabled={optionsLoading}
            >
              <option value="">Unassigned</option>
              {technicians.map((technician) => (
                <option key={technician.id} value={technician.id}>
                  {technician.name} · {technician.email}
                </option>
              ))}
            </select>
            {optionsLoading && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-muted">
                <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" /> Loading options…
              </p>
            )}
            <FieldError message={fieldErrors.assignedToId} />
          </div>
        )}

        <div className="flex flex-col-reverse gap-2.5 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" loading={submitting}>
            {submitting ? "Saving…" : mode === "create" ? "Create ticket" : "Save changes"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
