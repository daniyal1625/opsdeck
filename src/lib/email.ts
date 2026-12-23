import nodemailer, { type Transporter } from "nodemailer";
import { OTP_TTL_MINUTES } from "./constants";
import { recordDemoEmail } from "./demo-inbox";
import { getServerEnv } from "./env";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  sentAt: string;
}

const globalForEmail = globalThis as unknown as {
  __opsdeckOutbox?: EmailMessage[];
  __opsdeckTransporter?: Transporter;
  __opsdeckTransportKey?: string;
};

const outbox = (globalForEmail.__opsdeckOutbox ??= []);

export function getOutbox(): EmailMessage[] {
  return outbox;
}

export function clearOutbox(): void {
  outbox.length = 0;
}

function getTransporter(): Transporter {
  const env = getServerEnv();
  const key = `${env.smtpHost}:${env.smtpPort}:${env.smtpSecure}:${env.smtpUser ?? ""}:${env.smtpPassword ?? ""}`;
  if (!globalForEmail.__opsdeckTransporter || globalForEmail.__opsdeckTransportKey !== key) {
    globalForEmail.__opsdeckTransporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      auth: env.smtpUser && env.smtpPassword ? { user: env.smtpUser, pass: env.smtpPassword } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    globalForEmail.__opsdeckTransportKey = key;
  }
  return globalForEmail.__opsdeckTransporter;
}

export async function sendOtpEmail(to: string, code: string): Promise<void> {
  const env = getServerEnv();
  const subject = "Your OpsDeck sign-in code";
  const text = [
    `Your OpsDeck sign-in code is: ${code}`,
    "",
    `It expires in ${OTP_TTL_MINUTES} minutes and can be used once.`,
    "If you did not request this code, you can safely ignore this email.",
  ].join("\n");

  if (env.emailTransport === "memory") {
    outbox.push({ to, subject, text, sentAt: new Date().toISOString() });
    if (outbox.length > 50) outbox.shift();
    return;
  }

  if (env.emailTransport === "console") {
    // Development-only transport; production configuration rejects this mode.
    console.info(`[email:console] to=${to} subject="${subject}"\n${text}`);
    return;
  }

  if (env.emailTransport === "demo") {
    await recordDemoEmail(to, subject, text);
    return;
  }

  await getTransporter().sendMail({
    from: env.mailFrom,
    to,
    subject,
    text,
  });
}
