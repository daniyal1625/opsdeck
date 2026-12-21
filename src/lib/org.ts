import { asc } from "drizzle-orm";
import { db } from "@/db";
import { organizations } from "@/db/schema";
import { getServerEnv } from "./env";

export async function getOrganizationName(): Promise<string> {
  try {
    const rows = await db
      .select({ name: organizations.name })
      .from(organizations)
      .orderBy(asc(organizations.createdAt))
      .limit(1);
    if (rows[0]?.name) return rows[0].name;
  } catch {
    // fall through to configured default
  }
  return getServerEnv().orgName;
}
