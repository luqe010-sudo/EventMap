"use client";

import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { trackEventAnalytics } from "@/components/EventAnalyticsTracker";
import { toggleSavedEventAction } from "@/lib/user-account-actions";

/* ================================================================
   Hero CTA area — ticket link + share button
   ================================================================ */

type HeroCtaProps = {
  eventId: string;
  title: string;
  url: string;
  ticketUrl?: string;
  hideTicketLink?: boolean;
};

function useEventShare(eventId: string, title: string, url: string) {
  const [shareStatus, setShareStatus] = useState("");

  async function share() {
    setShareStatus("");
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
        trackEventAnalytics(eventId, "share_click");
        return;
      }
      await navigator.clipboard.writeText(url);
      trackEventAnalytics(eventId, "share_click");
      setShareStatus("Skopiowano link!");
    } catch {
      setShareStatus("Nie udało się udostępnić");
    }
  }

  return { share, shareStatus };
}

export default function EventHeroCta({
  eventId,
  title,
  url,
  ticketUrl,
  hideTicketLink = false,
}: HeroCtaProps) {
  const { share, shareStatus } = useEventShare(eventId, title, url);

  return (
    <div className="edHeroCta">
      {ticketUrl && !hideTicketLink ? (
        <a
          href={ticketUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="edTicketBtn"
          onClick={() => trackEventAnalytics(eventId, "ticket_click")}
        >
          Zobacz bilety / strona wydarzenia
          <ExternalIcon />
        </a>
      ) : null}
      <button type="button" className="edShareBtn" onClick={share}>
        <ShareIcon />
        Udostępnij
      </button>
      {shareStatus ? (
        <span className="edShareStatus" role="status">{shareStatus}</span>
      ) : null}
    </div>
  );
}

/** Share as a round icon (over the photo) or a text button (in the side card). */
export function EventShareButton({ eventId, title, url, className = "", iconOnly = false }: { eventId: string; title: string; url: string; className?: string; iconOnly?: boolean }) {
  const { share, shareStatus } = useEventShare(eventId, title, url);
  return (
    <>
      <button type="button" className={className} onClick={share} aria-label={iconOnly ? "Udostępnij" : undefined} title={iconOnly ? "Udostępnij" : undefined}>
        <ShareIcon />
        {iconOnly ? null : "Udostępnij"}
      </button>
      {shareStatus ? <span className="edShareStatus" role="status">{shareStatus}</span> : null}
    </>
  );
}

/* ================================================================
   "Do kalendarza": an .ics file built in the browser
   ================================================================ */

type CalendarEvent = { id: string; title: string; start_at: string; end_at: string | null; is_all_day: boolean | null; address?: string; url: string; short_description?: string | null };

export function EventCalendarButton({ event, className = "" }: { event: CalendarEvent; className?: string }) {
  function download() {
    const blob = new Blob([buildIcs(event)], { type: "text/calendar;charset=utf-8" });
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = `${event.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "wydarzenie"}.ics`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <button type="button" className={className} onClick={download}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18M12 14v4M10 16h4" /></svg>
      Do kalendarza
    </button>
  );
}

function buildIcs(event: CalendarEvent) {
  const start = new Date(event.start_at);
  const end = event.end_at ? new Date(event.end_at) : new Date(start.getTime() + 2 * 3600 * 1000);
  const utc = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = (date: Date) => date.toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }).replace(/-/g, "");
  const nextDay = (date: Date) => day(new Date(date.getTime() + 24 * 3600 * 1000));
  const escape = (value: string) => value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MapaImprez.pl//PL",
    "BEGIN:VEVENT",
    `UID:${event.id}@mapaimprez.pl`,
    `DTSTAMP:${utc(new Date())}`,
    ...(event.is_all_day
      ? [`DTSTART;VALUE=DATE:${day(start)}`, `DTEND;VALUE=DATE:${nextDay(end)}`]
      : [`DTSTART:${utc(start)}`, `DTEND:${utc(end)}`]),
    `SUMMARY:${escape(event.title)}`,
    ...(event.address ? [`LOCATION:${escape(event.address)}`] : []),
    `URL:${event.url}`,
    `DESCRIPTION:${escape([event.short_description, event.url].filter(Boolean).join("\n"))}`,
    "END:VEVENT",
    "END:VCALENDAR"
  ];
  return lines.join("\r\n");
}

function ExternalIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
}

/* ================================================================
   Save button on the hero image
   ================================================================ */

type SaveButtonProps = {
  eventId: string;
  initialSaved?: boolean;
  isLoggedIn?: boolean;
  returnTo: string;
  /** "label": a text button ("Zapisz" / "Zapisano") for the side card instead of the round heart. */
  variant?: "icon" | "label";
};

export function EventSaveButton({ eventId, initialSaved, isLoggedIn, returnTo, variant = "icon" }: SaveButtonProps) {
  const withLabel = variant === "label";
  const buttonClass = withLabel ? "edAsideButton edAsideSave" : "edSaveBtn";
  const [saved, setSaved] = useState(initialSaved ?? false);
  const [resolvedLoggedIn, setResolvedLoggedIn] = useState<boolean | null>(isLoggedIn ?? null);
  const [error, setError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    setError("");

    if (typeof isLoggedIn === "boolean") {
      setResolvedLoggedIn(isLoggedIn);
      setSaved(initialSaved ?? false);
    } else {
      setResolvedLoggedIn(null);
      void fetch("/api/account/saved-events", { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error("Saved events request failed");
          return response.json() as Promise<{ isLoggedIn: boolean; eventIds: string[] }>;
        })
        .then((snapshot) => {
          if (!active) return;
          setResolvedLoggedIn(snapshot.isLoggedIn);
          setSaved(snapshot.eventIds.includes(eventId));
        })
        .catch(() => {
          if (!active) return;
          setResolvedLoggedIn(null);
          setError("Nie udało się sprawdzić zapisanych wydarzeń.");
        });
    }

    function handleSavedEvent(event: Event) {
      const detail = (event as CustomEvent<{ eventId: string; saved: boolean }>).detail;
      if (detail?.eventId === eventId) setSaved(detail.saved);
    }

    window.addEventListener("eventmap:saved-event", handleSavedEvent);
    return () => {
      active = false;
      window.removeEventListener("eventmap:saved-event", handleSavedEvent);
    };
  }, [eventId, initialSaved, isLoggedIn, loadAttempt]);

  if (resolvedLoggedIn === null) {
    if (error) {
      return (
        <div className="eventSaveControl">
          <button type="button" className={buttonClass} onClick={() => setLoadAttempt((attempt) => attempt + 1)} aria-label="Spróbuj ponownie" title="Spróbuj ponownie">
            <RotateCcw size={20} aria-hidden="true" />
          </button>
          <span className="eventSaveError" role="alert">{error}</span>
        </div>
      );
    }
    return (
      <button type="button" className={buttonClass} aria-label="Sprawdzam zapis…" disabled>
        <HeartIcon filled={false} />{withLabel ? "Zapisz" : null}
      </button>
    );
  }

  if (!resolvedLoggedIn) {
    return (
      <Link className={buttonClass} href={`/login?next=${encodeURIComponent(returnTo)}`} aria-label="Zaloguj się, aby zapisać" title="Zaloguj się, aby zapisać">
        <HeartIcon filled={false} />{withLabel ? "Zapisz" : null}
      </Link>
    );
  }

  function handleSave() {
    const nextSaved = !saved;
    setError("");
    startTransition(async () => {
      const result = await toggleSavedEventAction(eventId, nextSaved);
      if (result.requiresLogin) {
        window.location.assign(`/login?next=${encodeURIComponent(returnTo)}`);
        return;
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      setSaved(result.saved);
      window.dispatchEvent(new CustomEvent("eventmap:saved-event", {
        detail: { eventId, saved: result.saved }
      }));
      if (result.saved) trackEventAnalytics(eventId, "save_click");
    });
  }

  const label = pending ? "Zapisywanie…" : saved ? "Zapisano" : "Zapisz";

  return (
    <div className="eventSaveControl">
      <button
        type="button"
        className={`${buttonClass} ${saved ? "edSaveBtnActive" : ""}`}
        onClick={handleSave}
        aria-pressed={saved}
        aria-label={withLabel ? undefined : label}
        title={label}
        disabled={pending}
      >
        <HeartIcon filled={saved} />{withLabel ? label : null}
      </button>
      {error ? <span className="eventSaveError" role="alert">{error}</span> : null}
    </div>
  );
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z" />
    </svg>
  );
}
