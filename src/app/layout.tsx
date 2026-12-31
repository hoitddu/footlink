import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import "@/app/globals.css";

const pretendard = localFont({
  src: "./fonts/PretendardVariable.woff2",
  variable: "--font-pretendard",
  display: "swap",
  weight: "100 900",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#101828",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://footlink-gray.vercel.app"),
  title: "FootLink",
  description: "수원에서 풋살·축구 경기를 찾고 용병을 모집하세요.",
  manifest: "/manifest.webmanifest",
  openGraph: {
    title: "FOOTLINK",
    images: [
      {
        // Versioned filename busts Facebook/Twitter/KakaoTalk crawler caches.
        // Bump the version (og-share-v5.jpg, ...) whenever the image changes.
        url: "/og-share-v4.jpg",
        width: 1200,
        height: 630,
        alt: "FOOTLINK",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "FOOTLINK",
    images: ["/og-share-v4.jpg"],
  },
  icons: {
    icon: [
      { url: "/footlink-192-v4.png", sizes: "192x192", type: "image/png" },
      { url: "/footlink-512-v4.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/footlink-touch-v4.png", sizes: "180x180", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className={pretendard.variable}>
      <body className="antialiased">{children}</body>
    </html>
  );
}
