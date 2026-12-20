import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { DownloadError } from "src/errors/download-error";
import { type Env, config } from "src/utils/env-validation";
import { renderTestClip } from "src/utils/test-video";
import { pathToFileURL } from "url";
import { DownloadRouter, downloadContent } from "./downloader";
import type { PlatformHandler } from "./platform-handler";
import type { DownloadExecutionResult } from "./types";

function createHandler(
  platform: PlatformHandler["platform"],
  pattern: string,
): PlatformHandler {
  return {
    platform,
    canHandle(url: string) {
      return url.includes(pattern);
    },
    async resolve() {
      throw new Error("not used in router test");
    },
  };
}

describe("DownloadRouter", () => {
  test("routes urls to the first matching handler", () => {
    const router = new DownloadRouter([
      createHandler("youtube", "youtube.com"),
      createHandler("tiktok", "tiktok.com"),
    ]);

    const handler = router.resolveHandler(
      "https://www.tiktok.com/@user/video/1",
    );

    expect(handler.platform).toBe("tiktok");
  });

  test("throws a DownloadError for unsupported links", () => {
    const router = new DownloadRouter([createHandler("tiktok", "tiktok.com")]);

    expect(() => router.resolveHandler("https://example.com/post/1")).toThrow(
      new DownloadError("unsupported link"),
    );
  });
});

const testDir = mkdtempSync(path.join(os.tmpdir(), "lttdl-downloader-"));
const testEnv: Env = {
  NODE_ENV: "test",
  BOT_TOKEN: "test",
  TEMP_DIR: testDir,
  DB_PATH: path.join(testDir, "app.db"),
  YT_DLP_COOKIES_PATH: path.join(testDir, "cookies.txt"),
  TIKTOK_DEFAULT_PROVIDERS: ["v2"],
  BOT_MAX_FILE_SIZE_MB: 50,
  BOT_PROGRESS_UPDATE_INTERVAL_MS: 1200,
  BOT_MAX_ACTIVE_JOBS_PER_USER: 4,
  BOT_MUSIC_PAGE_SIZE: 5,
  BOT_MUSIC_SEARCH_LIMIT: 20,
  BOT_MUSIC_SEARCH_TTL_MS: 600000,
  BOT_USER_JOB_RATE_LIMIT_PER_MINUTE: 10,
  BOT_USER_JOB_RATE_LIMIT_PER_DAY: 50,
  BOT_USER_JOB_RATE_LIMIT_MINUTE_WINDOW_MS: 60000,
  BOT_USER_JOB_RATE_LIMIT_DAY_WINDOW_MS: 86400000,
  YT_DLP_CONCURRENT_FRAGMENTS: 4,
  YT_DLP_YOUTUBE_METADATA_TIMEOUT_MS: 30000,
  YT_DLP_YOUTUBE_DOWNLOAD_TIMEOUT_MS: 1200000,
  YT_DLP_MUSIC_SEARCH_TIMEOUT_MS: 120000,
  YT_DLP_MUSIC_METADATA_TIMEOUT_MS: 30000,
  YT_DLP_MUSIC_DOWNLOAD_TIMEOUT_MS: 1200000,
  YT_DLP_THUMBNAIL_FETCH_TIMEOUT_MS: 15000,
  YT_DLP_MUSIC_SEARCH_REMOTE_COMPONENTS: ["ejs:github"],
  NETWORK_FETCH_INFO_TIMEOUT_MS: 15000,
  NETWORK_FETCH_INFO_RETRIES: 1,
  NETWORK_RETRY_DELAY_MS: 300,
  ASSET_FILE_DOWNLOAD_TIMEOUT_MS: 45000,
  ASSET_FILE_DOWNLOAD_RETRIES: 1,
  VIDEO_FFPROBE_TIMEOUT_MS: 15000,
  VIDEO_FFMPEG_TIMEOUT_MS: 600000,
  IMAGE_PROCESS_TIMEOUT_MS: 15000,
  FILE_SHARE_ENABLED: false,
  FILE_SHARE_DIR: "./shared",
  FILE_SHARE_TTL_S: 600,
  FILE_SHARE_SERVER_MODE: "proxy",
  FILE_SHARE_CLEANUP_INTERVAL_S: 300,
  FILE_SHARE_MAX_DIR_SIZE_MB: 0,
  FILE_SHARE_SERVER_PORT: 3000,
};
config.init(testEnv);

const url = "https://example.com/video";
const clipPath = path.join(testDir, "clip.mp4");
const clipThumbnailPath = `${clipPath}.thumb.jpg`;
const resolution = { width: 576, height: 1024 };

beforeAll(() => renderTestClip(clipPath, "white"));

process.on("exit", () => {
  rmSync(testDir, { recursive: true, force: true });
});

// a router whose handler answers with a ready made result, the way the
// platform handlers that download by themselves do
function serving(result: DownloadExecutionResult): DownloadRouter {
  return new DownloadRouter([
    {
      platform: "tiktok",
      canHandle: () => true,
      download: async () => result,
    },
  ]);
}

