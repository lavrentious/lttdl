import { describe, expect, test } from "bun:test";
import type { PhotoVariant } from "src/dl/downloader";
import {
  buildImageLinksMessages,
  buildSingleMediaLinksMessage,
  getSingleMediaFallbackText,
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
