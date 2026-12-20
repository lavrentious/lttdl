import { describe, expect, test } from "bun:test";
import type { PhotoVariant } from "src/dl/downloader";
import {
  buildImageLinksMessages,
  buildSingleMediaLinksMessage,
  getSingleMediaFallbackText,
  MAX_CAPTION_LENGTH,
  splitDescription,
  splitDescriptionRemainder,
  splitLinkBlock,
} from "./download-presentation";

describe("getSingleMediaFallbackText", () => {
  test("reports a size limit only when every variant is known to exceed it", () => {
    const failed = {
      downloaded: false,
      downloadUrl: "https://example.com/v",
    } as const;
    const oversized = { ...failed, skippedForSize: true } as const;

    expect(getSingleMediaFallbackText("video", [oversized], 50)).toContain(
      "50 MB upload limit",
    );
    expect(getSingleMediaFallbackText("video", [oversized, failed], 50)).toBe(
      "could not download video. sending links instead.",
    );
  });
});

describe("splitLinkBlock", () => {
  test("splits oversized lines safely", () => {
    const chunks = splitLinkBlock("a".repeat(9000), 4000);

    expect(chunks).toHaveLength(3);
    expect(chunks.every((chunk) => chunk.length <= 4000)).toBe(true);
  });
});

describe("splitDescription", () => {
  test("uses the whole description as the caption when it fits", () => {
    const description = "a".repeat(MAX_CAPTION_LENGTH);

    expect(splitDescription(description)).toEqual({
      caption: description,
      remainder: "",
    });
  });

  test("has nothing to caption without a description", () => {
    const empty = { caption: "", remainder: "" };

    expect(splitDescription(undefined)).toEqual(empty);
    expect(splitDescription(null)).toEqual(empty);
    expect(splitDescription("  \n ")).toEqual(empty);
  });

  test("continues a long description in a second part", () => {
    const description = "ab".repeat(1500);
    const { caption, remainder } = splitDescription(description);

    expect(caption).toBe(`${"ab".repeat(511)}a…`);
    expect(caption.length).toBe(MAX_CAPTION_LENGTH);
    expect(remainder).toBe(description.slice(MAX_CAPTION_LENGTH - 1));
  });

  test("cuts after a whole line when one ends near the limit", () => {
    const description = `${"a".repeat(900)}\n${"b".repeat(1300)}`;
    const { caption, remainder } = splitDescription(description);

    expect(caption).toBe(`${"a".repeat(900)}…`);
    expect(remainder).toBe("b".repeat(1300));
  });

  test("cuts between words when no line ends near the limit", () => {
    const description = `${"a".repeat(900)} ${"b".repeat(1300)}`;
    const { caption, remainder } = splitDescription(description);

    expect(caption).toBe(`${"a".repeat(900)}…`);
    expect(remainder).toBe("b".repeat(1300));
  });

  test("never cuts a character in half", () => {
    // an emoji straddling the limit, and one whose joiner is right on it
    const descriptions = [
      `${"a".repeat(1022)}💪${"b".repeat(10)}`,
      `${"a".repeat(1021)}👩‍🍳${"b".repeat(10)}`,
    ];

    for (const description of descriptions) {
      const { caption, remainder } = splitDescription(description);

      expect(caption.length).toBeLessThanOrEqual(MAX_CAPTION_LENGTH);
      expect(caption.isWellFormed()).toBe(true);
      expect(remainder.isWellFormed()).toBe(true);
      expect(`${caption.slice(0, -1)}${remainder}`).toBe(description);
    }
  });

  test("replaces unpaired surrogates telegram would reject", () => {
    expect(splitDescription("bad \ud800 pair").caption).toBe("bad \uFFFD pair");
  });

  test("keeps emoji intact in very long follow-up messages", () => {
    const remainder = "a".repeat(3999) + "👩‍🍳".repeat(20);
    const chunks = splitDescriptionRemainder(remainder);
    expect(chunks).toEqual(["a".repeat(3999), "👩‍🍳".repeat(20)]);
  });
});

describe("buildSingleMediaLinksMessage", () => {
  test("formats selected and attempted links", () => {
    expect(buildSingleMediaLinksMessage(["https://a", "https://b"])).toContain(
      "other attempted links",
    );
  });
});

describe("buildImageLinksMessages", () => {
  test("numbers images from 1", () => {
    const variant: PhotoVariant = {
      downloaded: false,
      downloadUrl: "https://example.com/image.jpg",
    };

    const messages = buildImageLinksMessages([[variant]]);

    expect(messages[0]).toStartWith("image 1:");
  });
});
