// Polish public holidays and the long weekends around them, for the computed #Majówka and
// #DługiWeekend hashtags (lib/event-tags.ts). Pure date-key arithmetic: no time zone of its own.
import { addDaysToDateKey } from "./date-format";

export type LongWeekendKind = "majowka" | "dlugi-weekend";

/** Statutory days off (ustawa o dniach wolnych od pracy); Wigilia is one since 2025. */
const FIXED_HOLIDAYS = ["01-01", "01-06", "05-01", "05-03", "08-15", "11-01", "11-11", "12-24", "12-25", "12-26"];

/** Easter Sunday (Gregorian, anonymous algorithm) as YYYY-MM-DD. */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const holidayCache = new Map<number, ReadonlySet<string>>();

export function polishHolidays(year: number): ReadonlySet<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;
  const easter = easterSunday(year);
  const holidays = new Set([
    ...FIXED_HOLIDAYS.map((monthDay) => `${year}-${monthDay}`),
    easter,
    addDaysToDateKey(easter, 1), // Poniedziałek Wielkanocny
    addDaysToDateKey(easter, 49), // Zielone Świątki (always a Sunday)
    addDaysToDateKey(easter, 60) // Boże Ciało
  ]);
  holidayCache.set(year, holidays);
  return holidays;
}

function isHoliday(dateKey: string) {
  return polishHolidays(Number(dateKey.slice(0, 4))).has(dateKey);
}

function isWeekend(dateKey: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 || weekday === 6;
}

function isDayOff(dateKey: string) {
  return isWeekend(dateKey) || isHoliday(dateKey);
}

/** A working day between two days off ("most"), which most people take off. */
function isBridge(dateKey: string) {
  return !isDayOff(dateKey) && isDayOff(addDaysToDateKey(dateKey, -1)) && isDayOff(addDaysToDateKey(dateKey, 1));
}

function isFree(dateKey: string) {
  return isDayOff(dateKey) || isBridge(dateKey);
}

/**
 * The long weekend a day belongs to: at least 3 free days in a row (weekends, holidays and a
 * bridge day between them) that include a holiday. Runs with 1 or 3 May are "majowka".
 * Easter and Christmas are left out: they are holidays of their own, not long weekends.
 */
export function longWeekendOf(dateKey: string): LongWeekendKind | null {
  if (!isFree(dateKey)) return null;
  const run = [dateKey];
  for (let day = addDaysToDateKey(dateKey, -1); isFree(day); day = addDaysToDateKey(day, -1)) run.unshift(day);
  for (let day = addDaysToDateKey(dateKey, 1); isFree(day); day = addDaysToDateKey(day, 1)) run.push(day);
  if (run.length < 3 || !run.some(isHoliday)) return null;
  const monthDays = run.map((day) => day.slice(5));
  if (monthDays.includes("05-01") || monthDays.includes("05-03")) return "majowka";
  if (monthDays.includes("12-25") || run.some((day) => day === easterSunday(Number(day.slice(0, 4))))) return null;
  return "dlugi-weekend";
}
