import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { getAuthFromCookies } from "@/lib/auth";
import { getOrganizationName } from "@/lib/org";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const auth = await getAuthFromCookies();
  if (!auth) redirect("/login");
  const orgName = await getOrganizationName();
  return (
    <AppShell user={auth.user} orgName={orgName}>
      {children}
    </AppShell>
  );
}
