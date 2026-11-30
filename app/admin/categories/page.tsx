import Link from "next/link";
import { Plus } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import AdminTable, { ColumnHeader, type AdminColumn } from "@/components/admin/AdminTable";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { DateCell, EditLink, EmptyRow } from "@/components/admin/AdminCells";
import DeleteCategoryButton from "@/components/DeleteCategoryButton";
import CategoryIcon from "@/components/CategoryIcon";
import { type AdminCategoryFilters, listAdminCategories, adminDeleteCategoryAction } from "@/lib/admin-categories";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const columns: AdminColumn[] = [
  { key: "name", label: "Nazwa", locked: true },
  { key: "slug", label: "Slug" },
  { key: "icon", label: "Ikona" },
  { key: "order", label: "Kolejność" },
  { key: "created", label: "Dodano" },
  { key: "actions", label: "Akcje", locked: true }
];

export default async function AdminCategoriesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin("/admin/categories");
  const filters = parseCategoryFilters(await searchParams);
  const categories = await listAdminCategories(filters);

  return (
    <main className="appShell managementShell admListPage">
      <AdminPageHeader
        title="Kategorie"
        description="Kolor i ikona kategorii pojawiają się na pinezkach mapy i kartach wydarzeń."
        actions={<Link href="/admin/categories/new" className="admSolidButton"><Plus size={16} aria-hidden="true" /> Dodaj kategorię</Link>}
      />

      <AdminTable
        id="categories"
        basePath="/admin/categories"
        values={filters}
        defaultSort="sort_order"
        defaultDir="asc"
        columns={columns}
        resultCount={categories.length}
        filterLabels={{ q: "Szukaj", icon: "Ikona" }}
      >
        <table className="admTable">
          <thead>
            <tr>
              <ColumnHeader label="Nazwa" col="name" sortKey="name" sticky filter={{ type: "text", name: "q", placeholder: "Nazwa, slug, kolor…" }} />
              <ColumnHeader label="Slug" col="slug" sortKey="slug" />
              <ColumnHeader label="Ikona" col="icon" sortKey="icon" filter={{ type: "text", name: "icon", placeholder: "np. Music" }} />
              <ColumnHeader label="Kolejność" col="order" sortKey="sort_order" />
              <ColumnHeader label="Dodano" col="created" sortKey="created_at" firstDir="desc" />
              <ColumnHeader label="Akcje" col="actions" align="end" />
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => (
              <tr key={category.id}>
                <td data-col="name" data-sticky="true">
                  <span className="admCategoryName">
                    <span className="admSwatch" style={{ background: category.color ?? "#64748b" }} title={category.color ?? undefined} aria-hidden="true" />
                    <Link href={`/admin/categories/${category.id}/edit`} className="admTitleLink">{category.name}</Link>
                  </span>
                </td>
                <td data-col="slug"><code className="admCode">{category.slug}</code></td>
                <td data-col="icon">
                  <span className="admIconCell">
                    <CategoryIcon iconName={category.icon} size={16} />
                    <span className="admMuted">{category.icon ?? "CircleHelp"}</span>
                  </span>
                </td>
                <td data-col="order" className="admNum">{category.sort_order ?? "—"}</td>
                <td data-col="created"><DateCell value={category.created_at} /></td>
                <td data-col="actions" data-align="end">
                  <div className="admRowActions">
                    <EditLink href={`/admin/categories/${category.id}/edit`} />
                    <DeleteCategoryButton deleteAction={adminDeleteCategoryAction.bind(null, category.id)} categoryName={category.name} />
                  </div>
                </td>
              </tr>
            ))}
            {categories.length === 0 ? <EmptyRow colSpan={columns.length}>Brak kategorii dla wybranych filtrów.</EmptyRow> : null}
          </tbody>
        </table>
      </AdminTable>
    </main>
  );
}

function parseCategoryFilters(params: SearchParams): AdminCategoryFilters {
  return {
    q: readParam(params.q),
    icon: readParam(params.icon),
    sort: readParam(params.sort) ?? "sort_order",
    dir: readParam(params.dir) ?? "asc"
  };
}

function readParam(value: string | string[] | undefined) {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}
