import { isRetryableNetworkError } from "src/dl/asset-downloader";
import { DownloadError } from "src/errors/download-error";
import { retryAsync, throwIfAborted, withTimeout } from "src/utils/async";
import { config } from "src/utils/env-validation";
import { logger } from "src/utils/logger";
import type { PlatformHandler, ResolveContext } from "../../platform-handler";
import type {
  ContentKind,
  DownloadOptions,
  ResolvedContentEntry,
  ResolvedVariant,
} from "../../types";
import type { TiktokProviderAdapter } from "./provider";
import { TIKTOK_PROVIDER_REGISTRY } from "./providers";
import { fetchTiktokCaption } from "./tiktok-caption";
import {
  ALL_TIKTOK_PROVIDERS,
  type TiktokProvider,
  type TiktokProviderResult,
  type TiktokResolvedContent,
} from "./types";

function dedupeVariants(variants: ResolvedVariant[]): ResolvedVariant[] {
  const seen = new Set<string>();
  const deduped: ResolvedVariant[] = [];

  for (const variant of variants) {
    const key = `${variant.provider}:${variant.url}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(variant);
  }

  return deduped;
}

function isAudioOnly(results: TiktokProviderResult[]): boolean {
  return (
    results.length > 0 && results.every((result) => result.kind === "audio")
  );
}

function pickDominantKind(results: TiktokProviderResult[]): ContentKind {
  // scrapers fall back to "audio" when they can't find any media on the page
  // (e.g. ssstik on slideshows), so any provider that found actual media wins
  const candidates = isAudioOnly(results)
    ? results
    : results.filter((result) => result.kind !== "audio");
  const counts = new Map<ContentKind, number>();

  for (const result of candidates) {
    counts.set(result.kind, (counts.get(result.kind) || 0) + 1);
  }

  let bestKind: ContentKind | null = null;
  let bestCount = -1;
  for (const result of candidates) {
    const count = counts.get(result.kind) || 0;
    if (count > bestCount) {
      bestKind = result.kind;
      bestCount = count;
    }
  }

  if (!bestKind) {
    throw new DownloadError("could not detect content type");
  }

  return bestKind;
}

function mergeEntriesById(
  results: TiktokProviderResult[],
): ResolvedContentEntry[] {
  const order: string[] = [];
  const merged = new Map<string, ResolvedContentEntry>();

  for (const result of results) {
    for (const entry of result.entries) {
      if (!merged.has(entry.entryId)) {
        order.push(entry.entryId);
        merged.set(entry.entryId, {
          entryId: entry.entryId,
          role: entry.role,
          variants: [],
        });
      }

      merged.get(entry.entryId)!.variants.push(...entry.variants);
    }
  }

  return order
    .map((entryId) => merged.get(entryId)!)
    .map((entry) => ({
      ...entry,
      variants: dedupeVariants(entry.variants),
    }))
    .filter((entry) => entry.variants.length > 0);
}

export function reconcileTiktokResults(
  results: TiktokProviderResult[],
): TiktokResolvedContent {
  if (!results.length) {
    throw new DownloadError("all tiktok providers failed");
  }

  const kind = pickDominantKind(results);
  const compatible = results.filter((result) => result.kind === kind);
  const title =
    compatible.map((result) => result.title).find((value) => !!value) || null;
  // providers are tried in canonical order, so tiktok's own api (v1) wins
  const description =
    compatible.find((result) => result.description)?.description ?? null;
  const entries = mergeEntriesById(compatible);

  if (!entries.length) {
    throw new DownloadError("could not get download links");
  }

  return {
    platform: "tiktok",
    kind,
    title,
    description,
    entries,
  };
}

export class TiktokPlatformHandler implements PlatformHandler {
  readonly platform = "tiktok" as const;

  canHandle(url: string): boolean {
    try {
      const hostname = new URL(url).hostname.toLowerCase();
      return (
        hostname.includes("tiktok.com") ||
        hostname === "vm.tiktok.com" ||
        hostname === "vt.tiktok.com"
      );
    } catch {
      return false;
    }
  }

  async resolve(
    url: string,
    context?: ResolveContext,
    options?: DownloadOptions,
  ): Promise<TiktokResolvedContent> {
    const requestedProviders = context?.tiktokProviders?.filter(
      (provider): provider is TiktokProvider =>
        ALL_TIKTOK_PROVIDERS.includes(provider as TiktokProvider),
    );
    const providerIds = requestedProviders?.length
      ? Array.from(new Set(requestedProviders))
      : ALL_TIKTOK_PROVIDERS;
    return await resolveTiktokWithFallback(
      providerIds,
      async (ids) => {
        const settled = await Promise.allSettled(
          ids.map(async (providerId) => {
            const Provider = TIKTOK_PROVIDER_REGISTRY[providerId];
            return await resolveWithRetry(new Provider(), url, options?.signal);
          }),
        );
        return settled.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : [],
        );
      },
      {
        extractDescription: context?.extractDescription,
        descriptionFallback: () =>
          fetchTiktokCaption(url, providerIds.includes("v2"), options?.signal),
        signal: options?.signal,
      },
    );
  }
}

export async function resolveTiktokWithFallback(
  providerIds: TiktokProvider[],
  resolveProviders: (
    providerIds: TiktokProvider[],
  ) => Promise<TiktokProviderResult[]>,
  {
    extractDescription = false,
    descriptionFallback,
    signal,
  }: {
    extractDescription?: boolean;
    descriptionFallback?: () => Promise<string | null>;
    signal?: AbortSignal;
  } = {},
): Promise<TiktokResolvedContent> {
  const results = await resolveProviders(providerIds);

  // an audio-only answer is what a broken scraper returns for a slideshow
  // it couldn't parse, so double-check it with the providers not picked
  const fallbackIds = ALL_TIKTOK_PROVIDERS.filter(
    (providerId) => !providerIds.includes(providerId),
  );
  if (isAudioOnly(results) && fallbackIds.length) {
    logger.info(
      `tiktok providers [${providerIds.join(", ")}] returned audio only, verifying with [${fallbackIds.join(", ")}]`,
    );
    results.push(...(await resolveProviders(fallbackIds)));
  }

  throwIfAborted(signal);
  const resolved = reconcileTiktokResults(results);
  if (!extractDescription) return { ...resolved, description: null };
  if (resolved.description || !descriptionFallback) return resolved;

  try {
    resolved.description = await descriptionFallback();
  } catch (error) {
    logger.debug(`no tiktok caption: ${String(error)}`);
  }
  throwIfAborted(signal);
  return resolved;
}

async function resolveWithRetry(
  adapter: TiktokProviderAdapter,
  url: string,
  signal?: AbortSignal,
): Promise<TiktokProviderResult> {
  const fetchInfoTimeoutMs = config.get("NETWORK_FETCH_INFO_TIMEOUT_MS");
  const fetchInfoRetries = config.get("NETWORK_FETCH_INFO_RETRIES");
  const retryDelayMs = config.get("NETWORK_RETRY_DELAY_MS");
  return await retryAsync(
    async () => {
      throwIfAborted(signal);
      const result = await withTimeout(
        adapter.resolve(url),
        fetchInfoTimeoutMs,
        `${adapter.provider} resolve`,
        signal,
      );
      throwIfAborted(signal);
      return result;
    },
    {
      retries: fetchInfoRetries,
      delayMs: retryDelayMs,
      shouldRetry: isRetryableNetworkError,
      signal,
    },
  );
}
