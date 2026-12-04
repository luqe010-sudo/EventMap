"use client";

import { useState } from "react";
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

/** Hashtag checkboxes grouped like lib/event-tags.ts. The server checks the limit again. */
export default function EventTagPicker({ groups, selectedIds, max, error }: EventTagPickerProps) {
  const [selected, setSelected] = useState<string[]>(selectedIds ?? []);
  const available = Boolean(groups?.length) && selectedIds !== null;
  const atLimit = max !== null && selected.length >= max;

  function toggle(id: string, checked: boolean) {
    setSelected((current) => checked ? [...current.filter((value) => value !== id), id] : current.filter((value) => value !== id));
  }

  return (
    <fieldset className="managementSubsection eventTagPicker" aria-describedby={error ? `event-error-${EVENT_TAG_FIELD}` : "event-tag-hint"}>
      <legend><h2>Hasztagi</h2></legend>
      {available ? (
        <>
          <input type="hidden" name={EVENT_TAG_MARKER} value="1" />
          <p id="event-tag-hint" className="formHint" aria-live="polite">
            {max !== null
              ? `Wybierz do ${max} tagów: dla kogo, gdzie, gatunek. Wybrano ${selected.length} z ${max}.`
              : `Bez limitu. Wybrano ${selected.length}.`}
          </p>
          {groups!.map((group) => (
            <div key={group.key} className="eventTagGroup">
              <h3>{group.label}</h3>
              <div className="eventTagOptions">
                {group.tags.map((tag) => {
                  const checked = selected.includes(tag.id);
                  return (
                    <label key={tag.id} className="checkboxLabel eventTagOption">
                      <input
                        type="checkbox"
                        name={EVENT_TAG_FIELD}
                        value={tag.id}
                        checked={checked}
                        disabled={!checked && atLimit}
                        onChange={(event) => toggle(tag.id, event.currentTarget.checked)}
                      />
                      {tag.name}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </>
      ) : (
        <p id="event-tag-hint" className="formHint">
          Lista tagów jest chwilowo niedostępna. Zapis formularza nie zmieni tagów wydarzenia.
        </p>
      )}
      {error ? <span id={`event-error-${EVENT_TAG_FIELD}`} className="formError">{error}</span> : null}
    </fieldset>
  );
}
