import type { Metadata } from "next";
import "./globals.css";

// Icons live in public/. On GitHub Pages the site is served from a sub-path
// (e.g. /invoice-desk), so every icon URL needs that prefix.
const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

export const metadata: Metadata = {
  title: "Invoice Desk — extract, check and save invoices",
  description:
    "Upload an invoice PDF, photo or text. Invoice Desk extracts the fields, checks that the totals add up, and lets you review and save it.",
  icons: {
    icon: [
      { url: `${base}/favicon.ico`, sizes: "48x48" },
      { url: `${base}/icon-32.png`, sizes: "32x32", type: "image/png" },
      { url: `${base}/icon-192.png`, sizes: "192x192", type: "image/png" },
      { url: `${base}/icon.svg`, type: "image/svg+xml" },
    ],
    apple: { url: `${base}/apple-touch-icon.png`, sizes: "180x180" },
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
