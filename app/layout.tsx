import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Suspense } from "react";
import { IntlProvider } from "@/components/intl-provider";
import { TimeZone } from "@/components/time-zone";
import { DEFAULT_LOCALE } from "@/i18n/locales";
import "./globals.scss";

// Tintora's tokens name the font family; next/font serves it under a generated
// name, exposed here as a variable that globals.css hands to Tintora.
const jakarta = localFont({ src: "./fonts/plus-jakarta-sans.woff2", weight: "200 800", variable: "--font-jakarta", display: "swap" });

export const metadata: Metadata = {
  title: "Granary",
  description: "Personal finance dashboard",
};

// The browser's own bar (mobile address bar, PWA title bar) takes the page's first background color in each theme.
// Tintora's --tintora-bg starts at these two; a CSS variable cannot reach a meta tag, so they are copied here.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fcfaf7" },
    { media: "(prefers-color-scheme: dark)", color: "#3e3b3a" },
  ],
};

// No data-theme on <html>: Tintora follows the OS light/dark preference.
export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The language is per person (read from the session), so this is the default and <HtmlLang> sets the real one once it is
    // known. Known limit: until that script runs, <html lang> says pt-BR for an English reader; PageShell puts the person's own
    // `lang` on the page content, which is what a screen reader reads, so the gap is the document's, not the content's.
    <html lang={DEFAULT_LOCALE} className={jakarta.variable}>
      <body>
        <TimeZone />
        <Suspense>
          <IntlProvider>{children}</IntlProvider>
        </Suspense>
      </body>
    </html>
  );
}
