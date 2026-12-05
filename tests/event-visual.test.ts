import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import EventVisual from "../components/EventVisual";

const event = {
  title: "Rodzinny poranek <razem>", main_image_url: null, startDate: "2026-11-07T10:00:00Z",
  city: "Łódź", category: "Rodzinne", categorySlug: "rodzinne", is_all_day: false
};

it("missing artwork uses a labelled local category photo without duplicating the event facts", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, { event, variant: "detail" }));
  expect(html).toContain("eventVisual--cover");
  expect(html).toContain('src="/images/editorial/blocks.jpg"');
  expect(html).toContain("Zdjęcie ilustracyjne");
  expect(html).not.toContain("Rodzinny poranek");
  expect(html).not.toContain("7 lis 2026");
  expect(html).not.toContain("11:00");
  expect(html).not.toContain("Łódź");
  expect(html).not.toContain('src="https://');
  expect(html).toContain('aria-hidden="true"');
});

it("a real source is preserved and the presentation identifies it as event artwork", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, {
    event: { ...event, main_image_url: "  https://example.org/official-poster.jpg  " }, decorative: false
  }));
  expect(html).toContain("eventVisual--image");
  expect(html).toContain('src="https://example.org/official-poster.jpg"');
  expect(html).toContain('role="img" aria-label="Grafika wydarzenia:');
  expect(html).not.toContain("eventVisualCover");
});

it("whitespace artwork and unknown categories receive a labelled local photo with accessible event facts", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, {
    event: { ...event, main_image_url: "  ", categorySlug: "nowa-kategoria" }, decorative: false, variant: "detail"
  }));
  expect(html).toContain("eventVisual--detail eventVisual--cover");
  expect(html).toContain('role="img"');
  expect(html).toContain("Rodzinny poranek &lt;razem&gt;. 7 lis 2026, 11:00. Łódź.");
  expect(html).toContain("eventVisual--photo");
  expect(html).toContain("Zdjęcie ilustracyjne");
  expect(html).not.toContain('src="https://');
});

it("all-day events never invent a midnight start in the detail cover", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, is_all_day: true }, variant: "detail", decorative: false }));
  expect(html).toContain("Cały dzień");
  expect(html).not.toContain("11:00");
});

it.each(["card", "compact", "detail"] as const)("%s covers leave event text to the adjacent card body", (variant) => {
  const html = renderToStaticMarkup(createElement(EventVisual, { event, variant }));
  expect(html).toContain('src="/images/editorial/blocks.jpg"');
  expect(html).toContain("Zdjęcie ilustracyjne");
  expect(html).not.toContain(event.title);
  expect(html).not.toContain("eventVisualHeadline");
  expect(html).not.toContain("eventVisualFooter");
  expect(html).not.toContain("Łódź");
});

it("card photos remain clearly labelled without repeating the title", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, title: "Szydełkiem i włóczką" } }));
  expect(html).toContain('src="/images/editorial/craft.jpg"');
  expect(html).toContain("Zdjęcie ilustracyjne");
  expect(html).not.toContain("Szydełkiem i włóczką");
  expect(html).not.toContain("eventVisualHeadline");
});

it("thematic photos are local and explicitly illustrative, with a plain credit on details", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, {
    event: { ...event, title: "Szydełkiem i włóczką" }, decorative: false, variant: "detail"
  }));
  expect(html).toContain("eventVisual--photo");
  expect(html).toContain('src="/images/editorial/craft.jpg"');
  expect(html).toContain("Zdjęcie ilustracyjne");
  expect(html).toContain("Fot. Kelly Sikkema · Unsplash");
  expect(html).toContain('width="1200" height="800"');
  expect(html).not.toContain("<a");
  expect(html).not.toContain('src="https://');
});

it("an existing uploaded image takes precedence over a thematic photo", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, {
    event: { ...event, title: "Szydełkiem i włóczką", main_image_url: "https://example.org/craft-poster.jpg" }
  }));
  expect(html).toContain('src="https://example.org/craft-poster.jpg"');
  expect(html).not.toContain("/images/editorial/");
  expect(html).not.toContain("Zdjęcie ilustracyjne");
});

