import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
