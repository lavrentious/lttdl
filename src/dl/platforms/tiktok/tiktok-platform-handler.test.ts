import { describe, expect, test } from "bun:test";
import {
  reconcileTiktokResults,
  resolveTiktokWithFallback,
} from "./tiktok-platform-handler";
import {
  normalizeTiktokProviders,
  type TiktokProvider,
  type TiktokProviderResult,
} from "./types";

function audioResult(provider: TiktokProvider): TiktokProviderResult {
  return {
    provider,
    kind: "audio",
    title: null,
    description: null,
    entries: [
      {
        entryId: "primary",
        role: "primary",
        variants: [{ url: `https://${provider}/audio.mp3`, provider }],
      },
    ],
  };
}

function galleryResult(
  provider: TiktokProvider,
  count: number,
): TiktokProviderResult {
  return {
    provider,
    kind: "image",
    title: null,
    description: null,
    entries: Array.from({ length: count }, (_, index) => ({
      entryId: `image:${index}`,
      role: "gallery" as const,
      variants: [{ url: `https://${provider}/${index}.jpg`, provider }],
    })),
  };
}

describe("reconcileTiktokResults", () => {
  test("keeps the dominant content kind and merges variants by entry id", () => {
    const results: TiktokProviderResult[] = [
      {
        provider: "v1",
        kind: "image",
        title: null,
        description: null,
        entries: [
          {
            entryId: "image:0",
            role: "gallery",
            variants: [{ url: "https://cdn-a/1.jpg", provider: "v1" }],
          },
          {
            entryId: "image:1",
            role: "gallery",
            variants: [{ url: "https://cdn-a/2.jpg", provider: "v1" }],
          },
        ],
      },
      {
        provider: "v2",
        kind: "image",
        title: null,
        description: null,
        entries: [
          {
            entryId: "image:0",
            role: "gallery",
            variants: [{ url: "https://cdn-b/1.jpg", provider: "v2" }],
          },
          {
            entryId: "image:1",
            role: "gallery",
            variants: [{ url: "https://cdn-b/2.jpg", provider: "v2" }],
          },
        ],
      },
      {
        provider: "v3",
        kind: "video",
        title: null,
        description: null,
        entries: [
          {
            entryId: "primary",
            role: "primary",
            variants: [{ url: "https://video/1.mp4", provider: "v3" }],
          },
        ],
      },
    ];

    const resolved = reconcileTiktokResults(results);

    expect(resolved.kind).toBe("image");
    expect(resolved.entries).toHaveLength(2);
    expect(resolved.entries[0]?.variants).toHaveLength(2);
    expect(resolved.entries[1]?.variants).toHaveLength(2);
  });

  test("uses the first available title from compatible providers", () => {
    const results: TiktokProviderResult[] = [
      {
        provider: "v2",
        kind: "audio",
        title: null,
        description: null,
        entries: [
          {
            entryId: "primary",
            role: "primary",
            variants: [{ url: "https://cdn-a/audio.mp3", provider: "v2" }],
          },
        ],
      },
      {
        provider: "v1",
        kind: "audio",
        title: "Track Title",
        description: null,
        entries: [
          {
            entryId: "primary",
            role: "primary",
            variants: [{ url: "https://cdn-b/audio.mp3", provider: "v1" }],
          },
        ],
      },
    ];

    const resolved = reconcileTiktokResults(results);

    expect(resolved.kind).toBe("audio");
    expect(resolved.title).toBe("Track Title");
    expect(resolved.entries[0]?.variants).toHaveLength(2);
  });

  test("prefers found media over an audio-only fallback on a tie", () => {
    // ssstik (v2) reports slideshows it can't parse as music
    const resolved = reconcileTiktokResults([
      audioResult("v2"),
      galleryResult("v3", 3),
    ]);

    expect(resolved.kind).toBe("image");
    expect(resolved.entries).toHaveLength(3);
    expect(
      resolved.entries.every((entry) => entry.variants[0]?.provider === "v3"),
    ).toBe(true);
  });

  test("keeps the first caption reported by a compatible provider", () => {
    const resolved = reconcileTiktokResults([
      { ...galleryResult("v1", 2), description: "from v1" },
      galleryResult("v2", 2),
      { ...galleryResult("v3", 2), description: "from v3" },
    ]);

    expect(resolved.description).toBe("from v1");
  });

  test("ignores a caption from a provider whose content kind was discarded", () => {
    // ssstik (v2) misreads a slideshow, so its answer must not speak for the post
    const resolved = reconcileTiktokResults([
      { ...audioResult("v2"), description: "from the misread" },
      galleryResult("v3", 3),
    ]);

    expect(resolved.description).toBeNull();
  });
});