it("a freely licensed engine image shows its credit and loads without the credit fragment", () => {
  const url = "https://upload.wikimedia.org/thumb/Filharmonia.jpg/1280px-Filharmonia.jpg#fot=Jan+Kowalski&lic=CC+BY-SA+4.0&src=https%3A%2F%2Fcommons.wikimedia.org%2Fwiki%2FFile%3AFilharmonia.jpg";
  const html = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, main_image_url: url }, decorative: false, variant: "detail" }));
  expect(html).toContain('src="https://upload.wikimedia.org/thumb/Filharmonia.jpg/1280px-Filharmonia.jpg"');
  expect(html).not.toContain("#fot=");
  expect(html).toContain("eventVisualCredit");
  expect(html).toContain("Fot. Jan Kowalski, CC BY-SA 4.0");
  expect(html).toContain('href="https://commons.wikimedia.org/wiki/File:Filharmonia.jpg"');
  expect(html).toContain("Wikimedia Commons");
  const card = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, main_image_url: url } }));
  expect(card).toContain('title="Fot. Jan Kowalski, CC BY-SA 4.0, Wikimedia Commons"');
  expect(card).not.toContain("eventVisualCredit");
});

it("an engine photo of the theme (ilu=1) is labelled as illustrative on cards and in the detail credit", () => {
  const url = "https://upload.wikimedia.org/thumb/Jazz.jpg/1280px-Jazz.jpg#fot=Anna+Nowak&lic=CC+BY-SA+4.0&src=https%3A%2F%2Fcommons.wikimedia.org%2Fwiki%2FFile%3AJazz.jpg&ilu=1";
  const card = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, main_image_url: url } }));
  expect(card).toContain('src="https://upload.wikimedia.org/thumb/Jazz.jpg/1280px-Jazz.jpg"');
  expect(card).toContain('<span class="eventVisualIllustrationNote">Zdjęcie ilustracyjne</span>');
  const detail = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, main_image_url: url }, variant: "detail" }));
  expect(detail).toContain("Zdjęcie ilustracyjne · Fot. Anna Nowak, CC BY-SA 4.0");
  expect(detail).toContain(">Wikimedia Commons</a>");
  // A photo of the event's own venue or the organiser's image carries no such label.
  const venue = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, main_image_url: url.replace("&ilu=1", "") }, variant: "detail" }));
  expect(venue).not.toContain("Zdjęcie ilustracyjne");
});

it("a card shows the landscape picture of a two-format event, cropped around its focal point", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, {
    event: { ...event, main_image_url: "https://example.org/l.jpg#w=1600&h=900&fy=30&v2=https%3A%2F%2Fexample.org%2Fp.jpg&v2w=1200&v2h=1500" }
  }));
  expect(html).toContain('src="https://example.org/l.jpg"');
  expect(html).not.toContain("example.org/p.jpg");
  expect(html).toContain("eventSlotImage--cover");
  expect(html).toContain("--slot-position:50% 30%");
});

it("a portrait-only event fills a landscape card with the whole poster on its blur", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, { event: { ...event, main_image_url: "https://example.org/p.jpg#w=1000&h=1414" } }));
  expect(html).toContain("eventSlotImage--contain");
  expect(html).toContain("eventSlotImageBlur");
});

it("art direction switches to the portrait picture on the wide layout", () => {
  const html = renderToStaticMarkup(createElement(EventVisual, {
    event: { ...event, main_image_url: "https://example.org/l.jpg#w=1600&h=900&v2=https%3A%2F%2Fexample.org%2Fp.jpg&v2w=1200&v2h=1500" },
    slot: { phone: "card", wide: "poster" }
  }));
  expect(html).toContain('<source media="(min-width: 1024px)" srcSet="https://example.org/p.jpg"/>');
  expect(html).toContain('src="https://example.org/l.jpg"');
});
