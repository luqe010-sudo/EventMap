"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type ReactNode
} from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarRange, Columns3, Search, X } from "lucide-react";

type Values = Record<string, string | undefined>;
type Updates = Record<string, string | null | undefined>;

type TableContextValue = {
  formId: string;
  values: Values;
  sort: string;
  dir: "asc" | "desc";
  apply: (updates: Updates) => void;
};

const TableContext = createContext<TableContextValue | null>(null);

function useTable() {
  const context = useContext(TableContext);
  if (!context) throw new Error("Admin table controls must be rendered inside <AdminTable>.");
  return context;
}

/* ------------------------------------------------------------------ */
/* Table shell                                                         */
/* ------------------------------------------------------------------ */

export type AdminColumn = { key: string; label: string; defaultHidden?: boolean; locked?: boolean };
export type AdminTab = { value: string; label: string; count?: number | null; tone?: string };

type AdminTableProps = {
  id: string;
  basePath: string;
  values: Values;
  defaultSort: string;
  defaultDir: "asc" | "desc";
  columns: AdminColumn[];
  resultCount: number | null;
  filterLabels: Record<string, string>;
  valueLabels?: Record<string, Record<string, string>>;
  tabs?: { name: string; options: AdminTab[] };
  footer?: ReactNode;
  children: ReactNode;
};

const RESERVED = new Set(["sort", "dir", "page"]);

