import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TicketsView } from "@/components/TicketsView";
import { getAuthFromCookies } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Tickets",
};

export const dynamic = "force-dynamic";

export default async function TicketsPage() {
  const auth = await getAuthFromCookies();
  if (!auth) redirect("/login");
  return <TicketsView actor={{ id: auth.user.id, role: auth.user.role }} />;
}
