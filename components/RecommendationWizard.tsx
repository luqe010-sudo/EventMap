"use client";

import { LocateFixed, Search, Shuffle } from "lucide-react";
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

export default function RecommendationWizard({ cities, initialCity }: { cities: KnownLocation[]; initialCity?: KnownLocation }) {
  const [place, setPlace] = useState<KnownLocation | undefined>(initialCity);
  const [placeInput, setPlaceInput] = useState(initialCity?.label ?? "");
  const [preferences, setPreferences] = useState(initialPreferences);
  const [result, setResult] = useState<CompletedSearch | null>(null);
  const [surpriseId, setSurpriseId] = useState<string>();
  const [isLocating, setIsLocating] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();
  const resultsHeading = useRef<HTMLHeadingElement>(null);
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
        <fieldset className="recommendationFields" disabled={isLoading}>
          <legend className="srOnly">Preferencje</legend>
          <section className="recommendationLocation" aria-labelledby="recommendation-location-title">
            <h2 id="recommendation-location-title">Gdzie?</h2>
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

          <ChoiceGroup legend="Kiedy?" name="date" choices={RECOMMENDATION_DATES} value={preferences.date} onChange={value => update("date", value)}>
            {preferences.date === "custom" ? (
              <label className="recommendationDate">
                Data wydarzenia
                <input type="date" value={preferences.customDate} onChange={event => update("customDate", event.target.value)}
                  min={getDateKeyInAppTimeZone(new Date())} required />
              </label>
            ) : null}
          </ChoiceGroup>
          <ChoiceGroup legend="Z kim?" name="audience" choices={RECOMMENDATION_AUDIENCES} value={preferences.audience} onChange={value => update("audience", value)} />
          <ChoiceGroup legend="Budżet na osobę" name="budget" choices={RECOMMENDATION_BUDGETS} value={preferences.budget} onChange={value => update("budget", value)} />
          <ChoiceGroup legend="Na co masz ochotę?" name="mood" choices={RECOMMENDATION_MOODS} value={preferences.mood} onChange={value => update("mood", value)} />
        </fieldset>

        <div className="recommendationSubmit">
          <button type="submit" className="primaryButton" disabled={isLoading || isLocating}>
            <Search size={18} aria-hidden="true" /> {isLoading ? "Szukam wydarzeń…" : "Pokaż propozycje"}
          </button>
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

function ChoiceGroup<T extends string>({ legend, name, choices, value, onChange, children }: {
  legend: string;
  name: string;
  choices: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
  children?: React.ReactNode;
}) {
  return (
    <fieldset className={`recommendationChoiceGroup recommendation-${name}`}>
      <legend>{legend}</legend>
      <div className="recommendationChoices">
        {(Object.keys(choices) as T[]).map(key => (
          <label className="recommendationOption" key={key}>
            <input type="radio" className="srOnly" name={name} checked={value === key} onChange={() => onChange(key)} />
            <span>{choices[key]}</span>
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
}
