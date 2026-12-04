import Link from "next/link";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { DateCell, EmptyRow } from "@/components/admin/AdminCells";
import { requireAdmin } from "@/lib/auth";
import { adminCreateTagAction, adminRenameTagAction, listAdminTags } from "@/lib/admin-tags";
import { TAG_DEFINITIONS, TAG_GROUP_LABELS, formatHashtag, tagPath } from "@/lib/event-tags";
import { TAG_FORM_MESSAGES, TAG_NAME_MAX_LENGTH, TAG_SLUG_MAX_LENGTH } from "@/lib/tag-editor";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

const STATUS_MESSAGES: Record<string, string> = {
  created: "Tag został dodany.",
  renamed: "Nazwa tagu została zmieniona."
};

const GROUP_BY_SLUG = new Map(TAG_DEFINITIONS.map((definition) => [definition.slug, TAG_GROUP_LABELS[definition.group]]));

export default async function AdminTagsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin("/admin/tags");
  const params = await searchParams;
  const tags = await listAdminTags();
  const status = STATUS_MESSAGES[readParam(params.status) ?? ""];
  const error = TAG_FORM_MESSAGES[readParam(params.error) ?? ""];

  return (
    <main className="appShell managementShell admListPage">
      <AdminPageHeader
        title="Tagi"
        description="Hasztagi wydarzeń (#DlaDzieci). Organizator wybiera do 5 tagów z tej listy, admin bez limitu. Slug jest w adresie /tag/<slug> i po dodaniu się nie zmienia."
      />

      {status ? <p className="formSuccess" role="status">{status}</p> : null}
      {error ? <p className="formError" role="alert">{error}</p> : null}

      <section className="admTagAdd" aria-labelledby="admin-tag-add">
        <h2 id="admin-tag-add">Dodaj tag</h2>
        <form action={adminCreateTagAction} className="admTagForm">
          <label>
            Nazwa
            <input name="name" required maxLength={TAG_NAME_MAX_LENGTH} placeholder="np. Dla studentów" />
          </label>
          <label>
            Slug (opcjonalnie)
            <input name="slug" maxLength={TAG_SLUG_MAX_LENGTH} placeholder="generowany z nazwy" />
          </label>
          <button type="submit" className="admSolidButton">Dodaj tag</button>
        </form>
      </section>

      <div className="admTablePanel">
        <div className="admTableScroll">
          <table className="admTable">
            <thead>
              <tr>
                <th scope="col">Nazwa</th>
                <th scope="col">Hasztag</th>
                <th scope="col">Slug</th>
                <th scope="col">Grupa</th>
                <th scope="col">Dodano</th>
              </tr>
            </thead>
            <tbody>
              {tags.map((tag) => (
                <tr key={tag.id}>
                  <td>
                    <form action={adminRenameTagAction.bind(null, tag.id)} className="admTagRename">
                      <input name="name" required maxLength={TAG_NAME_MAX_LENGTH} defaultValue={tag.name} aria-label={`Nazwa tagu ${tag.slug}`} />
                      <button type="submit" className="admRowButton">Zmień nazwę</button>
                    </form>
                  </td>
                  <td>{formatHashtag(tag.name)}</td>
                  <td><Link href={tagPath(tag.slug)} className="admCode">{tag.slug}</Link></td>
                  <td className="admMuted">{GROUP_BY_SLUG.get(tag.slug) ?? "Inne"}</td>
                  <td><DateCell value={tag.created_at} /></td>
                </tr>
              ))}
              {tags.length === 0 ? <EmptyRow colSpan={5}>Brak tagów.</EmptyRow> : null}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}

function readParam(value: string | string[] | undefined) {
  const item = Array.isArray(value) ? value[0] : value;
  return item?.trim() || undefined;
}
