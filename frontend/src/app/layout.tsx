import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Invoice Desk — extract, check and save invoices",
  description:
    "Upload an invoice PDF, photo or text. Invoice Desk extracts the fields, checks that the totals add up, and lets you review and save it.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
