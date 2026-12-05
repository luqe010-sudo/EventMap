"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CalendarDays, CarFront, Clapperboard, Dices, Drama, GraduationCap, HeartHandshake, MicVocal, Mountain, Music2, Palette, PartyPopper, Sprout, Store, Theater, Trophy, UsersRound, UtensilsCrossed } from "lucide-react";
import type { EventItem } from "@/lib/events";
import { formatPolishDate } from "@/lib/date-format";
import { getEventCategoryCoverPhoto, getEventCoverPhoto } from "@/lib/event-cover-media";
import { parseImageCredit } from "@/lib/image-credit";
import { cropLoss, isEmptyImageSet, parseEventImages, pickSlotImage, type EventImageSlot, type ImageFit } from "@/lib/event-image";
import EventSlotImage from "./EventSlotImage";
import { WIDE_LAYOUT_QUERY } from "@/lib/breakpoints";

type VisualEvent = Pick<EventItem, "main_image_url" | "title" | "startDate" | "city" | "category" | "categorySlug" | "is_all_day">;

type Props = {
  event: VisualEvent;
  variant?: "card" | "detail" | "compact";
  /**
   * Which picture the frame wants (lib/event-image.ts). Defaults: card → card, compact → thumb,
   * detail → banner. { phone, wide } switches at the wide layout.
   */
  slot?: EventImageSlot | { phone: EventImageSlot; wide: EventImageSlot };
  decorative?: boolean;
  loading?: "lazy" | "eager";
  className?: string;
  draggable?: boolean;
};

const DEFAULT_SLOT: Record<NonNullable<Props["variant"]>, EventImageSlot> = { card: "card", compact: "thumb", detail: "banner" };
/** A picture of unknown size is cropped only when the crop keeps at least 90% of it (posters keep their text). */
const MAX_UNKNOWN_CROP = 0.1;

const categories = {
  koncerty: { Icon: Music2, accent: "#f2ba85", tint: "#51263e" },
  kultura: { Icon: Theater, accent: "#a8d7c5", tint: "#174a4c" },
  rodzinne: { Icon: UsersRound, accent: "#ffdaa1", tint: "#77502a" },
  sport: { Icon: Trophy, accent: "#a9cee9", tint: "#244d73" },
  mecze: { Icon: Trophy, accent: "#bde1b9", tint: "#29523e" },
  targi: { Icon: Store, accent: "#e7c0de", tint: "#663b60" },
  imprezy: { Icon: PartyPopper, accent: "#dcc5ff", tint: "#46316a" },
  festiwale: { Icon: Music2, accent: "#f2c69c", tint: "#774538" },
  festyny: { Icon: PartyPopper, accent: "#f7d598", tint: "#7d4c2d" },
  "stand-up": { Icon: MicVocal, accent: "#f0c0b0", tint: "#703c40" },
  kabaret: { Icon: MicVocal, accent: "#f0c0b0", tint: "#703c40" },
  kabarety: { Icon: MicVocal, accent: "#f0c0b0", tint: "#703c40" },
  teatr: { Icon: Drama, accent: "#f3b5c4", tint: "#6a2a3e" },
  wystawy: { Icon: Palette, accent: "#a8d7c5", tint: "#174a4c" },
  kino: { Icon: Clapperboard, accent: "#f5b3b8", tint: "#5e2430" },
  warsztaty: { Icon: GraduationCap, accent: "#a9d8ee", tint: "#1f4a63" },
  turystyka: { Icon: Mountain, accent: "#b8dfb0", tint: "#2c5530" },
  kulinaria: { Icon: UtensilsCrossed, accent: "#f6c79e", tint: "#6e3a1e" },
  gry: { Icon: Dices, accent: "#d6c2f5", tint: "#46306a" },
  charytatywne: { Icon: HeartHandshake, accent: "#d4dcb4", tint: "#4e6240" },
  motoryzacja: { Icon: CarFront, accent: "#b9d5e7", tint: "#344c64" },
  dozynki: { Icon: Sprout, accent: "#e8d3a3", tint: "#5c6034" },
  inne: { Icon: CalendarDays, accent: "#c4d6e1", tint: "#354f5d" }
};

