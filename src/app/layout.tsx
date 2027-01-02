import type { Metadata, Viewport } from "next";

import { brand } from "@/lib/brand";
import "@/app/globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://footlink-gray.vercel.app"),
  title: brand.title,
  description: brand.description,
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: "풋링크",
    siteName: "FootLink",
    locale: "ko_KR",
    description: brand.description,
    images: [brand.share],
  },
  twitter: {
    card: "summary_large_image",
    title: brand.title,
    description: brand.description,
    images: [brand.social],
  },
  icons: {
    icon: [
      { url: "/motion/favicon.png", sizes: "32x32", type: "image/png" },
      { url: "/motion/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: [{ url: "/motion/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body className="antialiased">{children}</body>
    </html>
  );
}
