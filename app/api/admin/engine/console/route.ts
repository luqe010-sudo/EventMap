import { type NextRequest, NextResponse } from "next/server";
import { getCurrentUserContext } from "@/lib/auth";
import { engineConfigured, EngineUnavailableError, getEngineConsole } from "@/lib/engine-control";

// Live console polled by the "Konsola" tab on /admin/engine (?after=<cursor>).
// Admin only; answers JSON errors instead of redirecting so the client can show them.

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET(request: NextRequest) {
  let context: Awaited<ReturnType<typeof getCurrentUserContext>>;
  try {
    context = await getCurrentUserContext();
  } catch (error) {
    console.error("[engine-console] Failed to load user context", error);
    return NextResponse.json({ error: "Nie udało się sprawdzić sesji." }, { status: 500, headers: HEADERS });
  }
  if (!context) return NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401, headers: HEADERS });
  if (context.profile?.role !== "admin") return NextResponse.json({ error: "Brak dostępu." }, { status: 403, headers: HEADERS });
  if (!engineConfigured()) return NextResponse.json({ error: "Silnik nie jest podłączony." }, { status: 503, headers: HEADERS });

  const afterText = request.nextUrl.searchParams.get("after");
  const after = afterText && /^\d{1,15}$/.test(afterText) ? Number(afterText) : null;
  try {
    return NextResponse.json(await getEngineConsole(context.userId, after), { headers: HEADERS });
  } catch (error) {
    if (error instanceof EngineUnavailableError) return NextResponse.json({ error: error.message }, { status: 503, headers: HEADERS });
    throw error;
  }
}
