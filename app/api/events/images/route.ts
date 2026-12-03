import { NextResponse, type NextRequest } from "next/server";
import { listPublicEventImages, PUBLIC_EVENT_IMAGE_BATCH_LIMIT } from "@/lib/events";
import { PUBLIC_EVENT_NO_STORE_HEADERS } from "@/lib/public-event-cache";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/events/images?ids=a,b,c → { images: { [id]: url | null } } for the map list thumbnails. */
export async function GET(request: NextRequest) {
  const ids = (request.nextUrl.searchParams.get("ids") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => UUID.test(id));
  if (ids.length > PUBLIC_EVENT_IMAGE_BATCH_LIMIT) {
    return NextResponse.json({ error: "Zbyt wiele wydarzeń." }, { status: 400, headers: PUBLIC_EVENT_NO_STORE_HEADERS });
  }

  try {
    const images = await listPublicEventImages(ids);
    return NextResponse.json({ images }, { headers: PUBLIC_EVENT_NO_STORE_HEADERS });
  } catch (error) {
    console.error("[events-images] Failed to load event images", error);
    return NextResponse.json({ error: "Nie udalo sie pobrac grafik wydarzen." }, { status: 500, headers: PUBLIC_EVENT_NO_STORE_HEADERS });
  }
}
