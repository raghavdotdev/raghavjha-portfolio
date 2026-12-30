import type { Metadata, Viewport } from "next";
import { Hanken_Grotesk, Rufina } from "next/font/google";
import { RECOVER_SCRIPT } from "@/lib/recover";
import "./globals.css";

const hanken = Hanken_Grotesk({ variable: "--font-hanken", subsets: ["latin"] });
const rufina = Rufina({ variable: "--font-rufina", subsets: ["latin"], weight: ["400", "700"] });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: { default: "Afterhours", template: "%s · Afterhours" },
  description: "A private cinema for two.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#080506", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${hanken.variable} ${rufina.variable} antialiased`}>
      <head><script dangerouslySetInnerHTML={{ __html: RECOVER_SCRIPT }} /></head>
      <body className="font-sans">{children}</body>
    </html>
  );
}
