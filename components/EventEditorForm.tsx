"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CalendarDays, Check, ChevronLeft, ChevronRight, ImageIcon, MapPin, Send, Sparkles, Tag } from "lucide-react";
import type { EditableEvent, EventEditorOptions } from "@/lib/event-editor";
import { eventStatuses, formatEventStatus, toDateTimeLocal } from "@/lib/event-editor";
import { eventTextLimits, type EventEditorState } from "@/lib/event-editor-validation";
import LocationSection from "@/components/LocationSection";
import EventTagPicker from "@/components/EventTagPicker";
import EventImageField from "@/components/EventImageField";
import EventSlotImage from "@/components/EventSlotImage";
import { EVENT_TAG_FIELD, MAX_ORGANIZER_EVENT_TAGS } from "@/lib/tag-editor";
import { getDateKeyInAppTimeZone } from "@/lib/date-format";
import { pickSlotImage, type EventImageSet } from "@/lib/event-image";

type EventEditorFormProps = {
  action: (state: EventEditorState, formData: FormData) => Promise<EventEditorState>;
  event?: EditableEvent | null;
  options: EventEditorOptions;
  mode: "admin" | "organizer";
  submitLabel: string;
  /** Saved tag ids of the edited event; null when they could not be read (tags are then kept). */
  tagIds?: string[] | null;
};

type StepKey = "basics" | "time" | "place" | "details" | "image" | "publish";
type Step = { key: StepKey; label: string; hint: string };

/** Values the live preview and the checklist read from the form. */
type Snapshot = {
  title: string; category: string; start: string; allDay: boolean; city: string; place: string;
  description: string; priceType: string; priceMin: string; tags: number;
};

const STEP_ICONS: Record<StepKey, ReactNode> = {
  basics: <Sparkles size={16} aria-hidden="true" />,
  time: <CalendarDays size={16} aria-hidden="true" />,
  place: <MapPin size={16} aria-hidden="true" />,
  details: <Tag size={16} aria-hidden="true" />,
  image: <ImageIcon size={16} aria-hidden="true" />,
  publish: <Send size={16} aria-hidden="true" />
};

const PRICE_TYPES = [
  { value: "free", label: "Bezpłatne" },
  { value: "paid", label: "Płatne" },
  { value: "donation", label: "Dobrowolna opłata" },
  { value: "", label: "Nie wiem" }
];

/**
 * Event editor of the admin and organizer panels as a step-by-step creator. All steps stay in
 * one form (hidden steps keep their fields), so the save, the server checks and the error
 * handling are the same as for a single page. Steps can be opened in any order; "Dalej" checks
 * the required fields of the current step first.
 */
