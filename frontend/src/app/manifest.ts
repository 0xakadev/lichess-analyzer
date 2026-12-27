import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "lichess.coach",
    short_name: "lichess.coach",
    description: "Analyze Lichess games with Stockfish review, MultiPV analysis board, and opening explorer.",
    start_url: "/",
    display: "standalone",
    background_color: "#212121",
    theme_color: "#212121",
    icons: [
      {
        src: "/favicon.ico",
        sizes: "16x16 32x32 48x48",
        type: "image/x-icon",
      },
      {
        src: "/logo.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: "/apple-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  };
}
