import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AssetsView } from "@/components/AssetsView";
import { ASSET_STATUS_VALUES } from "@/lib/constants";
import { getAuthFromCookies } from "@/lib/auth";
import type { AssetStatus } from "@/db/schema";

export const metadata: Metadata = {
  title: "Assets",
};

export const dynamic = "force-dynamic";

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const auth = await getAuthFromCookies();
  if (!auth) redirect("/login");
  const { status } = await searchParams;
  const initialStatus: "all" | AssetStatus =
    status && (ASSET_STATUS_VALUES as readonly string[]).includes(status) ? (status as AssetStatus) : "all";
  return <AssetsView actor={{ id: auth.user.id, role: auth.user.role }} initialStatus={initialStatus} />;
}