/** Keep official posters intact and reserve event text for the card body. */
export default function EventVisual({ event, variant = "card", slot, decorative = true, loading = "lazy", className = "", draggable }: Props) {
  const rawSource = event.main_image_url?.trim() || "";
  // Engine images with a free licence carry their credit in the URL fragment (lib/image-credit.ts).
  const storedCredit = parseImageCredit(rawSource);
  const images = parseEventImages(rawSource);
  const slots = typeof slot === "object" ? slot : { phone: slot ?? DEFAULT_SLOT[variant], wide: slot ?? DEFAULT_SLOT[variant] };
  const phonePick = pickSlotImage(images, slots.phone);
  const widePick = pickSlotImage(images, slots.wide);
  const source = isEmptyImageSet(images) ? "" : phonePick?.variant.src ?? "";
  // The stored credit describes the main picture, not a second one the organizer added.
  const credit = storedCredit && source === rawSource.split("#")[0] ? storedCredit : null;
  const [failedSource, setFailedSource] = useState<string | null>(null);
  // Fit of a picture saved without its size, decided once it has loaded in its frame.
  const [measuredFit, setMeasuredFit] = useState<{ src: string; fit: ImageFit } | null>(null);
  const [failedBackdrop, setFailedBackdrop] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const backdrop = useRef<HTMLImageElement>(null);
  const contextualPhoto = getEventCoverPhoto(event) ?? getEventCategoryCoverPhoto(event);
  const photo = contextualPhoto && failedBackdrop !== contextualPhoto.url ? contextualPhoto : undefined;
  /** Crops a picture saved without its size only when it nearly fits its frame (lib/event-image.ts). */
  function measureUnknown(img: HTMLImageElement) {
    const wide = window.matchMedia(WIDE_LAYOUT_QUERY).matches;
    const picked = wide ? widePick : phonePick;
    if (!picked || picked.variant.format !== null) return;
    const frame = img.closest(".eventSlotImage")?.getBoundingClientRect();
    if (!frame?.width || !frame.height || !img.naturalWidth || !img.naturalHeight) return;
    const thumb = (wide ? slots.wide : slots.phone) === "thumb";
    const fit = thumb || cropLoss(img.naturalWidth, img.naturalHeight, frame.width / frame.height) <= MAX_UNKNOWN_CROP ? "cover" : "contain";
    setMeasuredFit((current) => current?.src === picked.variant.src && current.fit === fit ? current : { src: picked.variant.src, fit });
  }
  useEffect(() => {
    // A cached load or error may have fired before React hydrated the server-rendered image.
    if (source && image.current?.complete) {
      if (image.current.naturalWidth === 0) setFailedSource(source);
      else measureUnknown(image.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);
  useEffect(() => {
    if (contextualPhoto && backdrop.current?.complete && backdrop.current.naturalWidth === 0) setFailedBackdrop(contextualPhoto.url);
  }, [contextualPhoto]);
  const hasImage = Boolean(source && failedSource !== source);
  const palette = categories[event.categorySlug as keyof typeof categories] ?? categories.inne;
  const Icon = palette.Icon;
  const date = formatPolishDate(event.startDate, { day: "numeric", month: "short", year: "numeric" });
  const time = event.is_all_day ? "Cały dzień" : formatPolishDate(event.startDate, { hour: "2-digit", minute: "2-digit" });
  // An engine photo of the theme or place (ilu=1) is labelled like the portal's own contextual covers.
  const illustrative = Boolean(credit?.illustrative);
  const creditText = credit ? `${illustrative ? "Zdjęcie ilustracyjne. " : ""}Fot. ${credit.author ? `${credit.author}, ` : ""}${credit.license}, ${credit.sourceLabel}` : null;
  const label = hasImage ? `Grafika wydarzenia: ${event.title}${creditText ? `. ${creditText}` : ""}` : `${event.title}. ${date}, ${time}. ${event.city || "Polska"}.${photo ? " Zdjęcie ilustracyjne." : ""}`;
  const style = { "--event-visual-accent": palette.accent, "--event-visual-tint": palette.tint } as CSSProperties;

  return (
    <div className={`eventVisual eventVisual--${variant} ${hasImage ? "eventVisual--image" : `eventVisual--cover${photo ? " eventVisual--photo" : ""}`} ${className}`.trim()}
      style={style} role={decorative || (hasImage && credit) ? undefined : "img"} aria-label={decorative || (hasImage && credit) ? undefined : label} aria-hidden={decorative ? true : undefined}
      title={hasImage && creditText ? creditText : undefined}>
      {hasImage && phonePick ? (
        <>
          <EventSlotImage imageRef={image} src={phonePick.variant.src} focus={phonePick.variant.focus}
            fit={phonePick.variant.format === null && measuredFit?.src === phonePick.variant.src ? measuredFit.fit : phonePick.fit}
            wide={widePick ? {
              src: widePick.variant.src, focus: widePick.variant.focus,
              fit: widePick.variant.format === null && measuredFit?.src === widePick.variant.src ? measuredFit.fit : widePick.fit
            } : null}
            width={variant === "detail" ? 1100 : variant === "compact" || slots.phone === "thumb" ? 130 : 520}
            alt={credit && !decorative ? `Grafika wydarzenia: ${event.title}` : ""} loading={loading} draggable={draggable}
            onError={() => setFailedSource(source)}
            onLoad={(loadEvent) => measureUnknown(loadEvent.currentTarget)} />
          {credit && variant === "detail" ? (
            <span className="eventVisualCredit">
              {illustrative ? "Zdjęcie ilustracyjne · " : null}Fot. {credit.author ? `${credit.author}, ` : ""}{credit.license}
              {credit.sourceUrl ? <>{" · "}<a href={credit.sourceUrl} target="_blank" rel="noopener noreferrer nofollow">{credit.sourceLabel}</a></> : null}
            </span>
          ) : illustrative ? <span className="eventVisualIllustrationNote">Zdjęcie ilustracyjne</span> : null}
        </>
      ) : (
        <div className="eventVisualCover">
          {photo ? <img ref={backdrop} className="eventVisualBackdrop" src={photo.url} alt="" width={1200} height={800} loading={loading} decoding="async" draggable={draggable}
            onError={() => setFailedBackdrop(photo.url)} /> : null}
          <span className="eventVisualOrbit" />
          <Icon className="eventVisualSymbol" strokeWidth={1.1} aria-hidden="true" />
          {variant === "detail" && photo ? (
            <div className="eventVisualDetailCaption">
              <span>Zdjęcie ilustracyjne</span>
              <span>Fot. {photo.author} · {photo.source.includes("pexels.com") ? "Pexels" : "Unsplash"}</span>
            </div>
          ) : photo ? <span className="eventVisualIllustrationNote">Zdjęcie ilustracyjne</span> : <Icon className="eventVisualCategoryIcon" strokeWidth={1.4} aria-hidden="true" />}
        </div>
      )}
    </div>
  );
}
