import Link from "next/link";
import { Plus } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import AdminTable, { ColumnHeader, type AdminColumn } from "@/components/admin/AdminTable";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { Badge, DateCell, EditLink, EmptyRow, TextCell } from "@/components/admin/AdminCells";
import { type AdminCityPageFilters, listAdminCityPages } from "@/lib/admin-city-pages";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const columns: AdminColumn[] = [
  { key: "name", label: "Miasto", locked: true },
  { key: "slug", label: "Slug" },
  { key: "status", label: "Status" },
  { key: "voivodeship", label: "Województwo" },
  { key: "center", label: "Centrum", defaultHidden: true },
  { key: "events", label: "Wydarzenia" },
  { key: "created", label: "Dodano", defaultHidden: true },
  { key: "updated", label: "Edytowano" },
  { key: "actions", label: "Akcje", locked: true }
];

const statusOptions = [
  { label: "Aktywne", value: "active" },
  { label: "Wyłączone", value: "inactive" }
];

const eventCountOptions = [
  { label: "Z wydarzeniami", value: "with" },
  { label: "Bez wydarzeń", value: "without" }
];

export default async function AdminCitiesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin("/admin/cities");
  const filters = parseCityPageFilters(await searchParams);
  const cityPages = await listAdminCityPages(filters);

  return (
    <main className="appShell managementShell admListPage">
      <AdminPageHeader
        title="Miasta SEO"
        description="Strony miast z opisem i metadanymi dla wyszukiwarek."
        actions={<Link href="/admin/cities/new" className="admSolidButton"><Plus size={16} aria-hidden="true" /> Dodaj miasto</Link>}
      />

      <AdminTable
        id="cities"
        basePath="/admin/cities"
        values={filters}
        defaultSort="name"
        defaultDir="asc"
        columns={columns}
        resultCount={cityPages.length}
        filterLabels={{ q: "Szukaj", voivodeship: "Województwo", status: "Status", events: "Wydarzenia" }}
        valueLabels={{
          status: Object.fromEntries(statusOptions.map((option) => [option.value, option.label])),
          events: Object.fromEntries(eventCountOptions.map((option) => [option.value, option.label]))
        }}
      >
        <table className="admTable">
          <thead>
            <tr>
              <ColumnHeader label="Miasto" col="name" sortKey="name" sticky filter={{ type: "text", name: "q", placeholder: "Miasto, slug, opis…" }} />
              <ColumnHeader label="Slug" col="slug" sortKey="slug" />
              <ColumnHeader label="Status" col="status" sortKey="status" filter={{ type: "select", name: "status", options: statusOptions }} />
              <ColumnHeader label="Województwo" col="voivodeship" sortKey="voivodeship" filter={{ type: "text", name: "voivodeship", placeholder: "np. śląskie" }} />
              <ColumnHeader label="Centrum" col="center" />
              <ColumnHeader label="Wydarzenia" col="events" sortKey="events" firstDir="desc" filter={{ type: "select", name: "events", options: eventCountOptions }} />
              <ColumnHeader label="Dodano" col="created" sortKey="created_at" firstDir="desc" />
              <ColumnHeader label="Edytowano" col="updated" sortKey="updated_at" firstDir="desc" />
              <ColumnHeader label="Akcje" col="actions" align="end" />
            </tr>
          </thead>
          <tbody>
            {cityPages.map((cityPage) => (
              <tr key={cityPage.id}>
                <td data-col="name" data-sticky="true">
                  <Link href={`/admin/cities/${cityPage.id}/edit`} className="admTitleLink">{cityPage.city?.name ?? "Bez miasta"}</Link>
                </td>
                <td data-col="slug"><code className="admCode">{cityPage.city?.slug ?? "—"}</code></td>
                <td data-col="status">
                  {cityPage.city?.is_active ? <Badge tone="ok">Aktywna</Badge> : <Badge tone="muted">Wyłączona</Badge>}
                </td>
                <td data-col="voivodeship"><TextCell value={cityPage.city?.voivodeship} /></td>
                <td data-col="center"><span className="admMuted">{formatCoordinates(cityPage.city?.latitude ?? null, cityPage.city?.longitude ?? null)}</span></td>
                <td data-col="events" className="admNum">{cityPage.eventCount}</td>
                <td data-col="created"><DateCell value={cityPage.created_at} /></td>
                <td data-col="updated"><DateCell value={cityPage.updated_at} /></td>
                <td data-col="actions" data-align="end">
                  <div className="admRowActions"><EditLink href={`/admin/cities/${cityPage.id}/edit`} /></div>
                </td>
              </tr>
            ))}
            {cityPages.length === 0 ? <EmptyRow colSpan={columns.length}>Brak miast dla wybranych filtrów.</EmptyRow> : null}
          </tbody>
        </table>
      </AdminTable>
    </main>
  );
}

function formatCoordinates(latitude: number | null, longitude: number | null) {
  if (latitude == null || longitude == null) return "Brak centrum";
  return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
}

function parseCityPageFilters(params: SearchParams): AdminCityPageFilters {
  return {
    q: readParam(params.q),
    voivodeship: readParam(params.voivodeship),
    status: readParam(params.status),
    events: readParam(params.events),
    sort: readParam(params.sort) ?? "name",
    dir: readParam(params.dir) ?? "asc"
  };
}

function readParam(value: string | string[] | undefined) {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}
