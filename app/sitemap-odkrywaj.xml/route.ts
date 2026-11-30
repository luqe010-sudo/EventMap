import { listDiscoveryThemeSitemapPaths } from "@/lib/discovery-theme-events";
import { PUBLIC_EVENT_NO_STORE_HEADERS } from "@/lib/public-event-cache";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const paths = await listDiscoveryThemeSitemapPaths();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>https://mapaimprez.pl${path}</loc></url>`).join("")}</urlset>`;
    return new Response(xml, { headers: { "Content-Type": "application/xml", ...PUBLIC_EVENT_NO_STORE_HEADERS } });
  } catch (error) {
    console.error("Failed to list discovery themes for sitemap:", error);
    return new Response(null, { status: 503, headers: { "Retry-After": "300", ...PUBLIC_EVENT_NO_STORE_HEADERS } });
  }
}
