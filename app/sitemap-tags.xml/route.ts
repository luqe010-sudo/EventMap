import { countUpcomingPublicEventsWithTag, listPublicTags } from "@/lib/events";
import { TAG_MIN_INDEXABLE_EVENTS, tagPath } from "@/lib/event-tags";
import { PUBLIC_EVENT_NO_STORE_HEADERS } from "@/lib/public-event-cache";

export const dynamic = "force-dynamic";

/** Tag pages with enough upcoming events to be indexed (the same threshold as their robots tag). */
export async function GET() {
  const tags = await listPublicTags();
  const counts = await Promise.all(tags.map(async (tag) => [tag, await countUpcomingPublicEventsWithTag(tag.id)] as const));
  const paths = counts.filter(([, count]) => count >= TAG_MIN_INDEXABLE_EVENTS).map(([tag]) => tagPath(tag.slug));
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(path => `<url><loc>https://mapaimprez.pl${path}</loc></url>`).join("")}</urlset>`;
  return new Response(xml, { headers: { "Content-Type": "application/xml", ...PUBLIC_EVENT_NO_STORE_HEADERS } });
}
