import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FootLink",
    short_name: "FootLink",
    description: "경기 남부에서 풋살·축구 경기를 찾고 용병을 모집하세요.",
    start_url: "/",
    display: "standalone",
    background_color: "#101828",
    theme_color: "#101828",
    icons: [
      {
        src: "/footlink-192-v4.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/footlink-512-v4.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
