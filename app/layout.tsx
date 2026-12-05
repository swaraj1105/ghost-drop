import type React from "react"
import type { Metadata } from "next"
import { Geist, Geist_Mono, Syne, Figtree } from "next/font/google"
import { Analytics } from "@vercel/analytics/next"
import GhostAuth from "@/components/GhostAuth" // <--- 1. IMPORT THIS
import "./globals.css"

const _geist = Geist({ subsets: ["latin"] })
const _geistMono = Geist_Mono({ subsets: ["latin"] })

// Ripple redesign fonts (free, self-hosted by next/font). They only define
// CSS variables for now, so no existing screen changes appearance.
const syne = Syne({ subsets: ["latin"], weight: ["700", "800"], variable: "--font-syne", display: "swap" })
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", display: "swap" })

export const metadata: Metadata = {
  title: "GhostDrop | Leave No Trace",
  description: "Zero-knowledge, peer-to-peer file transfer. No accounts, no logs, no trace.",
  generator: "v0.app",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={`dark ${syne.variable} ${figtree.variable}`} suppressHydrationWarning>
      <body 
        className={`font-sans antialiased`}
        suppressHydrationWarning={true}
      >
        <GhostAuth /> {/* <--- 2. ADD THIS (The invisible bouncer) */}
        {children}
        <Analytics />
      </body>
    </html>
  );
}
