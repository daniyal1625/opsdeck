import { desc, eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { demoOutbox } from "@/db/schema";
import { DEMO_ACCOUNTS } from "./constants";

const OUTBOX_RETENTION_MS = 60 * 60 * 1000;
const OTP_CODE_PATTERN = /code is:\s*(\d{6})/i;
const demoAccountEmails = new Set<string>(DEMO_ACCOUNTS.map((account) => account.email));

export function isDemoAccountEmail(email: string): boolean {
  return demoAccountEmails.has(email.trim().toLowerCase());
}

/** Captures hosted-demo sign-in codes instead of sending external email. Only public demo accounts are stored. */
export async function recordDemoEmail(to: string, subject: string, text: string): Promise<void> {
  const email = to.trim().toLowerCase();
  if (!isDemoAccountEmail(email)) return;
  const cutoff = new Date(Date.now() - OUTBOX_RETENTION_MS);
  await db.delete(demoOutbox).where(lt(demoOutbox.createdAt, cutoff));
  await db.insert(demoOutbox).values({ toEmail: email, subject, body: text });
}

export async function getLatestDemoCode(
  email: string,
): Promise<{ code: string; receivedAt: string } | null> {
  const normalized = email.trim().toLowerCase();
  if (!isDemoAccountEmail(normalized)) return null;
  const rows = await db
    .select({ body: demoOutbox.body, createdAt: demoOutbox.createdAt })
    .from(demoOutbox)
    .where(eq(demoOutbox.toEmail, normalized))
    .orderBy(desc(demoOutbox.createdAt))
    .limit(3);
  for (const row of rows) {
    const match = OTP_CODE_PATTERN.exec(row.body);
    if (match?.[1]) return { code: match[1], receivedAt: row.createdAt.toISOString() };
  }
  return null;
}
