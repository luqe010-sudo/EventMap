import Link from "next/link";
import { Plus, Star } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { formatEventStatus, eventStatuses } from "@/lib/event-editor";
import { isPromotionActive } from "@/lib/promotion";
import { requireAdmin } from "@/lib/auth";
import AdminTable, { ColumnHeader, type AdminColumn } from "@/components/admin/AdminTable";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import AdminPagination from "@/components/admin/AdminPagination";
import EventRowActions from "@/components/admin/EventRowActions";
import { Badge, DateCell, EmptyRow, StatusBadge, TextCell, eventStatusTone } from "@/components/admin/AdminCells";
import EventSaveNotice from "@/components/EventSaveNotice";
import { AdminEventFilterError, buildAdminEventListUrl, parseAdminEventListFilters, type AdminEventListPage } from "@/lib/admin-event-list";
import {
  adminDeleteEventAction,
  adminSetEventStatusAction,
  countAdminEventsByStatus,
  listAdminEvents
} from "@/lib/admin-events";
import { formatPolishDate } from "@/lib/date-format";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const columns: AdminColumn[] = [
  { key: "title", label: "Tytuł", locked: true },
  { key: "start", label: "Termin wydarzenia" },
  { key: "city", label: "Miasto" },
  { key: "category", label: "Kategoria" },
  { key: "organizer", label: "Organizator" },
  { key: "status", label: "Status" },
  { key: "promo", label: "Promowanie", defaultHidden: true },
  { key: "created", label: "Dodano" },
  { key: "updated", label: "Edytowano", defaultHidden: true },
  { key: "published", label: "Opublikowano", defaultHidden: true },
  { key: "actions", label: "Akcje", locked: true }
];

const statusOptions = eventStatuses.map((status) => ({ value: status, label: formatEventStatus(status) }));

