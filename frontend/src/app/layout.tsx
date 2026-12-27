import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Geist, Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import { AppProvider } from "@/lib/context";
import { RightSidebar } from "@/components/layout/RightSidebar";
import { SettingsPanel } from "@/components/layout/SettingsPanel";
import { SyncBanner } from "@/components/layout/SyncBanner";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-inter",
});
const geistSans = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
const DEFAULT_TITLE = "lichess.coach — Chess Game Review & Analytics";
const DEFAULT_DESC =
  "Analyze Lichess games with Stockfish review, MultiPV analysis board, opening explorer, and tactical drills.";

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#212121" },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: DEFAULT_TITLE,
    template: "%s | lichess.coach",
  },
  description: DEFAULT_DESC,
  applicationName: "lichess.coach",
  keywords: [
    "chess analytics",
    "lichess analyzer",
    "chess game review",
    "stockfish analysis board",
    "opening explorer",
    "chess blunder tracker",
  ],
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/logo.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon.ico",
    apple: "/apple-icon.png",
  },
  openGraph: {
    type: "website",
    siteName: "lichess.coach",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESC,
  },
  twitter: {
    card: "summary",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESC,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const initialUsername = cookieStore.get("lichess_coach_username")?.value?.trim() || "DrNykterstein";
  const initialTheme = cookieStore.get("lichess_coach_theme")?.value === "light" ? "light" : "dark";
  const initialSidebarCollapsed = cookieStore.get("lichess_coach_sidebar")?.value === "1";

  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistSans.variable} ${geistMono.variable} ${initialTheme === "dark" ? "dark" : ""}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen bg-background text-foreground font-sans antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-primary-foreground focus:shadow-sm"
        >
          Skip to main content
        </a>
        <AppProvider
          initialUsername={initialUsername}
          initialTheme={initialTheme}
          initialSidebarCollapsed={initialSidebarCollapsed}
        >
          <div className="min-h-screen flex flex-col md:flex-row">
            <div className="flex-1 min-w-0 flex flex-col min-h-screen">
              <SyncBanner />
              <main id="main-content" className="flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 py-4">
                {children}
              </main>
              <footer className="border-t border-border py-3.5 px-4 text-[11px] text-muted-foreground mt-4">
                <div className="max-w-[1440px] mx-auto flex items-center justify-center">
                  <span>© {new Date().getFullYear()} lichess.coach. All rights reserved.</span>
                </div>
              </footer>
            </div>
            <RightSidebar />
          </div>
          <SettingsPanel />
        </AppProvider>
      </body>
    </html>
  );
}
