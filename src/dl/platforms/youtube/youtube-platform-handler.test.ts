import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "fs";
import os from "os";
import path from "path";
import {
  DownloadError,
  OperationCancelledError,
} from "src/errors/download-error";
import { config } from "src/utils/env-validation";
import { YoutubePlatformHandler } from "./youtube-platform-handler";
import { runYtDlpCommand } from "./yt-dlp";

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lttdl-youtube-"));
  mkdirSync(dir, { recursive: true });
  return dir;
}

config.init({
  NODE_ENV: "test",
  BOT_TOKEN: "test",
  TEMP_DIR: os.tmpdir(),
  DB_PATH: path.join(os.tmpdir(), "lttdl-test.db"),
  YT_DLP_COOKIES_PATH: path.join(os.tmpdir(), "lttdl-cookies.txt"),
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
  FILE_SHARE_SERVER_MODE: "proxy" as const,
  FILE_SHARE_CLEANUP_INTERVAL_S: 300,
  FILE_SHARE_MAX_DIR_SIZE_MB: 0,
  FILE_SHARE_SERVER_PORT: 3000,
});

describe("YoutubePlatformHandler", () => {
  test("reports a missing cookies file before starting yt-dlp", async () => {
    const tempDir = createTempDir();
    try {
      await expect(
        runYtDlpCommand([
          "yt-dlp",
          "--cookies",
          path.join(tempDir, "missing.txt"),
        ]),
      ).rejects.toThrow("yt-dlp cookies file was not found");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test.each([
    [
      "ERROR: Cookies file must be Netscape formatted, not JSON.",
      "Netscape-format cookies file",
    ],
    [
      "WARNING: [youtube] The provided YouTube account cookies are no longer valid.\nERROR: Requested format is not available.",
      "YouTube no longer accepts the configured cookies",
    ],
    [
      "ERROR: [youtube] Sign in to confirm your age.",
      "YouTube still requires sign-in with the configured cookies",
    ],
  ])("reports cookie failures: %j", async (stderr, message) => {
    const tempDir = createTempDir();
    const cookieFile = path.join(tempDir, "test-cookies.txt");
    try {
      await Bun.write(cookieFile, "# Netscape HTTP Cookie File\n");
      await expect(
        runYtDlpCommand([
          "sh",
          "-c",
          'printf "%s\\n" "$1" >&2; exit 1',
          "yt-dlp-test",
          stderr,
          "--cookies",
          cookieFile,
        ]),
      ).rejects.toThrow(message);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("downloads auto video+audio preset as the best fitting video", async () => {
    const tempDir = createTempDir();
    let selectedFormatArg = "";
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        if (cmd.includes("--dump-single-json")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Automatic video",
              webpage_url: "https://youtu.be/automatic-video",
              duration: 100,
              formats: [
                {
                  format_id: "18",
                  ext: "mp4",
                  width: 640,
                  height: 360,
                  fps: 30,
                  tbr: 600,
                  vcodec: "avc1",
                  acodec: "mp4a",
                  filesize: 10 * 1024 * 1024,
                },
                {
                  format_id: "22",
                  ext: "mp4",
                  width: 1280,
                  height: 720,
                  fps: 30,
                  tbr: 1500,
                  vcodec: "avc1",
                  acodec: "mp4a",
                  filesize: 20 * 1024 * 1024,
                },
                {
                  format_id: "137",
                  ext: "mp4",
                  width: 1920,
                  height: 1080,
                  fps: 30,
                  tbr: 4000,
                  vcodec: "avc1",
                  acodec: "none",
                  filesize: 80 * 1024 * 1024,
                },
                {
                  format_id: "140",
                  ext: "m4a",
                  abr: 128,
                  tbr: 128,
                  vcodec: "none",
                  acodec: "mp4a",
                  filesize: 3 * 1024 * 1024,
                },
              ],
            }),
            stderr: "",
          };
        }

        const formatIndex = cmd.indexOf("-f");
        selectedFormatArg = cmd[formatIndex + 1]!;
        expect(cmd).toContain("--cookies");
        expect(cmd).toContain(path.join(os.tmpdir(), "lttdl-cookies.txt"));
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp4");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Automatic video",
            width: 1280,
            height: 720,
            webpage_url: "https://youtu.be/automatic-video",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1280, height: 720 }),
    });

    const result = await handler.download!(
      "https://youtu.be/automatic-video",
      { youtubePreset: "auto-video-audio" },
      { tempDir, maxFileSize: 50 * 1024 * 1024 },
    );

    expect(selectedFormatArg).toBe("22");
    expect(result.res.contentType).toBe("video");
    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads auto audio only preset as audio", async () => {
    const tempDir = createTempDir();
    let selectedFormatArg = "";
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        if (cmd.includes("--dump-single-json")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Automatic audio",
              webpage_url: "https://youtu.be/automatic-audio",
              duration: 100,
              formats: [
                {
                  format_id: "22",
                  ext: "mp4",
                  width: 1280,
                  height: 720,
                  fps: 30,
                  tbr: 1500,
                  vcodec: "avc1",
                  acodec: "mp4a",
                  filesize: 20 * 1024 * 1024,
                },
                {
                  format_id: "140",
                  ext: "m4a",
                  abr: 128,
                  tbr: 128,
                  vcodec: "none",
                  acodec: "mp4a",
                  filesize: 3 * 1024 * 1024,
                },
              ],
            }),
            stderr: "",
          };
        }

        const formatIndex = cmd.indexOf("-f");
        selectedFormatArg = cmd[formatIndex + 1]!;
        expect(cmd).toContain("--cookies");
        expect(cmd).toContain(path.join(os.tmpdir(), "lttdl-cookies.txt"));
        expect(cmd).toContain("-x");
        expect(cmd).toContain("--audio-format");
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp3");
        await Bun.write(finalPath, "audio");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Automatic audio",
            webpage_url: "https://youtu.be/automatic-audio",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    const result = await handler.download!(
      "https://youtu.be/automatic-audio",
      { youtubePreset: "auto-audio-only" },
      { tempDir, maxFileSize: 5 * 1024 * 1024 },
    );

    expect(selectedFormatArg).toBe("140");
    expect(result.res.contentType).toBe("music");
    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("uses the original audio track instead of auto-dubs for auto presets", async () => {
    const tempDir = createTempDir();
    const selectedFormatArgs: string[] = [];
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        if (cmd.includes("--dump-single-json")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Dubbed video",
              webpage_url: "https://youtu.be/dubbed-video",
              duration: 100,
              formats: [
                {
                  format_id: "137",
                  ext: "mp4",
                  width: 1920,
                  height: 1080,
                  fps: 30,
                  tbr: 4000,
                  vcodec: "avc1",
                  acodec: "none",
                  filesize: 20 * 1024 * 1024,
                },
                {
                  format_id: "140-0",
                  ext: "m4a",
                  abr: 130.725,
                  tbr: 130.725,
                  vcodec: "none",
                  acodec: "mp4a",
                  filesize: 2 * 1024 * 1024,
                  language_preference: -1,
                },
                {
                  format_id: "140-1",
                  ext: "m4a",
                  abr: 96,
                  tbr: 96,
                  vcodec: "none",
                  acodec: "mp4a",
                  filesize: 1 * 1024 * 1024,
                  language_preference: 10,
                },
              ],
            }),
            stderr: "",
          };
        }

        selectedFormatArgs.push(cmd[cmd.indexOf("-f") + 1]!);
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const ext = cmd.includes("-x") ? "mp3" : "mp4";
        await Bun.write(outputTemplate.replace("%(ext)s", ext), "media");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Dubbed video",
            webpage_url: "https://youtu.be/dubbed-video",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1920, height: 1080 }),
    });

    for (const youtubePreset of [
      "auto-audio-only",
      "auto-video-audio",
    ] as const) {
      const result = await handler.download!(
        "https://youtu.be/dubbed-video",
        { youtubePreset },
        { tempDir, maxFileSize: 50 * 1024 * 1024 },
      );
      result.cleanup();
    }

    expect(selectedFormatArgs).toEqual(["140-1", "137+140-1"]);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("fails auto video+audio when only audio fits under the limit", async () => {
    const tempDir = createTempDir();
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        if (cmd.includes("--dump-single-json")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Auto video too large",
              webpage_url: "https://youtu.be/auto-video-too-large",
              duration: 100,
              formats: [
                {
                  format_id: "22",
                  ext: "mp4",
                  width: 1280,
                  height: 720,
                  fps: 30,
                  tbr: 1500,
                  vcodec: "avc1",
                  acodec: "mp4a",
                  filesize: 20 * 1024 * 1024,
                },
                {
                  format_id: "140",
                  ext: "m4a",
                  abr: 128,
                  tbr: 128,
                  vcodec: "none",
                  acodec: "mp4a",
                  filesize: 3 * 1024 * 1024,
                },
              ],
            }),
            stderr: "",
          };
        }

        throw new Error("download command should not run when no video fits");
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    await expect(
      handler.download!(
        "https://youtu.be/auto-video-too-large",
        { youtubePreset: "auto-video-audio" },
        { tempDir, maxFileSize: 5 * 1024 * 1024 },
      ),
    ).rejects.toThrow("video is likely too large to upload");

    rmSync(tempDir, { recursive: true, force: true });
  });

  test("reports missing auto formats without blaming file size", async () => {
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async () => ({
        exitCode: 0,
        stdout: JSON.stringify({ duration: 1000, formats: [] }),
        stderr: "",
      }),
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    await expect(
      handler.download(
        "https://youtu.be/no-playable-formats",
        { youtubePreset: "auto-video-audio" },
        { maxFileSize: 50 * 1024 * 1024 },
      ),
    ).rejects.toThrow("yt-dlp found no playable video with audio");
  });

  test("downloads fast-1080 preset as video", async () => {
    const tempDir = createTempDir();
    let commandCount = 0;
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        commandCount += 1;
        expect(cmd).toContain(
          "b[ext=mp4][height<=1080]/bv*[ext=mp4][height<=1080]+ba[ext=m4a]/b[height<=1080]/bv*[height<=1080]+ba/b",
        );
        expect(cmd).toContain("--concurrent-fragments");
        expect(cmd).toContain("4");
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp4");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Video title",
            width: 1920,
            height: 1080,
            webpage_url: "https://youtu.be/example-fast-1080",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    const result = await handler.download!(
      "https://youtu.be/example-fast-1080",
      { youtubePreset: "fast-1080" },
      { tempDir },
    );

    expect(commandCount).toBe(1);
    expect(result.res.contentType).toBe("video");
    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads fast-720 preset as video", async () => {
    const tempDir = createTempDir();
    let commandCount = 0;
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        commandCount += 1;
        expect(cmd).toContain(
          "b[ext=mp4][height<=720]/bv*[ext=mp4][height<=720]+ba[ext=m4a]/b[height<=720]/bv*[height<=720]+ba/b",
        );
        expect(cmd).toContain("--concurrent-fragments");
        expect(cmd).toContain("4");
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp4");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Video title",
            width: 1280,
            height: 720,
            webpage_url: "https://youtu.be/example-fast-720",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    const result = await handler.download!(
      "https://youtu.be/example-fast-720",
      { youtubePreset: "fast-720" },
      { tempDir },
    );

    expect(commandCount).toBe(1);
    expect(result.res.contentType).toBe("video");
    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads best preset as video", async () => {
    const tempDir = createTempDir();
    let commandCount = 0;
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        commandCount += 1;
        expect(cmd).toContain("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b");
        expect(cmd).toContain("--merge-output-format");
        expect(cmd).toContain("--progress");
        expect(cmd).toContain("--concurrent-fragments");
        expect(cmd).toContain("4");
        expect(cmd).not.toContain("--recode-video");
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp4");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Video title",
            width: 1920,
            height: 1080,
            webpage_url: "https://youtu.be/example",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    const result = await handler.download!(
      "https://youtu.be/example",
      { youtubePreset: "best" },
      { tempDir },
    );

    expect(commandCount).toBe(1);
    expect(result.res.contentType).toBe("video");
    if (result.res.contentType !== "video") {
      throw new Error("expected a video result");
    }
    const variant = result.res.variants[0];
    expect(variant?.downloaded).toBe(true);
    if (variant?.downloaded) {
      expect(variant.payload.resolution).toEqual({ width: 1920, height: 1080 });
      expect(variant.downloadUrl).toBe("https://youtu.be/example");
    }

    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads best preset when yt-dlp falls back to a non-mp4 container", async () => {
    const tempDir = createTempDir();
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        expect(cmd).toContain("--progress");
        expect(cmd).toContain("--concurrent-fragments");
        expect(cmd).toContain("4");
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "webm");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Fallback container video",
            webpage_url: "https://youtu.be/fallback",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 640, height: 360 }),
    });

    const result = await handler.download!(
      "https://youtu.be/fallback",
      { youtubePreset: "best" },
      { tempDir },
    );

    expect(result.res.contentType).toBe("video");
    if (result.res.contentType !== "video") {
      throw new Error("expected a video result");
    }
    const variant = result.res.variants[0];
    expect(variant?.downloaded).toBe(true);
    if (variant?.downloaded) {
      expect(variant.path.endsWith(".webm")).toBe(true);
      expect(variant.payload.resolution).toEqual({ width: 640, height: 360 });
    }

    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads best-audio preset as music and cleans up the file", async () => {
    const tempDir = createTempDir();
    let finalPath = "";
    let commandCount = 0;
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        commandCount += 1;
        expect(cmd).toContain("--audio-format");
        expect(cmd).toContain("mp3");
        expect(cmd).toContain("--progress");
        expect(cmd).toContain("--concurrent-fragments");
        expect(cmd).toContain("4");
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        finalPath = outputTemplate.replace("%(ext)s", "mp3");
        await Bun.write(finalPath, "audio");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Audio title",
            webpage_url: "https://youtube.com/watch?v=example",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    const result = await handler.download!(
      "https://youtube.com/watch?v=example",
      { youtubePreset: "best-audio" },
      { tempDir },
    );

    expect(commandCount).toBe(1);
    expect(result.res.contentType).toBe("music");
    if (result.res.contentType !== "music") {
      throw new Error("expected a music result");
    }
    const variant = result.res.variants[0];
    expect(variant?.downloaded).toBe(true);
    if (variant?.downloaded) {
      expect(variant.payload.name).toBe("Audio title");
      expect(variant.downloadUrl).toBe("https://youtube.com/watch?v=example");
    }
    expect(finalPath).not.toBe("");
    expect(Bun.file(finalPath).size).toBeGreaterThan(0);

    result.cleanup();
    expect(Bun.file(finalPath).size).toBe(0);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads mid-audio preset as music", async () => {
    const tempDir = createTempDir();
    let commandCount = 0;
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        commandCount += 1;
        expect(cmd).toContain("ba[abr<=128]/ba");
        expect(cmd).toContain("--audio-quality");
        expect(cmd).toContain("7");
        expect(cmd).toContain("--concurrent-fragments");
        expect(cmd).toContain("4");
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp3");
        await Bun.write(finalPath, "audio");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Mid audio title",
            webpage_url: "https://youtube.com/watch?v=mid-audio",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    const result = await handler.download!(
      "https://youtube.com/watch?v=mid-audio",
      { youtubePreset: "mid-audio" },
      { tempDir },
    );

    expect(commandCount).toBe(1);
    expect(result.res.contentType).toBe("music");
    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("fails clearly when yt-dlp is missing", async () => {
    const handler = new YoutubePlatformHandler({
      which: () => null,
      runCommand: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    await expect(
      handler.download!(
        "https://youtu.be/example",
        { youtubePreset: "best" },
        {},
      ),
    ).rejects.toThrow(new DownloadError("yt-dlp is not installed"));
  });

  test("emits download and postprocess progress updates", async () => {
    const tempDir = createTempDir();
    const progressStages: string[] = [];
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd, hooks) => {
        if (cmd.includes("--dump-single-json")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Progress video",
              width: 1280,
              height: 720,
              webpage_url: "https://youtu.be/progress",
            }),
            stderr: "",
          };
        }
        await hooks?.onStdoutLine?.(
          "[download]  25.0% of 100.00MiB at 5.00MiB/s ETA 00:15",
        );
        await hooks?.onStdoutLine?.(
          "[VideoRemuxer] Remuxing video from webm to mp4",
        );
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp4");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Progress video",
            width: 1280,
            height: 720,
            webpage_url: "https://youtu.be/progress",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    await handler.download!(
      "https://youtu.be/progress",
      { youtubePreset: "best" },
      {
        tempDir,
        onProgress: (progress) => {
          progressStages.push(progress.stage);
        },
      },
    );

    expect(progressStages).toEqual(["download", "postprocess", "completed"]);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("also accepts progress lines from stderr", async () => {
    const tempDir = createTempDir();
    const progressStages: string[] = [];
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd, hooks) => {
        if (cmd.includes("--dump-single-json")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Progress video stderr",
              width: 1280,
              height: 720,
              webpage_url: "https://youtu.be/progress-stderr",
            }),
            stderr: "",
          };
        }
        await hooks?.onStderrLine?.(
          "[download]  75.0% of 100.00MiB at 5.00MiB/s ETA 00:05",
        );
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        const finalPath = outputTemplate.replace("%(ext)s", "mp4");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Progress video stderr",
            width: 1280,
            height: 720,
            webpage_url: "https://youtu.be/progress-stderr",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => ({ width: 1, height: 1 }),
    });

    await handler.download!(
      "https://youtu.be/progress-stderr",
      { youtubePreset: "best" },
      {
        tempDir,
        onProgress: (progress) => {
          progressStages.push(progress.stage);
        },
      },
    );

    expect(progressStages).toEqual(["download", "completed"]);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("cleans up the downloaded file when cancelled during post-download processing", async () => {
    const tempDir = createTempDir();
    let finalPath = "";
    const handler = new YoutubePlatformHandler({
      which: () => "/usr/bin/yt-dlp",
      runCommand: async (cmd) => {
        const outputArgIndex = cmd.indexOf("--output");
        const outputTemplate = cmd[outputArgIndex + 1]!;
        finalPath = outputTemplate.replace("%(ext)s", "mp4");
        await Bun.write(finalPath, "video");
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            title: "Cancelled video",
            webpage_url: "https://youtu.be/cancelled",
          }),
          stderr: "",
        };
      },
      getVideoResolution: async () => {
        throw new OperationCancelledError("operation cancelled");
      },
    });

    await expect(
      handler.download!(
        "https://youtu.be/cancelled",
        { youtubePreset: "best" },
        { tempDir },
      ),
    ).rejects.toThrow("operation cancelled");

    expect(finalPath).not.toBe("");
    expect(existsSync(finalPath)).toBe(false);
    rmSync(tempDir, { recursive: true, force: true });
  });
});
