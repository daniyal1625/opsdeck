import { and, asc, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { requireAuth, requireRole } from "@/lib/auth";
import { ApiError, withApi } from "@/lib/http";
import { formatZodIssues, userListQuerySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (request: NextRequest) => {
  const { user } = await requireAuth(request);
  requireRole(user, ["admin"]);

  const parsed = userListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    throw new ApiError(422, "VALIDATION_ERROR", "Invalid query parameters.", formatZodIssues(parsed.error));
  }

  const conditions = [eq(users.isActive, true)];
  if (parsed.data.role) conditions.push(eq(users.role, parsed.data.role));

  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email, role: users.role })
    .from(users)
    .where(and(...conditions))
    .orderBy(asc(users.name));

  return NextResponse.json({ items: rows });
});
