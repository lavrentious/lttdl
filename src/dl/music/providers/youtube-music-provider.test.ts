import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "fs";
import os from "os";
import path from "path";
import {
  DownloadError,
  OperationCancelledError,
} from "src/errors/download-error";
import { config } from "src/utils/env-validation";
import { YoutubeMusicProvider } from "./youtube-music-provider";

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lttdl-music-"));
  mkdirSync(dir, { recursive: true });
  return dir;
}

config.init({
  NODE_ENV: "test",
  BOT_TOKEN: "test",
  TEMP_DIR: os.tmpdir(),
  DB_PATH: path.join(os.tmpdir(), "lttdl-music-test.db"),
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

describe("YoutubeMusicProvider", () => {
  test("searches youtube music songs and returns normalized results", async () => {
    let searchArg = "";
    let executedCommand: string[] = [];
    let timeoutMs: number | undefined;
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async (cmd, hooks) => {
          executedCommand = cmd;
          searchArg = cmd.at(-1) || "";
          timeoutMs = hooks?.timeoutMs;
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              entries: [
                {
                  id: "track-1",
                  title: "Track 1",
                  artists: ["Artist 1"],
                  duration_string: "3:01",
                },
                {
                  id: "track-2",
                  title: "Track 2",
                  artists: ["Artist 2", "Artist 3"],
                  duration: 205,
                  webpage_url: "https://www.youtube.com/watch?v=track-2",
                },
              ],
            }),
            stderr: "",
          };
        },
      },
    );

    const results = await provider.search("daft punk", 5);

    expect(executedCommand).not.toContain("--cookies");
    expect(executedCommand).toContain("--remote-components");
    expect(executedCommand).toContain("ejs:github");
    expect(executedCommand).not.toContain("--flat-playlist");
    expect(executedCommand).toContain("--playlist-items");
    expect(executedCommand).toContain("1:5");
    expect(timeoutMs).toBe(120000);
    expect(searchArg).toBe(
      "https://music.youtube.com/search?q=daft%20punk#songs",
    );
    expect(results).toEqual([
      {
        id: "track-1",
        url: "https://www.youtube.com/watch?v=track-1",
        title: "Track 1",
        uploader: "Artist 1",
        durationSeconds: 181,
      },
      {
        id: "track-2",
        url: "https://www.youtube.com/watch?v=track-2",
        title: "Track 2",
        uploader: "Artist 2, Artist 3",
        durationSeconds: 205,
      },
    ]);
  });

  test("includes cookies during music search when explicitly enabled", async () => {
    let executedCommand: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async (cmd) => {
          executedCommand = cmd;
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              entries: [
                {
                  id: "track-1",
                  title: "Track 1",
                },
              ],
            }),
            stderr: "",
          };
        },
      },
    );

    await provider.search("daft punk", 5, { useCookies: true });

    expect(executedCommand).toContain("--cookies");
    expect(executedCommand).toContain(
      path.join(os.tmpdir(), "lttdl-cookies.txt"),
    );
  });

  test("falls back to channel name when artist metadata is missing", async () => {
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async () => ({
          exitCode: 0,
          stdout: JSON.stringify({
            entries: [
              {
                id: "track-1",
                title: "Track 1",
                channel: "Kid Cudi",
                duration_string: "4:18",
              },
            ],
          }),
          stderr: "",
        }),
      },
    );

    const results = await provider.search("kid cudi mr rager", 5);

    expect(results).toEqual([
      {
        id: "track-1",
        url: "https://www.youtube.com/watch?v=track-1",
        title: "Track 1",
        uploader: "Kid Cudi",
        durationSeconds: 258,
      },
    ]);
  });

  test("searches regular youtube videos when configured", async () => {
    let searchArg = "";
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube",
        searchMode: "youtube",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async (cmd) => {
          searchArg = cmd.at(-1) || "";
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              entries: [
                {
                  id: "video-1",
                  title: "Video 1",
                  uploader: "Artist 1",
                  duration: 181,
                },
              ],
            }),
            stderr: "",
          };
        },
      },
    );

    const results = await provider.search("daft punk", 5);

    expect(searchArg).toBe("ytsearch5:daft punk");
    expect(results).toEqual([
      {
        id: "video-1",
        url: "https://www.youtube.com/watch?v=video-1",
        title: "Video 1",
        uploader: "Artist 1",
        durationSeconds: 181,
      },
    ]);
  });

  test("downloads selected result as mp3 with metadata and thumbnail embedding", async () => {
    const tempDir = createTempDir();
    const progressStages: string[] = [];
    let executedCommand: string[] = [];
    let runCount = 0;
    let downloadTimeoutMs: number | undefined;
    let finalizeArgs:
      | {
          inputPath: string;
          outputPath: string;
          options: {
            title?: string;
            artist?: string;
            album?: string;
            coverPath?: string;
          };
        }
      | undefined;
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath, options) => {
          finalizeArgs = { inputPath, outputPath, options };
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd, hooks) => {
          runCount += 1;
          executedCommand = cmd;
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Song title",
                track: "Mr. Rager",
                artist: "",
                channel: "Kid Cudi",
                album: "Man on the Moon II",
                duration: 222,
                webpage_url: "https://www.youtube.com/watch?v=song",
              }),
              stderr: "",
            };
          }
          await hooks?.onStdoutLine?.(
            "[download]  50.0% of 10.00MiB at 5.00MiB/s ETA 00:01",
          );
          await hooks?.onStdoutLine?.("[ExtractAudio] Destination: song.mp3");
          downloadTimeoutMs = hooks?.timeoutMs;
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Song title",
              duration: 222,
              webpage_url: "https://www.youtube.com/watch?v=song",
            }),
            stderr: "",
          };
        },
      },
    );

    const result = await provider.download(
      {
        id: "song",
        url: "https://www.youtube.com/watch?v=song",
        title: "Song title",
      },
      {
        tempDir,
        onProgress: (progress) => {
          progressStages.push(progress.stage);
        },
      },
    );

    expect(executedCommand).toContain("--cookies");
    expect(executedCommand).toContain(
      path.join(os.tmpdir(), "lttdl-cookies.txt"),
    );
    expect(executedCommand).toContain("--extract-audio");
    expect(executedCommand).toContain("-f");
    expect(executedCommand).toContain("ba/b");
    expect(executedCommand).toContain("--audio-format");
    expect(executedCommand).toContain("mp3");
    expect(executedCommand).toContain("--audio-quality");
    expect(executedCommand).toContain("0");
    expect(executedCommand).toContain("--concurrent-fragments");
    expect(executedCommand).toContain("4");
    expect(executedCommand).toContain("--add-metadata");
    expect(executedCommand).toContain("--embed-thumbnail");
    expect(result.res.contentType).toBe("music");
    expect(progressStages).toEqual(["download", "completed"]);
    expect(runCount).toBe(2);
    expect(downloadTimeoutMs).toBe(20 * 60 * 1000);
    if (result.res.contentType === "music") {
      expect(result.res.variants[0]?.downloaded).toBe(true);
      if (result.res.variants[0]?.downloaded) {
        expect(result.res.variants[0].payload.name).toBe("Mr. Rager");
        expect(result.res.variants[0].payload.filename).toBe("Mr. Rager.mp3");
        expect(result.res.variants[0].payload.performer).toBe("Kid Cudi");
        expect(result.res.variants[0].payload.details).toBe(
          "Man on the Moon II",
        );
      }
    }
    expect(finalizeArgs).toBeDefined();
    expect(finalizeArgs?.options).toEqual({
      title: "Mr. Rager",
      artist: "Kid Cudi",
      album: "Man on the Moon II",
      coverPath: undefined,
    });

    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("ignores destination postprocess noise in progress updates", async () => {
    const tempDir = createTempDir();
    const progressMessages: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath) => {
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd, hooks) => {
          await hooks?.onStdoutLine?.(
            "[ExtractAudio] Destination: /tmp/song.mp3",
          );
          await hooks?.onStdoutLine?.("[ExtractAudio] Extracting audio");
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              title: "Song title",
              duration: 222,
              webpage_url: "https://www.youtube.com/watch?v=song",
            }),
            stderr: "",
          };
        },
      },
    );

    await provider.download(
      {
        id: "song",
        url: "https://www.youtube.com/watch?v=song",
        title: "Song title",
      },
      {
        tempDir,
        onProgress: (progress) => {
          if (progress.stage === "postprocess") {
            progressMessages.push(progress.message);
          }
        },
      },
    );

    expect(progressMessages).toEqual(["extracting audio..."]);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("chooses the best audio-only format that fits under max file size", async () => {
    const tempDir = createTempDir();
    let downloadCommand: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath) => {
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Song title",
                duration: 200,
                formats: [
                  {
                    format_id: "tiny",
                    acodec: "mp4a.40.2",
                    vcodec: "none",
                    abr: 96,
                    ext: "m4a",
                  },
                  {
                    format_id: "fit",
                    acodec: "mp4a.40.2",
                    vcodec: "none",
                    abr: 192,
                    ext: "m4a",
                  },
                  {
                    format_id: "too-big",
                    acodec: "mp4a.40.2",
                    vcodec: "none",
                    abr: 3200,
                    ext: "m4a",
                  },
                ],
              }),
              stderr: "",
            };
          }

          downloadCommand = cmd;
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({}),
            stderr: "",
          };
        },
      },
    );

    await provider.download(
      {
        id: "song",
        url: "https://www.youtube.com/watch?v=song",
        title: "Song title",
      },
      {
        tempDir,
        maxFileSize: 5 * 1024 * 1024,
      },
    );

    expect(downloadCommand).toContain("-f");
    expect(downloadCommand).toContain("fit");
    expect(downloadCommand).not.toContain("too-big");
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("prefers higher bitrate even when only tbr is reported", async () => {
    const tempDir = createTempDir();
    let downloadCommand: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath) => {
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Song title",
                duration: 240,
                formats: [
                  {
                    format_id: "m4a-low",
                    acodec: "mp4a.40.2",
                    vcodec: "none",
                    abr: 128,
                    ext: "m4a",
                  },
                  {
                    format_id: "webm-high",
                    acodec: "opus",
                    vcodec: "none",
                    tbr: 275,
                    ext: "webm",
                  },
                ],
              }),
              stderr: "",
            };
          }

          downloadCommand = cmd;
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({}),
            stderr: "",
          };
        },
      },
    );

    await provider.download(
      {
        id: "song",
        url: "https://www.youtube.com/watch?v=song",
        title: "Song title",
      },
      {
        tempDir,
        maxFileSize: 50 * 1024 * 1024,
      },
    );

    expect(downloadCommand).toContain("-f");
    expect(downloadCommand).toContain("webm-high");
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("prefers opus audio-only over slightly higher bitrate aac for mp3 extraction", async () => {
    const tempDir = createTempDir();
    let downloadCommand: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath) => {
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Song title",
                duration: 269,
                formats: [
                  {
                    format_id: "140",
                    acodec: "mp4a.40.2",
                    vcodec: "none",
                    abr: 129.57,
                    tbr: 129.57,
                    ext: "m4a",
                  },
                  {
                    format_id: "251",
                    acodec: "opus",
                    vcodec: "none",
                    abr: 127.512,
                    tbr: 127.512,
                    ext: "webm",
                  },
                ],
              }),
              stderr: "",
            };
          }

          downloadCommand = cmd;
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({}),
            stderr: "",
          };
        },
      },
    );

    await provider.download(
      {
        id: "song",
        url: "https://www.youtube.com/watch?v=song",
        title: "Song title",
      },
      {
        tempDir,
        maxFileSize: 50 * 1024 * 1024,
      },
    );

    expect(downloadCommand).toContain("-f");
    expect(downloadCommand).toContain("251");
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("prefers the original audio track over higher bitrate auto-dubs", async () => {
    const tempDir = createTempDir();
    let downloadCommand: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube",
        searchMode: "youtube",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath) => {
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Dubbed video",
                duration: 6,
                formats: [
                  {
                    format_id: "251-0",
                    acodec: "opus",
                    vcodec: "none",
                    abr: 128.429,
                    tbr: 128.429,
                    ext: "webm",
                    language: "es-US",
                    language_preference: -1,
                  },
                  {
                    format_id: "251-1",
                    acodec: "opus",
                    vcodec: "none",
                    abr: 88.393,
                    tbr: 88.393,
                    ext: "webm",
                    language: "en-US",
                    language_preference: 10,
                  },
                ],
              }),
              stderr: "",
            };
          }

          downloadCommand = cmd;
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({}),
            stderr: "",
          };
        },
      },
    );

    await provider.download(
      {
        id: "dubbed",
        url: "https://www.youtube.com/watch?v=dubbed",
        title: "Dubbed video",
      },
      {
        tempDir,
        maxFileSize: 50 * 1024 * 1024,
      },
    );

    expect(downloadCommand[downloadCommand.indexOf("-f") + 1]).toBe("251-1");
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("considers progressive formats when they expose a higher audio bitrate", async () => {
    const tempDir = createTempDir();
    let downloadCommand: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath) => {
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Song title",
                duration: 180,
                formats: [
                  {
                    format_id: "251",
                    acodec: "opus",
                    vcodec: "none",
                    abr: 128,
                    tbr: 128,
                    ext: "webm",
                  },
                  {
                    format_id: "18",
                    acodec: "aac",
                    vcodec: "h264",
                    abr: 192,
                    tbr: 400,
                    ext: "mp4",
                  },
                ],
              }),
              stderr: "",
            };
          }

          downloadCommand = cmd;
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({}),
            stderr: "",
          };
        },
      },
    );

    await provider.download(
      {
        id: "song",
        url: "https://www.youtube.com/watch?v=song",
        title: "Song title",
      },
      {
        tempDir,
        maxFileSize: 50 * 1024 * 1024,
      },
    );

    expect(downloadCommand).toContain("-f");
    expect(downloadCommand).toContain("18");
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("fails early when even the lowest MP3 bitrate cannot fit", async () => {
    const tempDir = createTempDir();
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Song title",
                duration: 300,
                formats: [
                  {
                    format_id: "huge",
                    acodec: "mp4a.40.2",
                    vcodec: "none",
                    abr: 5000,
                    ext: "m4a",
                  },
                ],
              }),
              stderr: "",
            };
          }

          return {
            exitCode: 0,
            stdout: JSON.stringify({}),
            stderr: "",
          };
        },
      },
    );

    await expect(
      provider.download(
        {
          id: "song",
          url: "https://www.youtube.com/watch?v=song",
          title: "Song title",
        },
        {
          tempDir,
          maxFileSize: 1024 * 1024,
        },
      ),
    ).rejects.toThrow("at the lowest MP3 bitrate");

    rmSync(tempDir, { recursive: true, force: true });
  });

  test("reduces the MP3 bitrate when the source stream exceeds the upload limit", async () => {
    const tempDir = createTempDir();
    let downloadCommand: string[] = [];
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async (inputPath, outputPath) => {
          await Bun.write(outputPath, await Bun.file(inputPath).bytes());
        },
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Long song",
                duration: 4100,
                formats: [
                  {
                    format_id: "249",
                    acodec: "opus",
                    vcodec: "none",
                    abr: 112,
                    tbr: 112,
                    ext: "webm",
                    filesize: 55 * 1024 * 1024,
                  },
                ],
              }),
              stderr: "",
            };
          }

          downloadCommand = cmd;
          const outputArgIndex = cmd.indexOf("--output");
          if (outputArgIndex >= 0) {
            const outputTemplate = cmd[outputArgIndex + 1]!;
            const finalPath = outputTemplate.replace("%(ext)s", "mp3");
            await Bun.write(finalPath, "audio");
          }
          return {
            exitCode: 0,
            stdout: JSON.stringify({}),
            stderr: "",
          };
        },
      },
    );

    await provider.download(
      {
        id: "song",
        url: "https://www.youtube.com/watch?v=song",
        title: "Long song",
      },
      {
        tempDir,
        maxFileSize: 50 * 1024 * 1024,
      },
    );

    expect(downloadCommand).toContain("--audio-quality");
    expect(downloadCommand).toContain("96K");
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("reports the metadata fetch failure with an upload limit configured", async () => {
    let commandCount = 0;
    const provider = new YoutubeMusicProvider(
      { id: "youtube-music", searchMode: "music" },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async () => {
          ++commandCount;
          return {
            exitCode: 1,
            stdout: "",
            stderr: "ERROR: video unavailable",
          };
        },
      },
    );

    await expect(
      provider.download(
        {
          id: "song",
          url: "https://www.youtube.com/watch?v=song",
          title: "Song title",
        },
        { maxFileSize: 50 * 1024 * 1024 },
      ),
    ).rejects.toThrow("video unavailable");
    expect(commandCount).toBe(1);
  });

  test("fails clearly when yt-dlp is missing", async () => {
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => null,
        finalizeAudioFile: async () => {},
        runCommand: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      },
    );

    await expect(provider.search("song", 5)).rejects.toThrow(
      new DownloadError("yt-dlp is not installed"),
    );
  });

  test("surfaces search timeouts clearly", async () => {
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async () => {
          throw new DownloadError("timeout exceeded");
        },
      },
    );

    await expect(provider.search("song", 5)).rejects.toThrow(
      new DownloadError("timeout exceeded"),
    );
  });

  test("cleans up yt-dlp temp artifacts when cancelled mid-download", async () => {
    const tempDir = createTempDir();
    const provider = new YoutubeMusicProvider(
      {
        id: "youtube-music",
        searchMode: "music",
      },
      {
        which: () => "/usr/bin/yt-dlp",
        finalizeAudioFile: async () => {},
        runCommand: async (cmd) => {
          if (cmd.includes("--dump-single-json")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                title: "Song title",
                duration: 222,
                formats: [
                  {
                    format_id: "ba",
                    acodec: "opus",
                    vcodec: "none",
                    abr: 160,
                    ext: "webm",
                  },
                ],
              }),
              stderr: "",
            };
          }

          const outputArgIndex = cmd.indexOf("--output");
          const outputTemplate = cmd[outputArgIndex + 1]!;
          const basename = path
            .basename(outputTemplate)
            .replace(".%(ext)s", "");
          await Bun.write(path.join(tempDir, `${basename}.webm`), "audio");
          await Bun.write(path.join(tempDir, `${basename}.mp3`), "audio");
          await Bun.write(path.join(tempDir, `${basename}.webp`), "thumb");
          throw new OperationCancelledError("operation cancelled");
        },
      },
    );

    await expect(
      provider.download(
        {
          id: "song",
          url: "https://www.youtube.com/watch?v=song",
          title: "Song title",
        },
        {
          tempDir,
        },
      ),
    ).rejects.toThrow("operation cancelled");

    expect(
      readdirSync(tempDir).filter((entry) => !entry.startsWith(".")).length,
    ).toBe(0);
    rmSync(tempDir, { recursive: true, force: true });
  });
});
