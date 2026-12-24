import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { SessionProvider } from "@/components/auth/session-provider";
import { AppShell } from "@/components/layout/app-shell";
import { ThemeProvider } from "@/components/layout/theme-provider";
import { ToastProvider } from "@/components/feedback/toast";
import { ServiceWorkerRegistration } from "@/components/pwa/service-worker-registration";
import { appConfig } from "@/config/app";
import { sidebarBootScript } from "@/lib/sidebar";
import { THEME_CANVAS, themeBootScript } from "@/lib/theme";
import "./globals.css";

/*
 * Geist and Geist Mono (SIL OFL 1.1), self-hosted from public/fonts/geist
 * (licence and source in public/fonts/geist/). next/font/local serves them
 * from this origin with a size-adjusted fallback: no external request.
 */
const geistSans = localFont({
  src: "../../public/fonts/geist/Geist-Variable.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  display: "swap",
});
// Instrument Serif (SIL OFL 1.1), public/fonts/instrument-serif: display titles.
const instrumentSerif = localFont({
  src: "../../public/fonts/instrument-serif/InstrumentSerif-Regular.woff2",
  variable: "--font-instrument-serif",
  weight: "400",
  display: "swap",
});
const geistMono = localFont({
  src: "../../public/fonts/geist/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: { default: appConfig.name, template: `%s · ${appConfig.name}` },
  description: appConfig.description,
  applicationName: appConfig.name,
  // Home-screen app on iPhone (manifest: src/app/manifest.ts, icon: src/app/apple-icon.png).
  appleWebApp: { capable: true, title: "Creative AI", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: THEME_CANVAS.dark },
    { media: "(prefers-color-scheme: light)", color: THEME_CANVAS.light },
  ],
  colorScheme: "dark light",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // data-theme is set by the boot script before first paint: React must not
    // warn about the attributes it adds before hydration.
    <html
      lang="en"
      data-theme="dark"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${instrumentSerif.variable} h-full antialiased`}
    >
      <head>
        {/* Inline on purpose (CSP script-src allows 'unsafe-inline', src/config/security-headers.ts). */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript() + sidebarBootScript() }} />
      </head>
      <body className="min-h-full">
        <ThemeProvider>
          <SessionProvider>
            <ToastProvider>
              <AppShell>{children}</AppShell>
              <ServiceWorkerRegistration />
            </ToastProvider>
          </SessionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
