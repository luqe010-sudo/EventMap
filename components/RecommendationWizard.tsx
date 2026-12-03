"use client";

import {
  ArrowLeft, ArrowRight, Baby, Bike, Check, Coffee, GraduationCap, Heart, House, Landmark, LocateFixed, Music,
  PartyPopper, Search, Shuffle, Sparkles, Trees, Umbrella, User, Users, type LucideIcon
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import CityAutocomplete from "@/components/CityAutocomplete";
import EventCard from "@/components/EventCard";
import { getDateKeyInAppTimeZone } from "@/lib/date-format";
import { trackDiscoveryEvent } from "@/lib/discovery-analytics";
import { hasLocationCoordinates } from "@/lib/event-search";
import type { KnownLocation } from "@/lib/events";
import {
  RECOMMENDATION_AUDIENCES, RECOMMENDATION_BUDGETS, RECOMMENDATION_DATES, RECOMMENDATION_MOODS, RECOMMENDATION_RADII,
  type RecommendationPreferences, type RecommendationRequest, type RecommendationResult
} from "@/lib/event-recommendations";

const initialPreferences: RecommendationPreferences = {
  date: "today", customDate: "", radiusKm: 25, audience: "any", budget: "any", mood: "any"
};

const nextDate: Record<RecommendationPreferences["date"], RecommendationPreferences["date"]> = {
  today: "tomorrow", tomorrow: "weekend", weekend: "next-weekend", "next-weekend": "today", custom: "today"
};

type CompletedSearch = RecommendationResult & { preferences: RecommendationPreferences; city?: string };

const STEP_TITLES = ["Gdzie szukamy?", "Kiedy?", "Z kim się wybierasz?", "Jaki budżet na osobę?", "Na co masz ochotę?"] as const;
const LAST_STEP = STEP_TITLES.length - 1;

const AUDIENCE_ICONS: Record<RecommendationPreferences["audience"], LucideIcon> = {
  any: Shuffle, solo: User, couple: Heart, children: Baby, friends: Users, family: House
};
const MOOD_ICONS: Record<RecommendationPreferences["mood"], LucideIcon> = {
  any: Shuffle, romantic: Heart, active: Bike, music: Music, culture: Landmark, party: PartyPopper,
  educational: GraduationCap, calm: Coffee, outdoor: Trees, indoor: Umbrella
};

export default function RecommendationWizard({ cities, initialCity }: { cities: KnownLocation[]; initialCity?: KnownLocation }) {
  const [place, setPlace] = useState<KnownLocation | undefined>(initialCity);
  const [placeInput, setPlaceInput] = useState(initialCity?.label ?? "");
  const [preferences, setPreferences] = useState(initialPreferences);
  const [result, setResult] = useState<CompletedSearch | null>(null);
  const [surpriseId, setSurpriseId] = useState<string>();
  const [isLocating, setIsLocating] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [step, setStep] = useState(0);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const stepChanged = useRef(false);
  const gpsAttempt = useRef(0);
  const pendingRequest = useRef<AbortController | null>(null);
  const hasCoordinates = hasLocationCoordinates(place);
  const isCityOnly = !!place && !hasCoordinates;

  useEffect(() => () => {
    pendingRequest.current?.abort();
    gpsAttempt.current++;
  }, []);

  useEffect(() => {
    if (result) resultsHeading.current?.focus();
  }, [result]);

  useEffect(() => {
    // Move focus to the new question only after the user changed the step.
    if (!stepChanged.current) return;
    stepHeading.current?.focus();
  }, [step]);

  function update<K extends keyof RecommendationPreferences>(key: K, value: RecommendationPreferences[K]) {
    setPreferences(current => ({ ...current, [key]: value }));
    setResult(null);
  }

  function changePlace(value: string) {
    gpsAttempt.current++;
    setIsLocating(false);
    setPlaceInput(value);
    setPlace(undefined);
    setResult(null);
    setError(undefined);
  }

  function selectGps() {
    if (!navigator.geolocation) {
      setError("Twoja przeglądarka nie udostępnia lokalizacji. Wybierz miejscowość.");
      return;
    }

    const attempt = ++gpsAttempt.current;
    setError(undefined);
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (attempt !== gpsAttempt.current) return;
      setIsLocating(false);
      const location: KnownLocation = {
        label: "Twoja lokalizacja", aliases: [], latitude: coords.latitude, longitude: coords.longitude
      };
      setPlace(location);
      setPlaceInput(location.label);
      setResult(null);
    }, () => {
      if (attempt !== gpsAttempt.current) return;
      setIsLocating(false);
      setError("Nie udało się ustalić lokalizacji. Wybierz miejscowość lub sprawdź ustawienia przeglądarki.");
    }, { timeout: 10_000, maximumAge: 60_000 });
  }

  function hasSearchLocation() {
    return (!!place?.slug && cities.some(item => item.slug === place.slug)) || hasLocationCoordinates(place);
  }

  function goToStep(next: number) {
    stepChanged.current = true;
    setStep(Math.max(0, Math.min(LAST_STEP, next)));
  }

  function goNext() {
    if (step === 0 && !hasSearchLocation()) {
      setError(isLocating ? "Poczekaj, ustalam Twoją lokalizację." : "Wybierz miejscowość z podpowiedzi albo użyj bieżącej lokalizacji.");
      document.getElementById("recommendation-place")?.focus();
      return;
    }
    if (step === 1 && preferences.date === "custom" && !preferences.customDate) {
      setError("Wybierz datę wydarzenia.");
      return;
    }
    setError(undefined);
    goToStep(step + 1);
  }

  async function search(next: RecommendationPreferences) {
    if (pendingRequest.current || isLocating) return;
    const city = place?.slug && cities.some(item => item.slug === place.slug) ? place.slug : undefined;
    const location: RecommendationRequest["location"] | null = city
      ? { kind: "city", slug: city }
      : hasLocationCoordinates(place) ? { kind: "point", latitude: place.latitude, longitude: place.longitude } : null;
    if (!location) {
      setError("Wybierz miejscowość z podpowiedzi albo użyj bieżącej lokalizacji.");
      document.getElementById("recommendation-place")?.focus();
      return;
    }

    const controller = new AbortController();
    pendingRequest.current = controller;
    setPreferences(next);
    setError(undefined);
    setIsLoading(true);
    setResult(null);
    setSurpriseId(undefined);

    try {
      const response = await fetch("/api/events/recommendations", {
        method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...next, location }), signal: controller.signal
      });
      if (!response.ok) {
        const body: { error?: string } = await response.json();
        setError(body.error || "Nie udało się wyszukać propozycji. Spróbuj ponownie.");
        return;
      }
      const data: RecommendationResult = await response.json();
      setResult({ ...data, preferences: next, city });
      trackDiscoveryEvent("discovery_wizard_search", {
        city, count: data.totalCount, date: next.date, budget: next.budget, audience: next.audience, mood: next.mood
      });
      if (!data.totalCount) trackDiscoveryEvent("discovery_no_results", { surface: "wizard", city, date: next.date, budget: next.budget });
    } catch {
      if (!controller.signal.aborted) setError("Nie udało się wyszukać propozycji. Spróbuj ponownie.");
    } finally {
      pendingRequest.current = null;
      if (!controller.signal.aborted) setIsLoading(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (step < LAST_STEP) {
      goNext();
      return;
    }
    void search(preferences);
  }

  function surprise() {
    if (!result) return;
    const otherResults = result.results.filter(({ event }) => event.id !== surpriseId);
    const options = otherResults.length ? otherResults : result.results;
    const chosen = options[Math.floor(Math.random() * options.length)];
    if (!chosen) return;
    setSurpriseId(chosen.event.id);
    trackDiscoveryEvent("discovery_surprise", { event_id: chosen.event.id });
  }

  const selectedSurprise = result?.results.find(({ event }) => event.id === surpriseId);
  const widerRadius = hasCoordinates && result ? RECOMMENDATION_RADII.find(radius => radius > result.preferences.radiusKm) : undefined;

  return (
    <>
      <form className="recommendationForm" onSubmit={submit} aria-label="Wyszukaj pomysł na wyjście">
        <div className="recommendationProgress">
          <span className="recommendationStepCount">Krok {step + 1} z {STEP_TITLES.length}</span>
          <div className="recommendationProgressBar" aria-hidden="true">
            {STEP_TITLES.map((title, index) => <span key={title} className={index <= step ? "isDone" : undefined} />)}
          </div>
        </div>

        {step > 0 ? (
          <div className="recommendationSummary" aria-label="Twoje odpowiedzi">
            {summaryItems(placeInput, preferences).slice(0, step).map((item, index) => (
              <button key={STEP_TITLES[index]} type="button" className="recommendationSummaryChip" onClick={() => { setError(undefined); goToStep(index); }}
                aria-label={`${STEP_TITLES[index]} ${item}. Zmień`}>
                <Check size={14} aria-hidden="true" />{item}
              </button>
            ))}
          </div>
        ) : null}

        <h2 className="recommendationStepTitle" ref={stepHeading} tabIndex={-1}>{STEP_TITLES[step]}</h2>

        <fieldset className="recommendationFields" disabled={isLoading}>
          <legend className="srOnly">{STEP_TITLES[step]}</legend>
          {step === 0 ? (
            <section className="recommendationLocation" aria-label="Miejsce">
              <div className="recommendationPlaceRow">
                <CityAutocomplete id="recommendation-place" value={placeInput} onChange={changePlace} onSelect={setPlace} priorityLocations={cities} />
                <button type="button" className="secondaryButton" onClick={selectGps} disabled={isLocating}>
                  <LocateFixed size={18} aria-hidden="true" /> {isLocating ? "Ustalam miejsce…" : "Użyj mojej lokalizacji"}
                </button>
              </div>
              <label className="recommendationRadius">
                Maksymalna odległość
                <select value={preferences.radiusKm} disabled={isCityOnly}
                  onChange={event => update("radiusKm", RECOMMENDATION_RADII.find(radius => String(radius) === event.target.value) ?? initialPreferences.radiusKm)}>
                  {RECOMMENDATION_RADII.map(radius => <option key={radius} value={radius}>{radius} km</option>)}
                </select>
              </label>
              {isCityOnly ? <p className="recommendationNote">Dla tej miejscowości wyszukujemy wydarzenia w jej granicach.</p> : null}
            </section>
          ) : null}

          {step === 1 ? (
            <ChoiceGroup label="Kiedy?" name="date" choices={RECOMMENDATION_DATES} value={preferences.date} onChange={value => update("date", value)}>
              {preferences.date === "custom" ? (
                <label className="recommendationDate">
                  Data wydarzenia
                  <input type="date" value={preferences.customDate} onChange={event => update("customDate", event.target.value)}
                    min={getDateKeyInAppTimeZone(new Date())} required />
                </label>
              ) : null}
            </ChoiceGroup>
          ) : null}
          {step === 2 ? (
            <ChoiceGroup label="Z kim?" name="audience" choices={RECOMMENDATION_AUDIENCES} icons={AUDIENCE_ICONS} value={preferences.audience} onChange={value => update("audience", value)} />
          ) : null}
          {step === 3 ? (
            <ChoiceGroup label="Budżet na osobę" name="budget" choices={RECOMMENDATION_BUDGETS} value={preferences.budget} onChange={value => update("budget", value)} />
          ) : null}
          {step === 4 ? (
            <ChoiceGroup label="Na co masz ochotę?" name="mood" choices={RECOMMENDATION_MOODS} icons={MOOD_ICONS} value={preferences.mood} onChange={value => update("mood", value)} />
          ) : null}
        </fieldset>

        <div className="recommendationSubmit">
          {step > 0 ? (
            <button type="button" className="secondaryButton recommendationBack" onClick={() => { setError(undefined); goToStep(step - 1); }} disabled={isLoading}>
              <ArrowLeft size={18} aria-hidden="true" /> Wstecz
            </button>
          ) : null}
          {step < LAST_STEP ? (
            <button type="submit" className="primaryButton" disabled={isLocating}>
              Dalej <ArrowRight size={18} aria-hidden="true" />
            </button>
          ) : (
            <button type="submit" className="primaryButton" disabled={isLoading || isLocating}>
              <Search size={18} aria-hidden="true" /> {isLoading ? "Szukam wydarzeń…" : "Pokaż propozycje"}
            </button>
          )}
          {step < LAST_STEP && step > 0 ? (
            <button type="button" className="recommendationSkip" onClick={() => void search(preferences)} disabled={isLoading || isLocating}>
              <Sparkles size={16} aria-hidden="true" /> Pokaż od razu
            </button>
          ) : null}
          {isLoading ? <span role="status" className="srOnly">Szukam propozycji.</span> : null}
          {error ? <p className="recommendationError" role="alert">{error}</p> : null}
        </div>
      </form>

      {result ? (
        <section className="seasonalCitySection recommendationResults" aria-labelledby="recommendation-results-title">
          <div className="seasonalCityHeader">
            <h2 id="recommendation-results-title" ref={resultsHeading} tabIndex={-1}>
              {result.results.length ? "Propozycje dla Ciebie" : "Brak dopasowanych wydarzeń"}
            </h2>
            {result.results.length ? (
              <button type="button" className="secondaryButton" onClick={surprise}>
                <Shuffle size={18} aria-hidden="true" /> Zaskocz mnie
              </button>
            ) : null}
          </div>
          {result.results.length ? (
            <>
              {selectedSurprise ? (
                <div className="recommendationSurprise">
                  <p role="status"><strong>Wylosowane wydarzenie</strong><span className="srOnly"> {selectedSurprise.event.title}</span></p>
                  <div className="eventsList">
                    <EventCard event={selectedSurprise.event} distanceKm={selectedSurprise.distanceKm ?? Number.NaN} listing
                      discovery={{ surface: "wizard", city: result.city }} />
                  </div>
                </div>
              ) : null}
              {result.totalCount > result.results.length ? (
                <p className="recommendationNote">Pokazujemy {result.results.length} najlepszych spośród {result.totalCount} dopasowań.</p>
              ) : null}
              <div className="eventsList">
                {result.results.filter(({ event }) => event.id !== surpriseId).map(({ event, distanceKm }) => (
                  <EventCard key={event.id} event={event} distanceKm={distanceKm ?? Number.NaN} listing
                    discovery={{ surface: "wizard", city: result.city }} />
                ))}
              </div>
            </>
          ) : (
            <div className="seasonalEmpty recommendationEmpty">
              <p>Zmień termin, poszukaj dalej lub wybierz mniej kryteriów.</p>
              <div className="recommendationSuggestionActions">
                {widerRadius ? (
                  <button type="button" className="secondaryButton" onClick={() => void search({ ...result.preferences, radiusKm: widerRadius })}>
                    Zwiększ promień do {widerRadius} km
                  </button>
                ) : null}
                <button type="button" className="secondaryButton" onClick={() => void search({ ...result.preferences, date: nextDate[result.preferences.date] })}>
                  Termin: {RECOMMENDATION_DATES[nextDate[result.preferences.date]].toLowerCase()}
                </button>
                {result.preferences.audience !== "any" || result.preferences.mood !== "any" ? (
                  <button type="button" className="secondaryButton" onClick={() => void search({ ...result.preferences, audience: "any", mood: "any" })}>
                    Pomiń nastrój i towarzystwo
                  </button>
                ) : null}
                {result.preferences.budget !== "any" ? (
                  <button type="button" className="secondaryButton" onClick={() => void search({ ...result.preferences, budget: "any" })}>
                    Pokaż dowolny budżet
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}

function summaryItems(placeLabel: string, preferences: RecommendationPreferences) {
  return [
    placeLabel || "Wybrane miejsce",
    preferences.date === "custom" && preferences.customDate ? preferences.customDate.split("-").reverse().join(".") : RECOMMENDATION_DATES[preferences.date],
    RECOMMENDATION_AUDIENCES[preferences.audience],
    RECOMMENDATION_BUDGETS[preferences.budget],
    RECOMMENDATION_MOODS[preferences.mood]
  ];
}

function ChoiceGroup<T extends string>({ label, name, choices, icons, value, onChange, children }: {
  label: string;
  name: string;
  choices: Record<T, string>;
  icons?: Record<T, LucideIcon>;
  value: T;
  onChange: (value: T) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className={`recommendationChoiceGroup recommendation-${name}`} role="radiogroup" aria-label={label}>
      <div className={`recommendationChoices${icons ? " recommendationChoicesWithIcons" : ""}`}>
        {(Object.keys(choices) as T[]).map(key => {
          const Icon: LucideIcon | undefined = icons ? icons[key] : undefined;
          return (
            <label className="recommendationOption" key={key}>
              <input type="radio" className="srOnly" name={name} checked={value === key} onChange={() => onChange(key)} />
              <span>
                {Icon ? <span className="recommendationOptionIcon" aria-hidden="true"><Icon size={22} /></span> : null}
                <span className="recommendationOptionLabel">{choices[key]}</span>
                <Check className="recommendationOptionCheck" size={18} aria-hidden="true" />
              </span>
            </label>
          );
        })}
      </div>
      {children}
    </div>
  );
}
