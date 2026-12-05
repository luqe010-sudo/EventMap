"use client";

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import { ImagePlus, Link2, RotateCcw, Trash2 } from "lucide-react";
import EventSlotImage from "@/components/EventSlotImage";
import {
  CENTER, EVENT_IMAGE_MARKER, IMAGE_FORMAT_LABEL, IMAGE_FORMAT_RATIO, IMAGE_FORMAT_SIZE,
  cropLoss, nearestImageFormat, parseEventImages, pickSlotImage,
  type EventImageSet, type EventImageSlot, type FocalPoint, type ImageFormat
} from "@/lib/event-image";

type Slot = {
  /** What the frame shows: an object URL for a chosen file, else the link. */
  preview: string;
  /** Link sent in image_<format>_url; empty for a file (the file input carries it). */
  url: string;
  fileName: string | null;
  width: number | null;
  height: number | null;
  focus: FocalPoint;
  /** Show the whole picture on its blur instead of cropping it (posters with text near the edges). */
  whole: boolean;
};

type Slots = Record<ImageFormat, Slot | null>;

type Props = {
  /** events.main_image_url of the edited event. */
  initialValue?: string | null;
  fieldErrors: Partial<Record<string, string>>;
  /** Called with the picture each preview slot would show (for the form's live preview). */
  onChange?: (set: EventImageSet) => void;
};

const FORMATS: ImageFormat[] = ["landscape", "portrait"];
const ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/avif";
const OTHER: Record<ImageFormat, ImageFormat> = { landscape: "portrait", portrait: "landscape" };

function measure(src: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth && image.naturalHeight ? { width: image.naturalWidth, height: image.naturalHeight } : null);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function initialSlots(value: string | null | undefined): { slots: Slots; pending: string | null } {
  const set = parseEventImages(value);
  const toSlot = (variant: EventImageSet["landscape"]): Slot | null => variant
    ? { preview: variant.src, url: variant.src, fileName: null, width: variant.width, height: variant.height, focus: variant.focus, whole: variant.whole }
    : null;
  return { slots: { landscape: toSlot(set.landscape), portrait: toSlot(set.portrait) }, pending: set.unknown?.src ?? null };
}

/** Converts the slots to the set the site's slots read (lib/event-image.ts pickSlotImage). */
export function slotsToImageSet(slots: Slots): EventImageSet {
  const variant = (slot: Slot | null, format: ImageFormat) => slot
    ? { src: slot.preview, width: slot.width, height: slot.height, focus: slot.focus, whole: slot.whole, format }
    : null;
  return { landscape: variant(slots.landscape, "landscape"), portrait: variant(slots.portrait, "portrait"), unknown: null };
}

/**
 * Event artwork in two formats. One picture is enough: it is filed under the nearer format and
 * the site shows it whole on a blur where the other format is needed. Drag the picture inside
 * its frame (or use the arrow keys) to choose what the crop keeps.
 */
