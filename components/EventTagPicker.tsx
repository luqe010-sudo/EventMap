"use client";

import { useId, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { EVENT_TAG_FIELD, EVENT_TAG_MARKER, type EventTagGroup } from "@/lib/tag-editor";

type EventTagPickerProps = {
  /** Null: the tag list could not be read; the form then keeps the saved tags. */
  groups: EventTagGroup[] | null | undefined;
  /** Null: the event's saved tags could not be read; the form then keeps them. */
  selectedIds: string[] | null;
  /** Organizer limit; null for the admin. */
  max: number | null;
  error?: string;
};

function normalize(value: string) {
  return value.toLocaleLowerCase("pl-PL").replaceAll("ł", "l").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/^#/, "");
}

/**
 * Compact hashtag picker: chosen tags as removable chips, one group of suggestions at a time
 * (tabs) and a search across all groups. Grouped like lib/event-tags.ts; the server checks the
 * limit again. Each chosen tag posts one tag_ids value, as the earlier checkboxes did.
 */
export default function EventTagPicker({ groups, selectedIds, max, error }: EventTagPickerProps) {
  const [selected, setSelected] = useState<string[]>(selectedIds ?? []);
  const [activeGroup, setActiveGroup] = useState<string>(groups?.[0]?.key ?? "");
  const [query, setQuery] = useState("");
  const id = useId();
  const available = Boolean(groups?.length) && selectedIds !== null;
  const atLimit = max !== null && selected.length >= max;
  const allTags = useMemo(() => (groups ?? []).flatMap((group) => group.tags.map((tag) => ({ ...tag, group: group.key }))), [groups]);
  const byId = useMemo(() => new Map(allTags.map((tag) => [tag.id, tag])), [allTags]);
  const search = normalize(query.trim());
  const visible = search
    ? allTags.filter((tag) => normalize(tag.name).includes(search) || tag.slug.includes(search))
    : allTags.filter((tag) => tag.group === activeGroup);
  const countIn = (key: string) => selected.filter((tagId) => byId.get(tagId)?.group === key).length;

  function toggle(tagId: string) {
    setSelected((current) => current.includes(tagId)
      ? current.filter((value) => value !== tagId)
      : max !== null && current.length >= max ? current : [...current, tagId]);
  }

  const hintId = `${id}-hint`;
  return (
    <fieldset className="eventTagPicker" aria-describedby={error ? `event-error-${EVENT_TAG_FIELD}` : hintId}>
      <legend className="eventTagPickerLegend">
        <span>Hasztagi</span>
        {available ? (
          <span className={`eventTagCounter${atLimit ? " is-full" : ""}`} aria-hidden="true">
            {max !== null ? `${selected.length}/${max}` : selected.length}
          </span>
        ) : null}
      </legend>
      {available ? (
        <>
          <input type="hidden" name={EVENT_TAG_MARKER} value="1" />
          <p id={hintId} className="formHint" aria-live="polite">
            {max !== null
              ? `Dla kogo, gdzie, jaki gatunek. Wybrano ${selected.length} z ${max}.`
              : `Dla kogo, gdzie, jaki gatunek. Bez limitu, wybrano ${selected.length}.`}
          </p>
          <div className="eventTagSelected">
            {selected.map((tagId) => {
              const tag = byId.get(tagId);
              return (
                <span key={tagId} className="eventTagChip is-selected">
                  <input type="hidden" name={EVENT_TAG_FIELD} value={tagId} />
                  #{tag?.name ?? "tag"}
                  <button type="button" onClick={() => toggle(tagId)} aria-label={`Usuń hasztag ${tag?.name ?? ""}`}>
                    <X size={13} aria-hidden="true" />
                  </button>
                </span>
              );
            })}
            <label className="eventTagSearch">
              <Search size={15} aria-hidden="true" />
              <span className="srOnly">Szukaj hasztagu</span>
              <input type="search" value={query} placeholder={selected.length ? "Dodaj kolejny…" : "Szukaj hasztagu…"}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    const first = visible.find((tag) => !selected.includes(tag.id));
                    if (first && !atLimit) { toggle(first.id); setQuery(""); }
                  }
                  if (event.key === "Backspace" && !query && selected.length) toggle(selected[selected.length - 1]);
                }} />
            </label>
          </div>
          {search ? null : (
            <div className="eventTagTabs" role="tablist" aria-label="Grupy hasztagów">
              {groups!.map((group) => {
                const count = countIn(group.key);
                return (
                  <button key={group.key} type="button" role="tab" aria-selected={group.key === activeGroup}
                    className={`eventTagTab${group.key === activeGroup ? " is-active" : ""}`} onClick={() => setActiveGroup(group.key)}>
                    {group.label}{count ? <span className="eventTagTabCount">{count}</span> : null}
                  </button>
                );
              })}
            </div>
          )}
          <div className="eventTagOptions" role={search ? undefined : "tabpanel"}>
            {visible.length ? visible.map((tag) => {
              const checked = selected.includes(tag.id);
              return (
                <button key={tag.id} type="button" className={`eventTagChip${checked ? " is-selected" : ""}`} aria-pressed={checked}
                  disabled={!checked && atLimit} onClick={() => toggle(tag.id)}>
                  #{tag.name}
                </button>
              );
            }) : <span className="formHint">Brak hasztagu „{query.trim()}”. Nowe tagi dodaje administrator.</span>}
          </div>
        </>
      ) : (
        <p id={hintId} className="formHint">
          Lista tagów jest chwilowo niedostępna. Zapis formularza nie zmieni tagów wydarzenia.
        </p>
      )}
      {error ? <span id={`event-error-${EVENT_TAG_FIELD}`} className="formError">{error}</span> : null}
    </fieldset>
  );
}
