import {
  InlineKeyboard,
  type CallbackQueryContext,
  type CommandContext,
  type Context,
} from "grammy";
import {
  ALL_MUSIC_SEARCH_PROVIDERS,
  MUSIC_SEARCH_PROVIDER_DESCRIPTIONS,
  MUSIC_SEARCH_PROVIDER_LABELS,
  type MusicSearchProviderId,
} from "src/dl/music/types";
import {
  ALL_TIKTOK_PROVIDERS,
  type TiktokProvider,
} from "src/dl/platforms/tiktok/types";
import {
  ALL_YOUTUBE_PRESETS,
  YOUTUBE_PRESET_DESCRIPTIONS,
  YOUTUBE_PRESET_LABELS,
} from "src/dl/platforms/youtube/types";
import type { YoutubePreset } from "src/dl/types";
import {
  ALL_FILE_SHARE_MODES,
  ALL_SPOILER_MODES,
  FILE_SHARE_MODE_DESCRIPTIONS,
  FILE_SHARE_MODE_LABELS,
  getDefaultTiktokProviders,
  getUserSettings,
  SPOILER_MODE_DESCRIPTIONS,
  updateUserExtractDescription,
  updateUserFileShareMode,
  updateUserMusicSearchProvider,
  updateUserMusicSearchWithCookies,
  updateUserSpoilerMode,
  updateUserTiktokProviders,
  updateUserVerboseOutput,
  updateUserYoutubePreset,
  type FileShareMode,
  type SpoilerMode,
} from "src/settings/user-settings";
import { config } from "src/utils/env-validation";

const SETTINGS_CALLBACK_PREFIX = "settings";

const TIKTOK_PROVIDER_DESCRIPTIONS: Record<TiktokProvider, string> = {
  v1: "`v1` - TikTok's own API via `@tobyg74/tiktok-api-dl`.",
  v2: "`v2` - `ssstik.io`; alternate source, misreads photo slideshows as audio on its own.",
  v3: "`v3` - `musicaldown.com`; alternate source, not recommended - very laggy",
};

function formatTiktokProviderDescriptions(): string {
  const defaultProviders = getDefaultTiktokProviders();

  return ALL_TIKTOK_PROVIDERS.map(
    (provider) =>
      `${TIKTOK_PROVIDER_DESCRIPTIONS[provider]}${
        defaultProviders.includes(provider) ? " *(bot default)*" : ""
      }`,
  ).join("\n");
}

function icon(enabled: boolean): string {
  return enabled ? "✅" : "❌";
}
function selectIcon(enabled: boolean): string {
  return enabled ? "✅" : "";
}

function formatMainSettingsMessage(userId: number): string {
  const settings = getUserSettings(userId);
  const fileShareEnabled = config.get("FILE_SHARE_ENABLED");

  const description =
    `verbose output controls whether the bot sends link details after successful downloads.\n` +
    `extract descriptions adds the author's caption to tiktok downloads. long captions continue in a reply.\n` +
    `tiktok providers choose the internal extraction paths for tiktok links.\n` +
    `youtube preset chooses how youtube links are downloaded with yt-dlp.\n\n` +
    `music search provider chooses whether /music searches the YouTube Music songs section or regular YouTube videos before downloading.\n` +
    `music search cookies controls whether /music search runs yt-dlp with --cookies. this can help with restricted results, but it is slower.\n\n` +
    `spoilers controls which rated images and videos are sent covered with a spoiler.` +
    (fileShareEnabled
      ? `\n\nfile sharing controls when the bot sends a direct download link alongside the Telegram upload.`
      : ``);

  const current =
    `*current*\n` +
    `verbose: ${settings.verboseOutput ? "on" : "off"}\n` +
    `extract descriptions: ${settings.extractDescription ? "on" : "off"}\n` +
    `tiktok providers: ${settings.platformPreferences.tiktok.providers.join(", ")}\n` +
    `youtube preset: ${YOUTUBE_PRESET_LABELS[settings.platformPreferences.youtube.preset]}\n` +
    `music search provider: ${MUSIC_SEARCH_PROVIDER_LABELS[settings.platformPreferences.music.searchProvider]}\n` +
    `music search cookies: ${settings.platformPreferences.music.searchWithCookies ? "on" : "off"}\n` +
    `spoilers: ${settings.spoilerMode}` +
    (fileShareEnabled
      ? `\nfile sharing: ${FILE_SHARE_MODE_LABELS[settings.fileShareMode]}`
      : ``);

  return `*settings*\n\n${description}\n\n${current}`;
}

