import type {
  AssetStatus,
  TicketPriority,
  TicketStatus,
  UserRole,
} from "@/db/schema";

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface AssetDTO {
  id: string;
  name: string;
  code: string;
  location: string;
  status: AssetStatus;
  category: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface TicketSummaryDTO {
  id: string;
  title: string;
  priority: TicketPriority;
  status: TicketStatus;
  asset: { id: string; name: string; code: string } | null;
  assignee: { id: string; name: string } | null;
  createdBy: { id: string; name: string } | null;
  commentCount: number;
  attachmentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CommentDTO {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; name: string; role: UserRole };
}

export interface AttachmentDTO {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy: { id: string; name: string };
}

export interface TicketDetailDTO {
  id: string;
  title: string;
  description: string;
  priority: TicketPriority;
  status: TicketStatus;
  assetId: string | null;
  assignedToId: string | null;
  createdById: string;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  asset: { id: string; name: string; code: string; location: string } | null;
  assignee: { id: string; name: string; email: string } | null;
  createdBy: { id: string; name: string; email: string; role: UserRole };
  comments: CommentDTO[];
  attachments: AttachmentDTO[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
