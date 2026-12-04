import Link from "next/link";
import type { EventItem } from "@/lib/events";
import { eventHashtags } from "@/lib/event-tags";

type EventHashtagsProps = {
  event: Pick<EventItem, "title" | "short_description" | "startDate" | "endDate" | "is_all_day" | "categorySlug" | "tags" | "price_type" | "price">;
  /** Cards sit inside a link: plain text, at most `limit`. The page: every hashtag, as links. */
  variant: "card" | "page";
  limit?: number;
  className?: string;
};

/** Hashtags of an event (docs/category-taxonomy-plan.md): 2–3 on a card, all and clickable on its page. */
export default function EventHashtags({ event, variant, limit = 3, className }: EventHashtagsProps) {
  // #Bezpłatne is left out: the price (card) and the "Bezpłatne" chip (page) already say it.
  const all = eventHashtags(event).filter((hashtag) => hashtag.key !== "free");
  const hashtags = variant === "card" ? all.slice(0, limit) : all;
  if (!hashtags.length) return null;
  const classes = `eventHashtags eventHashtags--${variant}${className ? ` ${className}` : ""}`;
  if (variant === "card") {
    return (
      <p className={classes}>
        {hashtags.map((hashtag) => <span key={hashtag.key}>{hashtag.label}</span>)}
      </p>
    );
  }
  return (
    <ul className={classes} aria-label="Hasztagi">
      {hashtags.map((hashtag) => (
        <li key={hashtag.key}>
          {hashtag.href ? <Link href={hashtag.href}>{hashtag.label}</Link> : <span>{hashtag.label}</span>}
        </li>
      ))}
    </ul>
  );
}