function formatProvidersMessage(userId: number): string {
  const settings = getUserSettings(userId);

  return (
    `*tiktok providers*\n\n` +
    `these providers are alternate extraction paths for the same tiktok download.\n` +
    `enable the ones you want the bot to try for tiktok links.\n` +
    `at least one provider must stay enabled.\n\n` +
    `*current*: ${settings.platformPreferences.tiktok.providers.join(", ")}\n\n` +
    formatTiktokProviderDescriptions()
  );
}

function formatYoutubePresetMessage(userId: number): string {
  const settings = getUserSettings(userId);

  return (
    `*youtube preset*\n\n` +
    `this preset controls how youtube links are downloaded with \`yt-dlp\`.\n\n` +
    `*current*: ${YOUTUBE_PRESET_LABELS[settings.platformPreferences.youtube.preset]}\n\n` +
    ALL_YOUTUBE_PRESETS.map(
      (preset) => YOUTUBE_PRESET_DESCRIPTIONS[preset],
    ).join("\n")
  );
}

function formatMusicProviderMessage(userId: number): string {
  const settings = getUserSettings(userId);

  return (
    `*music search provider*\n\n` +
    `this provider controls whether \`/music\` searches the YouTube Music songs section or regular YouTube videos before downloading the selected result. you can also override it per\\-query with \`!yt <query>\` or \`!ytm <query>\`\\.\n\n` +
    `*current*: ${MUSIC_SEARCH_PROVIDER_LABELS[settings.platformPreferences.music.searchProvider]}\n\n` +
    ALL_MUSIC_SEARCH_PROVIDERS.map(
      (provider) => MUSIC_SEARCH_PROVIDER_DESCRIPTIONS[provider],
    ).join("\n")
  );
}

function formatFileShareModeMessage(userId: number): string {
  const settings = getUserSettings(userId);

  return (
    `*file sharing*\n\n` +
    `controls when the bot copies downloads to the share server and sends a direct link.\n\n` +
    `*current*: ${FILE_SHARE_MODE_LABELS[settings.fileShareMode]}\n\n` +
    ALL_FILE_SHARE_MODES.map((mode) => FILE_SHARE_MODE_DESCRIPTIONS[mode]).join(
      "\n",
    )
  );
}

function formatSpoilerModeMessage(userId: number): string {
  const settings = getUserSettings(userId);

  return (
    `*spoilers*\n\n` +
    `controls which rated images and videos are sent covered with a spoiler. unrated media is never covered.\n\n` +
    `*current*: ${settings.spoilerMode}\n\n` +
    ALL_SPOILER_MODES.map((mode) => SPOILER_MODE_DESCRIPTIONS[mode]).join("\n")
  );
}

function buildSpoilerModeKeyboard(userId: number): InlineKeyboard {
  const currentMode = getUserSettings(userId).spoilerMode;
  const keyboard = new InlineKeyboard();

  for (const mode of ALL_SPOILER_MODES) {
    keyboard
      .text(
        `${selectIcon(currentMode === mode)} ${mode}`,
        `${SETTINGS_CALLBACK_PREFIX}:set_spoiler_mode:${userId}:${mode}`,
      )
      .row();
  }

  return keyboard.text("back", `${SETTINGS_CALLBACK_PREFIX}:main:${userId}`);
}