function downloadedVideo(pathOnDisk: string) {
  return {
    downloaded: true as const,
    downloadUrl: url,
    path: pathOnDisk,
    size: 1,
    payload: { resolution },
  };
}

describe("downloadContent thumbnails", () => {
  test("attaches a thumbnail to every downloaded video", async () => {
    let cleanedUp = false;

    const { res, cleanup } = await downloadContent(
      url,
      {},
      {},
      serving({
        res: {
          contentType: "video",
          variants: [
            downloadedVideo(clipPath),
            { downloaded: false, downloadUrl: url },
          ],
        },
        cleanup: () => {
          cleanedUp = true;
        },
      }),
    );

    expect(res.contentType).toBe("video");
    if (res.contentType !== "video") {
      throw new Error("expected a video result");
    }
    const [variant, missing] = res.variants;
    expect(variant?.downloaded).toBe(true);
    if (!variant?.downloaded) {
      throw new Error("expected a downloaded variant");
    }
    expect(variant.payload.thumbnailPath).toBe(clipThumbnailPath);
    expect(existsSync(clipThumbnailPath)).toBe(true);
    expect(missing).toEqual({ downloaded: false, downloadUrl: url });

    cleanup();

    expect(cleanedUp).toBe(true);
    expect(existsSync(clipThumbnailPath)).toBe(false);
  });

  test("attaches thumbnails to the videos of a gallery", async () => {
    const { res, cleanup } = await downloadContent(
      url,
      {},
      {},
      serving({
        res: {
          contentType: "gallery",
          entries: [
            { kind: "image", variants: [] },
            { kind: "video", variants: [downloadedVideo(clipPath)] },
          ],
        },
        cleanup: () => {},
      }),
    );

    expect(res.contentType).toBe("gallery");
    if (res.contentType !== "gallery") {
      throw new Error("expected a gallery result");
    }
    const entry = res.entries[1];
    expect(entry?.kind).toBe("video");
    if (entry?.kind !== "video") {
      throw new Error("expected a video entry");
    }
    const variant = entry.variants[0];
    expect(variant?.downloaded).toBe(true);
    if (!variant?.downloaded) {
      throw new Error("expected a downloaded variant");
    }
    expect(variant.payload.thumbnailPath).toBe(clipThumbnailPath);

    cleanup();

    expect(existsSync(clipThumbnailPath)).toBe(false);
  });

  test("still hands out the video when its thumbnail can't be generated", async () => {
    const notVideoPath = path.join(testDir, "not-a-video.mp4");
    await Bun.write(notVideoPath, "definitely not a video");
    let cleanedUp = false;

    const { res, cleanup } = await downloadContent(
      url,
      {},
      {},
      serving({
        res: {
          contentType: "video",
          variants: [downloadedVideo(notVideoPath)],
        },
        cleanup: () => {
          cleanedUp = true;
        },
      }),
    );

    expect(res.contentType).toBe("video");
    if (res.contentType !== "video") {
      throw new Error("expected a video result");
    }
    const [variant] = res.variants;
    expect(
      variant?.downloaded && variant.payload.thumbnailPath,
    ).toBeUndefined();
    expect(existsSync(`${notVideoPath}.thumb.jpg`)).toBe(false);

    cleanup();

    expect(cleanedUp).toBe(true);
  });

  test("leaves results without videos alone", async () => {
    const original: DownloadExecutionResult = {
      res: { contentType: "image", variants: [] },
      cleanup: () => {},
    };

    expect(await downloadContent(url, {}, {}, serving(original))).toBe(
      original,
    );
  });
});

describe("downloadContent descriptions", () => {
  // a router whose handler resolves a local clip the way a platform that
  // only reports links does, caption included
  function resolving(description?: string | null): DownloadRouter {
    return new DownloadRouter([
      {
        platform: "tiktok",
        canHandle: () => true,
        resolve: async () => ({
          platform: "tiktok",
          kind: "video",
          title: null,
          description,
          entries: [
            {
              entryId: "primary",
              role: "primary",
              variants: [{ url: pathToFileURL(clipPath).href, provider: "v1" }],
            },
          ],
        }),
      },
    ]);
  }

  test("carries the resolved description over to the download", async () => {
    const { res, cleanup } = await downloadContent(
      url,
      { extractDescription: true },
      { strategy: "single" },
      resolving("a caption"),
    );

    expect(res.contentType).toBe("video");
    expect(res.description).toBe("a caption");

    cleanup();

    expect(existsSync(clipThumbnailPath)).toBe(false);
  });

  test("leaves the description out when the platform reports none", async () => {
    const { res, cleanup } = await downloadContent(
      url,
      { extractDescription: true },
      { strategy: "single" },
      resolving(null),
    );

    expect(res.description).toBeNull();

    cleanup();
  });

  test("does not expose a provider caption without opting in", async () => {
    const { res, cleanup } = await downloadContent(
      url,
      {},
      { strategy: "single" },
      resolving("a caption"),
    );
    expect(res.description).toBeUndefined();
    cleanup();
  });
});
