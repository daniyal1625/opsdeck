import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth";
import { withApi } from "@/lib/http";
import { getOrganizationName } from "@/lib/org";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (request: NextRequest) => {
  const { user } = await requireAuth(request);
  const orgName = await getOrganizationName();
  return NextResponse.json({ user, org: { name: orgName } });
});
