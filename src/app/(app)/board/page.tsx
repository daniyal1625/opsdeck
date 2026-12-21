import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BoardView } from "@/components/BoardView";
import { getAuthFromCookies } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Live board",
};

export const dynamic = "force-dynamic";

export default async function BoardPage() {
  const auth = await getAuthFromCookies();
  if (!auth) redirect("/login");
  return <BoardView actor={{ id: auth.user.id, role: auth.user.role }} />;
}
