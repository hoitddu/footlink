import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FootLink",
    short_name: "FootLink",
    description: "수원에서 풋살·축구 경기를 찾고 용병을 모집하세요.",
    start_url: "/",
    display: "standalone",
    background_color: "#092e27",
    theme_color: "#092e27",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
