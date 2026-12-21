import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TicketDetailView } from "@/components/TicketDetailView";
import { getAuthFromCookies } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Ticket details",
};

export const dynamic = "force-dynamic";

export default async function TicketDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthFromCookies();
  if (!auth) redirect("/login");
  const { id } = await params;
  return <TicketDetailView ticketId={id} actor={{ id: auth.user.id, role: auth.user.role }} />;
}
