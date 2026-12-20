import { describe, expect, test } from "bun:test";
import { extractTiktokCaption } from "./tiktok-caption";

function postPage(desc: unknown, paragraphs?: unknown[]) {
  const itemStruct = {
    desc,
    contents: paragraphs?.map((desc) => ({ desc })),
  };
  const json = JSON.stringify({
    __DEFAULT_SCOPE__: { "webapp.video-detail": { itemInfo: { itemStruct } } },
  });
  return `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${json}</script>`;
}

describe("extractTiktokCaption", () => {
  test("restores recipe paragraphs, blank lines and ingredient bullets", () => {
    const lines = ["Rice & beans 🍚", "", "• 1 cup rice", "• 2 cups water"];
    const html = postPage(lines.filter(Boolean).join(" "), lines);
    expect(extractTiktokCaption(html)).toBe(lines.join("\n"));
  });

  test("keeps the complete description if paragraphs are incomplete", () => {
    const text = "Rice & beans #recipe";
    expect(extractTiktokCaption(postPage(text, ["Rice & beans"]))).toBe(text);
    expect(extractTiktokCaption(postPage(text))).toBe(text);
  });

  test("does not mistake page text or malformed data for a caption", () => {
    expect(extractTiktokCaption("<title>Login</title>")).toBeNull();
    expect(extractTiktokCaption(postPage("  "))).toBeNull();
    expect(extractTiktokCaption(postPage(123))).toBeNull();
    expect(extractTiktokCaption(postPage("text").replace("{", "!"))).toBeNull();
  });
});
