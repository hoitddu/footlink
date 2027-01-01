import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Link scrapers read only the initial <head>. Next replaces, rather than
  // extends, its bot list when this option is provided. Include its established
  // crawler families alongside Kakao and Daum without delaying normal browsers.
  htmlLimitedBots: /bot|preview|scrap|Daumoa|[\w-]-Google|Google-[\w-]|Chrome-Lighthouse|Slurp|baiduspider|yandex|sogou|tumblr|vkShare|ia_archiver|facebookexternalhit|facebookcatalog|WhatsApp|Yeti|googleweblight/i,
  env: {
    // A PR can be reviewed even before its SQL migrations have been approved.
    NEXT_PUBLIC_FOOTLINK_PREVIEW:
      process.env.VERCEL_ENV === "preview" && process.env.FOOTLINK_PREVIEW_SOURCE !== "supabase"
        ? "demo" : "off",
    NEXT_PUBLIC_APP_DATA_SOURCE: process.env.NEXT_PUBLIC_APP_DATA_SOURCE ?? process.env.APP_DATA_SOURCE ?? "demo",
  },
  images: {
    formats: ["image/webp"],
  },
};

export default nextConfig;
