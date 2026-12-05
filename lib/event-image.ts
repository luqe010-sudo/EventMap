// One image system for the whole site (docs/event-images.md).
//
// An event can carry two pictures: a landscape one (16:9) and a portrait one (4:5). Each place
// on the site (a "slot") prefers one of the two formats; with both uploaded every slot gets
// the picture made for it, the way ticket portals do it. Any other aspect ratio is accepted and
// filed under the nearer format, then cropped to it with the focal point the uploader chose.
// A picture shown in a slot of the other format is never cut down to fit: it is shown whole on
// a blurred copy of itself.
//
// Storage: everything travels in events.main_image_url, like the engine's image credit
// (lib/image-credit.ts). The base URL is the main picture (landscape when there is one); the URL
// fragment, which the browser never sends to the image server, carries its size and focal point
// and the second picture. No new Supabase column is needed; only this module knows the format.
//
//   https://…/main.jpg#w=1600&h=900&fy=40&v2=https%3A%2F%2F…%2Fposter.jpg&v2w=1200&v2h=1697&v2ft=c
//
// fx/fy: focal point in percent (50 when absent); ft=c: show the whole picture, never crop it.
//
// The engine credit keys (fot, lic, src, ilu) describe the main picture and are kept as they are.
// Pure helpers: no Supabase, no DOM, safe in client components and tests.

export type ImageFormat = "landscape" | "portrait";

/**
 * Sent by the event form's image field. Its slots are `image_<format>_file`, `_url`, `_width`,
 * `_height`, `_fx`, `_fy`; `image_previous` is the stored value (keeps the engine credit).
 */
export const EVENT_IMAGE_MARKER = "image_fields";

/** Width / height of each format. */
export const IMAGE_FORMAT_RATIO: Readonly<Record<ImageFormat, number>> = { landscape: 16 / 9, portrait: 4 / 5 };
export const IMAGE_FORMAT_LABEL: Readonly<Record<ImageFormat, string>> = { landscape: "Poziomy 16:9", portrait: "Pionowy 4:5" };
/** Recommended upload size of each format (2× the largest slot). */
export const IMAGE_FORMAT_SIZE: Readonly<Record<ImageFormat, { width: number; height: number }>> = {
  landscape: { width: 1600, height: 900 },
  portrait: { width: 1200, height: 1500 }
};

/** Focal point in percent of the picture (CSS object-position). */
export type FocalPoint = { x: number; y: number };
export const CENTER: FocalPoint = { x: 50, y: 50 };

export type EventImageVariant = {
  src: string;
  width: number | null;
  height: number | null;
  /** Null when the size is unknown (engine images, links saved before this system). */
  format: ImageFormat | null;
  focus: FocalPoint;
  /** The uploader chose to show the whole picture (no crop) also in its own format. */
  whole: boolean;
};

export type EventImageSet = {
  landscape: EventImageVariant | null;
  portrait: EventImageVariant | null;
  /** A picture of unknown size: its format is decided in the browser once it has loaded. */
  unknown: EventImageVariant | null;
};

/**
 * Places on the site and the format each one prefers. Every frame is 16:9 or 4:5
 * (app/image-frames.css):
 * - card: 16:9 carousel cards, similar events, map popups;
 * - banner: the 16:9 event page hero;
 * - poster: 4:5 poster cards ("Polecane");
 * - thumb: small 4:5 thumbnails beside text (list rows, saved events, map list); it crops any
 *   picture, because a thumbnail too small to read is better full than letterboxed.
 */
export type EventImageSlot = "card" | "banner" | "poster" | "thumb";

export const SLOT_RATIO: Readonly<Record<EventImageSlot, number>> = {
  card: IMAGE_FORMAT_RATIO.landscape,
  banner: IMAGE_FORMAT_RATIO.landscape,
  poster: IMAGE_FORMAT_RATIO.portrait,
  thumb: IMAGE_FORMAT_RATIO.portrait
};

const SLOT_FORMAT: Readonly<Record<EventImageSlot, ImageFormat>> = {
  card: "landscape", banner: "landscape", poster: "portrait", thumb: "portrait"
};

/** cover: fill the frame, cropped around the focal point. contain: whole picture on its blurred copy. */
export type ImageFit = "cover" | "contain";
export type SlotImage = { variant: EventImageVariant; fit: ImageFit; ratio: number };

const CREDIT_KEYS = ["fot", "lic", "src", "ilu"] as const;
const MAX_SIDE = 20_000;

/** The nearer of the two formats, compared on a log scale (2:1 and 1:2 are equally far from 1:1). */
export function nearestImageFormat(width: number, height: number): ImageFormat {
  const ratio = Math.log(width / height);
  return Math.abs(ratio - Math.log(IMAGE_FORMAT_RATIO.landscape)) <= Math.abs(ratio - Math.log(IMAGE_FORMAT_RATIO.portrait))
    ? "landscape" : "portrait";
}

/** Share of the picture (0–1) lost when it is cropped to `ratio`. */
export function cropLoss(width: number, height: number, ratio: number): number {
  const own = width / height;
  return own > ratio ? 1 - ratio / own : 1 - own / ratio;
}

function readSide(value: string | null): number | null {
  const side = Number(value);
  return Number.isInteger(side) && side > 0 && side <= MAX_SIDE ? side : null;
}

function readPercent(value: string | null): number {
  const percent = Number(value);
  return value !== null && value !== "" && Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : 50;
}

function httpUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:" ? trimmed : null;
  } catch {
    return null;
  }
}