function buildFileShareModeKeyboard(userId: number): InlineKeyboard {
  const settings = getUserSettings(userId);
  const currentMode = settings.fileShareMode;
  const keyboard = new InlineKeyboard();

  for (const mode of ALL_FILE_SHARE_MODES) {
    keyboard
      .text(
        `${selectIcon(currentMode === mode)} ${FILE_SHARE_MODE_LABELS[mode]}`,
        `${SETTINGS_CALLBACK_PREFIX}:set_file_share_mode:${userId}:${mode}`,
      )
      .row();
  }

  return keyboard.text("back", `${SETTINGS_CALLBACK_PREFIX}:main:${userId}`);
}

function buildMainSettingsKeyboard(userId: number): InlineKeyboard {
  const settings = getUserSettings(userId);
  const keyboard = new InlineKeyboard()
    .text(
      `verbose ${icon(settings.verboseOutput)}`,
      `${SETTINGS_CALLBACK_PREFIX}:toggle_verbose:${userId}`,
    )
    .row()
    .text(
      `extract descriptions ${icon(settings.extractDescription)}`,
      `${SETTINGS_CALLBACK_PREFIX}:toggle_extract_description:${userId}`,
    )
    .row()
    .text(
      "tiktok providers >>",
      `${SETTINGS_CALLBACK_PREFIX}:providers:${userId}`,
    )
    .row()
    .text(
      "youtube preset >>",
      `${SETTINGS_CALLBACK_PREFIX}:youtube_preset:${userId}`,
    )
    .row()
    .text(
      "music search provider >>",
      `${SETTINGS_CALLBACK_PREFIX}:music_provider:${userId}`,
    )
    .row()
    .text(
      `music search cookies ${icon(settings.platformPreferences.music.searchWithCookies)}`,
      `${SETTINGS_CALLBACK_PREFIX}:toggle_music_search_cookies:${userId}`,
    )
    .row()
    .text("spoilers >>", `${SETTINGS_CALLBACK_PREFIX}:spoiler_mode:${userId}`);

  if (config.get("FILE_SHARE_ENABLED")) {
    keyboard
      .row()
      .text(
        "file sharing >>",
        `${SETTINGS_CALLBACK_PREFIX}:file_share_mode:${userId}`,
      );
  }

  return keyboard;
}

function buildProvidersKeyboard(userId: number): InlineKeyboard {
  const settings = getUserSettings(userId);
  const enabledProviders = settings.platformPreferences.tiktok.providers;
  const keyboard = new InlineKeyboard();

  for (const provider of ALL_TIKTOK_PROVIDERS) {
    keyboard
      .text(
        `${provider} ${icon(enabledProviders.includes(provider))}`,
        `${SETTINGS_CALLBACK_PREFIX}:toggle_provider:${userId}:${provider}`,
      )
      .row();
  }

  return keyboard.text("back", `${SETTINGS_CALLBACK_PREFIX}:main:${userId}`);
}

function buildYoutubePresetKeyboard(userId: number): InlineKeyboard {
  const settings = getUserSettings(userId);
  const currentPreset = settings.platformPreferences.youtube.preset;
  const keyboard = new InlineKeyboard();

  for (const preset of ALL_YOUTUBE_PRESETS) {
    keyboard
      .text(
        `${selectIcon(currentPreset === preset)} ${YOUTUBE_PRESET_LABELS[preset]}`,
        `${SETTINGS_CALLBACK_PREFIX}:set_youtube_preset:${userId}:${preset}`,
      )
      .row();
  }

  return keyboard.text("back", `${SETTINGS_CALLBACK_PREFIX}:main:${userId}`);
}

function buildMusicProviderKeyboard(userId: number): InlineKeyboard {
  const settings = getUserSettings(userId);
  const currentProvider = settings.platformPreferences.music.searchProvider;
  const keyboard = new InlineKeyboard();

  for (const provider of ALL_MUSIC_SEARCH_PROVIDERS) {
    keyboard
      .text(
        `${selectIcon(currentProvider === provider)} ${MUSIC_SEARCH_PROVIDER_LABELS[provider]}`,
        `${SETTINGS_CALLBACK_PREFIX}:set_music_provider:${userId}:${provider}`,
      )
      .row();
  }

  return keyboard.text("back", `${SETTINGS_CALLBACK_PREFIX}:main:${userId}`);
}

