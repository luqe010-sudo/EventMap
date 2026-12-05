import type { CSSProperties, Ref, SyntheticEvent } from "react";
import { WIDE_LAYOUT_QUERY } from "@/lib/breakpoints";
import { objectPosition, sizedImageUrl, type FocalPoint, type ImageFit } from "@/lib/event-image";

type Art = { src: string; fit: ImageFit; focus: FocalPoint };

type Props = Art & {
  /** A different picture or fit from 1024 px up (art direction, e.g. a banner on phones, a thumb on desktop). */
  wide?: Art | null;
  /** Largest rendered width in CSS pixels (Cloudinary delivers about twice that). */
  width?: number;
  alt?: string;
  loading?: "lazy" | "eager";
  className?: string;
  draggable?: boolean;
  onLoad?: (event: SyntheticEvent<HTMLImageElement>) => void;
  onError?: () => void;
  imageRef?: Ref<HTMLImageElement>;
};

/**
 * One picture inside a slot frame (lib/event-image.ts). cover: fills the frame, cropped around
 * the focal point. contain: the whole picture over a blurred, enlarged copy of itself, so a
 * poster in a landscape frame keeps every line of text and still fills the frame.
 * With `wide`, a <picture> switches the file at the wide layout and CSS switches the fit.
 */
export default function EventSlotImage({ src, fit, focus, wide, width = 800, alt = "", loading = "lazy", className = "", draggable, onLoad, onError, imageRef }: Props) {
  const art = wide && (wide.src !== src || wide.fit !== fit || objectPosition(wide.focus) !== objectPosition(focus)) ? wide : null;
  const needsBlur = fit === "contain" || art?.fit === "contain";
  const style = {
    "--slot-position": objectPosition(focus),
    ...(art ? { "--slot-position-wide": objectPosition(art.focus) } : {})
  } as CSSProperties;
  const classes = [
    "eventSlotImage", `eventSlotImage--${fit}`,
    art ? `eventSlotImage--art eventSlotImage--wide-${art.fit}` : "",
    className
  ].filter(Boolean).join(" ");
  return (
    <span className={classes} style={style}>
      {needsBlur ? (
        <picture className="eventSlotImageBlur">
          {art && art.src !== src ? <source media={WIDE_LAYOUT_QUERY} srcSet={sizedImageUrl(art.src, 160)} /> : null}
          <img src={sizedImageUrl(src, 160)} alt="" loading={loading} decoding="async" draggable={false} />
        </picture>
      ) : null}
      <picture className="eventSlotImagePicture">
        {art && art.src !== src ? <source media={WIDE_LAYOUT_QUERY} srcSet={sizedImageUrl(art.src, width * 2)} /> : null}
        <img ref={imageRef} className="eventSlotImageMain" src={sizedImageUrl(src, width * 2)} alt={alt} loading={loading} decoding="async"
          draggable={draggable} onLoad={onLoad} onError={onError} />
      </picture>
    </span>
  );
}
