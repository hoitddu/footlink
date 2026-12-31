import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_DATA_SOURCE: process.env.NEXT_PUBLIC_APP_DATA_SOURCE ?? process.env.APP_DATA_SOURCE ?? "demo",
  },
  images: {
    formats: ["image/webp"],
  },
};

export default nextConfig;
