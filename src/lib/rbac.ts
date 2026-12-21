import type { TicketStatus, UserRole } from "@/db/schema";

export interface TicketAccessShape {
  createdById: string;
  assignedToId: string | null;
  status: TicketStatus;
}

export interface Actor {
  id: string;
  role: UserRole;
}

/** Pure RBAC matrix. Every API route and UI affordance derives from these rules. */
export function canViewAllTickets(role: UserRole): boolean {
  return role === "admin" || role === "technician";
}

export function canViewTicket(actor: Actor, ticket: Pick<TicketAccessShape, "createdById">): boolean {
  return canViewAllTickets(actor.role) || ticket.createdById === actor.id;
}

export function canCreateTicket(_role: UserRole): boolean {
  return true;
}

export function canEditTicketFields(role: UserRole): boolean {
  return role === "admin";
}

export function canDeleteTicket(role: UserRole): boolean {
  return role === "admin";
}

export function canAssignTicket(role: UserRole): boolean {
  return role === "admin";
}

export function canChangeTicketStatus(actor: Actor, ticket: Pick<TicketAccessShape, "assignedToId">): boolean {
  if (actor.role === "admin") return true;
  return actor.role === "technician" && ticket.assignedToId === actor.id;
}

export function canManageAssets(role: UserRole): boolean {
  return role === "admin";
}

export function canListUsers(role: UserRole): boolean {
  return role === "admin";
}

export function canReadTicketContent(actor: Actor, ticket: Pick<TicketAccessShape, "createdById">): boolean {
  return canViewTicket(actor, ticket);
}

export function canAddTicketContent(actor: Actor, ticket: Pick<TicketAccessShape, "createdById">): boolean {
  return canViewTicket(actor, ticket);
}

export const STATUS_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: ["in_progress"],
  in_progress: ["resolved"],
  resolved: ["closed", "in_progress"],
  closed: ["open"],
};

export function getAllowedNextStatuses(current: TicketStatus, role: UserRole): TicketStatus[] {
  const transitions = STATUS_TRANSITIONS[current];
  if (role === "admin") return [...transitions];
  if (role === "technician") {
    // Technicians can move work forward and reopen a resolved ticket, but only admins reopen closed tickets.
    return transitions.filter((next) => !(current === "closed" && next === "open"));
  }
  return [];
}

export function canTransitionTicketStatus(
  actor: Actor,
  ticket: Pick<TicketAccessShape, "assignedToId" | "status">,
  nextStatus: TicketStatus,
): boolean {
  if (!canChangeTicketStatus(actor, ticket)) return false;
  return getAllowedNextStatuses(ticket.status, actor.role).includes(nextStatus);
}