export default function EventImageField({ initialValue, fieldErrors, onChange }: Props) {
  const initial = useRef(initialSlots(initialValue));
  const [slots, setSlots] = useState<Slots>(initial.current.slots);
  const [notice, setNotice] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState<Record<ImageFormat, boolean>>({ landscape: false, portrait: false });
  const [dragOver, setDragOver] = useState<ImageFormat | null>(null);
  const fileInputs = { landscape: useRef<HTMLInputElement>(null), portrait: useRef<HTMLInputElement>(null) };
  const objectUrls = useRef<string[]>([]);
  /** The file each slot holds; restores a slot's input when a new pick lands in the other slot. */
  const chosenFiles = useRef<Record<ImageFormat, File | null>>({ landscape: null, portrait: null });
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => { onChangeRef.current?.(slotsToImageSet(slots)); }, [slots]);
  useEffect(() => () => objectUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  // A picture saved without its size (engine images, older links): measure it, then file it.
  useEffect(() => {
    const pending = initial.current.pending;
    if (!pending) return;
    let active = true;
    void measure(pending).then((size) => {
      if (!active) return;
      setSlots((current) => {
        const format = size ? nearestImageFormat(size.width, size.height) : "landscape";
        const target = current[format] ? OTHER[format] : format;
        if (current[target]) return current;
        return { ...current, [target]: { preview: pending, url: pending, fileName: null, width: size?.width ?? null, height: size?.height ?? null, focus: CENTER, whole: false } };
      });
    });
    return () => { active = false; };
  }, []);

  function setFileInput(format: ImageFormat, file: File | null) {
    chosenFiles.current[format] = file;
    const input = fileInputs[format].current;
    if (!input) return;
    const transfer = new DataTransfer();
    if (file) transfer.items.add(file);
    input.files = transfer.files;
  }

  /** Puts a picture in the nearer format's slot when that one is free, else where it was dropped. */
  async function place(requested: ImageFormat, source: { file: File } | { url: string }) {
    const preview = "file" in source ? URL.createObjectURL(source.file) : source.url;
    if ("file" in source) objectUrls.current.push(preview);
    const size = await measure(preview);
    if (!size) {
      if ("file" in source) setFileInput(requested, chosenFiles.current[requested]);
      setNotice("Nie udało się odczytać obrazu. Sprawdź plik lub link.");
      return;
    }
    const nearest = nearestImageFormat(size.width, size.height);
    const target = nearest !== requested && !slots[nearest] ? nearest : requested;
    // The picked file sits in the requested slot's input; a slot that keeps its own picture gets its file back.
    if (target !== requested) setFileInput(requested, chosenFiles.current[requested]);
    setFileInput(target, "file" in source ? source.file : null);
    setNotice(target !== requested
      ? `To obraz ${nearest === "portrait" ? "pionowy" : "poziomy"}, więc trafił do formatu ${IMAGE_FORMAT_LABEL[target]}.`
      : nearest !== requested
        ? `Ten obraz jest ${nearest === "portrait" ? "pionowy" : "poziomy"}. Kadr pokaże tylko jego część; ustaw go, przeciągając obraz.`
        : null);
    setSlots((current) => ({
      ...current,
      [target]: {
        preview, url: "file" in source ? "" : source.url, fileName: "file" in source ? source.file.name : null,
        width: size.width, height: size.height, focus: CENTER, whole: false
      }
    }));
    setLinkOpen((current) => ({ ...current, [requested]: false }));
  }

  function remove(format: ImageFormat) {
    setFileInput(format, null);
    setSlots((current) => ({ ...current, [format]: null }));
    setNotice(null);
  }

  function setFocus(format: ImageFormat, focus: FocalPoint) {
    setSlots((current) => current[format] ? { ...current, [format]: { ...current[format]!, focus } } : current);
  }

  function setWhole(format: ImageFormat, whole: boolean) {
    setSlots((current) => current[format] ? { ...current, [format]: { ...current[format]!, whole } } : current);
  }

  function onDrop(format: ImageFormat, event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragOver(null);
    const file = event.dataTransfer.files?.[0];
    if (file && file.type.startsWith("image/")) void place(format, { file });
  }

  const set = slotsToImageSet(slots);
  const hasAny = Boolean(slots.landscape || slots.portrait);

  return (
    <div className="eventImageField">
      <input type="hidden" name={EVENT_IMAGE_MARKER} value="1" />
      <input type="hidden" name="image_previous" value={initialValue ?? ""} />
      <div className="eventImageSlots">
        {FORMATS.map((format) => {
          const slot = slots[format];
          const loss = slot?.width && slot.height ? cropLoss(slot.width, slot.height, IMAGE_FORMAT_RATIO[format]) : 0;
          const errorId = `event-error-image_${format}`;
          const error = fieldErrors[`image_${format}_file`] ?? fieldErrors[`image_${format}_url`];
          return (
            <div key={format} className={`eventImageSlot eventImageSlot--${format}`}>
              <div className="eventImageSlotHead">
                <strong>{IMAGE_FORMAT_LABEL[format]}</strong>
                <span>{format === "landscape" ? "karty, karuzele, strona wydarzenia, mapa" : "plakat: miniatury i widoki plakatowe"}</span>
              </div>
              {slot ? (
                <FocusFrame format={format} slot={slot} onFocus={(focus) => setFocus(format, focus)} />
              ) : (
                <label className={`eventImageDrop${dragOver === format ? " is-over" : ""}`}
                  onDragOver={(event) => { event.preventDefault(); setDragOver(format); }}
                  onDragLeave={() => setDragOver(null)} onDrop={(event) => onDrop(format, event)}>
                  <ImagePlus size={26} strokeWidth={1.6} aria-hidden="true" />
                  <span className="eventImageDropTitle">Przeciągnij plik lub <u>wybierz z dysku</u></span>
                  <span className="eventImageDropHint">
                    Najlepiej {IMAGE_FORMAT_SIZE[format].width}×{IMAGE_FORMAT_SIZE[format].height} px. JPG, PNG, WebP, do 5 MB
                  </span>
                  <span className="srOnly">{`Wgraj obraz w formacie ${IMAGE_FORMAT_LABEL[format]}`}</span>
                </label>
              )}
              <input ref={fileInputs[format]} className="eventImageFileInput" type="file" name={`image_${format}_file`} accept={ACCEPT}
                aria-label={`Plik: ${IMAGE_FORMAT_LABEL[format]}`} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
                tabIndex={slot ? -1 : 0}
                onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void place(format, { file }); }} />
              <input type="hidden" name={`image_${format}_url`} value={slot?.url ?? ""} />
              <input type="hidden" name={`image_${format}_width`} value={slot?.width ?? ""} />
              <input type="hidden" name={`image_${format}_height`} value={slot?.height ?? ""} />
              <input type="hidden" name={`image_${format}_fx`} value={slot ? Math.round(slot.focus.x) : ""} />
              <input type="hidden" name={`image_${format}_fy`} value={slot ? Math.round(slot.focus.y) : ""} />
              <input type="hidden" name={`image_${format}_whole`} value={slot?.whole ? "1" : ""} />
              <div className="eventImageSlotMeta">
                {slot ? (
                  <>
                    <span className="eventImageSlotInfo">
                      {slot.fileName ? <span className="eventImageSlotFile">{slot.fileName}</span> : null}
                      {slot.width && slot.height ? `${slot.width}×${slot.height}` : "Rozmiar nieznany"}
                      {loss <= 0.02 ? " · pasuje" : slot.whole ? " · cały obraz" : ` · kadr pokazuje ${Math.round((1 - loss) * 100)}%`}
                      {slot.width && slot.width < IMAGE_FORMAT_SIZE[format].width / 2 ? " · mała rozdzielczość" : ""}
                    </span>
                    {loss > 0.02 ? (
                      <button type="button" className={`eventImageTextButton${slot.whole ? " is-active" : ""}`} aria-pressed={slot.whole}
                        onClick={() => setWhole(format, !slot.whole)} title="Pokaż cały obraz na rozmytym tle, bez przycinania">
                        Cały obraz
                      </button>
                    ) : null}
                    {loss > 0.02 && !slot.whole ? (
                      <button type="button" className="eventImageIconButton" onClick={() => setFocus(format, CENTER)} title="Wyśrodkuj kadr">
                        <RotateCcw size={15} aria-hidden="true" /><span className="srOnly">Wyśrodkuj kadr</span>
                      </button>
                    ) : null}
                    <button type="button" className="eventImageTextButton" onClick={() => fileInputs[format].current?.click()}>Zmień</button>
                    <button type="button" className="eventImageIconButton" onClick={() => remove(format)} title="Usuń obraz">
                      <Trash2 size={15} aria-hidden="true" /><span className="srOnly">{`Usuń obraz ${IMAGE_FORMAT_LABEL[format]}`}</span>
                    </button>
                  </>
                ) : linkOpen[format] ? (
                  <LinkInput onSubmit={(url) => void place(format, { url })} onCancel={() => setLinkOpen((current) => ({ ...current, [format]: false }))} />
                ) : (
                  <button type="button" className="eventImageTextButton" onClick={() => setLinkOpen((current) => ({ ...current, [format]: true }))}>
                    <Link2 size={15} aria-hidden="true" /> albo wklej link
                  </button>
                )}
              </div>
              {error ? <span id={errorId} className="formError">{error}</span> : null}
            </div>
          );
        })}
      </div>
      <p className="eventImageNotice" aria-live="polite">{notice}</p>
      {hasAny ? <SlotPreviews set={set} /> : (
        <p className="formHint">
          Wystarczy jedna grafika. Bez grafiki pokażemy oprawę kategorii ze zdjęciem ilustracyjnym. Publikuj tylko materiały, do których masz prawa.
        </p>
      )}
    </div>
  );
}

