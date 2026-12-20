import { isRetryableNetworkError } from "src/dl/asset-downloader";
import { retryAsync, throwIfAborted } from "src/utils/async";
import { config } from "src/utils/env-validation";

// ssstik.io is the site behind the v2 provider. @tobyg74/tiktok-api-dl asks
// it for the download links but looks the caption up by a markup the site no
// longer serves (`p.maintext`), so its v2 result always comes back without
// one. this repeats just enough of that very request to read the caption off
// the page if TikTok's public post page is unavailable.
const SSSTIK_URL = "https://ssstik.io";
const SSSTIK_API_URL = `${SSSTIK_URL}/abc?url=dl`;
// the same agent the library sends, so both requests look alike
const SSSTIK_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64; rv:109.0) Gecko/20100101 Firefox/111.0";
const SSSTIK_REQUEST_TOKEN_PATTERN = /s_tt\s*=\s*["']([^"']+)["']/;
// what ssstik labels the caption with today, and what it used to
const CAPTION_CLASSES = ["ssr-caption", "maintext"];

const PARAGRAPH_PATTERN = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
const CLASS_ATTRIBUTE_PATTERN =
  /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  hellip: "\u2026",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  laquo: "\u00ab",
  raquo: "\u00bb",
};

// only what a caption plausibly contains. unknown named entities are left
// alone, and so are code points that can't be written to a string
function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi,
    (entity: string, body: string) => {
      if (body[0] !== "#") {
        const name = body.toLowerCase();
        return Object.hasOwn(NAMED_ENTITIES, name)
          ? NAMED_ENTITIES[name]!
          : entity;
      }

      const isHex = body[1]?.toLowerCase() === "x";
      const codePoint = Number.parseInt(
        body.slice(isHex ? 2 : 1),
        isHex ? 16 : 10,
      );
      const isScalarValue =
        Number.isFinite(codePoint) &&
        codePoint > 0 &&
        codePoint <= 0x10ffff &&
        !(codePoint >= 0xd800 && codePoint <= 0xdfff);
      return isScalarValue ? String.fromCodePoint(codePoint) : entity;
    },
  );
}

function isCaptionElement(attributes: string): boolean {
  const match = CLASS_ATTRIBUTE_PATTERN.exec(attributes);
  const classes = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").split(/\s+/);
  return classes.some((name) => CAPTION_CLASSES.includes(name));
}

function toPlainText(innerHtml: string): string {
  return decodeHtmlEntities(
    innerHtml.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""),
  ).trim();
}

export function extractSsstikCaption(html: string): string | null {
  for (const [, attributes, innerHtml] of html.matchAll(PARAGRAPH_PATTERN)) {
    if (!isCaptionElement(attributes ?? "")) {
      continue;
    }

    const caption = toPlainText(innerHtml ?? "");
    return caption || null;
  }

  return null;
}

async function fetchSsstikResultPage(
  url: string,
  signal: AbortSignal,
): Promise<string> {
  const headers = { "user-agent": SSSTIK_USER_AGENT };
  const landing = await fetch(SSSTIK_URL, { headers, signal });
  if (!landing.ok) {
    throw new Error(`ssstik responded with ${landing.status}`);
  }

  const token = SSSTIK_REQUEST_TOKEN_PATTERN.exec(await landing.text())?.[1];
  if (!token) {
    throw new Error("ssstik did not hand out a request token");
  }

  const response = await fetch(SSSTIK_API_URL, {
    signal,
    method: "POST",
    headers: {
      ...headers,
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: SSSTIK_URL,
      referer: `${SSSTIK_URL}/en`,
    },
    body: new URLSearchParams({ id: url, locale: "en", tt: token }),
  });
  if (!response.ok) {
    throw new Error(`ssstik responded with ${response.status}`);
  }

  return await response.text();
}

// resolves to null when the post carries no caption. rejects when ssstik
// can't be asked at all, so callers that only want a caption on a best-effort
// basis are expected to catch that themselves
export async function fetchSsstikCaption(
  url: string,
  signal: AbortSignal,
): Promise<string | null> {
  return await retryAsync(
    async () => {
      throwIfAborted(signal);
      const caption = extractSsstikCaption(
        await fetchSsstikResultPage(url, signal),
      );
      throwIfAborted(signal);
      return caption;
    },
    {
      retries: config.get("NETWORK_FETCH_INFO_RETRIES"),
      delayMs: config.get("NETWORK_RETRY_DELAY_MS"),
      shouldRetry: isRetryableNetworkError,
      signal,
    },
  );
}
