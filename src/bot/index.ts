import { run, type RunnerHandle } from "@grammyjs/runner";
import { Bot } from "grammy";
import { initFileShare } from "src/file-share/file-share";
import { initUserSettingsDb } from "src/settings/user-settings";
import { config } from "src/utils/env-validation";
import { logError, logger } from "src/utils/logger";
import { cancelCallbackQuery } from "./commands/cancel";
import { downloadCommand } from "./commands/download";
import { memeCommand } from "./commands/meme";
import { musicCallbackQuery, musicCommand } from "./commands/music";
import { settingsCallbackQuery, settingsCommand } from "./commands/settings";

let botInstance: Bot | null = null;
let runnerHandle: RunnerHandle | null = null;

function startupCheck() {
  const ffprobePath = Bun.which("ffprobe");
  const ytDlpPath = Bun.which("yt-dlp");
  const pinterestDlPath = Bun.which("pinterest-dl");
  const instaloaderPath = Bun.which("instaloader");

  if (!ffprobePath) {
    logger.crit(
      "ffprobe is not installed in the system, but is required. install it with `apt install ffmpeg`, then we'll talk...",
    );
    process.exit(1);
  }

  if (!ytDlpPath) {
    logger.warn(
      "yt-dlp is not installed; youtube and x downloads will fail until it is available in PATH.",
    );
  }

  if (!pinterestDlPath) {
    logger.warn(
      "pinterest-dl is not installed; pinterest downloads will fail until it is available in PATH.",
    );
  }

  if (!instaloaderPath) {
    logger.warn(
      "instaloader is not installed; instagram downloads will fail until it is available in PATH.",
    );
  }
}

function createBot() {
  startupCheck();
  initUserSettingsDb();
  try {
    initFileShare();
  } catch (err) {
    logError(err);
    logger.error("file-share initialization failed");
    process.exit(1);
  }

  const bot = new Bot(config.get("BOT_TOKEN"));

  bot.command("start", (ctx) =>
    ctx.reply(
      "hi.\n" +
        "this is a bot for downloading tiktoks without watermarks, youtube media, pinterest pins/boards, instagram posts/reels, x/twitter videos, and searched music. no ads, no spam, no sponsors.\n" +
        "send a tiktok/youtube/pinterest/instagram/x link and get the media.\n" +
        "send text query to search tracks and download one as mp3 (or use /music <query>).\n" +
        "use !yt <query> or !ytm <query> to force a music search provider.\n" +
        "use !v / !a / !bv / !ba before a url to override the youtube download preset for one download.\n" +
        "use /settings to enable tiktok descriptions or configure verbose output, tiktok providers, youtube preset, music search provider, music search cookies, and spoilers.",
    ),
  );
  bot.command("settings", settingsCommand);
  bot.command("music", musicCommand);
  bot.callbackQuery(/^cancel:/, cancelCallbackQuery);
  bot.callbackQuery(/^settings:/, settingsCallbackQuery);
  bot.callbackQuery(/^music:/, musicCallbackQuery);
  bot.on("message:photo", memeCommand);
  bot.on("message", downloadCommand);

  bot.catch((err) => {
    logError(err.error);
    logger.error(
      `bot middleware error while handling update ${String(err.ctx.update.update_id)}`,
    );
  });

  return bot;
}

export async function initBot() {
  if (!botInstance) {
    botInstance = createBot();
  }

  if (runnerHandle) {
    logger.warn("bot start requested while runner is already active");
    return;
  }

  try {
    await botInstance.api.deleteWebhook({
      drop_pending_updates: true,
    });
    runnerHandle = run(botInstance);
    logger.info("bot started and listening...");
  } catch (error) {
    runnerHandle = null;
    logger.error("bot runner stopped unexpectedly");
    throw error;
  }
}
