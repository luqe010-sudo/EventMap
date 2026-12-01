import { NextResponse, type NextRequest } from "next/server";
import { listOtherPublicOccurrences, listPublicEventsByIds } from "@/lib/events";
import { PUBLIC_EVENT_NO_STORE_HEADERS } from "@/lib/public-event-cache";

export const dynamic = "force-dynamic";

type Params = {
  id: string;
};

export async function GET(_request: NextRequest, { params }: { params: Promise<Params> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Nie znaleziono wydarzenia." }, { status: 404, headers: PUBLIC_EVENT_NO_STORE_HEADERS });
  }

  try {
    const [event] = await listPublicEventsByIds([id]);
    if (!event) {
      return NextResponse.json({ error: "Nie znaleziono wydarzenia." }, { status: 404, headers: PUBLIC_EVENT_NO_STORE_HEADERS });
    }

    // Other dates are an extra: a failed read still returns the event.
    const otherOccurrences = await listOtherPublicOccurrences(event).catch((error: unknown) => {
      console.error("[event-detail-api] Failed to load other dates", error);
      return [];
    });
    const body = otherOccurrences.length
      ? { ...event, otherOccurrences: otherOccurrences.slice(0, 24), otherOccurrenceCount: otherOccurrences.length }
      : event;
    return NextResponse.json({ event: body }, { headers: PUBLIC_EVENT_NO_STORE_HEADERS });
  } catch (error) {
    console.error("[event-detail-api] Failed to load event", error);
    return NextResponse.json(
      { error: "Nie udalo sie pobrac wydarzenia." },
      { status: 500, headers: PUBLIC_EVENT_NO_STORE_HEADERS }
    );
  }
}
