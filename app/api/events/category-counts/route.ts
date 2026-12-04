import { NextResponse, type NextRequest } from "next/server";
import { PublicSearchInputError, publicSearchOptionsFromParams } from "@/lib/public-search-params";
import { PUBLIC_EVENT_NO_STORE_HEADERS } from "@/lib/public-event-cache";
import { readPublicCategoryButtonCounts } from "@/lib/public-category-counts";

export const dynamic = "force-dynamic";

/** Events per category button for the current filters, without the category itself (see lib/category-buttons.ts). */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  try {
    const counts = await readPublicCategoryButtonCounts(publicSearchOptionsFromParams(params));

    return NextResponse.json({ counts }, { headers: PUBLIC_EVENT_NO_STORE_HEADERS });
  } catch (error) {
    if (error instanceof PublicSearchInputError) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PUBLIC_EVENT_NO_STORE_HEADERS });
    }
    console.error("[events-category-counts] Failed to load category counts", error);
    return NextResponse.json(
      { error: "Nie udalo sie policzyc kategorii wydarzen." },
      { status: 500, headers: PUBLIC_EVENT_NO_STORE_HEADERS }
    );
  }
}
