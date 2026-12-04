"use client";

import { CalendarDays, LayoutGrid, List, Map as MapIcon, Ticket } from "lucide-react";
import { addDaysToDateKey, formatPolishDate, getDateKeyInAppTimeZone, toAppDate } from "@/lib/date-format";
import { resolveDateRange, type DateFilter, type PriceFilterMode } from "@/lib/filters";

/**
 * Wide desktop (≥1024 px) controls above the discovery shelves: summary, view switch, 14-day strip and the free toggle.
 * The strip selects a run of days: a click on another day stretches the selection to it, a click on
 * either end of the selection shrinks it by that day, a click inside it keeps only that day.
 */
type WideHomeControlsProps = {
  summary: string;
  dateFilter: DateFilter;
  customDate: string;
  /** First and last selected day (inclusive), or nulls to clear the date filter. */
  onDaysChange: (from: string | null, to: string | null) => void;
  onMoreDates: () => void;
  priceMode: PriceFilterMode;
  onPriceModeChange: (mode: PriceFilterMode) => void;
  onShowTiles: () => void;
  onShowList: () => void;
  onShowMap: () => void;
};

const DAY_COUNT = 14;

export default function WideHomeControls({
  summary,
  dateFilter,
  customDate,
  onDaysChange,
  onMoreDates,
  priceMode,
  onPriceModeChange,
  onShowTiles,
  onShowList,
  onShowMap
}: WideHomeControlsProps) {
  const today = getDateKeyInAppTimeZone(new Date());
  const days = Array.from({ length: DAY_COUNT }, (_, index) => {
    const key = addDaysToDateKey(today, index);
    const date = toAppDate(`${key}T12:00:00`);
    const weekday = formatPolishDate(date, { weekday: "short" }).replace(/\.$/, "");
    const dayOfWeek = new Date(`${key}T00:00:00Z`).getUTCDay();
    return {
      key,
      label: index === 0 ? "Dziś" : index === 1 ? "Jutro" : capitalize(weekday),
      day: Number(key.slice(8, 10)),
      fullLabel: formatPolishDate(date, { weekday: "long", day: "numeric", month: "long" }),
      weekend: dayOfWeek === 0 || dayOfWeek === 6
    };
  });
  const selection = selectedDays(dateFilter, customDate);
  const free = priceMode === "free";

  function toggleDay(key: string) {
    if (!selection) return onDaysChange(key, key);
    const [from, to] = selection;
    if (key < from) return onDaysChange(key, to);
    if (key > to) return onDaysChange(from, key);
    if (from === to) return onDaysChange(null, null);
    if (key === from) return onDaysChange(addDaysToDateKey(from, 1), to);
    if (key === to) return onDaysChange(from, addDaysToDateKey(to, -1));
    onDaysChange(key, key);
  }

  return (
    <div className="wideHomeControls">
      <div className="wideHomeBar">
        <p className="wideHomeSummary">{summary}</p>
        <div className="wideViewSwitch" role="group" aria-label="Widok">
          <button type="button" aria-pressed="true" onClick={onShowTiles}><LayoutGrid size={16} aria-hidden="true" />Kafelki</button>
          <button type="button" aria-pressed="false" onClick={onShowList}><List size={16} aria-hidden="true" />Lista</button>
          <button type="button" aria-pressed="false" onClick={onShowMap}><MapIcon size={16} aria-hidden="true" />Mapa</button>
        </div>
      </div>
      <div className="wideDayStrip" role="group" aria-label="Wybierz dzień lub kilka kolejnych dni">
        {days.map((day) => {
          const selected = selection != null && day.key >= selection[0] && day.key <= selection[1];
          const edge = selection == null || !selected || selection[0] === selection[1]
            ? ""
            : day.key === selection[0] ? " isRangeStart" : day.key === selection[1] ? " isRangeEnd" : " isRangeMiddle";
          return (
            <button
              key={day.key}
              type="button"
              className={`wideDay${day.weekend ? " isWeekend" : ""}${edge}`}
              aria-pressed={selected}
              aria-label={`${day.fullLabel}${selected ? " – wybrany" : ""}`}
              title={selection && !selected ? "Kliknij, aby dołączyć ten dzień do wybranych" : undefined}
              onClick={() => toggleDay(day.key)}
            >
              <span>{day.label}</span>
              <strong>{day.day}</strong>
            </button>
          );
        })}
        <button type="button" className="wideDay wideDayMore" onClick={onMoreDates}>
          <CalendarDays size={20} aria-hidden="true" />
          <span>Więcej</span>
        </button>
      </div>
      <button type="button" className="wideFreeToggle" aria-pressed={free} onClick={() => onPriceModeChange(free ? "all" : "free")}>
        <Ticket size={16} aria-hidden="true" />Tylko bezpłatne
      </button>
    </div>
  );
}

/** The selected days as [first, last], or null when no date filter is set. */
function selectedDays(dateFilter: DateFilter, customDate: string): [string, string] | null {
  if (dateFilter === "all") return null;
  if (dateFilter === "custom" && !customDate) return null;
  const { start, end } = resolveDateRange(dateFilter, customDate);
  if (!end) return null;
  const from = getDateKeyInAppTimeZone(start);
  const to = addDaysToDateKey(getDateKeyInAppTimeZone(end), -1);
  return to < from ? null : [from, to];
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