function LinkInput({ onSubmit, onCancel }: { onSubmit: (url: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState("");
  const submit = () => { if (/^https?:\/\/\S+$/i.test(value.trim())) onSubmit(value.trim()); };
  return (
    <span className="eventImageLink">
      {/* No name: the slot's hidden input sends the link once it is loaded and measured. */}
      <input type="url" value={value} placeholder="https://…" aria-label="Link do obrazu" autoFocus
        onChange={(event) => setValue(event.currentTarget.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); submit(); } if (event.key === "Escape") onCancel(); }} />
      <button type="button" className="eventImageTextButton" onClick={submit}>Dodaj</button>
    </span>
  );
}

/** The slot's frame; drag the picture or use the arrow keys to move the crop. */
function FocusFrame({ format, slot, onFocus }: { format: ImageFormat; slot: Slot; onFocus: (focus: FocalPoint) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; focus: FocalPoint; overflowX: number; overflowY: number } | null>(null);
  const loss = slot.width && slot.height ? cropLoss(slot.width, slot.height, IMAGE_FORMAT_RATIO[format]) : 0;
  const movable = loss > 0.02 && !slot.whole;

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!movable || !frame.current || !slot.width || !slot.height) return;
    const { width, height } = frame.current.getBoundingClientRect();
    const scale = Math.max(width / slot.width, height / slot.height);
    drag.current = { x: event.clientX, y: event.clientY, focus: slot.focus, overflowX: slot.width * scale - width, overflowY: slot.height * scale - height };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start) return;
    const clamp = (value: number) => Math.min(100, Math.max(0, value));
    onFocus({
      x: start.overflowX > 1 ? clamp(start.focus.x - ((event.clientX - start.x) / start.overflowX) * 100) : start.focus.x,
      y: start.overflowY > 1 ? clamp(start.focus.y - ((event.clientY - start.y) / start.overflowY) * 100) : start.focus.y
    });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 20 : 5;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move || !movable) return;
    event.preventDefault();
    const clamp = (value: number) => Math.min(100, Math.max(0, value));
    onFocus({ x: clamp(slot.focus.x + move[0]), y: clamp(slot.focus.y + move[1]) });
  }

  return (
    <div ref={frame} className={`eventImageFrame${movable ? " is-movable" : ""}`} style={{ aspectRatio: String(IMAGE_FORMAT_RATIO[format]) }}
      tabIndex={movable ? 0 : undefined} role={movable ? "group" : undefined}
      aria-label={movable ? `Kadr ${IMAGE_FORMAT_LABEL[format]}: przesuń strzałkami` : undefined}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      onKeyDown={onKeyDown}>
      <EventSlotImage src={slot.preview} fit={slot.whole ? "contain" : "cover"} focus={slot.focus} width={600} draggable={false} />
      {movable ? <span className="eventImageFrameHint">Przeciągnij, aby wykadrować</span> : null}
    </div>
  );
}

