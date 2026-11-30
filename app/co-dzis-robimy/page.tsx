import type { Metadata } from "next";
import Link from "next/link";
import { DiscoveryView } from "@/components/DiscoveryAnalytics";
import RecommendationWizard from "@/components/RecommendationWizard";
import { getActiveCityLocations, resolveCityLocation } from "@/lib/events";
import "@/app/seasonal.css";
import "./wizard.css";

export const dynamic = "force-dynamic";

const title = "Co dziś robimy? | MapaImprez.pl";
const description = "Wybierz miejscowość, termin i budżet. Znajdź wydarzenia dopasowane do tego, z kim wychodzisz i na co masz ochotę.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/co-dzis-robimy" },
  openGraph: { title, description, url: "/co-dzis-robimy", siteName: "MapaImprez.pl", locale: "pl_PL", type: "website", images: ["/og-default.png"] },
  twitter: { card: "summary_large_image", title, description, images: ["/og-default.png"] }
};

export default async function RecommendationPage({ searchParams }: {
  searchParams: Promise<{ miasto?: string | string[] }>;
}) {
  const [{ miasto }, cities] = await Promise.all([searchParams, getActiveCityLocations()]);
  const initialCity = typeof miasto === "string" && /^[a-z0-9-]{1,100}$/.test(miasto)
    ? cities.find(city => city.slug === miasto) ?? await resolveCityLocation(miasto) ?? undefined
    : undefined;
  const knownCities = initialCity && !cities.includes(initialCity) ? [...cities, initialCity] : cities;

  return (
    <main className="homePage seasonalPage recommendationPage">
      <DiscoveryView action="discovery_wizard_view" city={initialCity?.slug} />
      <nav className="seasonalBreadcrumbs" aria-label="Ścieżka nawigacji">
        <Link href="/">MapaImprez.pl</Link><span aria-hidden="true">›</span><span aria-current="page">Co dziś robimy?</span>
      </nav>
      <header className="seasonalHero">
        <h1>Co dziś robimy?</h1>
        <p>Wybierz miejsce, termin i to, na co masz ochotę. Podpowiemy Ci, gdzie warto się wybrać.</p>
      </header>
      <RecommendationWizard key={initialCity?.slug} cities={knownCities} initialCity={initialCity} />
    </main>
  );
}
