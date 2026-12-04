import { listPublicEventSitemapEntries } from "@/lib/events";
import { PARENT_CATEGORIES } from "@/lib/category-taxonomy";
import { PUBLIC_EVENT_NO_STORE_HEADERS } from "@/lib/public-event-cache";
export const dynamic = "force-dynamic";
export async function GET() {
  const entries = await listPublicEventSitemapEntries();
  const categories = new Set(entries.map(({ path }) => path.split("/")[1]));
  // A parent category ("kultura") has no events of its own; its page lists its children.
  for (const [parent, children] of Object.entries(PARENT_CATEGORIES)) {
    if (children.some(child => categories.has(child))) categories.add(parent);
  }
  const paths = [...categories].map(category => `/${category}`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(path => `<url><loc>https://mapaimprez.pl${path}</loc></url>`).join("")}</urlset>`;
  return new Response(xml, { headers: { "Content-Type": "application/xml", ...PUBLIC_EVENT_NO_STORE_HEADERS } });
}
