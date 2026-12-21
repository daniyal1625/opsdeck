import { z } from "zod";
import {
  ASSET_STATUS_VALUES,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  ROLE_VALUES,
  TICKET_PRIORITY_VALUES,
  TICKET_STATUS_VALUES,
} from "./constants";

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const uuidSchema = z.string().regex(UUID_REGEX, "Invalid identifier");

export const emailSchema = z
  .string()
  .trim()
  .max(254, "Email is too long")
  .regex(EMAIL_REGEX, "Enter a valid email address")
  .transform((value) => value.toLowerCase());

const requiredText = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} is required`)
    .max(max, `${label} must be ${max} characters or fewer`);

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`);

export const requestOtpSchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const verifyOtpSchema = z
  .object({
    email: emailSchema,
    code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code"),
  })
  .strict();

export const assetInputSchema = z
  .object({
    name: requiredText(1, 100, "Name"),
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, "Code must be 1–32 letters, numbers, dashes or underscores")
      .transform((value) => value.toUpperCase()),
    location: optionalText(120, "Location").default(""),
    status: z.enum(ASSET_STATUS_VALUES).default("active"),
    category: requiredText(1, 60, "Category"),
    notes: optionalText(2000, "Notes").default(""),
  })
  .strict();

export const assetUpdateSchema = z
  .object({
    name: requiredText(1, 100, "Name").optional(),
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, "Code must be 1–32 letters, numbers, dashes or underscores")
      .transform((value) => value.toUpperCase())
      .optional(),
    location: optionalText(120, "Location").optional(),
    status: z.enum(ASSET_STATUS_VALUES).optional(),
    category: requiredText(1, 60, "Category").optional(),
    notes: optionalText(2000, "Notes").optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");

export const assetListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  q: optionalText(100, "Search").optional(),
  status: z.enum(ASSET_STATUS_VALUES).optional(),
  category: optionalText(60, "Category").optional(),
});

export const ticketCreateSchema = z
  .object({
    title: requiredText(1, 140, "Title"),
    description: requiredText(1, 5000, "Description"),
    priority: z.enum(TICKET_PRIORITY_VALUES).default("medium"),
    assetId: uuidSchema.nullable().optional(),
    assignedToId: uuidSchema.nullable().optional(),
  })
  .strict();

export const ticketUpdateSchema = z
  .object({
    title: requiredText(1, 140, "Title").optional(),
    description: requiredText(1, 5000, "Description").optional(),
    priority: z.enum(TICKET_PRIORITY_VALUES).optional(),
    assetId: uuidSchema.nullable().optional(),
    assignedToId: uuidSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update");

export const ticketStatusSchema = z
  .object({
    status: z.enum(TICKET_STATUS_VALUES),
  })
  .strict();

export const ticketListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  q: optionalText(100, "Search").optional(),
  status: z.enum(TICKET_STATUS_VALUES).optional(),
  priority: z.enum(TICKET_PRIORITY_VALUES).optional(),
  assetId: uuidSchema.optional(),
});

export const commentCreateSchema = z
  .object({
    body: requiredText(1, 2000, "Comment"),
  })
  .strict();

export const userListQuerySchema = z.object({
  role: z.enum(ROLE_VALUES).optional(),
});

export type RequestOtpInput = z.infer<typeof requestOtpSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type AssetInput = z.infer<typeof assetInputSchema>;
export type AssetUpdateInput = z.infer<typeof assetUpdateSchema>;
export type TicketCreateInput = z.infer<typeof ticketCreateSchema>;
export type TicketUpdateInput = z.infer<typeof ticketUpdateSchema>;
export type TicketListQuery = z.infer<typeof ticketListQuerySchema>;
export type AssetListQuery = z.infer<typeof assetListQuerySchema>;
export type CommentCreateInput = z.infer<typeof commentCreateSchema>;

export function formatZodIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}
