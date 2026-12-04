import type { ComponentType } from "react";
import { Clapperboard, Dices, Drama, GraduationCap, HeartHandshake, Mountain, Music, Palette, Smile, Tent, UtensilsCrossed, Wheat } from "lucide-react";
import CategoryIcon from "@/components/CategoryIcon";
import type { CategoryOption } from "@/lib/events";
import { toPluralCategoryName, toPluralCategorySlug, toSlug } from "@/lib/slugs";

/**
 * One look per category for every public category control (search chips, side menu, map filters):
 * hand-drawn icons, colours and short labels for some categories, the database icon and colour for the rest.
 * The categories added by the taxonomy migration (docs/category-taxonomy-plan.md) use the same icons
 * and colours as their database rows, so they look the same before the rows carry an icon.
 */
type Look = { slug: string; icon: ComponentType<{ size?: number }>; color: string; label?: string };

export const CATEGORY_LOOK: Look[] = [
  { slug: "koncerty", icon: Music, color: "#f25ea8" },
  { slug: "festyny", icon: Tent, color: "#ffc52e" },
  { slug: "dozynki", icon: Wheat, color: "#ffb619" },
  { slug: "sport", icon: RunningIcon, color: "#00a5ff" },
  { slug: "kultura", icon: TheaterMaskIcon, color: "#dc59f7" },
  { slug: "rodzinne", icon: Smile, color: "#ffd34a", label: "Dla dzieci" },
  { slug: "teatr", icon: Drama, color: "#e0567a" },
  { slug: "wystawy", icon: Palette, color: "#14b8a6" },
  { slug: "kino", icon: Clapperboard, color: "#f43f5e" },
  { slug: "warsztaty", icon: GraduationCap, color: "#0ea5e9" },
  { slug: "turystyka", icon: Mountain, color: "#16a34a" },
  { slug: "kulinaria", icon: UtensilsCrossed, color: "#ea580c" },
  { slug: "gry", icon: Dices, color: "#a855f7" },
  // Tag buttons (lib/event-tags.ts): their slug is "tag/<tag>".
  { slug: "tag/dla-dzieci", icon: Smile, color: "#ffd34a" },
  { slug: "tag/charytatywne", icon: HeartHandshake, color: "#ef4444" },
  { slug: "charytatywne", icon: HeartHandshake, color: "#ef4444" }
];

export function categoryOptionSlug(option: Pick<CategoryOption, "slug" | "name">) {
  return toPluralCategorySlug(option.slug || toSlug(option.name));
}

export function findCategoryLook(option: Pick<CategoryOption, "slug" | "name">) {
  const slug = categoryOptionSlug(option);
  return CATEGORY_LOOK.find((look) => look.slug === slug) ?? null;
}

export function categoryLookColor(option: Pick<CategoryOption, "slug" | "name" | "color">, fallback = "var(--brand)") {
  return findCategoryLook(option)?.color ?? option.color ?? fallback;
}

export function categoryLookLabel(option: Pick<CategoryOption, "slug" | "name">) {
  return findCategoryLook(option)?.label || toPluralCategoryName(option.name);
}

export function CategoryLookIcon({ option, size = 18 }: { option: Pick<CategoryOption, "slug" | "name" | "icon">; size?: number }) {
  const Icon = findCategoryLook(option)?.icon;
  return Icon ? <Icon size={size} aria-hidden="true" /> : <CategoryIcon iconName={option.icon} size={size} />;
}

export function TheaterMaskIcon({ size = 21 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4.5 4.8c5-1.9 10-1.9 15 0v6.9c0 4.7-3.2 8-7.5 9.3-4.3-1.3-7.5-4.6-7.5-9.3V4.8Z" /><path d="M7.7 9.9c.9-.8 2.2-.9 3.1-.1M13.2 9.8c.9-.8 2.2-.7 3.1.1M8.9 15.7c1.8-1.5 4.4-1.5 6.2 0" /></svg>;
}

export function RunningIcon({ size = 21 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="16.5" cy="3.5" r="2" /><path d="m8 9 4-3 4 5 4-1M12 6l-2 7 4 3-2 5M10 13l-4 4H2M5 7h3M3 11h3" /></svg>;
}
