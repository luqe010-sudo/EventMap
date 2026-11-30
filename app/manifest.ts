import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MapaImprez.pl",
    short_name: "MapaImprez",
    description: "Lokalne wydarzenia w Polsce.",
    start_url: "/",
    display: "browser",
    background_color: "#08121e",
    theme_color: "#08121e",
    icons: [
      {
        src: "/icon.svg?v=20260622",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any"
      }
    ]
  };
}