function variantOf(params: URLSearchParams, prefix: string, src: string): EventImageVariant {
  const width = readSide(params.get(`${prefix}w`));
  const height = readSide(params.get(`${prefix}h`));
  return {
    src, width, height,
    focus: { x: readPercent(params.get(`${prefix}fx`)), y: readPercent(params.get(`${prefix}fy`)) },
    whole: params.get(`${prefix}ft`) === "c",
    format: width && height ? nearestImageFormat(width, height) : null
  };
}

function splitFragment(value: string): { base: string; params: URLSearchParams } {
  const hashIndex = value.indexOf("#");
  return hashIndex < 0
    ? { base: value, params: new URLSearchParams() }
    : { base: value.slice(0, hashIndex), params: new URLSearchParams(value.slice(hashIndex + 1)) };
}

/** The pictures stored in events.main_image_url. */
export function parseEventImages(mainImageUrl: string | null | undefined): EventImageSet {
  const set: EventImageSet = { landscape: null, portrait: null, unknown: null };
  const raw = mainImageUrl?.trim();
  if (!raw) return set;
  const { base, params } = splitFragment(raw);
  if (!base) return set;
  const variants = [variantOf(params, "", base)];
  const second = httpUrl(params.get("v2"));
  if (second) variants.push(variantOf(params, "v2", second));
  for (const variant of variants) {
    if (variant.format && !set[variant.format]) set[variant.format] = variant;
    else if (!set.unknown) set.unknown = variant;
  }
  return set;
}

/** True when the set holds no picture at all. */
export function isEmptyImageSet(set: EventImageSet): boolean {
  return !set.landscape && !set.portrait && !set.unknown;
}

export type ImageInput = { src: string; width: number | null; height: number | null; focus?: FocalPoint; whole?: boolean };

/**
 * events.main_image_url for a landscape and/or portrait picture. `previous` is the stored value:
 * its engine credit stays when the main picture is unchanged. Null when there is no picture.
 */
export function serializeEventImages(
  { landscape, portrait }: { landscape: ImageInput | null; portrait: ImageInput | null },
  previous?: string | null
): string | null {
  const main = landscape ?? portrait;
  if (!main) return null;
  const second = landscape && portrait ? portrait : null;
  const mainBase = splitFragment(main.src.trim()).base;
  const params = new URLSearchParams();
  const old = previous ? splitFragment(previous.trim()) : null;
  if (old && old.base === mainBase) {
    for (const key of CREDIT_KEYS) {
      const value = old.params.get(key);
      if (value !== null) params.set(key, value);
    }
  }
  writeVariant(params, "", main);
  if (second) {
    params.set("v2", splitFragment(second.src.trim()).base);
    writeVariant(params, "v2", second);
  }
  const fragment = params.toString();
  return fragment ? `${mainBase}#${fragment}` : mainBase;
}

function writeVariant(params: URLSearchParams, prefix: string, image: ImageInput) {
  if (image.width && image.height) {
    params.set(`${prefix}w`, String(image.width));
    params.set(`${prefix}h`, String(image.height));
  }
  const focus = image.focus ?? CENTER;
  if (Math.round(focus.x) !== 50) params.set(`${prefix}fx`, String(Math.round(focus.x)));
  if (Math.round(focus.y) !== 50) params.set(`${prefix}fy`, String(Math.round(focus.y)));
  if (image.whole) params.set(`${prefix}ft`, "c");
}

/**
 * The picture for a slot and how to fit it:
 * 1. the picture in the slot's format, cropped (cover) unless its uploader asked for the whole
 *    picture — a thumb crops any known picture;
 * 2. else the other format, shown whole on its blur (contain);
 * 3. else a picture of unknown size: contain until the browser knows its size (resolveMeasuredFit).
 */
export function pickSlotImage(set: EventImageSet, slot: EventImageSlot): SlotImage | null {
  const ratio = SLOT_RATIO[slot];
  const preferred = SLOT_FORMAT[slot];
  const other: ImageFormat = preferred === "landscape" ? "portrait" : "landscape";
  if (set[preferred]) return { variant: set[preferred]!, fit: set[preferred]!.whole ? "contain" : "cover", ratio };
  if (set[other]) return { variant: set[other]!, fit: slot === "thumb" && !set[other]!.whole ? "cover" : "contain", ratio };
  if (set.unknown) return { variant: set.unknown, fit: "contain", ratio };
  return null;
}

/** Fit of a picture of unknown size once the browser has loaded it. */
export function resolveMeasuredFit(slot: EventImageSlot, width: number, height: number): ImageFit {
  if (!width || !height) return "contain";
  if (slot === "thumb") return "cover";
  return nearestImageFormat(width, height) === SLOT_FORMAT[slot] ? "cover" : "contain";
}

export function objectPosition(focus: FocalPoint): string {
  return `${focus.x}% ${focus.y}%`;
}

/**
 * A Cloudinary upload delivered in a modern format, compressed and no wider than `width`.
 * Any other URL is returned unchanged. The crop itself stays in CSS (object-position), so the
 * stored original keeps every pixel and the focal point can be moved later.
 */
export function sizedImageUrl(src: string, width: number): string {
  const marker = "/image/upload/";
  try {
    const url = new URL(src);
    if (url.hostname !== "res.cloudinary.com" || !url.pathname.includes(marker)) return src;
    const [head, tail] = url.pathname.split(marker);
    if (/^(?:[a-z]{1,3}_[^/]+,?)+\//.test(tail)) return src;
    url.pathname = `${head}${marker}f_auto,q_auto,c_limit,w_${Math.round(width)}/${tail}`;
    return url.toString();
  } catch {
    return src;
  }
}
