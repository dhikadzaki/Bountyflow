import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Inter, JetBrains_Mono } from "next/font/google";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import { AppShell } from "@/components/shell";
import { LanguageProvider } from "@/components/language";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const inter = Inter({
  variable: "--face-ui",
  subsets: ["latin"],
  display: "swap",
});

const mono = JetBrains_Mono({
  variable: "--face-code",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "BountyFlow — Visual bug bounty workflows",
  description:
    "Self-hosted visual workflow builder for recon, signal extraction and false-positive-resistant verification.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistSans.variable} ${mono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <Suspense fallback={<div className="min-h-screen" />}>
          <LanguageProvider><AppShell>{children}</AppShell></LanguageProvider>
        </Suspense>
      </body>
    </html>
  );
}
