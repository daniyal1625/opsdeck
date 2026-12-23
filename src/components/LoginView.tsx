"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Inbox,
  Kanban,
  KeyRound,
  Mail,
  Package,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button, ErrorBanner } from "@/components/ui/Primitives";
import { readApiError } from "@/lib/client";
import { DEMO_ACCOUNTS } from "@/lib/constants";
import { REALTIME_POLL_MS } from "@/lib/realtime";

const FEATURES = [
  { icon: Kanban, title: "Live ticket board", text: "Columns by status that update the moment work moves." },
  { icon: Package, title: "Asset registry", text: "Equipment, locations and service state in one index." },
  { icon: ShieldCheck, title: "Role-based access", text: "Admins, technicians and requesters each see what fits." },
  { icon: KeyRound, title: "No passwords", text: "Single-use email codes with strict rate limits." },
];

export function LoginView({ demoHints, demoInbox = false }: { demoHints: boolean; demoInbox?: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [demoCode, setDemoCode] = useState<{ code: string; receivedAt: string } | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const cooling = cooldown > 0;
  const isDemoAccount = (value: string) =>
    DEMO_ACCOUNTS.some((account) => account.email === value.trim().toLowerCase());

  useEffect(() => {
    if (!cooling) return;
    const timer = setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooling]);

  async function requestCode(targetEmail: string, resend = false) {
    setLoading(true);
    setError(null);
    setDemoCode(null);
    setDemoError(null);
    if (!resend) setNotice(null);
    try {
      const response = await fetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email: targetEmail }),
      });
      if (!response.ok) {
        const { message } = await readApiError(response);
        setError(message);
        return;
      }
      const data = (await response.json()) as { cooldownSeconds?: number; message?: string };
      setStep("code");
      setCode("");
      setCooldown(data.cooldownSeconds ?? 60);
      setNotice(
        resend
          ? "If that account exists, a fresh code is on its way. Only the newest code works."
          : (data.message ?? "If that email belongs to an active account, a sign-in code is on its way."),
      );
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setError("Enter your work email.");
      return;
    }
    await requestCode(trimmed);
  }

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from your email.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email: email.trim(), code }),
      });
      if (!response.ok) {
        const { message } = await readApiError(response);
        setError(message);
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function readDemoInbox(targetEmail: string) {
    const normalized = targetEmail.trim().toLowerCase();
    setDemoLoading(true);
    setDemoError(null);
    try {
      const response = await fetch(`/api/demo/inbox?email=${encodeURIComponent(normalized)}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const { message } = await readApiError(response);
        setDemoCode(null);
        setDemoError(message);
        return;
      }
      const data = (await response.json()) as { code: string | null; receivedAt: string | null };
      if (!data.code) {
        setDemoCode(null);
        setDemoError("No code in the demo inbox yet. Wait a second and try again.");
        return;
      }
      setDemoCode({ code: data.code, receivedAt: data.receivedAt ?? new Date().toISOString() });
      setCode(data.code);
      setError(null);
    } catch {
      setDemoError("Network error. Check your connection and try again.");
    } finally {
      setDemoLoading(false);
    }
  }

  function pickDemo(demoEmail: string) {
    setEmail(demoEmail);
    setStep("email");
    setCode("");
    setError(null);
    setNotice(null);
    setDemoCode(null);
    setDemoError(null);
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-paper lg:grid lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-ink p-10 text-paper lg:flex xl:p-14">
        <div className="pattern-blueprint pointer-events-none absolute inset-0 opacity-80" aria-hidden="true" />
        <div
          className="pointer-events-none absolute -top-32 -left-24 h-[420px] w-[420px] rounded-full bg-accent/25 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -right-24 bottom-0 h-[360px] w-[360px] rounded-full bg-teal/20 blur-3xl"
          aria-hidden="true"
        />

        <Logo className="relative text-paper" href={null} />

        <div className="relative max-w-[590px] py-10">
          <p className="flex items-center gap-2.5 font-mono text-[10.5px] font-semibold tracking-[0.22em] text-accent uppercase">
            <span className="h-px w-7 bg-accent" aria-hidden="true" />
            Maintenance ops, without the noise
          </p>
          <h1 className="mt-6 text-[50px] leading-[0.98] font-extrabold tracking-[-0.048em] text-paper xl:text-[64px]">
            Keep facilities moving.
            <br />
            <span className="text-accent">Skip the chaos.</span>
          </h1>
          <p className="mt-7 max-w-[500px] text-[16px] leading-relaxed text-paper/65">
            One calm place for maintenance tickets, asset history, and the people who keep the building running. Built
            to be self-hosted and easy to trust.
          </p>
          <ul className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <li key={feature.title} className="flex gap-3.5">
                  <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.06] text-paper">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block text-[14px] font-bold text-paper">{feature.title}</span>
                    <span className="mt-1 block text-[12.5px] leading-relaxed text-paper/50">{feature.text}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="relative flex flex-wrap items-center gap-x-7 gap-y-2 border-t border-white/10 pt-6 font-mono text-[9.5px] tracking-[0.18em] text-paper/40 uppercase">
          <span className="flex items-center gap-2">
            <span className="live-dot h-1.5 w-1.5 rounded-full bg-teal" aria-hidden="true" />
            {REALTIME_POLL_MS > 0
              ? `${Math.round(REALTIME_POLL_MS / 1000)}s auto-refresh`
              : "SSE live board"}
          </span>
          <span>OTP-only auth</span>
          <span>3 roles</span>
          <span>Docker ready</span>
        </div>
      </section>

      <section className="relative flex min-h-screen flex-col items-center justify-center px-4 py-10 sm:px-8">
        <div className="pattern-paper pointer-events-none absolute inset-0 opacity-50" aria-hidden="true" />
        <div className="relative w-full max-w-[440px]">
          <div className="mb-8 flex justify-center lg:hidden">
            <Logo className="text-ink" href={null} />
          </div>

          <div className="card animate-rise p-6 sm:p-8">
            {step === "email" ? (
              <>
                <p className="eyebrow">Step 1 of 2 · Identify yourself</p>
                <h2 className="mt-3 text-[27px] leading-tight font-extrabold tracking-[-0.035em] text-ink">
                  Sign in to OpsDeck
                </h2>
                <p className="mt-2.5 text-sm leading-relaxed text-muted">
                  No passwords to remember. Enter your work email and we&apos;ll send a single-use code.
                </p>

                <form onSubmit={handleRequest} className="mt-7 space-y-4" noValidate>
                  <div>
                    <label htmlFor="login-email" className="field-label">
                      Work email
                    </label>
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted-2"
                        aria-hidden="true"
                      />
                      <input
                        id="login-email"
                        name="email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        autoFocus
                        maxLength={254}
                        required
                        placeholder="you@company.com"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        className="input pl-10"
                        aria-invalid={Boolean(error)}
                      />
                    </div>
                  </div>
                  <ErrorBanner message={error} />
                  <Button type="submit" variant="accent" loading={loading} className="h-12 w-full text-[15px]">
                    {loading ? "Sending code…" : "Send sign-in code"}
                    {!loading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  </Button>
                </form>
              </>
            ) : (
              <>
                <p className="eyebrow">Step 2 of 2 · Verify</p>
                <h2 className="mt-3 text-[27px] leading-tight font-extrabold tracking-[-0.035em] text-ink">
                  Check your inbox
                </h2>
                <p className="mt-2.5 text-sm leading-relaxed text-muted">
                  If <span className="font-bold break-all text-ink">{email}</span> belongs to an active account, a
                  6-digit code is on its way. It expires in 10 minutes and works once.
                </p>

                {notice && !error && (
                  <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-teal/20 bg-teal-soft px-3.5 py-3 text-[13px] leading-relaxed font-semibold text-teal">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{notice}</span>
                  </div>
                )}

                {demoInbox && isDemoAccount(email) && (
                  <div className="mt-4 rounded-2xl border border-dashed border-line-strong bg-paper-2/60 p-3.5">
                    <div className="flex items-center gap-2">
                      <Inbox className="h-4 w-4 text-accent" aria-hidden="true" />
                      <p className="eyebrow">Hosted demo inbox</p>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted">
                      This public demo captures codes for the seeded @example.com accounts. Read the newest one
                      without leaving the page.
                    </p>
                    <button
                      type="button"
                      onClick={() => void readDemoInbox(email)}
                      disabled={demoLoading}
                      className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-bold text-ink transition hover:text-accent disabled:cursor-wait disabled:opacity-60"
                    >
                      {demoLoading ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Inbox className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {demoLoading ? "Reading demo inbox…" : demoCode ? "Read demo inbox again" : "Read code from demo inbox"}
                    </button>
                    {demoCode && (
                      <p className="mt-2 rounded-xl border border-teal/20 bg-teal-soft px-3 py-2 text-xs leading-relaxed font-semibold text-teal">
                        Filled code{" "}
                        <span className="font-mono text-[13px] font-extrabold tracking-[0.16em] text-ink">
                          {demoCode.code}
                        </span>{" "}
                        from{" "}
                        {new Date(demoCode.receivedAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                        . Click verify to continue.
                      </p>
                    )}
                    {demoError && !demoCode && (
                      <p className="mt-2 text-xs leading-relaxed font-semibold text-amber">{demoError}</p>
                    )}
                  </div>
                )}

                <form onSubmit={handleVerify} className="mt-6 space-y-4" noValidate>
                  <div>
                    <label htmlFor="login-code" className="field-label">
                      6-digit code
                    </label>
                    <input
                      id="login-code"
                      name="code"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="one-time-code"
                      autoFocus
                      maxLength={6}
                      placeholder="000000"
                      value={code}
                      onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                      className="otp-input"
                      aria-invalid={Boolean(error)}
                      aria-describedby="login-code-hint"
                    />
                    <p id="login-code-hint" className="mt-1.5 text-xs text-muted">
                      Paste the code from the email. Each code can be used only once.
                    </p>
                  </div>
                  <ErrorBanner message={error} />
                  <Button
                    type="submit"
                    variant="accent"
                    loading={loading}
                    disabled={code.length !== 6}
                    className="h-12 w-full text-[15px]"
                  >
                    {loading ? "Verifying…" : "Verify & sign in"}
                    {!loading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  </Button>
                </form>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => requestCode(email.trim(), true)}
                    disabled={cooling || loading}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-bold text-ink transition hover:text-accent disabled:cursor-not-allowed disabled:text-muted-2"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {cooling ? `Resend in ${cooldown}s` : "Resend code"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep("email");
                      setCode("");
                      setError(null);
                      setNotice(null);
                      setDemoCode(null);
                      setDemoError(null);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-bold text-muted transition hover:text-ink"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Use a different email
                  </button>
                </div>
              </>
            )}
          </div>

          {demoHints && (
            <div className="mt-5 rounded-2xl border border-dashed border-line-strong bg-paper-2/60 p-4">
              <p className="eyebrow">{demoInbox ? "Hosted demo accounts" : "Local demo accounts"}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                {demoInbox ? (
                  <>
                    Seeded @example.com users for evaluation. On this hosted demo, codes are captured in the
                    built-in demo inbox instead of being emailed.
                  </>
                ) : (
                  <>
                    Seeded @example.com users for evaluation. Codes arrive in Mailpit at{" "}
                    <span className="font-mono text-[11px] text-ink">localhost:8025</span>.
                  </>
                )}
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {DEMO_ACCOUNTS.map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    onClick={() => pickDemo(account.email)}
                    className="cursor-pointer rounded-xl border border-line bg-surface px-3 py-2 text-left transition hover:border-ink/30 hover:bg-paper"
                  >
                    <span className="block text-xs font-extrabold text-ink">{account.label}</span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-muted">{account.email}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="mt-6 text-center text-[11.5px] leading-relaxed text-muted">
            Single-use codes · rate-limited sign-in · signed httpOnly sessions
          </p>
        </div>
      </section>
    </div>
  );
}
