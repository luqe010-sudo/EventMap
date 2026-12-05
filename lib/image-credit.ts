// Credit of an image with a free licence chosen by the Event Engine (engine/src/media.ts).
// The engine stores it in the URL fragment of main_image_url ("#fot=…&lic=…&src=…"), which the
// browser never sends to the image server, so no extra database column is needed.

// "ilu=1" marks a photo of the theme or place chosen for an event without its own image (engine/src/openverse.ts):
// it is never presented as a photo of the event itself.

export type ImageCredit = { author: string | null; license: string; sourceUrl: string | null; sourceLabel: string; illustrative: boolean };

export function parseImageCredit(imageUrl: string | null | undefined): ImageCredit | null {
  if (!imageUrl) return null;
  const hashIndex = imageUrl.indexOf("#");
  if (hashIndex < 0) return null;
  const params = new URLSearchParams(imageUrl.slice(hashIndex + 1));
  const license = params.get("lic")?.trim();
  if (!license) return null;
  const rawSource = params.get("src")?.trim() ?? "";
  let sourceUrl: string | null = null;
  let sourceLabel = "źródło";
  try {
    const url = new URL(rawSource);
    if (url.protocol === "https:" || url.protocol === "http:") {
      sourceUrl = url.toString();
      sourceLabel = url.hostname.endsWith("wikimedia.org") ? "Wikimedia Commons" : url.hostname.replace(/^www\./, "");
    }
  } catch {
    sourceUrl = null;
  }
  return { author: params.get("fot")?.trim().slice(0, 120) || null, license: license.slice(0, 60), sourceUrl, sourceLabel, illustrative: params.get("ilu") === "1" };
}

/** The image URL without the credit fragment. */
export function imageSource(imageUrl: string): string {
  const hashIndex = imageUrl.indexOf("#");
  return hashIndex < 0 ? imageUrl : imageUrl.slice(0, hashIndex);
}
