import Link from "next/link";
import { Plus } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import AdminTable, { ColumnHeader, type AdminColumn } from "@/components/admin/AdminTable";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { Badge, DateCell, EditLink, EmptyRow, TextCell } from "@/components/admin/AdminCells";
import DeleteLocationButton from "@/components/DeleteLocationButton";
import { type AdminLocationFilters, adminDeleteLocationAction, listAdminLocations } from "@/lib/admin-locations";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const columns: AdminColumn[] = [
  { key: "name", label: "Miejsce", locked: true },
  { key: "address", label: "Adres" },
  { key: "city", label: "Miasto" },
  { key: "admin", label: "Województwo / gmina" },
  { key: "events", label: "Wydarzenia" },
  { key: "duplicates", label: "Duplikaty" },
  { key: "created", label: "Dodano", defaultHidden: true },
  { key: "updated", label: "Edytowano", defaultHidden: true },
  { key: "actions", label: "Akcje", locked: true }
];

const eventCountOptions = [
  { label: "Z wydarzeniami", value: "with" },
  { label: "Bez wydarzeń", value: "without" }
];

const duplicateOptions = [{ label: "Podejrzane", value: "yes" }];

export default async function AdminLocationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin("/admin/locations");
  const filters = parseLocationFilters(await searchParams);
  const locations = await listAdminLocations(filters);

  return (
    <main className="appShell managementShell admListPage">
      <AdminPageHeader
        title="Lokalizacje"
        description="Miejsca wydarzeń i ich pinezki. Lokalizację bez wydarzeń można usunąć."
        actions={<Link href="/admin/locations/new" className="admSolidButton"><Plus size={16} aria-hidden="true" /> Dodaj lokalizację</Link>}
      />

      <AdminTable
        id="locations"
        basePath="/admin/locations"
        values={filters}
        defaultSort="city"
        defaultDir="asc"
        columns={columns}
        resultCount={locations.length}
        filterLabels={{ q: "Szukaj", city: "Miasto", voivodeship: "Województwo", events: "Wydarzenia", duplicates: "Duplikaty" }}
        valueLabels={{
          events: Object.fromEntries(eventCountOptions.map((option) => [option.value, option.label])),
          duplicates: { yes: "Podejrzane" }
        }}
      >
        <table className="admTable">
          <thead>
            <tr>
              <ColumnHeader label="Miejsce" col="name" sortKey="name" sticky filter={{ type: "text", name: "q", placeholder: "Nazwa, adres, kod…" }} />
              <ColumnHeader label="Adres" col="address" sortKey="address" />
              <ColumnHeader label="Miasto" col="city" sortKey="city" filter={{ type: "text", name: "city", placeholder: "np. Kraków" }} />
              <ColumnHeader label="Województwo" col="admin" filter={{ type: "text", name: "voivodeship", placeholder: "np. małopolskie" }} />
              <ColumnHeader label="Wydarzenia" col="events" sortKey="events" firstDir="desc" filter={{ type: "select", name: "events", options: eventCountOptions }} />
              <ColumnHeader label="Duplikaty" col="duplicates" sortKey="duplicates" firstDir="desc" filter={{ type: "select", name: "duplicates", options: duplicateOptions }} />
              <ColumnHeader label="Dodano" col="created" sortKey="created_at" firstDir="desc" />
              <ColumnHeader label="Edytowano" col="updated" sortKey="updated_at" firstDir="desc" />
              <ColumnHeader label="Akcje" col="actions" align="end" />
            </tr>
          </thead>
          <tbody>
            {locations.map((location) => (
              <tr key={location.id}>
                <td data-col="name" data-sticky="true">
                  <Link href={`/admin/locations/${location.id}/edit`} className="admTitleLink" title={location.name ?? undefined}>{location.name ?? "Bez nazwy"}</Link>
                  <span className="admRowSub">{formatCoordinates(location.latitude, location.longitude)}</span>
                </td>
                <td data-col="address"><TextCell value={location.address} /></td>
                <td data-col="city"><TextCell value={location.city?.name} /></td>
                <td data-col="admin"><TextCell value={[location.voivodeship, location.county, location.municipality].filter(Boolean).join(" · ")} /></td>
                <td data-col="events" className="admNum">{location.eventCount}</td>
                <td data-col="duplicates">
                  {location.duplicateGroupSize > 1 ? <Badge tone="warn">{location.duplicateGroupSize} podobne</Badge> : <span className="admMuted">—</span>}
                </td>
                <td data-col="created"><DateCell value={location.created_at} /></td>
                <td data-col="updated"><DateCell value={location.updated_at} /></td>
                <td data-col="actions" data-align="end">
                  <div className="admRowActions">
                    <EditLink href={`/admin/locations/${location.id}/edit`} />
                    {location.eventCount === 0 ? (
                      <DeleteLocationButton
                        deleteAction={adminDeleteLocationAction.bind(null, location.id)}
                        locationName={location.name ?? location.address ?? location.city?.name ?? "bez nazwy"}
                      />
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {locations.length === 0 ? <EmptyRow colSpan={columns.length}>Brak lokalizacji dla wybranych filtrów.</EmptyRow> : null}
          </tbody>
        </table>
      </AdminTable>
    </main>
  );
}

function formatCoordinates(latitude: number | null, longitude: number | null) {
  if (latitude == null || longitude == null) return "Brak pinezki";
  return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
}

function parseLocationFilters(params: SearchParams): AdminLocationFilters {
  return {
    q: readParam(params.q),
    city: readParam(params.city),
    voivodeship: readParam(params.voivodeship),
    events: readParam(params.events),
    duplicates: readParam(params.duplicates),
    sort: readParam(params.sort) ?? "city",
    dir: readParam(params.dir) ?? "asc"
  };
}

function readParam(value: string | string[] | undefined) {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}
