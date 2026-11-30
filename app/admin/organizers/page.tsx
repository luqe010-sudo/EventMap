import Link from "next/link";
import { Plus } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import AdminTable, { ColumnHeader, type AdminColumn } from "@/components/admin/AdminTable";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { Badge, DateCell, EditLink, EmptyRow, TextCell } from "@/components/admin/AdminCells";
import { type AdminOrganizerFilters, listAdminOrganizers } from "@/lib/admin-organizers";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const columns: AdminColumn[] = [
  { key: "name", label: "Nazwa", locked: true },
  { key: "type", label: "Typ" },
  { key: "contact", label: "Kontakt" },
  { key: "owner", label: "Właściciel konta", defaultHidden: true },
  { key: "verified", label: "Weryfikacja" },
  { key: "created", label: "Dodano" },
  { key: "updated", label: "Edytowano", defaultHidden: true },
  { key: "actions", label: "Akcje", locked: true }
];

const verifiedOptions = [
  { label: "Zweryfikowani", value: "yes" },
  { label: "Bez weryfikacji", value: "no" }
];

export default async function AdminOrganizersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin("/admin/organizers");
  const filters = parseOrganizerFilters(await searchParams);
  const organizers = await listAdminOrganizers(filters);

  return (
    <main className="appShell managementShell admListPage">
      <AdminPageHeader
        title="Organizatorzy"
        description="Konta i profile organizatorów wydarzeń."
        actions={<Link href="/admin/organizers/new" className="admSolidButton"><Plus size={16} aria-hidden="true" /> Dodaj organizatora</Link>}
      />

      <AdminTable
        id="organizers"
        basePath="/admin/organizers"
        values={filters}
        defaultSort="name"
        defaultDir="asc"
        columns={columns}
        resultCount={organizers.length}
        filterLabels={{ q: "Szukaj", type: "Typ", verified: "Weryfikacja" }}
        valueLabels={{ verified: Object.fromEntries(verifiedOptions.map((option) => [option.value, option.label])) }}
      >
        <table className="admTable">
          <thead>
            <tr>
              <ColumnHeader label="Nazwa" col="name" sortKey="name" sticky filter={{ type: "text", name: "q", placeholder: "Nazwa, slug, kontakt…" }} />
              <ColumnHeader label="Typ" col="type" sortKey="type" filter={{ type: "text", name: "type", placeholder: "np. firma" }} />
              <ColumnHeader label="Kontakt" col="contact" />
              <ColumnHeader label="Właściciel" col="owner" />
              <ColumnHeader label="Weryfikacja" col="verified" sortKey="verified" filter={{ type: "select", name: "verified", options: verifiedOptions }} />
              <ColumnHeader label="Dodano" col="created" sortKey="created_at" firstDir="desc" />
              <ColumnHeader label="Edytowano" col="updated" sortKey="updated_at" firstDir="desc" />
              <ColumnHeader label="Akcje" col="actions" align="end" />
            </tr>
          </thead>
          <tbody>
            {organizers.map((organizer) => {
              const owner = organizer.organizer_users.find((item) => item.role === "owner") ?? organizer.organizer_users[0];
              return (
                <tr key={organizer.id}>
                  <td data-col="name" data-sticky="true">
                    <Link href={`/admin/organizers/${organizer.id}/edit`} className="admTitleLink" title={organizer.name}>{organizer.name}</Link>
                  </td>
                  <td data-col="type"><TextCell value={organizer.type} /></td>
                  <td data-col="contact"><TextCell value={organizer.email ?? organizer.phone ?? organizer.website} /></td>
                  <td data-col="owner">{owner?.user_id ? <code className="admCode" title={owner.user_id}>{owner.user_id.slice(0, 8)}…</code> : <span className="admMuted">—</span>}</td>
                  <td data-col="verified">
                    {organizer.is_verified ? <Badge tone="ok">Zweryfikowany</Badge> : <Badge tone="neutral">Nowy</Badge>}
                  </td>
                  <td data-col="created"><DateCell value={organizer.created_at} /></td>
                  <td data-col="updated"><DateCell value={organizer.updated_at} /></td>
                  <td data-col="actions" data-align="end">
                    <div className="admRowActions"><EditLink href={`/admin/organizers/${organizer.id}/edit`} /></div>
                  </td>
                </tr>
              );
            })}
            {organizers.length === 0 ? <EmptyRow colSpan={columns.length}>Brak organizatorów dla wybranych filtrów.</EmptyRow> : null}
          </tbody>
        </table>
      </AdminTable>
    </main>
  );
}

function parseOrganizerFilters(params: SearchParams): AdminOrganizerFilters {
  return {
    q: readParam(params.q),
    type: readParam(params.type),
    verified: readParam(params.verified),
    sort: readParam(params.sort) ?? "name",
    dir: readParam(params.dir) ?? "asc"
  };
}

function readParam(value: string | string[] | undefined) {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}
