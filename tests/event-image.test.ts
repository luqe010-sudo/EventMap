import { describe, expect, it } from "vitest";
import {
  cropLoss, nearestImageFormat, parseEventImages, pickSlotImage, resolveMeasuredFit, serializeEventImages, sizedImageUrl
} from "../lib/event-image";

describe("nearestImageFormat", () => {
  it("files any ratio under the nearer of 16:9 and 4:5", () => {
    expect(nearestImageFormat(1920, 1080)).toBe("landscape");
    expect(nearestImageFormat(1200, 1500)).toBe("portrait");
    expect(nearestImageFormat(1000, 1414)).toBe("portrait"); // A4 poster
    expect(nearestImageFormat(1200, 800)).toBe("landscape"); // 3:2 photo
    expect(nearestImageFormat(1000, 1000)).toBe("portrait"); // a square loses less as 4:5
  });

  it("measures the share a crop removes", () => {
    expect(cropLoss(1600, 900, 16 / 9)).toBeCloseTo(0);
    expect(cropLoss(1000, 1000, 4 / 5)).toBeCloseTo(0.2);
  });
});

describe("parseEventImages / serializeEventImages", () => {
  it("keeps a plain link as a picture of unknown size", () => {
    const set = parseEventImages("https://example.org/poster.jpg");
    expect(set.unknown?.src).toBe("https://example.org/poster.jpg");
    expect(set.landscape).toBeNull();
    expect(set.portrait).toBeNull();
  });

  it("round-trips both formats with size, focal point and the whole-picture choice", () => {
    const value = serializeEventImages({
      landscape: { src: "https://res.cloudinary.com/demo/image/upload/v1/a.jpg", width: 1600, height: 900, focus: { x: 50, y: 30 } },
      portrait: { src: "https://res.cloudinary.com/demo/image/upload/v1/b.jpg", width: 1000, height: 1414, whole: true }
    });
    expect(value).toMatch(/^https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/v1\/a\.jpg#w=1600&h=900&fy=30&v2=/);
    const set = parseEventImages(value);
    expect(set.landscape).toMatchObject({ src: "https://res.cloudinary.com/demo/image/upload/v1/a.jpg", width: 1600, height: 900, focus: { x: 50, y: 30 }, whole: false });
    expect(set.portrait).toMatchObject({ src: "https://res.cloudinary.com/demo/image/upload/v1/b.jpg", width: 1000, height: 1414, whole: true });
  });

  it("keeps the engine credit only while the main picture is unchanged", () => {
    const previous = "https://upload.wikimedia.org/a.jpg#fot=Jan&lic=CC+BY+4.0&src=https%3A%2F%2Fcommons.wikimedia.org%2Fwiki%2FFile%3AA.jpg";
    const kept = serializeEventImages({ landscape: { src: "https://upload.wikimedia.org/a.jpg", width: 1600, height: 900 }, portrait: null }, previous);
    expect(kept).toContain("fot=Jan");
    expect(kept).toContain("lic=CC+BY+4.0");
    const replaced = serializeEventImages({ landscape: { src: "https://example.org/new.jpg", width: 1600, height: 900 }, portrait: null }, previous);
    expect(replaced).toBe("https://example.org/new.jpg#w=1600&h=900");
  });

  it("stores a portrait-only event with the portrait as the main picture", () => {
    const value = serializeEventImages({ landscape: null, portrait: { src: "https://example.org/p.jpg", width: 800, height: 1000 } });
    expect(value).toBe("https://example.org/p.jpg#w=800&h=1000");
    expect(parseEventImages(value).portrait?.src).toBe("https://example.org/p.jpg");
    expect(serializeEventImages({ landscape: null, portrait: null })).toBeNull();
  });

  it("ignores a second picture that is not an http(s) link", () => {
    const set = parseEventImages("https://example.org/a.jpg#w=1600&h=900&v2=javascript%3Aalert(1)&v2w=800&v2h=1000");
    expect(set.portrait).toBeNull();
    expect(set.landscape?.src).toBe("https://example.org/a.jpg");
  });
});

describe("pickSlotImage", () => {
  const both = parseEventImages(serializeEventImages({
    landscape: { src: "https://example.org/l.jpg", width: 1600, height: 900 },
    portrait: { src: "https://example.org/p.jpg", width: 1200, height: 1500 }
  }));
  const portraitOnly = parseEventImages("https://example.org/p.jpg#w=1200&h=1500");

  it("gives each slot the picture made for it", () => {
    expect(pickSlotImage(both, "card")).toMatchObject({ variant: { src: "https://example.org/l.jpg" }, fit: "cover" });
    expect(pickSlotImage(both, "banner")).toMatchObject({ variant: { src: "https://example.org/l.jpg" }, fit: "cover" });
    expect(pickSlotImage(both, "poster")).toMatchObject({ variant: { src: "https://example.org/p.jpg" }, fit: "cover" });
    expect(pickSlotImage(both, "thumb")).toMatchObject({ variant: { src: "https://example.org/p.jpg" }, fit: "cover" });
  });

  it("shows a picture of the other format whole instead of cutting it down", () => {
    expect(pickSlotImage(portraitOnly, "card")).toMatchObject({ variant: { src: "https://example.org/p.jpg" }, fit: "contain" });
    expect(pickSlotImage(portraitOnly, "thumb")?.fit).toBe("cover");
  });

  it("respects the uploader's whole-picture choice in every slot", () => {
    const whole = parseEventImages("https://example.org/p.jpg#w=1000&h=1414&ft=c");
    expect(pickSlotImage(whole, "poster")?.fit).toBe("contain");
    expect(pickSlotImage(whole, "thumb")?.fit).toBe("contain");
  });

  it("waits for the browser before cropping a picture of unknown size", () => {
    expect(pickSlotImage(parseEventImages("https://example.org/x.jpg"), "card")?.fit).toBe("contain");
    expect(resolveMeasuredFit("card", 1600, 900)).toBe("cover");
    expect(resolveMeasuredFit("card", 900, 1600)).toBe("contain");
    expect(pickSlotImage(parseEventImages(null), "card")).toBeNull();
  });
});

describe("sizedImageUrl", () => {
  it("adds delivery settings to plain Cloudinary uploads only", () => {
    expect(sizedImageUrl("https://res.cloudinary.com/demo/image/upload/v17/eventmap/a.jpg", 800))
      .toBe("https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,c_limit,w_800/v17/eventmap/a.jpg");
    expect(sizedImageUrl("https://res.cloudinary.com/demo/image/upload/c_fill,w_200/a.jpg", 800))
      .toBe("https://res.cloudinary.com/demo/image/upload/c_fill,w_200/a.jpg");
    expect(sizedImageUrl("https://example.org/a.jpg", 800)).toBe("https://example.org/a.jpg");
    expect(sizedImageUrl("/images/editorial/craft.jpg", 800)).toBe("/images/editorial/craft.jpg");
  });
});
