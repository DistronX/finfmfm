import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  weight: ["400", "500", "600", "700", "800"],
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "FinSight AI — Global Equity Valuation, Forensics & AI Investment Committee",
  description:
    "100% Vercel-Native equity research workstation covering 60,000+ global stocks with 5-Model Sector-Adaptive DCF, True-TTM FX/ADR normalization, Forensic Accounting, and Cited Filing RAG.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${jakarta.variable} ${jetbrains.variable}`}>
      <body className="font-[family-name:var(--font-sans)] selection:bg-[#5f9ea2]/25 selection:text-slate-900">
        {children}
      </body>
    </html>
  );
}
