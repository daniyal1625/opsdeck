import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { assets } from "@/db/schema";
import { serializeAsset } from "@/lib/assets";
import { requireAuth, requireRole } from "@/lib/auth";
import { publishAssetEvent } from "@/lib/events";
import {
  ApiError,
  assertSameOrigin,
  enforceMutationLimit,
  isPgError,
  parseJsonBody,
  parseUuidParam,
  withApi,
} from "@/lib/http";
import { assetUpdateSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (request: NextRequest, { params }) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  requireRole(user, ["admin"], "Only admins can manage the asset registry.");
  enforceMutationLimit(user.id);

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId, "Asset");
  const input = await parseJsonBody(request, assetUpdateSchema);

  try {
    const updated = await db
      .update(assets)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(assets.id, id))
      .returning();
    const row = updated[0];
    if (!row) throw new ApiError(404, "NOT_FOUND", "Asset not found.");
    publishAssetEvent("asset.updated", row.id);
    return NextResponse.json({ asset: serializeAsset(row) });
  } catch (error) {
    if (isPgError(error, "23505")) {
      throw new ApiError(409, "ASSET_CODE_TAKEN", "An asset with that code already exists.");
    }
    throw error;
  }
});

export const DELETE = withApi<Ctx>(async (request: NextRequest, { params }) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  requireRole(user, ["admin"], "Only admins can manage the asset registry.");
  enforceMutationLimit(user.id);

  const { id: rawId } = await params;
  const id = parseUuidParam(rawId, "Asset");

  const deleted = await db.delete(assets).where(eq(assets.id, id)).returning({ id: assets.id });
  if (deleted.length === 0) {
    throw new ApiError(404, "NOT_FOUND", "Asset not found.");
  }
  publishAssetEvent("asset.deleted", id);
  return NextResponse.json({ ok: true });
});