export default function EventEditorForm({
  action,
  event,
  options,
  mode,
  submitLabel,
  tagIds = []
}: EventEditorFormProps) {
  const source = event?.sources?.[0];
  const selectedOrganizerId = event?.organizer_id ?? (mode === "organizer" ? options.organizers[0]?.id ?? "" : "");
  const showAssignedOrganizer = mode === "organizer" && selectedOrganizerId &&
    !options.organizers.some(organizer => organizer.id === selectedOrganizerId);
  const [state, formAction, pending] = useActionState<EventEditorState, FormData>(action, { fieldErrors: {}, error: null });
  const [checkedMissingWrite, setCheckedMissingWrite] = useState(false);
  const blocked = pending || Boolean(state.saveIssue && (state.saveIssue.kind === "partial" || !checkedMissingWrite));

  const steps: Step[] = [
    { key: "basics", label: "Podstawy", hint: "Tytuł, kategoria, opis" },
    { key: "time", label: "Termin", hint: "Kiedy się zaczyna" },
    { key: "place", label: "Miejsce", hint: "Adres i mapa" },
    { key: "details", label: "Szczegóły", hint: "Cena, hasztagi, link" },
    { key: "image", label: "Grafika", hint: "Poziomo i pionowo" },
    ...(mode === "admin" ? [{ key: "publish" as const, label: "Publikacja", hint: "Status i promowanie" }] : [])
  ];
  const [stepIndex, setStepIndex] = useState(0);
  const [visited, setVisited] = useState<number[]>(event ? steps.map((_, index) => index) : [0]);
  /** Steps whose fields passed the browser checks when last left (a check mark in the step list). */
  const [validSteps, setValidSteps] = useState<StepKey[]>(event ? steps.map(item => item.key) : []);
  const [snapshot, setSnapshot] = useState<Snapshot>(() => ({
    title: event?.title ?? "", category: options.categories.find(category => category.id === event?.category_id)?.name ?? "",
    start: toDateTimeLocal(event?.start_at), allDay: Boolean(event?.is_all_day),
    city: event?.location?.city?.name ?? "", place: event?.location?.name ?? "",
    description: event?.short_description || event?.description || "", priceType: event?.price_type ?? "",
    priceMin: event?.price_min != null ? String(event.price_min) : "", tags: tagIds?.length ?? 0
  }));
  const [priceType, setPriceType] = useState<string>(event?.price_type ?? "");
  const [images, setImages] = useState<EventImageSet | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const step = steps[Math.min(stepIndex, steps.length - 1)] ?? steps[0];
  const isLast = stepIndex >= steps.length - 1;

  const attrs = (name: string) => ({
    "aria-invalid": Boolean(state.fieldErrors[name]),
    "aria-describedby": state.fieldErrors[name] ? `event-error-${name}` : undefined
  });
  const error = (name: string) => state.fieldErrors[name]
    ? <span id={`event-error-${name}`} className="formError">{state.fieldErrors[name]}</span> : null;

  function goTo(index: number) {
    const next = Math.max(0, Math.min(steps.length - 1, index));
    const sections = form.current?.querySelectorAll<HTMLElement>("[data-step]") ?? [];
    setValidSteps([...sections].filter(section => !firstInvalid(section)).map(section => section.dataset.step as StepKey));
    setStepIndex(next);
    setVisited((current) => current.includes(next) ? current : [...current, next]);
    readSnapshot();
    // The location map measures its container on resize; a step that was hidden had no size.
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
      form.current?.querySelector<HTMLElement>(".eventWizardMain")?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  }

  /** First invalid field of the step (or the whole form), shown with the browser's message. */
  function firstInvalid(scope: ParentNode | null): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null {
    if (!scope) return null;
    const fields = scope.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea");
    return [...fields].find(field => !field.disabled && field.type !== "hidden" && !field.checkValidity()) ?? null;
  }

  function revealField(field: Element) {
    const section = field.closest<HTMLElement>("[data-step]");
    const index = steps.findIndex(item => item.key === section?.dataset.step);
    if (index >= 0 && index !== stepIndex) goTo(index);
    setTimeout(() => {
      if (field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) field.reportValidity();
      (field as HTMLElement).focus?.();
    }, 60);
  }

  function next() {
    const invalid = firstInvalid(form.current?.querySelector(`[data-step="${step.key}"]`) ?? null);
    if (invalid) { invalid.reportValidity(); return; }
    goTo(stepIndex + 1);
  }

  // After a server answer, open the step of the first field it marked.
  useEffect(() => {
    const keys = Object.keys(state.fieldErrors);
    if (!keys.length || !form.current) return;
    const field = form.current.querySelector('[aria-invalid="true"]');
    const section = field?.closest<HTMLElement>("[data-step]");
    const index = steps.findIndex(item => item.key === section?.dataset.step);
    if (index >= 0) setStepIndex(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  function readSnapshot() {
    if (!form.current) return;
    const data = new FormData(form.current);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const categoryId = text("category_id");
    setSnapshot({
      title: text("title"), category: options.categories.find(category => category.id === categoryId)?.name ?? "",
      start: text("start_at"), allDay: data.get("is_all_day") !== null, city: text("location_city"), place: text("location_name"),
      description: text("short_description") || text("description"), priceType: text("price_type"), priceMin: text("price_min"),
      tags: data.getAll(EVENT_TAG_FIELD).length
    });
  }

  function submit(submitEvent: FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    if (blocked) return;
    const invalid = firstInvalid(submitEvent.currentTarget);
    if (invalid) { revealField(invalid); return; }
    const submitter = (submitEvent.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(submitEvent.currentTarget, submitter);
    // This acknowledgement enables a deliberate retry only. It grants no
    // server-side access; every new request runs the original role/owner guards.
    setCheckedMissingWrite(false);
    // Dispatch explicitly so a validation response does not reset uncontrolled
    // fields, the selected image file, or the location picker's state.
    startTransition(() => formAction(formData));
  }

  const checklist = [
    { label: "Tytuł", done: Boolean(snapshot.title), step: 0 },
    { label: "Kategoria", done: Boolean(snapshot.category), step: 0 },
    { label: "Opis", done: Boolean(snapshot.description), step: 0 },
    { label: "Termin", done: Boolean(snapshot.start), step: 1 },
    { label: "Miejsce", done: Boolean(snapshot.city), step: 2 },
    { label: "Hasztagi", done: snapshot.tags > 0, step: 3 },
    { label: "Grafika", done: Boolean(images && (images.landscape || images.portrait || images.unknown)) || Boolean(!images && event?.main_image_url), step: 4 }
  ];
  const completed = checklist.filter(item => item.done).length;
  const submitButtons = (
    <>
      <button type="submit" className="primaryButton eventWizardSubmit" disabled={blocked}>{pending ? "Zapisywanie…" : submitLabel}</button>
      {mode === "organizer" && event?.status === "rejected" && !event.is_cancelled ? (
        <button type="submit" name="intent" value="resubmit" className="secondaryButton" disabled={blocked}>Wyślij ponownie do sprawdzenia</button>
      ) : null}
    </>
  );

  return (
    <form ref={form} action={formAction} onSubmit={submit} noValidate aria-busy={pending} className="managementForm eventWizard"
      onInput={readSnapshot} onChange={readSnapshot}>
      {state.error ? <div className="formError" role="alert">{state.error}</div> : null}
      {state.saveIssue ? (
        <div>
          <div className="managementActions">
            <a className="primaryButton" href={state.saveIssue.editHref} target="_blank" rel="noopener noreferrer">
              {state.saveIssue.kind === "partial" ? "Otwórz zapisane wydarzenie" : "Sprawdź zapis wydarzenia"} (nowa karta)
            </a>
            <a className="secondaryButton" href={state.saveIssue.listHref} target="_blank" rel="noopener noreferrer">Lista wydarzeń (nowa karta)</a>
          </div>
          {state.saveIssue.kind === "unconfirmed" ? (
            <label className="checkboxLabel">
              <input type="checkbox" checked={checkedMissingWrite} onChange={event => setCheckedMissingWrite(event.currentTarget.checked)} disabled={pending} />
              Sprawdziłem listę i szczegóły: zapis nie został wykonany. Chcę ponowić próbę.
            </label>
          ) : <p className="formHint">Możesz skopiować zachowane dane do edytora zapisanego wydarzenia. Ten formularz nie zapisze ich ponownie.</p>}
        </div>
      ) : null}

      <nav className="eventWizardSteps" aria-label="Kroki formularza">
        <div className="eventWizardProgress" aria-hidden="true"><span style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }} /></div>
        <ol>
          {steps.map((item, index) => {
            const hasError = Object.keys(state.fieldErrors).some(name => stepOfField(name, mode) === item.key);
            const status = index === stepIndex ? "current" : hasError ? "error"
              : visited.includes(index) && validSteps.includes(item.key) ? "visited" : "todo";
            return (
              <li key={item.key}>
                <button type="button" className={`eventWizardStep is-${status}`} aria-current={index === stepIndex ? "step" : undefined} onClick={() => goTo(index)}>
                  <span className="eventWizardStepDot">{status === "visited" ? <Check size={14} aria-hidden="true" /> : index + 1}</span>
                  <span className="eventWizardStepText"><strong>{item.label}</strong><small>{item.hint}</small></span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="eventWizardStepMobile" aria-hidden="true">Krok {stepIndex + 1} z {steps.length}: <strong>{step.label}</strong></p>
      </nav>

      <fieldset disabled={pending} className="eventWizardFieldset">
        <div className="eventWizardLayout">
          <div className="eventWizardMain">
            <section data-step="basics" hidden={step.key !== "basics"} className="eventWizardPanel">
              <PanelHead step={steps[0]} />
              <label>
                Tytuł wydarzenia
                <input name="title" required maxLength={eventTextLimits.title} {...attrs("title")} defaultValue={event?.title ?? ""}
                  className="eventWizardTitleInput" placeholder="np. Jarmark Bożonarodzeniowy na Rynku" />
                {error("title")}
              </label>
              <div className="formGrid formGrid--2">
                <label>
                  Kategoria
                  <select name="category_id" {...attrs("category_id")} defaultValue={event?.category_id ?? ""} required>
                    <option value="">Wybierz kategorię</option>
                    {options.categories.map((category) => (
                      <option key={category.id} value={category.id}>{category.name}</option>
                    ))}
                  </select>
                  <span className="formHint">Forma wydarzenia. Dla kogo i jaki temat ustawisz hasztagami.</span>
                  {error("category_id")}
                </label>
                {mode === "admin" ? (
                  <label>
                    Organizator
                    <select name="organizer_id" {...attrs("organizer_id")} defaultValue={selectedOrganizerId} required>
                      <option value="">Wybierz organizatora</option>
                      {options.organizers.map((organizer) => (
                        <option key={organizer.id} value={organizer.id}>{organizer.name}</option>
                      ))}
                    </select>
                    {error("organizer_id")}
                  </label>
                ) : (
                  <label>
                    Organizator
                    <select name="organizer_id" {...attrs("organizer_id")} defaultValue={selectedOrganizerId} disabled required>
                      <option value="">Wybierz organizatora</option>
                      {showAssignedOrganizer ? (
                        <option value={selectedOrganizerId}>{event?.organizer?.name ?? "Organizator przypisany do wydarzenia"}</option>
                      ) : null}
                      {options.organizers.map((organizer) => (
                        <option key={organizer.id} value={organizer.id}>{organizer.name}</option>
                      ))}
                    </select>
                    <input type="hidden" name="organizer_id" value={selectedOrganizerId} />
                    {error("organizer_id")}
                  </label>
                )}
              </div>
              <CountedField label="Krótki opis" hint="Jedno, dwa zdania na kartę wydarzenia." limit={160} maxLength={eventTextLimits.short_description}
                initialLength={event?.short_description?.length ?? 0}>
                {(onInput) => (
                  <input name="short_description" maxLength={eventTextLimits.short_description} {...attrs("short_description")}
                    defaultValue={event?.short_description ?? ""} onInput={onInput} placeholder="Co, dla kogo i dlaczego warto przyjść" />
                )}
              </CountedField>
              {error("short_description")}
              <label>
                Pełny opis
                <textarea name="description" maxLength={eventTextLimits.description} {...attrs("description")} rows={7} defaultValue={event?.description ?? ""}
                  placeholder="Program, wykonawcy, bilety, dojazd, udogodnienia…" />
                {error("description")}
              </label>
              <details className="eventWizardAdvanced">
                <summary>Adres strony (slug)</summary>
                <label>
                  Slug
                  <input name="slug" maxLength={eventTextLimits.slug} {...attrs("slug")} defaultValue={event?.slug ?? ""} placeholder="generowany z tytułu" />
                  <span className="formHint">Zostaw puste, a utworzymy go z tytułu.</span>
                  {error("slug")}
                </label>
              </details>
            </section>

            <section data-step="time" hidden={step.key !== "time"} className="eventWizardPanel">
              <PanelHead step={steps[1]} />
              <div className="formGrid formGrid--2">
                <label>
                  Początek
                  <input name="start_at" type="datetime-local" required {...attrs("start_at")} defaultValue={toDateTimeLocal(event?.start_at)} />
                  {error("start_at")}
                </label>
                <label>
                  <span>Koniec <span className="formOptional">opcjonalnie</span></span>
                  <input name="end_at" type="datetime-local" {...attrs("end_at")} defaultValue={toDateTimeLocal(event?.end_at)} />
                  {error("end_at")}
                </label>
              </div>
              <label className="eventWizardSwitch">
                <input name="is_all_day" type="checkbox" role="switch" defaultChecked={Boolean(event?.is_all_day)} />
                <span className="eventWizardSwitchTrack" aria-hidden="true" />
                <span><strong>Wydarzenie całodniowe</strong><small>Godziny nie będą pokazywane, np. jarmark lub festyn.</small></span>
              </label>
              <p className="formHint">Godziny w czasie polskim. Wydarzenie kilkudniowe: podaj początek pierwszego i koniec ostatniego dnia.</p>
            </section>

            <section data-step="place" hidden={step.key !== "place"} className="eventWizardPanel eventWizardPanel--place">
              <PanelHead step={steps[2]} />
              <LocationSection
                defaultLocation={event?.location}
                savedLocations={options.locations}
                fieldErrors={state.fieldErrors}
              />
            </section>

            <section data-step="details" hidden={step.key !== "details"} className="eventWizardPanel">
              <PanelHead step={steps[3]} />
              <div className="eventWizardGroup" role="radiogroup" aria-labelledby="event-price-label" aria-describedby={state.fieldErrors.price_type ? "event-error-price_type" : undefined}>
                <span id="event-price-label" className="managementFormLabel">Wstęp</span>
                <div className="eventWizardSegmented">
                  {PRICE_TYPES.map((type) => (
                    <label key={type.value || "unknown"} className={priceType === type.value ? "is-active" : undefined}>
                      <input type="radio" name="price_type" value={type.value} checked={priceType === type.value} onChange={() => setPriceType(type.value)} />
                      {type.label}
                    </label>
                  ))}
                </div>
                {error("price_type")}
              </div>
              <div className="formGrid formGrid--3 eventWizardPrices" hidden={priceType === "free" || priceType === ""}>
                <label>
                  {priceType === "donation" ? "Sugerowana kwota od" : "Cena od"}
                  <input name="price_min" type="number" min="0" step="0.01" inputMode="decimal" {...attrs("price_min")} defaultValue={event?.price_min ?? ""} disabled={priceType === "free"} />
                  {error("price_min")}
                </label>
                <label>
                  <span>Cena do <span className="formOptional">opcjonalnie</span></span>
                  <input name="price_max" type="number" min="0" step="0.01" inputMode="decimal" {...attrs("price_max")} defaultValue={event?.price_max ?? ""} disabled={priceType === "free"} />
                  {error("price_max")}
                </label>
                <label>
                  Waluta
                  <input name="currency" maxLength={3} {...attrs("currency")} defaultValue={event?.currency ?? "PLN"} />
                  {error("currency")}
                </label>
              </div>

              <EventTagPicker
                groups={options.tagGroups}
                selectedIds={tagIds}
                max={mode === "organizer" ? MAX_ORGANIZER_EVENT_TAGS : null}
                error={state.fieldErrors[EVENT_TAG_FIELD]}
              />

              <div className="formGrid formGrid--2">
                <label>
                  Link do wydarzenia lub biletów
                  <input name="source_url" type="url" maxLength={eventTextLimits.source_url} {...attrs("source_url")} defaultValue={source?.source_url ?? ""} placeholder="https://" />
                  {error("source_url")}
                </label>
                <label>
                  <span>Nazwa strony <span className="formOptional">opcjonalnie</span></span>
                  <input name="source_name" maxLength={eventTextLimits.source_name} {...attrs("source_name")} defaultValue={source?.source_name ?? ""} placeholder="np. Strona organizatora" />
                  {error("source_name")}
                </label>
              </div>
            </section>

            <section data-step="image" hidden={step.key !== "image"} className="eventWizardPanel">
              <PanelHead step={steps[4]} />
              <EventImageField initialValue={event?.main_image_url} fieldErrors={state.fieldErrors} onChange={setImages} />
            </section>

            {mode === "admin" ? (
              <section data-step="publish" hidden={step.key !== "publish"} className="eventWizardPanel">
                <PanelHead step={steps[5]} />
                <div className="formGrid formGrid--2">
                  <label>
                    Status
                    <select name="status" {...attrs("status")} defaultValue={event?.status ?? "draft"}>
                      {eventStatuses.map((status) => (
                        <option key={status} value={status}>{formatEventStatus(status)}</option>
                      ))}
                    </select>
                    {error("status")}
                  </label>
                  <label>
                    Promowane do
                    <input
                      name="featured_until"
                      type="date"
                      defaultValue={event?.is_featured && event.featured_until ? getDateKeyInAppTimeZone(event.featured_until) : ""}
                    />
                    <span className="formHint">Puste = do dnia zakończenia wydarzenia, maks. 30 dni. Po tej dacie polecenie znika automatycznie.</span>
                  </label>
                </div>
                <label className="eventWizardSwitch">
                  <input name="is_featured" type="checkbox" role="switch" defaultChecked={Boolean(event?.is_featured)} />
                  <span className="eventWizardSwitchTrack" aria-hidden="true" />
                  <span><strong>Promowane</strong><small>Płatne polecanie 39 zł.</small></span>
                </label>
                <label>
                  Uwaga dla organizatora
                  <textarea
                    name="review_note"
                    maxLength={eventTextLimits.review_note}
                    {...attrs("review_note")}
                    rows={3}
                    defaultValue={event?.review_note ?? ""}
                    placeholder="Widoczna przy odrzuceniu lub wymaganych poprawkach"
                  />
                  {error("review_note")}
                </label>
              </section>
            ) : null}

            <div className="eventWizardNav">
              <button type="button" className="secondaryButton" onClick={() => goTo(stepIndex - 1)} disabled={stepIndex === 0}>
                <ChevronLeft size={16} aria-hidden="true" /> Wstecz
              </button>
              {isLast ? (
                <div className="managementActions">{submitButtons}</div>
              ) : (
                <button type="button" className="primaryButton" onClick={next}>
                  Dalej: {steps[stepIndex + 1]?.label} <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
            {error("intent")}
            {mode === "organizer" && event?.status === "rejected" ? <p className="formHint">Zapis zmian zachowuje odrzucenie. Po poprawieniu wydarzenia wyślij je ponownie do sprawdzenia.</p> : null}
            {mode === "organizer" && isLast ? <p className="formHint">Przed publikacją sprawdzimy wydarzenie. Edycja opublikowanego wydarzenia wraca do sprawdzenia.</p> : null}
          </div>

          <aside className="eventWizardAside" aria-label="Podgląd wydarzenia">
            <p className="eventWizardAsideLabel">Podgląd karty</p>
            <PreviewCard snapshot={snapshot} images={images} fallbackImage={event?.main_image_url ?? null} />
            <div className="eventWizardChecklist">
              <div className="eventWizardChecklistHead">
                <strong>Gotowość</strong><span>{completed}/{checklist.length}</span>
              </div>
              <div className="eventWizardMeter" aria-hidden="true"><span style={{ width: `${(completed / checklist.length) * 100}%` }} /></div>
              <ul>
                {checklist.map((item) => (
                  <li key={item.label} className={item.done ? "is-done" : undefined}>
                    <button type="button" onClick={() => goTo(item.step)}>
                      <span className="eventWizardCheck" aria-hidden="true">{item.done ? <Check size={12} /> : null}</span>
                      {item.label}
                      <span className="srOnly">{item.done ? " (uzupełnione)" : " (do uzupełnienia)"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            {!isLast ? <div className="eventWizardAsideActions">{submitButtons}</div> : null}
          </aside>
        </div>
      </fieldset>
    </form>
  );
}

function PanelHead({ step }: { step: Step }) {
  return (
    <header className="eventWizardPanelHead">
      <span className="eventWizardPanelIcon">{STEP_ICONS[step.key]}</span>
      <div><h2>{step.label}</h2><p>{step.hint}</p></div>
    </header>
  );
}

function CountedField({ label, hint, limit, maxLength, initialLength, children }: {
  label: string; hint: string; limit: number; maxLength: number; initialLength: number;
  children: (onInput: (event: FormEvent<HTMLInputElement>) => void) => ReactNode;
}) {
  const [length, setLength] = useState<number>(initialLength);
  return (
    <label>
      <span className="eventWizardLabelRow">{label}<span className={`eventWizardCounter${length > limit ? " is-over" : ""}`}>{length}/{limit}</span></span>
      {children((event) => setLength(event.currentTarget.value.length))}
      <span className="formHint">{hint}{maxLength > limit ? ` Dłuższy tekst zostanie zapisany, ale karta go skróci.` : ""}</span>
    </label>
  );
}

function formatPreviewDate(value: string, allDay: boolean) {
  if (!value) return "Data do uzupełnienia";
  const [date, time] = value.split("T");
  const [year, month, day] = date.split("-").map(Number);
  const label = new Date(Date.UTC(year, month - 1, day, 12)).toLocaleDateString("pl-PL", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
  return allDay || !time ? `${label} · cały dzień` : `${label} · ${time.slice(0, 5)}`;
}

function PreviewCard({ snapshot, images, fallbackImage }: { snapshot: Snapshot; images: EventImageSet | null; fallbackImage: string | null }) {
  const picked = images ? pickSlotImage(images, "card") : null;
  const price = snapshot.priceType === "free" ? "Bezpłatne"
    : snapshot.priceType === "donation" ? "Dobrowolna opłata"
      : snapshot.priceType === "paid" ? (snapshot.priceMin ? `od ${snapshot.priceMin} zł` : "Płatne") : null;
  return (
    <article className="eventWizardPreview">
      <div className="eventWizardPreviewImage">
        {picked ? (
          <EventSlotImage src={picked.variant.src} fit={picked.fit} focus={picked.variant.focus} width={320} draggable={false} />
        ) : !images && fallbackImage ? (
          <EventSlotImage src={fallbackImage.split("#")[0]} fit="contain" focus={{ x: 50, y: 50 }} width={320} draggable={false} />
        ) : (
          <span className="eventWizardPreviewPlaceholder"><ImageIcon size={28} strokeWidth={1.4} aria-hidden="true" />Bez grafiki pokażemy oprawę kategorii</span>
        )}
        {snapshot.category ? <span className="eventWizardPreviewBadge">{snapshot.category}</span> : null}
      </div>
      <div className="eventWizardPreviewBody">
        <h3>{snapshot.title || "Tytuł wydarzenia"}</h3>
        <p><CalendarDays size={13} aria-hidden="true" /> {formatPreviewDate(snapshot.start, snapshot.allDay)}</p>
        <p><MapPin size={13} aria-hidden="true" /> {[snapshot.place, snapshot.city].filter(Boolean).join(", ") || "Miejsce do uzupełnienia"}</p>
        {snapshot.description ? <p className="eventWizardPreviewText">{snapshot.description}</p> : null}
        {price ? <span className="eventWizardPreviewPrice">{price}</span> : null}
      </div>
    </article>
  );
}

/** Step that holds a field, for the error mark in the step list. */
function stepOfField(name: string, mode: "admin" | "organizer"): StepKey {
  if (["title", "slug", "category_id", "organizer_id", "short_description", "description"].includes(name)) return "basics";
  if (["start_at", "end_at"].includes(name)) return "time";
  if (name.startsWith("location_")) return "place";
  if (name.startsWith("image_") || name.startsWith("main_image")) return "image";
  if (mode === "admin" && ["status", "review_note", "featured_until"].includes(name)) return "publish";
  return "details";
}
