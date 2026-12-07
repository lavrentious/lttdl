import type {
  ContentKind,
  ResolvedContent,
  ResolvedContentEntry,
} from "src/dl/types";

export type TiktokProvider = "v1" | "v2" | "v3";
export const ALL_TIKTOK_PROVIDERS: TiktokProvider[] = ["v1", "v2", "v3"];

// used when TIKTOK_DEFAULT_PROVIDERS is not set
export const DEFAULT_TIKTOK_PROVIDERS: TiktokProvider[] = ["v2"];

export function isTiktokProvider(value: string): value is TiktokProvider {
  return (ALL_TIKTOK_PROVIDERS as string[]).includes(value);
}

// drops unknown ids and duplicates, and keeps the canonical provider order
export function normalizeTiktokProviders(
  providers: readonly string[],
): TiktokProvider[] {
  const uniqueProviders = Array.from(
    new Set(providers.filter(isTiktokProvider)),
  );
  if (!uniqueProviders.length) {
    throw new Error("at least one tiktok provider must be enabled");
  }

  return [...uniqueProviders].sort(
    (a, b) => ALL_TIKTOK_PROVIDERS.indexOf(a) - ALL_TIKTOK_PROVIDERS.indexOf(b),
  );
}

export type TiktokResolvedContent = Omit<ResolvedContent, "platform"> & {
  platform: "tiktok";
};

export type TiktokProviderResult = {
  provider: TiktokProvider;
  kind: ContentKind;
  title: string | null;
  entries: ResolvedContentEntry[];
};
