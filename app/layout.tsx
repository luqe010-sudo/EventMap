import type { Metadata, Viewport } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import CookieConsent from "@/components/CookieConsent";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import "./discovery.css";
import "./search-panel.css";
import "./event-visual.css";
import "./audit-fixes.css";
import "./promotion.css";
import "./discovery-carousel.css";
import "./discovery-map.css";
import "./subpages.css";
import "./site-chrome.css";
import "./app-ui.css";
import "./wide-layout.css";
import "./image-frames.css";
import "./event-editor.css";

const SITE_DESCRIPTION =
  "Znajdź koncerty, festyny, targi, wydarzenia sportowe, rodzinne i kulturalne w Polsce. Filtruj wydarzenia po dacie, mieście, kategorii, cenie i promieniu.";

export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#08121e",
};

export const metadata: Metadata = {
  title: "MapaImprez.pl - Odkryj lokalne wydarzenia w swojej okolicy",
  description: SITE_DESCRIPTION,
  metadataBase: new URL("https://mapaimprez.pl"),
  icons: {
    icon: [
      {
        url: "/icon.svg?v=20260622",
        type: "image/svg+xml",
        sizes: "any"
      }
    ],
    shortcut: "/icon.svg?v=20260622",
    apple: "/icon.svg?v=20260622"
  },
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "MapaImprez.pl - Odkryj lokalne wydarzenia w swojej okolicy",
    description: SITE_DESCRIPTION,
    locale: "pl_PL",
    type: "website",
    url: "https://mapaimprez.pl",
    siteName: "MapaImprez.pl",
    images: [
      {
        url: "/og-default.png",
        width: 1200,
        height: 630,
        alt: "MapaImprez.pl - Odkryj lokalne wydarzenia w swojej okolicy",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "MapaImprez.pl - Odkryj lokalne wydarzenia w swojej okolicy",
    description: SITE_DESCRIPTION,
    images: ["/og-default.png"],
  },
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pl">
      <body>
        <div className="siteWrapper">
          <Navbar />
          <div className="mainContent">{children}</div>
          <Footer />
          <CookieConsent />
        </div>
      </body>
    </html>
  );
}
