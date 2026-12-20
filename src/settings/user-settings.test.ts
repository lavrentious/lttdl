import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { type Env, config } from "src/utils/env-validation";
import {
  getDefaultUserSettings,
  getUserSettings,
  initUserSettingsDb,
  parseMusicSearchProviderInput,
  parseYoutubePresetInput,
  shouldUseSpoiler,
  updateUserExtractDescription,
  updateUserFileShareMode,
  updateUserMusicSearchProvider,
  updateUserMusicSearchWithCookies,
  updateUserSpoilerMode,
  updateUserTiktokProviders,
  updateUserVerboseOutput,
  updateUserYoutubePreset,
} from "./user-settings";

const testDbDir = mkdtempSync(path.join(os.tmpdir(), "lttdl-settings-"));
const testEnv: Env = {
  NODE_ENV: "test",
  BOT_TOKEN: "test",
  TEMP_DIR: testDbDir,
  DB_PATH: path.join(testDbDir, "app.db"),
  YT_DLP_COOKIES_PATH: path.join(testDbDir, "cookies.txt"),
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
};
config.init(testEnv);
initUserSettingsDb();

describe("user settings", () => {
  test("returns tiktok providers default", () => {
    const settings = getDefaultUserSettings();

    expect(settings.platformPreferences.tiktok.providers).toEqual(["v2"]);
  });

  test("takes the tiktok providers default from the env", () => {
    config.init({ ...testEnv, TIKTOK_DEFAULT_PROVIDERS: ["v3"] });
    try {
      expect(
        getDefaultUserSettings().platformPreferences.tiktok.providers,
      ).toEqual(["v3"]);
    } finally {
      config.init(testEnv);
    }
  });

  test("returns youtube preset default", () => {
    const settings = getDefaultUserSettings();

    expect(settings.platformPreferences.youtube.preset).toBe(
      "auto-video-audio",
    );
  });

  test("returns music search provider default", () => {
    const settings = getDefaultUserSettings();

    expect(settings.platformPreferences.music.searchProvider).toBe(
      "youtube-music",
    );
  });

  test("returns music search cookies default", () => {
    const settings = getDefaultUserSettings();

    expect(settings.platformPreferences.music.searchWithCookies).toBe(false);
  });

  test("returns extract description default", () => {
    expect(getDefaultUserSettings().extractDescription).toBe(false);
  });

  test("persists extract description and keeps it across other updates", () => {
    const userId = 109;
    updateUserExtractDescription(userId, true);
    updateUserVerboseOutput(userId, true);
    updateUserSpoilerMode(userId, "all");

    const settings = getUserSettings(userId);

    expect(settings.extractDescription).toBe(true);
    expect(settings.verboseOutput).toBe(true);
    expect(settings.spoilerMode).toBe("all");

    expect(getUserSettings(110).extractDescription).toBe(false);
    updateUserExtractDescription(userId, false);
    expect(getUserSettings(userId).extractDescription).toBe(false);
  });

  test("returns file share mode default", () => {
    const settings = getDefaultUserSettings();

    expect(settings.fileShareMode).toBe("as-fallback");
  });

  test("parses invalid youtube preset as default", () => {
    expect(parseYoutubePresetInput("invalid")).toBe("auto-video-audio");
  });

  test("maps legacy automatic preset to the new default", () => {
    expect(parseYoutubePresetInput("automatic")).toBe("auto-video-audio");
  });

  test("parses invalid music search provider as default", () => {
    expect(parseMusicSearchProviderInput("invalid")).toBe("youtube-music");
  });

  test("parses youtube music provider aliases exactly", () => {
    expect(parseMusicSearchProviderInput("youtube")).toBe("youtube");
  });

  test("preserves youtube preset when toggling verbose output", () => {
    const userId = 101;
    updateUserYoutubePreset(userId, "mid-audio");
    updateUserMusicSearchProvider(userId, "youtube-music");
    updateUserMusicSearchWithCookies(userId, true);

    const updated = updateUserVerboseOutput(userId, true);

    expect(updated.verboseOutput).toBe(true);
    expect(updated.platformPreferences.youtube.preset).toBe("mid-audio");
    expect(updated.platformPreferences.music.searchProvider).toBe(
      "youtube-music",
    );
    expect(updated.platformPreferences.music.searchWithCookies).toBe(true);
  });

  test("preserves youtube preset when updating tiktok providers", () => {
    const userId = 102;
    updateUserYoutubePreset(userId, "fast-720");
    updateUserMusicSearchProvider(userId, "youtube-music");
    updateUserMusicSearchWithCookies(userId, true);

    const updated = updateUserTiktokProviders(userId, ["v1", "v2"]);

    expect(updated.platformPreferences.tiktok.providers).toEqual(["v1", "v2"]);
    expect(updated.platformPreferences.youtube.preset).toBe("fast-720");
    expect(updated.platformPreferences.music.searchProvider).toBe(
      "youtube-music",
    );
    expect(updated.platformPreferences.music.searchWithCookies).toBe(true);
  });

  test("persists youtube preset updates", () => {
    const userId = 103;
    updateUserYoutubePreset(userId, "fast-1080");

    const settings = getUserSettings(userId);

    expect(settings.platformPreferences.youtube.preset).toBe("fast-1080");
  });

  test("persists music provider updates", () => {
    const userId = 104;
    updateUserMusicSearchProvider(userId, "youtube");

    const settings = getUserSettings(userId);

    expect(settings.platformPreferences.music.searchProvider).toBe("youtube");
  });

  test("persists music search cookies updates", () => {
    const userId = 105;
    updateUserMusicSearchWithCookies(userId, true);

    const settings = getUserSettings(userId);

    expect(settings.platformPreferences.music.searchWithCookies).toBe(true);
  });

  test("persists file share mode updates", () => {
    const userId = 106;
    updateUserFileShareMode(userId, "always");

    const settings = getUserSettings(userId);

    expect(settings.fileShareMode).toBe("always");
  });

  test("preserves other settings when updating file share mode", () => {
    const userId = 107;
    updateUserYoutubePreset(userId, "best");
    updateUserFileShareMode(userId, "never");

    const settings = getUserSettings(userId);

    expect(settings.fileShareMode).toBe("never");
    expect(settings.platformPreferences.youtube.preset).toBe("best");
  });

  test("returns spoiler mode default", () => {
    expect(getDefaultUserSettings().spoilerMode).toBe("none");
  });

  test("persists spoiler mode and keeps it across other updates", () => {
    const userId = 108;
    updateUserSpoilerMode(userId, "rating:q");
    updateUserVerboseOutput(userId, true);
    updateUserFileShareMode(userId, "always");

    const settings = getUserSettings(userId);

    expect(settings.spoilerMode).toBe("rating:q");
    expect(settings.verboseOutput).toBe(true);
    expect(settings.fileShareMode).toBe("always");
  });

  test("decides spoilers by mode and rating", () => {
    const ratings = ["s", "q", "e", undefined] as const;
    const decide = (mode: Parameters<typeof shouldUseSpoiler>[0]) =>
      ratings.map((rating) => shouldUseSpoiler(mode, rating));

    expect(decide("all")).toEqual([true, true, true, false]);
    expect(decide("none")).toEqual([false, false, false, false]);
    expect(decide("rating:e")).toEqual([false, false, true, false]);
    expect(decide("rating:q")).toEqual([false, true, true, false]);
  });
});

process.on("exit", () => {
  rmSync(testDbDir, { recursive: true, force: true });
});