describe("normalizeTiktokProviders", () => {
  test("keeps known providers only, without duplicates, in canonical order", () => {
    expect(normalizeTiktokProviders(["v3", "v1", "v3", "bogus"])).toEqual([
      "v1",
      "v3",
    ]);
  });

  test("throws when nothing usable is left", () => {
    expect(() => normalizeTiktokProviders(["bogus"])).toThrow(
      "at least one tiktok provider must be enabled",
    );
  });
});

describe("resolveTiktokWithFallback", () => {
  test("verifies an audio-only answer with the remaining providers", async () => {
    const calls: TiktokProvider[][] = [];
    const resolved = await resolveTiktokWithFallback(["v2"], async (ids) => {
      calls.push(ids);
      return ids.map((id) =>
        id === "v2" ? audioResult(id) : galleryResult(id, 6),
      );
    });

    expect(calls).toEqual([["v2"], ["v1", "v3"]]);
    expect(resolved.kind).toBe("image");
    expect(resolved.entries).toHaveLength(6);
    expect(resolved.entries[0]?.variants).toHaveLength(2);
  });

  test("keeps the audio when the remaining providers agree or fail", async () => {
    const resolved = await resolveTiktokWithFallback(["v2"], async (ids) =>
      ids.includes("v2") ? [audioResult("v2")] : [audioResult("v1")],
    );

    expect(resolved.kind).toBe("audio");
    expect(resolved.entries[0]?.variants).toHaveLength(2);
  });

  test("does not query other providers when media was found", async () => {
    const calls: TiktokProvider[][] = [];
    const resolved = await resolveTiktokWithFallback(["v2"], async (ids) => {
      calls.push(ids);
      return [galleryResult("v2", 2)];
    });

    expect(calls).toEqual([["v2"]]);
    expect(resolved.kind).toBe("image");
  });

  test("falls back to a separate caption lookup when no provider reports one", async () => {
    const resolved = await resolveTiktokWithFallback(
      ["v2"],
      async () => [galleryResult("v2", 2)],
      {
        extractDescription: true,
        descriptionFallback: async () => "looked up separately",
      },
    );

    expect(resolved.description).toBe("looked up separately");
  });

  test("prefers a provider's own caption over the separate lookup", async () => {
    let called = false;
    const resolved = await resolveTiktokWithFallback(
      ["v1", "v2"],
      async (ids) =>
        ids.map((id) =>
          id === "v1"
            ? { ...galleryResult(id, 2), description: "from v1" }
            : galleryResult(id, 2),
        ),
      {
        extractDescription: true,
        descriptionFallback: async () => {
          called = true;
          return "looked up separately";
        },
      },
    );

    expect(resolved.description).toBe("from v1");
    expect(called).toBe(false);
  });

  test("leaves the caption out unless the user asked for descriptions", async () => {
    let called = false;
    const descriptionFallback = async () => {
      called = true;
      return "looked up separately";
    };

    const resolved = await resolveTiktokWithFallback(
      ["v1"],
      async () => [{ ...galleryResult("v1", 2), description: "from v1" }],
      { extractDescription: false, descriptionFallback },
    );

    expect(resolved.description).toBeNull();
    await resolveTiktokWithFallback(
      ["v2"],
      async () => [galleryResult("v2", 2)],
      { descriptionFallback },
    );
    expect(called).toBe(false);
  });

  test("still returns the media when the description lookup fails", async () => {
    const resolved = await resolveTiktokWithFallback(
      ["v2"],
      async () => [galleryResult("v2", 2)],
      {
        extractDescription: true,
        descriptionFallback: async () => {
          throw new Error("timeout");
        },
      },
    );

    expect(resolved.description).toBeNull();
    expect(resolved.entries).toHaveLength(2);
  });

  test("honors cancellation during the optional lookup", async () => {
    const controller = new AbortController();
    const result = resolveTiktokWithFallback(
      ["v2"],
      async () => [galleryResult("v2", 2)],
      {
        extractDescription: true,
        signal: controller.signal,
        descriptionFallback: async () => {
          controller.abort(new Error("cancelled"));
          return null;
        },
      },
    );

    await expect(result).rejects.toThrow("cancelled");
  });
});
