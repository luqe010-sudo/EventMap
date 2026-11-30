import { NextResponse } from "next/server";
import { readRecommendationRequest, recommendationSearch, type RecommendationResult } from "@/lib/event-recommendations";
import { rankPublicEvents } from "@/lib/events";
import { PUBLIC_EVENT_NO_STORE_HEADERS } from "@/lib/public-event-cache";

export const dynamic = "force-dynamic";
const MAX_REQUEST_BYTES = 1024;

export async function POST(request: Request) {
  const now = new Date();
  const body = await readSmallJson(request);
  const input = readRecommendationRequest(body, now);
  if (!input) {
    return NextResponse.json({ error: "Sprawdź miejscowość, termin i wybrane preferencje." }, {
      status: 400, headers: PUBLIC_EVENT_NO_STORE_HEADERS
    });
  }

  try {
    const { options, rank } = recommendationSearch(input, now);
    const { results, totalCount } = await rankPublicEvents(options, rank, (left, right) => right.score - left.score);
    const response: RecommendationResult = { totalCount, results: results.map(({ event, match }) => ({ event, distanceKm: match.distanceKm })) };
    return NextResponse.json(response, { headers: PUBLIC_EVENT_NO_STORE_HEADERS });
  } catch (error) {
    console.error("[event-recommendations] Failed to rank events", error);
    return NextResponse.json({ error: "Nie udało się wyszukać propozycji. Spróbuj ponownie." }, {
      status: 500, headers: PUBLIC_EVENT_NO_STORE_HEADERS
    });
  }
}

async function readSmallJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      size += chunk.value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
