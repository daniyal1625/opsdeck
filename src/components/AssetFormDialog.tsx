"use client";

import { useState, type FormEvent } from "react";
import type { AssetStatus } from "@/db/schema";
import { ASSET_STATUS_VALUES } from "@/lib/constants";
import { ASSET_STATUS_LABELS } from "@/lib/format";
import { ApiClientError, apiFetch, postJson } from "@/lib/client";
import type { AssetDTO } from "@/lib/types";
import { Button, ErrorBanner } from "./ui/Primitives";
import { Modal } from "./ui/Modal";

const inputClass = (hasError: boolean) => `input ${hasError ? "border-danger/60" : ""}`;

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1.5 text-xs font-semibold text-danger">{message}</p>;
}

export function AssetFormDialog({
  mode,
  asset,
  categories = [],
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  asset?: AssetDTO;
  categories?: string[];
  onClose: () => void;
  onSaved: (asset: AssetDTO) => void;
}) {
  const [name, setName] = useState(asset?.name ?? "");
  const [code, setCode] = useState(asset?.code ?? "");
  const [category, setCategory] = useState(asset?.category ?? "");
  const [location, setLocation] = useState(asset?.location ?? "");
  const [status, setStatus] = useState<AssetStatus>(asset?.status ?? "active");
  const [notes, setNotes] = useState(asset?.notes ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    const payload = {
      name: name.trim(),
      code: code.trim().toUpperCase(),
      category: category.trim(),
      location: location.trim(),
      status,
      notes: notes.trim(),
    };

    try {
      const result =
        mode === "create"
          ? await postJson<{ asset: AssetDTO }>("/api/assets", payload)
          : await apiFetch<{ asset: AssetDTO }>(`/api/assets/${asset?.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
      onSaved(result.asset);
    } catch (submitError) {
      if (submitError instanceof ApiClientError) {
        setError(submitError.message);
        setFieldErrors(submitError.fieldErrors);
      } else {
        setError("Could not save the asset. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={mode === "create" ? "Add asset" : "Edit asset"}
      description={
        mode === "create"
          ? "Register a piece of equipment or a location so tickets can reference it."
          : "Update this asset's registry details."
      }
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <ErrorBanner message={error} />

        <div>
          <label htmlFor="asset-name" className="field-label">
            Name
          </label>
          <input
            id="asset-name"
            type="text"
            required
            autoFocus
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Rooftop HVAC Unit 2"
            className={inputClass(Boolean(fieldErrors.name))}
            aria-invalid={Boolean(fieldErrors.name)}
          />
          <FieldError message={fieldErrors.name} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="asset-code" className="field-label">
              Asset code
            </label>
            <input
              id="asset-code"
              type="text"
              required
              maxLength={32}
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="e.g. HVAC-014"
              className={`${inputClass(Boolean(fieldErrors.code))} font-mono uppercase`}
              aria-invalid={Boolean(fieldErrors.code)}
              aria-describedby="asset-code-hint"
            />
            <p id="asset-code-hint" className="mt-1.5 text-[11.5px] text-muted">
              Unique. Up to 32 letters, numbers, dashes or underscores.
            </p>
            <FieldError message={fieldErrors.code} />
          </div>

          <div>
            <label htmlFor="asset-category" className="field-label">
              Category
            </label>
            <input
              id="asset-category"
              type="text"
              required
              maxLength={60}
              list="asset-category-options"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="e.g. HVAC"
              className={inputClass(Boolean(fieldErrors.category))}
              aria-invalid={Boolean(fieldErrors.category)}
            />
            {categories.length > 0 && (
              <datalist id="asset-category-options">
                {categories.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            )}
            <FieldError message={fieldErrors.category} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="asset-location" className="field-label">
              Location <span className="font-normal text-muted">(optional)</span>
            </label>
            <input
              id="asset-location"
              type="text"
              maxLength={120}
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="e.g. Building A · Roof"
              className={inputClass(Boolean(fieldErrors.location))}
              aria-invalid={Boolean(fieldErrors.location)}
            />
            <FieldError message={fieldErrors.location} />
          </div>

          <div>
            <label htmlFor="asset-status" className="field-label">
              Status
            </label>
            <select
              id="asset-status"
              value={status}
              onChange={(event) => setStatus(event.target.value as AssetStatus)}
              className="select"
            >
              {ASSET_STATUS_VALUES.map((value) => (
                <option key={value} value={value}>
                  {ASSET_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors.status} />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="asset-notes" className="field-label">
              Notes <span className="font-normal text-muted">(optional)</span>
            </label>
            <span className="font-mono text-[10px] text-muted-2">{notes.length}/2000</span>
          </div>
          <textarea
            id="asset-notes"
            rows={4}
            maxLength={2000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Service details, model numbers, access instructions…"
            className={`textarea ${fieldErrors.notes ? "border-danger/60" : ""}`}
            aria-invalid={Boolean(fieldErrors.notes)}
          />
          <FieldError message={fieldErrors.notes} />
        </div>

        <div className="flex flex-col-reverse gap-2.5 border-t border-line pt-4 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" loading={submitting}>
            {submitting ? "Saving…" : mode === "create" ? "Add asset" : "Save changes"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
