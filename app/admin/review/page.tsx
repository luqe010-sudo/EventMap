import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import AdminTable, { ColumnHeader, type AdminColumn } from "@/components/admin/AdminTable";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import AdminPagination from "@/components/admin/AdminPagination";
import EventRowActions from "@/components/admin/EventRowActions";
import { DateCell, EmptyRow, TextCell } from "@/components/admin/AdminCells";
import { AdminEventFilterError, buildAdminEventListUrl, parseAdminEventListFilters, type AdminEventListPage } from "@/lib/admin-event-list";
import {
  adminSetEventStatusAction,
  listAdminReviewEvents
} from "@/lib/admin-events";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const columns: AdminColumn[] = [
  { key: "title", label: "Tytuł", locked: true },
  { key: "start", label: "Termin wydarzenia" },
  { key: "city", label: "Miasto" },
  { key: "category", label: "Kategoria" },
  { key: "organizer", label: "Organizator" },
  { key: "created", label: "Dodano" },
  { key: "actions", label: "Decyzja", locked: true }
];

export default async function AdminReviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin("/admin/review");
  const filters = parseAdminEventListFilters(await searchParams, true);
  let result: AdminEventListPage | null = null;
  let loadError: string | null = null;
  try { result = await listAdminReviewEvents(filters); }
  catch (error) {
    unstable_rethrow(error);
    console.error("[admin-review] Failed to load review page", error);
    loadError = error instanceof AdminEventFilterError ? error.message : "Nie udało się pobrać pełnych wyników. Zawęź zakres dat i spróbuj ponownie.";
  }
  const events = result?.events ?? [];

  return (
    <main className="appShell managementShell admListPage">
      <AdminPageHeader
        title="Do zatwierdzenia"
        description="Kolejka wydarzeń zgłoszonych przez organizatorów i Event Engine. Opublikuj albo odrzuć z powodem."
      />
      {loadError ? (
        <div role="alert" className="admAlert">
          <p>{loadError}</p>
          <Link className="admGhostButton" href={buildAdminEventListUrl("/admin/review", filters, Number(filters.page))}>Spróbuj ponownie</Link>
        </div>
      ) : null}

      <AdminTable
        id="review"
        basePath="/admin/review"
        values={filters}
        defaultSort="created_at"
        defaultDir="desc"
        columns={columns}
        resultCount={result?.totalCount ?? null}
        filterLabels={{
          q: "Szukaj", category: "Kategoria", city: "Miasto", organizer: "Organizator",
          eventFrom: "Wydarzenie od", eventTo: "Wydarzenie do", createdFrom: "Dodano od", createdTo: "Dodano do"
        }}
        footer={result ? (
          <AdminPagination
            page={result.page}
            pageCount={result.pageCount}
            pageSize={result.pageSize}
            totalCount={result.totalCount}
            shown={events.length}
            hrefFor={(page) => buildAdminEventListUrl("/admin/review", filters, page)}
          />
        ) : null}
      >
        <table className="admTable">
          <thead>
            <tr>
              <ColumnHeader label="Tytuł" col="title" sortKey="title" sticky filter={{ type: "text", name: "q", placeholder: "Tytuł, notatka, cokolwiek…" }} />
              <ColumnHeader label="Termin" col="start" sortKey="start_at" firstDir="asc" filter={{ type: "dateRange", from: "eventFrom", to: "eventTo", presets: "future" }} />
              <ColumnHeader label="Miasto" col="city" sortKey="city" filter={{ type: "text", name: "city", placeholder: "np. Wrocław" }} />
              <ColumnHeader label="Kategoria" col="category" sortKey="category" filter={{ type: "text", name: "category", placeholder: "np. Koncert" }} />
              <ColumnHeader label="Organizator" col="organizer" sortKey="organizer" filter={{ type: "text", name: "organizer", placeholder: "Nazwa" }} />
              <ColumnHeader label="Dodano" col="created" sortKey="created_at" firstDir="desc" filter={{ type: "dateRange", from: "createdFrom", to: "createdTo" }} />
              <ColumnHeader label="Decyzja" col="actions" align="end" />
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id}>
                <td data-col="title" data-sticky="true">
                  <Link href={`/admin/events/${event.id}/edit`} className="admTitleLink" title={event.title}>{event.title}</Link>
                  {event.review_note ? <span className="admRowNote" title={event.review_note}>Notatka: {event.review_note}</span> : null}
                </td>
                <td data-col="start"><DateCell value={event.start_at} /></td>
                <td data-col="city"><TextCell value={event.location?.city?.name} /></td>
                <td data-col="category"><TextCell value={event.category?.name} /></td>
                <td data-col="organizer"><TextCell value={event.organizer?.name} /></td>
                <td data-col="created"><DateCell value={event.created_at} /></td>
                <td data-col="actions" data-align="end">
                  <EventRowActions
                    variant="review"
                    editHref={`/admin/events/${event.id}/edit`}
                    title={event.title}
                    reviewNote={event.review_note}
                    publishAction={adminSetEventStatusAction.bind(null, event.id, "published")}
                    rejectAction={adminSetEventStatusAction.bind(null, event.id, "rejected")}
                  />
                </td>
              </tr>
            ))}
            {events.length === 0 ? (
              <EmptyRow colSpan={columns.length}>
                {loadError ? "Wyniki niedostępne." : "Kolejka jest pusta — brak wydarzeń oczekujących na zatwierdzenie dla wybranych filtrów."}
              </EmptyRow>
            ) : null}
          </tbody>
        </table>
      </AdminTable>
    </main>
  );
}
