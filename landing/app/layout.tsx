import type { Metadata, Viewport } from "next";
import { Fraunces, Geist } from "next/font/google";
import { BRAND, SITE_URL } from "@/lib/facts";
import "./globals.css";

/** Same display face, and the same weight axis, as the web scanner and the iOS app. */
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  weight: "variable",
  display: "swap",
});

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  weight: "variable",
  display: "swap",
});

const title = `${BRAND.name}: ripe yet? We’ll only say when we actually know.`;
const description =
  "An on-device avocado camera that refuses to guess. Auto-framing and the photo check are live today, no photo is uploaded, and a ripeness model ships only when it passes every release test.";

/** Drawn by scripts/og-card.html. Type only: there is no real avocado photo to show yet. */
const ogImage = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "RipeCheck. An avocado camera that refuses to guess.",
};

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
    images: [ogImage],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [ogImage],
  },
};

/** Browser chrome takes the header's Sunlit Green, so the page starts at the top of the phone. */
export const viewport: Viewport = {
  themeColor: "#007A3D",
  colorScheme: "light",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${fraunces.variable} ${geist.variable} antialiased`}
    >
      <body className="min-h-dvh bg-paper font-sans text-skin">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
