import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist_Mono, Outfit } from "next/font/google";
import { BRAND, SITE_URL } from "@/lib/facts";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  weight: ["700", "800"],
  display: "swap",
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  weight: "variable",
  display: "swap",
});

const title = `${BRAND.name}: ripe yet? We'll only say when we actually know.`;
const description =
  "Point your phone at an avocado. Everything runs on your device and no photo is uploaded. RipeCheck is a research preview that says so plainly when it can't answer.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title,
  description,
  openGraph: {
    title,
    description,
    url: SITE_URL,
    siteName: BRAND.name,
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#FFFBEA",
  colorScheme: "light",
  viewportFit: "cover",
};

const NO_SCRIPT_CSS = '[style*="opacity:0"]{opacity:1!important;transform:none!important;filter:none!important}';

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${bricolage.variable} ${outfit.variable} ${geistMono.variable} antialiased`}
    >
      <body className="min-h-screen bg-crema font-sans text-skin">
        <noscript>
          <style>{NO_SCRIPT_CSS}</style>
        </noscript>
        {children}
      </body>
    </html>
  );
}