export default async function AdminEventsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin("/admin/events");
  const params = await searchParams;
  const filters = parseAdminEventListFilters(params);
  let result: AdminEventListPage | null = null;
  let loadError: string | null = null;
  const [listResult, countsResult] = await Promise.allSettled([listAdminEvents(filters), countAdminEventsByStatus()]);
  if (listResult.status === "fulfilled") result = listResult.value;
  else {
    unstable_rethrow(listResult.reason);
    console.error("[admin-events] Failed to load event page", listResult.reason);
    loadError = listResult.reason instanceof AdminEventFilterError ? listResult.reason.message : "Nie udało się pobrać pełnych wyników. Zawęź status lub zakres dat i spróbuj ponownie.";
  }
  const counts = countsResult.status === "fulfilled" ? countsResult.value : null;
  const totalAll = counts ? Object.values(counts).reduce((sum, value) => sum + value, 0) : null;
  const events = result?.events ?? [];

  return (
    <main className="appShell managementShell admListPage">
      <AdminPageHeader
        title="Wydarzenia"
        description="Filtruj bezpośrednio w nagłówkach kolumn, kliknij nazwę kolumny, aby sortować."
        actions={<Link href="/admin/events/new" className="admSolidButton"><Plus size={16} aria-hidden="true" /> Dodaj wydarzenie</Link>}
      />
      <EventSaveNotice value={params.save} />
      {loadError ? (
        <div role="alert" className="admAlert">
          <p>{loadError}</p>
          <a className="admGhostButton" href={buildAdminEventListUrl("/admin/events", filters, Number(filters.page))}>Spróbuj ponownie</a>
        </div>
      ) : null}

      <AdminTable
        id="events"
        basePath="/admin/events"
        values={filters}
        defaultSort="created_at"
        defaultDir="desc"
        columns={columns}
        resultCount={result?.totalCount ?? null}
        filterLabels={{
          q: "Szukaj", status: "Status", featured: "Promowane", category: "Kategoria", city: "Miasto", organizer: "Organizator",
          eventFrom: "Wydarzenie od", eventTo: "Wydarzenie do", createdFrom: "Dodano od", createdTo: "Dodano do",
          publishedFrom: "Publikacja od", publishedTo: "Publikacja do"
        }}
        valueLabels={{
          status: Object.fromEntries(statusOptions.map((option) => [option.value, option.label])),
          featured: { yes: "Tak", no: "Nie" }
        }}
        tabs={{
          name: "status",
          options: [
            { value: "", label: "Wszystkie", count: totalAll },
            ...eventStatuses.map((status) => ({ value: status, label: formatEventStatus(status), count: counts?.[status] ?? null, tone: eventStatusTone(status) }))
          ]
        }}
        footer={result ? (
          <AdminPagination
            page={result.page}
            pageCount={result.pageCount}
            pageSize={result.pageSize}
            totalCount={result.totalCount}
            shown={events.length}
            hrefFor={(page) => buildAdminEventListUrl("/admin/events", filters, page)}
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
              <ColumnHeader label="Status" col="status" sortKey="status" filter={{ type: "select", name: "status", options: statusOptions }} />
              <ColumnHeader label="Promo" col="promo" filter={{ type: "select", name: "featured", options: [{ value: "yes", label: "Tak" }, { value: "no", label: "Nie" }] }} />
              <ColumnHeader label="Dodano" col="created" sortKey="created_at" firstDir="desc" filter={{ type: "dateRange", from: "createdFrom", to: "createdTo" }} />
              <ColumnHeader label="Edytowano" col="updated" sortKey="updated_at" firstDir="desc" />
              <ColumnHeader label="Opublikowano" col="published" sortKey="published_at" firstDir="desc" filter={{ type: "dateRange", from: "publishedFrom", to: "publishedTo" }} />
              <ColumnHeader label="Akcje" col="actions" align="end" />
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id}>
                <td data-col="title" data-sticky="true">
                  <Link href={`/admin/events/${event.id}/edit`} className="admTitleLink" title={event.title}>{event.title}</Link>
                  {event.status === "rejected" && event.review_note ? <span className="admRowNote" title={event.review_note}>Powód: {event.review_note}</span> : null}
                </td>
                <td data-col="start"><DateCell value={event.start_at} /></td>
                <td data-col="city"><TextCell value={event.location?.city?.name} /></td>
                <td data-col="category"><TextCell value={event.category?.name} /></td>
                <td data-col="organizer"><TextCell value={event.organizer?.name} /></td>
                <td data-col="status"><StatusBadge status={event.status} /></td>
                <td data-col="promo"><FeaturedCell isFeatured={event.is_featured} featuredUntil={event.featured_until ?? null} /></td>
                <td data-col="created"><DateCell value={event.created_at} /></td>
                <td data-col="updated"><DateCell value={event.updated_at} /></td>
                <td data-col="published"><DateCell value={event.published_at} /></td>
                <td data-col="actions" data-align="end">
                  <EventRowActions
                    editHref={`/admin/events/${event.id}/edit`}
                    title={event.title}
                    reviewNote={event.review_note}
                    publishAction={event.status !== "published" ? adminSetEventStatusAction.bind(null, event.id, "published") : undefined}
                    rejectAction={adminSetEventStatusAction.bind(null, event.id, "rejected")}
                    archiveAction={event.status !== "archived" ? adminSetEventStatusAction.bind(null, event.id, "archived") : undefined}
                    deleteAction={adminDeleteEventAction.bind(null, event.id)}
                  />
                </td>
              </tr>
            ))}
            {events.length === 0 ? (
              <EmptyRow colSpan={columns.length}>
                {loadError ? "Wyniki niedostępne." : "Brak wydarzeń dla wybranych filtrów."}
              </EmptyRow>
            ) : null}
          </tbody>
        </table>
      </AdminTable>
    </main>
  );
}

function FeaturedCell({ isFeatured, featuredUntil }: { isFeatured: boolean | null; featuredUntil: string | null }) {
  if (!isFeatured) return <span className="admMuted">—</span>;
  const until = featuredUntil ? formatPolishDate(featuredUntil, { day: "2-digit", month: "2-digit", year: "numeric" }) : null;
  if (isPromotionActive({ is_featured: isFeatured, featured_until: featuredUntil })) {
    return <Badge tone="brand"><Star size={12} aria-hidden="true" /> do {until ?? "odwołania"}</Badge>;
  }
  return <Badge tone="muted" title="Polecenie nie jest już wyświetlane publicznie">{until ? `wygasło ${until}` : "brak daty"}</Badge>;
}
