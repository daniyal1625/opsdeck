"use client";

import type { ReactNode } from "react";
import { Button } from "./ui/Primitives";
import { Modal } from "./ui/Modal";

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} onClose={busy ? () => undefined : onCancel} title={title} size="sm">
      <div className="space-y-5">
        <div className="text-sm leading-relaxed text-muted">{children}</div>
        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