async function editSettingsMessage(
  ctx: CallbackQueryContext<Context>,
  view:
    | "main"
    | "providers"
    | "youtube_preset"
    | "music_provider"
    | "file_share_mode"
    | "spoiler_mode",
  userId: number,
) {
  const text =
    view === "main"
      ? formatMainSettingsMessage(userId)
      : view === "providers"
        ? formatProvidersMessage(userId)
        : view === "youtube_preset"
          ? formatYoutubePresetMessage(userId)
          : view === "music_provider"
            ? formatMusicProviderMessage(userId)
            : view === "spoiler_mode"
              ? formatSpoilerModeMessage(userId)
              : formatFileShareModeMessage(userId);
  const replyMarkup =
    view === "main"
      ? buildMainSettingsKeyboard(userId)
      : view === "providers"
        ? buildProvidersKeyboard(userId)
        : view === "youtube_preset"
          ? buildYoutubePresetKeyboard(userId)
          : view === "music_provider"
            ? buildMusicProviderKeyboard(userId)
            : view === "spoiler_mode"
              ? buildSpoilerModeKeyboard(userId)
              : buildFileShareModeKeyboard(userId);

  await ctx.editMessageText(text, {
    parse_mode: "Markdown",
    reply_markup: replyMarkup,
  });
}

function parseCallbackData(data: string):
  | {
      action:
        | "main"
        | "providers"
        | "youtube_preset"
        | "music_provider"
        | "file_share_mode"
        | "spoiler_mode"
        | "toggle_verbose"
        | "toggle_extract_description"
        | "toggle_music_search_cookies";
      userId: number;
    }
  | {
      action: "toggle_provider";
      userId: number;
      provider: TiktokProvider;
    }
  | {
      action: "set_youtube_preset";
      userId: number;
      preset: YoutubePreset;
    }
  | {
      action: "set_music_provider";
      userId: number;
      provider: MusicSearchProviderId;
    }
  | {
      action: "set_file_share_mode";
      userId: number;
      mode: FileShareMode;
    }
  | {
      action: "set_spoiler_mode";
      userId: number;
      mode: SpoilerMode;
    }
  | null {
  const parts = data.split(":");
  if (parts[0] !== SETTINGS_CALLBACK_PREFIX) {
    return null;
  }

  const userId = Number(parts[2]);
  if (!Number.isInteger(userId)) {
    return null;
  }

  if (
    parts[1] === "main" ||
    parts[1] === "providers" ||
    parts[1] === "youtube_preset" ||
    parts[1] === "music_provider" ||
    parts[1] === "file_share_mode" ||
    parts[1] === "spoiler_mode" ||
    parts[1] === "toggle_verbose" ||
    parts[1] === "toggle_extract_description" ||
    parts[1] === "toggle_music_search_cookies"
  ) {
    return { action: parts[1], userId };
  }

  if (
    parts[1] === "toggle_provider" &&
    parts[3] &&
    ALL_TIKTOK_PROVIDERS.includes(parts[3] as TiktokProvider)
  ) {
    return {
      action: "toggle_provider",
      userId,
      provider: parts[3] as TiktokProvider,
    };
  }

  if (
    parts[1] === "set_youtube_preset" &&
    parts[3] &&
    ALL_YOUTUBE_PRESETS.includes(parts[3] as YoutubePreset)
  ) {
    return {
      action: "set_youtube_preset",
      userId,
      preset: parts[3] as YoutubePreset,
    };
  }

  if (
    parts[1] === "set_music_provider" &&
    parts[3] &&
    ALL_MUSIC_SEARCH_PROVIDERS.includes(parts[3] as MusicSearchProviderId)
  ) {
    return {
      action: "set_music_provider",
      userId,
      provider: parts[3] as MusicSearchProviderId,
    };
  }

  if (
    parts[1] === "set_file_share_mode" &&
    parts[3] &&
    ALL_FILE_SHARE_MODES.includes(parts[3] as FileShareMode)
  ) {
    return {
      action: "set_file_share_mode",
      userId,
      mode: parts[3] as FileShareMode,
    };
  }

  // spoiler modes like "rating:e" contain the separator themselves
  const spoilerMode = parts.slice(3).join(":") as SpoilerMode;
  if (
    parts[1] === "set_spoiler_mode" &&
    ALL_SPOILER_MODES.includes(spoilerMode)
  ) {
    return { action: "set_spoiler_mode", userId, mode: spoilerMode };
  }

  return null;
}

