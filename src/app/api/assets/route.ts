import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { assets } from "@/db/schema";
import { listAssets, serializeAsset } from "@/lib/assets";
import { requireAuth, requireRole } from "@/lib/auth";
import { publishAssetEvent } from "@/lib/events";
import {
  ApiError,
  assertSameOrigin,
  enforceMutationLimit,
  isPgError,
  parseJsonBody,
  withApi,
} from "@/lib/http";
import { assetInputSchema, assetListQuerySchema, formatZodIssues } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (request: NextRequest) => {
  await requireAuth(request);
  const parsed = assetListQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) {
    throw new ApiError(422, "VALIDATION_ERROR", "Invalid query parameters.", formatZodIssues(parsed.error));
  }
  const result = await listAssets(parsed.data);
  return NextResponse.json(result);
});

export const POST = withApi(async (request: NextRequest) => {
  assertSameOrigin(request);
  const { user } = await requireAuth(request);
  requireRole(user, ["admin"], "Only admins can manage the asset registry.");
  enforceMutationLimit(user.id);

  const input = await parseJsonBody(request, assetInputSchema);
  try {
    const inserted = await db
      .insert(assets)
      .values({
        name: input.name,
        code: input.code,
        location: input.location,
        status: input.status,
        category: input.category,
        notes: input.notes,
        createdById: user.id,
      })
      .returning();
    const row = inserted[0];
    if (!row) throw new Error("Asset insert returned no row");
    publishAssetEvent("asset.created", row.id);
    return NextResponse.json({ asset: serializeAsset(row) }, { status: 201 });
  } catch (error) {
    if (isPgError(error, "23505")) {
      throw new ApiError(409, "ASSET_CODE_TAKEN", "An asset with that code already exists.");
    }
    throw error;
  }
});
