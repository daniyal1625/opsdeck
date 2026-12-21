import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { assets, users } from "@/db/schema";
import { ApiError } from "./http";

export async function assertAssetExists(assetId: string | null | undefined): Promise<void> {
  if (!assetId) return;
  const rows = await db.select({ id: assets.id }).from(assets).where(eq(assets.id, assetId)).limit(1);
  if (!rows[0]) {
    throw new ApiError(422, "VALIDATION_ERROR", "Please check the highlighted fields.", [
      { path: "assetId", message: "Selected asset does not exist." },
    ]);
  }
}

export async function assertAssignableTechnician(userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.role, "technician"), eq(users.isActive, true)))
    .limit(1);
  if (!rows[0]) {
    throw new ApiError(422, "VALIDATION_ERROR", "Please check the highlighted fields.", [
      { path: "assignedToId", message: "Tickets can only be assigned to an active technician." },
    ]);
  }
}