const PREVIEW_SLOTS: Array<{ slot: EventImageSlot; label: string }> = [
  // The banner is the same 16:9 frame as the card, so one preview shows both.
  { slot: "card", label: "Karuzele, strona wydarzenia, mapa" },
  { slot: "poster", label: "Polecane" },
  { slot: "thumb", label: "Lista wydarzeń (kadr)" }
];

/** How the site's slots will show the pictures, using the same rules as EventVisual. */
function SlotPreviews({ set }: { set: EventImageSet }) {
  const missing = !set.landscape ? "poziomą" : !set.portrait ? "pionową" : null;
  return (
    <div className="eventImagePreviews" aria-label="Podgląd grafiki w różnych miejscach portalu">
      <p className="eventImagePreviewsTitle">
        Tak pokażemy grafikę w różnych miejscach portalu.
        {missing ? ` Dodaj też wersję ${missing}, żeby ${missing === "poziomą" ? "karuzele i strona wydarzenia" : "karty polecanych"} były wypełnione bez rozmytych pasów.` : ""}
      </p>
      {PREVIEW_SLOTS.map(({ slot, label }) => {
        const picked = pickSlotImage(set, slot);
        if (!picked) return null;
        return (
          <figure key={slot} className={`eventImagePreview eventImagePreview--${slot}`}>
            <div className="eventImagePreviewFrame" style={{ aspectRatio: String(picked.ratio) }}>
              <EventSlotImage src={picked.variant.src} fit={picked.fit} focus={picked.variant.focus} width={240} draggable={false} />
            </div>
            <figcaption>
              {label}
              {picked.fit === "contain" ? <span>całość na rozmytym tle</span> : null}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}