export default function AdminTable({
  id,
  basePath,
  values,
  defaultSort,
  defaultDir,
  columns,
  resultCount,
  filterLabels,
  valueLabels = {},
  tabs,
  footer,
  children
}: AdminTableProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const formId = `adm-filters-${id}`;
  const latest = useRef<Values>(values);
  const valuesKey = JSON.stringify(values);

  useEffect(() => {
    latest.current = values;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valuesKey]);

  const apply = useCallback((updates: Updates) => {
    const next: Values = { ...latest.current, ...Object.fromEntries(Object.entries(updates).map(([key, value]) => [key, value ?? undefined])) };
    delete next.page;
    latest.current = next;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) {
      if (value && value.trim()) params.set(key, value.trim());
    }
    const query = params.toString();
    startTransition(() => router.replace(query ? `${basePath}?${query}` : basePath, { scroll: false }));
  }, [basePath, router]);

  const sort = values.sort ?? defaultSort;
  const dir = values.dir === "asc" || values.dir === "desc" ? values.dir : defaultDir;

  const [hidden, setHidden] = useHiddenColumns(id, columns);
  const hiddenCss = hidden.map((key) => `[data-adm-table="${id}"] [data-col="${key}"]{display:none}`).join("");

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      const first = document.querySelector<HTMLInputElement>(`[data-adm-table="${id}"] thead input:not([type="hidden"])`);
      if (!first) return;
      event.preventDefault();
      first.focus();
      first.select();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id]);

  const chips = Object.entries(values)
    .filter(([key, value]) => value && !RESERVED.has(key) && filterLabels[key] && !(tabs && key === tabs.name))
    .map(([key, value]) => ({ key, label: filterLabels[key], value: valueLabels[key]?.[value!] ?? formatChipValue(value!) }));

  return (
    <TableContext.Provider value={{ formId, values, sort, dir, apply }}>
      <form
        id={formId}
        method="get"
        action={basePath}
        className="admHiddenForm"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const updates: Updates = {};
          data.forEach((value, key) => { updates[key] = typeof value === "string" ? value : null; });
          apply(updates);
        }}
      >
        {values.sort ? <input type="hidden" name="sort" value={values.sort} /> : null}
        {values.dir ? <input type="hidden" name="dir" value={values.dir} /> : null}
        <button type="submit" hidden tabIndex={-1}>Filtruj</button>
      </form>

      <div className="admTableBlock" data-pending={pending ? "true" : undefined} aria-busy={pending}>
        <div className="admTopBar">
          {tabs ? <StatusTabs name={tabs.name} options={tabs.options} /> : null}
          {chips.length ? (
            <div className="admChips" aria-label="Aktywne filtry">
              {chips.map((chip) => (
                <button key={chip.key} type="button" className="admChip" onClick={() => apply({ [chip.key]: null })} title="Usuń filtr">
                  <span>{chip.label}:</span> <strong>{chip.value}</strong>
                  <X size={13} aria-hidden="true" />
                </button>
              ))}
              {chips.length > 1 ? (
                <button type="button" className="admChipClear" onClick={() => apply(Object.fromEntries(chips.map((chip) => [chip.key, null])))}>
                  Wyczyść wszystko
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="admTools">
            <span className="admResultCount">{resultCount === null ? "Wyniki niedostępne" : formatResults(resultCount)}</span>
            <ColumnPicker columns={columns} hidden={hidden} onChange={setHidden} />
          </div>
        </div>

        <section className="admTablePanel" data-adm-table={id}>
          {hiddenCss ? <style>{hiddenCss}</style> : null}
          <div className="admProgress" aria-hidden="true" />
          <div className="admTableScroll" tabIndex={0} role="region" aria-label="Tabela — przewijaj w pionie i poziomie">
            {children}
          </div>
          {footer ? <div className="admTableFooter">{footer}</div> : null}
        </section>
      </div>
    </TableContext.Provider>
  );
}

function formatResults(count: number) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = count === 1 ? "wynik" : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? "wyniki" : "wyników";
  return `${count.toLocaleString("pl-PL")} ${word}`;
}

function formatChipValue(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

function useHiddenColumns(id: string, columns: AdminColumn[]) {
  const defaults = columns.filter((column) => column.defaultHidden).map((column) => column.key);
  const [hidden, setHiddenState] = useState<string[]>(defaults);
  const storageKey = `adm-cols-${id}`;

  useEffect(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (!stored) return;
      const parsed: unknown = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        const known = new Set(columns.filter((column) => !column.locked).map((column) => column.key));
        setHiddenState(parsed.filter((key): key is string => typeof key === "string" && known.has(key)));
      }
    } catch { /* storage unavailable or malformed */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const setHidden = useCallback((next: string[]) => {
    setHiddenState(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* storage unavailable */ }
  }, [storageKey]);

  return [hidden, setHidden] as const;
}

/* ------------------------------------------------------------------ */
/* Status tabs                                                         */
/* ------------------------------------------------------------------ */

function StatusTabs({ name, options }: { name: string; options: AdminTab[] }) {
  const { values, apply } = useTable();
  const current = values[name] ?? "";
  return (
    <div className="admTabs" role="tablist" aria-label="Filtr statusu">
      {options.map((option) => {
        const active = option.value === current;
        return (
          <button
            key={option.value || "all"}
            type="button"
            role="tab"
            aria-selected={active}
            className="admTab"
            data-active={active ? "true" : undefined}
            data-tone={option.tone}
            onClick={() => apply({ [name]: option.value || null })}
          >
            {option.tone ? <span className="admTabDot" aria-hidden="true" /> : null}
            {option.label}
            {typeof option.count === "number" ? <span className="admTabCount">{option.count.toLocaleString("pl-PL")}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Column header with sort + inline filter                             */
/* ------------------------------------------------------------------ */

export type ColumnFilter =
  | { type: "text"; name: string; placeholder?: string }
  | { type: "select"; name: string; options: Array<{ value: string; label: string }>; allLabel?: string }
  | { type: "dateRange"; from: string; to: string; presets?: "past" | "future" };

type ColumnHeaderProps = {
  label: string;
  col?: string;
  sortKey?: string;
  firstDir?: "asc" | "desc";
  filter?: ColumnFilter;
  sticky?: boolean;
  align?: "end";
};

export function ColumnHeader({ label, col, sortKey, firstDir = "asc", filter, sticky, align }: ColumnHeaderProps) {
  const { sort, dir, apply } = useTable();
  const active = Boolean(sortKey) && sort === sortKey;
  const SortIcon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <th
      data-col={col}
      data-sticky={sticky ? "true" : undefined}
      data-align={align}
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
      scope="col"
    >
      <div className="admTh">
        {sortKey ? (
          <button
            type="button"
            className="admThSort"
            data-active={active ? "true" : undefined}
            onClick={() => apply({ sort: sortKey, dir: active ? (dir === "asc" ? "desc" : "asc") : firstDir })}
            title={`Sortuj: ${label}`}
          >
            <span>{label}</span>
            <SortIcon size={13} aria-hidden="true" />
          </button>
        ) : (
          <span className="admThLabel">{label}</span>
        )}
        <div className="admThFilter">
          {filter?.type === "text" ? (
            <DebouncedInput
              name={filter.name}
              className="admThInput admThText"
              placeholder={filter.placeholder ?? "Filtruj…"}
              ariaLabel={`Filtr: ${label}`}
              icon={filter.name === "q" ? <Search size={13} aria-hidden="true" /> : undefined}
              hint={filter.name === "q" ? "/" : undefined}
            />
          ) : null}
          {filter?.type === "select" ? <SelectFilter label={label} {...filter} /> : null}
          {filter?.type === "dateRange" ? <DateRangeFilter label={label} {...filter} /> : null}
        </div>
      </div>
    </th>
  );
}

function SelectFilter({ name, options, allLabel = "Wszystkie", label }: { name: string; options: Array<{ value: string; label: string }>; allLabel?: string; label: string }) {
  const { formId, values, apply } = useTable();
  const value = values[name] ?? "";
  return (
    <select
      name={name}
      form={formId}
      className="admThInput admThSelect"
      data-filled={value ? "true" : undefined}
      value={value}
      aria-label={`Filtr: ${label}`}
      onChange={(event) => apply({ [name]: event.target.value || null })}
    >
      <option value="">{allLabel}</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

function DebouncedInput({ name, className, placeholder, icon, hint, ariaLabel }: {
  name: string;
  className: string;
  placeholder: string;
  icon?: ReactNode;
  hint?: string;
  ariaLabel: string;
}) {
  const { formId, values, apply } = useTable();
  const external = values[name] ?? "";
  const [value, setValue] = useState(external);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setValue(external);
  }, [external]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function commit(next: string) {
    if (timer.current) clearTimeout(timer.current);
    if (next.trim() !== external) apply({ [name]: next.trim() || null });
  }

  return (
    <label className={className} data-filled={value ? "true" : undefined}>
      {icon}
      <input
        name={name}
        form={formId}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoComplete="off"
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; }}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(next), 450);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); commit(value); }
          if (event.key === "Escape" && value) { event.preventDefault(); setValue(""); commit(""); }
        }}
      />
      {value ? (
        <button type="button" className="admInputClear" aria-label="Wyczyść" onClick={() => { setValue(""); commit(""); }}>
          <X size={13} />
        </button>
      ) : hint ? <kbd className="admKbd" aria-hidden="true">{hint}</kbd> : null}
    </label>
  );
}

/* ------------------------------------------------------------------ */
/* Date range popover                                                  */
/* ------------------------------------------------------------------ */

function DateRangeFilter({ from, to, presets = "past", label }: { from: string; to: string; presets?: "past" | "future"; label: string }) {
  const { formId, values, apply } = useTable();
  const fromValue = values[from] ?? "";
  const toValue = values[to] ?? "";
  const [draftFrom, setDraftFrom] = useState(fromValue);
  const [draftTo, setDraftTo] = useState(toValue);
  const popover = useAnchoredPopover<HTMLButtonElement>(300);

  useEffect(() => { setDraftFrom(fromValue); setDraftTo(toValue); }, [fromValue, toValue, popover.open]);

  const summary = fromValue || toValue
    ? `${fromValue ? shortDate(fromValue) : "…"} – ${toValue ? shortDate(toValue) : "…"}`
    : "Dowolnie";

  function choose(range: [string, string]) {
    apply({ [from]: range[0] || null, [to]: range[1] || null });
    popover.setOpen(false);
  }

  const today = dateKey(new Date());
  const presetList: Array<{ label: string; range: [string, string] }> = presets === "future"
    ? [
        { label: "Dziś", range: [today, today] },
        { label: "Najbliższe 7 dni", range: [today, dateKey(addDays(new Date(), 6))] },
        { label: "Najbliższe 30 dni", range: [today, dateKey(addDays(new Date(), 29))] },
        { label: "Minione", range: ["", dateKey(addDays(new Date(), -1))] }
      ]
    : [
        { label: "Dziś", range: [today, today] },
        { label: "Ostatnie 7 dni", range: [dateKey(addDays(new Date(), -6)), today] },
        { label: "Ostatnie 30 dni", range: [dateKey(addDays(new Date(), -29)), today] },
        { label: "Ten miesiąc", range: [today.slice(0, 8) + "01", today] }
      ];

  return (
    <>
      <input type="hidden" name={from} form={formId} value={fromValue} />
      <input type="hidden" name={to} form={formId} value={toValue} />
      <button
        ref={popover.anchorRef}
        type="button"
        className="admThInput admThRange"
        data-filled={fromValue || toValue ? "true" : undefined}
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        aria-label={`Filtr: ${label}, ${summary}`}
        onClick={() => popover.setOpen(!popover.open)}
      >
        <CalendarRange size={13} aria-hidden="true" />
        <span>{summary}</span>
      </button>
      {popover.open ? popover.portal(
        <div className="admPopoverBody admRangePopover" role="dialog" aria-label={label}>
          <div className="admRangePresets">
            {presetList.map((preset) => (
              <button key={preset.label} type="button" onClick={() => choose(preset.range)}>{preset.label}</button>
            ))}
          </div>
          <div className="admRangeInputs">
            <label>Od<input type="date" value={draftFrom} max={draftTo || undefined} onChange={(event) => setDraftFrom(event.target.value)} /></label>
            <label>Do<input type="date" value={draftTo} min={draftFrom || undefined} onChange={(event) => setDraftTo(event.target.value)} /></label>
          </div>
          <div className="admPopoverActions">
            <button type="button" className="admGhostButton" onClick={() => choose(["", ""])}>Wyczyść</button>
            <button type="button" className="admSolidButton" onClick={() => choose([draftFrom, draftTo])}>Zastosuj</button>
          </div>
        </div>
      ) : null}
    </>
  );
}

function shortDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1].slice(2)}` : value;
}

function addDays(date: Date, days: number) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ */
/* Column picker                                                       */
/* ------------------------------------------------------------------ */

function ColumnPicker({ columns, hidden, onChange }: { columns: AdminColumn[]; hidden: string[]; onChange: (next: string[]) => void }) {
  const popover = useAnchoredPopover<HTMLButtonElement>(220, "end");
  const toggleable = columns.filter((column) => !column.locked);
  if (!toggleable.length) return null;
  const visibleCount = columns.length - hidden.length;
  return (
    <>
      <button
        ref={popover.anchorRef}
        type="button"
        className="admToolButton"
        aria-haspopup="dialog"
        aria-expanded={popover.open}
        onClick={() => popover.setOpen(!popover.open)}
      >
        <Columns3 size={15} aria-hidden="true" />
        Kolumny <span className="admToolButtonMeta">{visibleCount}/{columns.length}</span>
      </button>
      {popover.open ? popover.portal(
        <div className="admPopoverBody admColumnPicker" role="dialog" aria-label="Widoczne kolumny">
          <p className="admPopoverTitle">Widoczne kolumny</p>
          {toggleable.map((column) => (
            <label key={column.key} className="admCheck">
              <input
                type="checkbox"
                checked={!hidden.includes(column.key)}
                onChange={(event) => onChange(event.target.checked ? hidden.filter((key) => key !== column.key) : [...hidden, column.key])}
              />
              <span>{column.label}</span>
            </label>
          ))}
          <div className="admPopoverActions">
            <button type="button" className="admGhostButton" onClick={() => onChange(columns.filter((column) => column.defaultHidden).map((column) => column.key))}>Domyślne</button>
            <button type="button" className="admGhostButton" onClick={() => onChange([])}>Pokaż wszystkie</button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Anchored popover rendered in a portal (never clipped by scrolling)  */
/* ------------------------------------------------------------------ */

export function useAnchoredPopover<T extends HTMLElement>(width: number, align: "start" | "end" = "start") {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<T>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ position: "fixed", top: -9999, left: -9999, width });

  const place = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const height = bodyRef.current?.offsetHeight ?? 0;
    const maxLeft = window.innerWidth - width - 8;
    const left = Math.max(8, Math.min(align === "end" ? rect.right - width : rect.left, maxLeft));
    const below = rect.bottom + 6;
    const top = height && below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below;
    setStyle({ position: "fixed", top, left, width });
  }, [align, width]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const frame = requestAnimationFrame(place);
    function onDown(event: MouseEvent) {
      const target = event.target as Node;
      if (bodyRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") { setOpen(false); anchorRef.current?.focus(); }
    }
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  const portal = (node: ReactNode) => createPortal(
    <div ref={bodyRef} className="admPopover" style={style}>{node}</div>,
    document.body
  );

  return { open, setOpen, anchorRef, portal };
}
