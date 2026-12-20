import { describe, expect, test } from "bun:test";
import { extractSsstikCaption } from "./ssstik-caption";

// the shape ssstik serves today; the library behind the v2 provider
// looks for `p.maintext` instead and so finds nothing in it
function resultPage(captionInnerHtml: string | null): string {
  return (
    `<html><body><h2>author</h2>` +
    (captionInnerHtml === null
      ? ``
      : `<p class="ssr-caption">${captionInnerHtml}</p>`) +
    `<a class="without_watermark" href="https://cdn.example/v.mp4">` +
    `<span class="txt">Without watermark</span></a>` +
    `<p class="txt">Download MP3</p></body></html>`
  );
}

describe("extractSsstikCaption", () => {
  test("reads the caption ssstik serves today", () => {
    expect(extractSsstikCaption(resultPage("a recipe"))).toBe("a recipe");
  });

  test("still recognises the older markup", () => {
    expect(extractSsstikCaption(`<p class="maintext">older caption</p>`)).toBe(
      "older caption",
    );
  });

  test("returns plain text: entities decoded, tags dropped, breaks kept", () => {
    const html = resultPage(
      `  fish &amp; chips &lt;3 &#39;quoted&#39; &#x1F369;` +
        `<br>next line <a href="https://example.com">a link</a>\n `,
    );

    expect(extractSsstikCaption(html)).toBe(
      `fish & chips <3 'quoted' 🍩\nnext line a link`,
    );
  });

  test("leaves unknown entities and unwritable code points alone", () => {
    expect(
      extractSsstikCaption(resultPage("&constructor; &#0; &#xD800;")),
    ).toBe("&constructor; &#0; &#xD800;");
  });

  test("is not fooled by look-alike class names", () => {
    const html =
      `<p data-class="ssr-caption">not it</p>` +
      `<p class="ssr-caption-extra">not it either</p>` +
      `<p class="picture-content  ssr-caption ">the one</p>`;

    expect(extractSsstikCaption(html)).toBe("the one");
  });

  test("gives null when the page carries no usable caption", () => {
    expect(extractSsstikCaption(resultPage(null))).toBeNull();
    expect(extractSsstikCaption(resultPage("  \n "))).toBeNull();
    expect(extractSsstikCaption("<html>blocked</html>")).toBeNull();
  });
});
