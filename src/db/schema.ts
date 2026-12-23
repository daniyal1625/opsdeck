import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", ["admin", "technician", "requester"]);
export const assetStatusEnum = pgEnum("asset_status", ["active", "in_maintenance", "retired"]);
export const ticketPriorityEnum = pgEnum("ticket_priority", ["low", "medium", "high", "urgent"]);
export const ticketStatusEnum = pgEnum("ticket_status", [
  "open",
  "in_progress",
  "resolved",
  "closed",
]);

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (t) => [check("organizations_name_len", sql`char_length(${t.name}) BETWEEN 1 AND 80`)],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: userRoleEnum("role").notNull().default("requester"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    check("users_email_len", sql`char_length(${t.email}) BETWEEN 3 AND 254`),
    check("users_email_lowercase", sql`${t.email} = lower(${t.email})`),
    check("users_name_len", sql`char_length(${t.name}) BETWEEN 1 AND 80`),
  ],
);

export const otpCodes = pgTable(
  "otp_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("otp_codes_user_created_idx").on(t.userId, t.createdAt),
    check("otp_codes_attempts_range", sql`${t.attempts} >= 0 AND ${t.attempts} <= ${t.maxAttempts}`),
    check("otp_codes_max_attempts_range", sql`${t.maxAttempts} BETWEEN 1 AND 10`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_unique").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
    check("sessions_token_hash_len", sql`char_length(${t.tokenHash}) = 64`),
  ],
);

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    code: text("code").notNull(),
    location: text("location").notNull().default(""),
    status: assetStatusEnum("status").notNull().default("active"),
    category: text("category").notNull(),
    notes: text("notes").notNull().default(""),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("assets_code_unique").on(t.code),
    index("assets_status_idx").on(t.status),
    index("assets_category_idx").on(t.category),
    check("assets_name_len", sql`char_length(${t.name}) BETWEEN 1 AND 100`),
    check("assets_code_len", sql`char_length(${t.code}) BETWEEN 1 AND 32`),
    check("assets_location_len", sql`char_length(${t.location}) <= 120`),
    check("assets_category_len", sql`char_length(${t.category}) BETWEEN 1 AND 60`),
    check("assets_notes_len", sql`char_length(${t.notes}) <= 2000`),
  ],
);

export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    priority: ticketPriorityEnum("priority").notNull().default("medium"),
    status: ticketStatusEnum("status").notNull().default("open"),
    assetId: uuid("asset_id").references(() => assets.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    assignedToId: uuid("assigned_to_id").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    closedAt: timestamp("closed_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tickets_status_idx").on(t.status),
    index("tickets_created_by_idx").on(t.createdById),
    index("tickets_assigned_to_idx").on(t.assignedToId),
    index("tickets_asset_idx").on(t.assetId),
    index("tickets_updated_at_idx").on(t.updatedAt),
    check("tickets_title_len", sql`char_length(${t.title}) BETWEEN 1 AND 140`),
    check("tickets_description_len", sql`char_length(${t.description}) BETWEEN 1 AND 5000`),
  ],
);

export const ticketComments = pgTable(
  "ticket_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("ticket_comments_ticket_created_idx").on(t.ticketId, t.createdAt),
    check("ticket_comments_body_len", sql`char_length(${t.body}) BETWEEN 1 AND 2000`),
  ],
);

export const ticketAttachments = pgTable(
  "ticket_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    uploadedById: uuid("uploaded_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    originalName: text("original_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("ticket_attachments_ticket_idx").on(t.ticketId),
    uniqueIndex("ticket_attachments_storage_key_unique").on(t.storageKey),
    check("ticket_attachments_name_len", sql`char_length(${t.originalName}) BETWEEN 1 AND 255`),
    check("ticket_attachments_size_range", sql`${t.sizeBytes} > 0 AND ${t.sizeBytes} <= 5242880`),
  ],
);

export const demoOutbox = pgTable(
  "demo_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("demo_outbox_email_created_idx").on(t.toEmail, t.createdAt),
    check("demo_outbox_email_lowercase", sql`${t.toEmail} = lower(${t.toEmail})`),
  ],
);

export type UserRole = (typeof userRoleEnum.enumValues)[number];
export type AssetStatus = (typeof assetStatusEnum.enumValues)[number];
export type TicketPriority = (typeof ticketPriorityEnum.enumValues)[number];
export type TicketStatus = (typeof ticketStatusEnum.enumValues)[number];

export type User = typeof users.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
export type TicketComment = typeof ticketComments.$inferSelect;
export type TicketAttachment = typeof ticketAttachments.$inferSelect;
