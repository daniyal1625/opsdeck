import { redirect } from "next/navigation";
import { getAuthFromCookies } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const auth = await getAuthFromCookies();
  redirect(auth ? "/dashboard" : "/login");
}
