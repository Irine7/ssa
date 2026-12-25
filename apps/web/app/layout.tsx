import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Settlement Assurance",
  description: "Track settlement of Stellar Testnet orders.",
  icons: { icon: "/full-orbit/design/ssa-wordmark.png" }
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <head>
      <link rel="stylesheet" href="/full-orbit/design/brand.css?v=2" />
      <script dangerouslySetInnerHTML={{ __html: "try { if (localStorage.getItem('ssa-theme') === 'light') document.documentElement.dataset.theme = 'light' } catch {}" }} />
    </head>
    <body><a className="skip" href="#main">Skip to content</a>{children}</body></html>;
}
