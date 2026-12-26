import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Same-origin /_next/image only. No remote patterns: the site loads nothing from elsewhere.
    formats: ["image/avif", "image/webp"],
    qualities: [75],
  },
  env: {
    // Forward Vercel's production domain to client bundles so facts.ts resolves the same
    // verified origin on server and client when NEXT_PUBLIC_SITE_URL is not explicitly set.
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "",
  },
};

export default nextConfig;
