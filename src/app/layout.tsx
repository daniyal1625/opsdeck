import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/manrope";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "OpsDeck — Operations control",
    template: "%s · OpsDeck",
  },
  description:
    "Self-hostable operations platform for maintenance tickets, asset registry, and real-time coordination.",
  applicationName: "OpsDeck",
};

export const viewport: Viewport = {
  themeColor: "#12232e",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Reading request headers opts every page into dynamic rendering so CSP nonces apply.
  const nonce = (await headers()).get("x-nonce");
  return (
    <html lang="en">
      <body data-csp={nonce ? "nonce" : "none"}>{children}</body>
    </html>
  );
}