export async function settingsCommand(ctx: CommandContext<Context>) {
  if (!ctx.from) {
    await ctx.reply("unable to resolve user");
    return;
  }

  await ctx.reply(formatMainSettingsMessage(ctx.from.id), {
    parse_mode: "Markdown",
    reply_markup: buildMainSettingsKeyboard(ctx.from.id),
  });
}

export async function settingsCallbackQuery(
  ctx: CallbackQueryContext<Context>,
) {
  const data = ctx.callbackQuery.data;
  const parsed = parseCallbackData(data);

  if (!parsed || !ctx.from) {
    await ctx.answerCallbackQuery();
    return;
  }

  if (ctx.from.id !== parsed.userId) {
    await ctx.answerCallbackQuery({
      text: "this settings menu belongs to another user",
      show_alert: true,
    });
    return;
  }

  if (
    parsed.action === "main" ||
    parsed.action === "providers" ||
    parsed.action === "youtube_preset" ||
    parsed.action === "music_provider" ||
    parsed.action === "file_share_mode" ||
    parsed.action === "spoiler_mode"
  ) {
    await editSettingsMessage(ctx, parsed.action, parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  if (parsed.action === "toggle_verbose") {
    const settings = getUserSettings(parsed.userId);
    updateUserVerboseOutput(parsed.userId, !settings.verboseOutput);
    await editSettingsMessage(ctx, "main", parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  if (parsed.action === "toggle_extract_description") {
    const settings = getUserSettings(parsed.userId);
    updateUserExtractDescription(parsed.userId, !settings.extractDescription);
    await editSettingsMessage(ctx, "main", parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  if (parsed.action === "toggle_music_search_cookies") {
    const settings = getUserSettings(parsed.userId);
    updateUserMusicSearchWithCookies(
      parsed.userId,
      !settings.platformPreferences.music.searchWithCookies,
    );
    await editSettingsMessage(ctx, "main", parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  if (parsed.action === "toggle_provider") {
    const settings = getUserSettings(parsed.userId);
    const currentProviders = settings.platformPreferences.tiktok.providers;
    const nextProviders = currentProviders.includes(parsed.provider)
      ? currentProviders.filter((provider) => provider !== parsed.provider)
      : [...currentProviders, parsed.provider];

    try {
      updateUserTiktokProviders(parsed.userId, nextProviders);
      await editSettingsMessage(ctx, "providers", parsed.userId);
      await ctx.answerCallbackQuery();
    } catch {
      await ctx.answerCallbackQuery({
        text: "at least one provider must stay enabled",
        show_alert: true,
      });
    }
    return;
  }

  if (parsed.action === "set_youtube_preset") {
    updateUserYoutubePreset(parsed.userId, parsed.preset);
    await editSettingsMessage(ctx, "youtube_preset", parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  if (parsed.action === "set_music_provider") {
    updateUserMusicSearchProvider(parsed.userId, parsed.provider);
    await editSettingsMessage(ctx, "music_provider", parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  if (parsed.action === "set_file_share_mode") {
    updateUserFileShareMode(parsed.userId, parsed.mode);
    await editSettingsMessage(ctx, "file_share_mode", parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  if (parsed.action === "set_spoiler_mode") {
    updateUserSpoilerMode(parsed.userId, parsed.mode);
    await editSettingsMessage(ctx, "spoiler_mode", parsed.userId);
    await ctx.answerCallbackQuery();
    return;
  }

  await ctx.answerCallbackQuery();
}
