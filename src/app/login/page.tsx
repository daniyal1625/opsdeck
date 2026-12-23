import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginView } from "@/components/LoginView";
import { getAuthFromCookies } from "@/lib/auth";
import { getServerEnv } from "@/lib/env";

export const metadata: Metadata = {
  title: "Sign in",
};

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const auth = await getAuthFromCookies();
  if (auth) redirect("/dashboard");
  const { demoLoginHints, demoInboxEnabled } = getServerEnv();
  return <LoginView demoHints={demoLoginHints} demoInbox={demoInboxEnabled} />;
}
