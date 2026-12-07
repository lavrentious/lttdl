import { beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "fs";
import os from "os";
import path from "path";
import sharp from "sharp";
import { type Env, config } from "src/utils/env-validation";
import { renderTestClip } from "./test-video";
import { createVideoThumbnail, generateVideoThumbnail } from "./video";

const testDir = mkdtempSync(path.join(os.tmpdir(), "lttdl-video-"));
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

const clipPath = path.join(testDir, "clip.mp4");
const shortClipPath = path.join(testDir, "short.mp4");

async function meanBrightness(imagePath: string): Promise<number> {
  const { channels } = await sharp(imagePath).stats();
  return (
    channels.reduce((sum, channel) => sum + channel.mean, 0) / channels.length
  );
}

beforeAll(async () => {
  // black for half a second, then white
  await Promise.all([
    renderTestClip(clipPath, "black", "white", "white"),
    renderTestClip(shortClipPath, "black"),
  ]);
});

process.on("exit", () => {
  rmSync(testDir, { recursive: true, force: true });
});

test("generateVideoThumbnail creates a jpeg within telegram's limits", async () => {
  const thumbnailPath = path.join(testDir, "clip.jpg");

  await generateVideoThumbnail(clipPath, thumbnailPath);

  const file = Bun.file(thumbnailPath);
  expect(file.size).toBeLessThan(200 * 1024);
  expect(
    Array.from(new Uint8Array(await file.slice(0, 3).arrayBuffer())),
  ).toEqual([0xff, 0xd8, 0xff]);
  const metadata = await sharp(thumbnailPath).metadata();
  expect(metadata.format).toBe("jpeg");
  // 576x1024 fitted into a 320x320 box keeps its portrait aspect ratio
  expect(metadata.width).toBe(180);
  expect(metadata.height).toBe(320);
});

test("generateVideoThumbnail skips the opening frame by default", async () => {
  const previewPath = path.join(testDir, "preview.jpg");
  const openingPath = path.join(testDir, "opening.jpg");

  await generateVideoThumbnail(clipPath, previewPath);
  await generateVideoThumbnail(clipPath, openingPath, 0);

  expect(await meanBrightness(previewPath)).toBeGreaterThan(200);
  expect(await meanBrightness(openingPath)).toBeLessThan(50);
});

test("generateVideoThumbnail falls back to the first frame of shorter clips", async () => {
  const thumbnailPath = path.join(testDir, "short.jpg");

  // the default seek lands past the end of a half second clip
  await expect(
    generateVideoThumbnail(shortClipPath, thumbnailPath),
  ).resolves.toBeUndefined();

  expect(await meanBrightness(thumbnailPath)).toBeLessThan(50);
});

test("generateVideoThumbnail rejects input without a video stream", async () => {
  const notVideoPath = path.join(testDir, "not-a-video.mp4");
  await Bun.write(notVideoPath, "definitely not a video");

  await expect(
    generateVideoThumbnail(notVideoPath, path.join(testDir, "nothing.jpg")),
  ).rejects.toThrow();
});

test("createVideoThumbnail gives up without throwing when the video can't be read", async () => {
  const notVideoPath = path.join(testDir, "not-a-video.mp4");
  await Bun.write(notVideoPath, "definitely not a video");
  const thumbnailPath = `${notVideoPath}.thumb.jpg`;

  await expect(createVideoThumbnail(notVideoPath)).resolves.toBeUndefined();
  expect(existsSync(thumbnailPath)).toBe(false);
});
