import { throwIfAborted } from "src/utils/async";
import { config } from "src/utils/env-validation";
import { fetchSsstikCaption } from "./ssstik-caption";

const POST_DATA =
  /<script\b[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i;

export function extractTiktokCaption(html: string): string | null {
  const json = POST_DATA.exec(html)?.[1];
  if (!json) return null;

  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const post =
    data?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct;
  const text = typeof post?.desc === "string" ? post.desc.trim() : "";

  // TikTok flattens paragraphs in desc. Only restore the breaks if the
  // paragraphs account for the whole caption, including tags and mentions.
  if (Array.isArray(post?.contents)) {
    const lines: string[] = [];
    for (const paragraph of post.contents) {
      if (typeof paragraph?.desc !== "string") return text || null;
      lines.push(paragraph.desc);
    }
    const formatted = lines.join("\n").trim();
    if (
      formatted &&
      formatted.replace(/\s+/g, " ") === text.replace(/\s+/g, " ")
    ) {
      return formatted;
    }
  }
  return text || null;
}

async function fetchPostCaption(url: string, signal: AbortSignal) {
  let current = new URL(url);
  for (let hop = 0; hop <= 3; hop++) {
    // Validate every hop, including the target of a vt/vm short link.
    if (
      current.protocol !== "https:" ||
      current.port ||
      !/^(?:(?:www|m|vt|vm)\.)?tiktok\.com$/.test(current.hostname)
    ) {
      return null;
    }
    const response = await fetch(current, { redirect: "manual", signal });
    if (response.ok) return extractTiktokCaption(await response.text());

    await response.body?.cancel();
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) {
      return null;
    }
    current = new URL(location, current);
  }
  return null;
}

export async function fetchTiktokCaption(
  url: string,
  useSsstik: boolean,
  signal?: AbortSignal,
): Promise<string | null> {
  // Bound the entire optional lookup, including redirects and response bodies.
  const timeout = AbortSignal.timeout(
    config.get("NETWORK_FETCH_INFO_TIMEOUT_MS"),
  );
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const description = await fetchPostCaption(url, deadline).catch(() => null);
  throwIfAborted(deadline);
  if (description || !useSsstik) return description;
  return fetchSsstikCaption(url, deadline);
}
