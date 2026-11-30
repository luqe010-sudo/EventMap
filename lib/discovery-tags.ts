export const PUBLIC_DISCOVERY_TAG_SELECT = "classificationTags:event_tags(tag:tags(slug))";

export type DiscoveryTagJoin = { tag: { slug: string } | null };

export function readDiscoveryTagSlugs(joins?: readonly DiscoveryTagJoin[] | null): string[] {
  return (joins ?? []).flatMap(({ tag }) => tag?.slug ? [tag.slug] : []);
}
