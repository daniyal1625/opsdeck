import { EventEmitter } from "node:events";
import type { UserRole } from "@/db/schema";

export const TICKET_EVENT_TYPES = [
  "ticket.created",
  "ticket.updated",
  "ticket.status_changed",
  "ticket.deleted",
  "comment.created",
  "attachment.created",
] as const;

export const ASSET_EVENT_TYPES = ["asset.created", "asset.updated", "asset.deleted"] as const;

export type TicketEventType = (typeof TICKET_EVENT_TYPES)[number];
export type AssetEventType = (typeof ASSET_EVENT_TYPES)[number];

export type RealtimeEvent =
  | { type: TicketEventType; ticketId: string; ownerId: string; at: string }
  | { type: AssetEventType; assetId: string; at: string };

export interface PublicRealtimeEvent {
  type: TicketEventType | AssetEventType;
  ticketId?: string;
  assetId?: string;
  at: string;
}

const globalForEvents = globalThis as unknown as {
  __opsdeckEvents?: EventEmitter;
};

function getEmitter(): EventEmitter {
  if (!globalForEvents.__opsdeckEvents) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    globalForEvents.__opsdeckEvents = emitter;
  }
  return globalForEvents.__opsdeckEvents;
}

export function publishTicketEvent(type: TicketEventType, ticketId: string, ownerId: string): void {
  const event: RealtimeEvent = { type, ticketId, ownerId, at: new Date().toISOString() };
  getEmitter().emit("event", event);
}

export function publishAssetEvent(type: AssetEventType, assetId: string): void {
  const event: RealtimeEvent = { type, assetId, at: new Date().toISOString() };
  getEmitter().emit("event", event);
}

export function subscribeToEvents(listener: (event: RealtimeEvent) => void): () => void {
  getEmitter().on("event", listener);
  return () => {
    getEmitter().off("event", listener);
  };
}

export function isEventVisibleToUser(
  event: RealtimeEvent,
  actor: { id: string; role: UserRole },
): boolean {
  if (!("ticketId" in event)) return true;
  return actor.role === "admin" || actor.role === "technician" || event.ownerId === actor.id;
}

/** Strips internal routing fields (such as ticket ownership). Events carry only ids + type + time. */
export function toPublicEvent(event: RealtimeEvent): PublicRealtimeEvent {
  if ("ticketId" in event) {
    return { type: event.type, ticketId: event.ticketId, at: event.at };
  }
  return { type: event.type, assetId: event.assetId, at: event.at };
}

export function formatSseMessage(event: RealtimeEvent): string {
  const eventName = "ticketId" in event ? "ticket" : "asset";
  return `event: ${eventName}\ndata: ${JSON.stringify(toPublicEvent(event))}\n\n`;
}

export interface EventStreamOptions {
  actor: { id: string; role: UserRole };
  signal?: AbortSignal;
  heartbeatMs?: number;
}

/**
 * Creates an authenticated SSE stream. Each subscriber only receives events it is allowed
 * to see, and payloads are deliberately thin (ids + type + timestamp, never titles or names).
 */
export function createEventStream({ actor, signal, heartbeatMs = 15_000 }: EventStreamOptions): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let cleanup = () => {};

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      const heartbeat = setInterval(() => {
        safeEnqueue(": heartbeat\n\n");
      }, heartbeatMs);

      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        signal?.removeEventListener("abort", onAbort);
      };

      const safeEnqueue = (chunk: string) => {
        if (closed) return false;
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          close();
          return false;
        }
      };

      function onAbort() {
        close();
        try {
          controller.close();
        } catch {
          // stream already closed by the runtime
        }
      }

      cleanup = close;

      safeEnqueue("retry: 3000\n\n: connected\n\n");
      if (!closed) {
        unsubscribe = subscribeToEvents((event) => {
          if (!isEventVisibleToUser(event, actor)) return;
          safeEnqueue(formatSseMessage(event));
        });
      }

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
    },
    cancel() {
      cleanup();
    },
  });
}
