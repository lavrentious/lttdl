import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from "fs";
import os from "os";
import path from "path";
import type { DownloadProgress } from "src/dl/types";
import { DownloadError } from "src/errors/download-error";
import { config } from "src/utils/env-validation";
import { logger } from "src/utils/logger";

export const YT_DLP_BINARY = "yt-dlp";
export const YT_DLP_COMMON_ARGS = ["--js-runtimes", "bun"] as const;

export function buildYtDlpArgs(
  args: string[],
  options: { includeCookies?: boolean; remoteComponents?: string[] } = {},
): string[] {
  const cookiesPath = config.get("YT_DLP_COOKIES_PATH");
  const includeCookies = options.includeCookies ?? true;
  const remoteComponents = options.remoteComponents || [];

  if (options.includeCookies === true && !cookiesPath) {
    throw new DownloadError(
      "no yt-dlp cookies file is configured. turn off music search cookies in /settings or ask the bot admin to set YT_DLP_COOKIES_PATH.",
    );
  }

  return [
    YT_DLP_BINARY,
    ...YT_DLP_COMMON_ARGS,
    ...remoteComponents.flatMap((component) => [
      "--remote-components",
      component,
    ]),
    ...(includeCookies && cookiesPath ? ["--cookies", cookiesPath] : []),
    ...args,
  ];
}

function prepareYtDlpCommand(cmd: string[]): {
  cmd: string[];
  cleanup: () => void;
} {
  const cookiesArgIndex = cmd.indexOf("--cookies");
  if (cookiesArgIndex < 0) {
    return {
      cmd,
      cleanup: () => {},
    };
  }

  const cookiesPath = cmd[cookiesArgIndex + 1];
  if (!cookiesPath) {
    return {
      cmd,
      cleanup: () => {},
    };
  }

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "lttdl-yt-dlp-cookies-"));
  const tempCookiesPath = path.join(
    tempDir,
    path.basename(cookiesPath) || "cookies.txt",
  );
  try {
    copyFileSync(cookiesPath, tempCookiesPath);
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true });
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new DownloadError(
        "yt-dlp cookies file was not found. ask the bot admin to check YT_DLP_COOKIES_PATH and the Docker mount, if used.",
      );
    }

    throw new DownloadError(
      "yt-dlp could not read the cookies file. ask the bot admin to check that YT_DLP_COOKIES_PATH points to a readable file.",
    );
  }

  const preparedCmd = [...cmd];
  preparedCmd[cookiesArgIndex + 1] = tempCookiesPath;

  return {
    cmd: preparedCmd,
    cleanup: () => {
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

export type YtDlpCommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type YtDlpCommandHooks = {
  onStdoutLine?: (line: string) => void | Promise<void>;
  onStderrLine?: (line: string) => void | Promise<void>;
  timeoutMs?: number;
  timeoutLabel?: string;
  signal?: AbortSignal;
};

export type YtDlpRunCommand = (
  cmd: string[],
  hooks?: YtDlpCommandHooks,
) => Promise<YtDlpCommandResult>;

function getYtDlpCookieFailure(stderr: string): string | undefined {
  if (/cookies file must be netscape formatted/i.test(stderr)) {
    return "yt-dlp requires a Netscape-format cookies file. ask the bot admin to export the cookies again.";
  }

  if (/provided YouTube account cookies are no longer valid/i.test(stderr)) {
    return "YouTube no longer accepts the configured cookies. ask the bot admin to refresh them.";
  }

  if (
    /ERROR: \[youtube[^\]]*\].*(?:sign in to confirm|for the authentication)/i.test(
      stderr,
    )
  ) {
    return "YouTube still requires sign-in with the configured cookies. ask the bot admin to refresh them and check the account can access the media.";
  }
}

function normalizePostprocessMessage(line: string): string | null {
  const message = line.replace(/^\[[^\]]+\]\s*/, "").trim();
  if (!message) {
    return null;
  }

  if (/^Destination:/i.test(message)) {
    return null;
  }

  if (/^Deleting original file /i.test(message)) {
    return null;
  }

  if (/^Correcting container in /i.test(message)) {
    return "finalizing container...";
  }

  if (/^Merging formats into /i.test(message)) {
    return "merging media streams...";
  }

  if (/^Remuxing video from /i.test(message)) {
    return "remuxing video...";
  }

  if (/^(Adding|Embedding) metadata to /i.test(message)) {
    return "embedding metadata...";
  }

  if (/^(Adding|Embedding) thumbnail to /i.test(message)) {
    return "embedding thumbnail...";
  }

  if (/^Extracting audio/i.test(message)) {
    return "extracting audio...";
  }

  return message;
}

function parseSizeToBytes(size: string): number | undefined {
  const normalized = size.replace(/~/g, "").trim();
  const match = normalized.match(/^(\d+(?:\.\d+)?)\s*([KMGT]?i?B)$/i);
  if (!match) {
    return undefined;
  }

  const value = Number(match[1]);
  const unit = match[2]!.toUpperCase();
  const multipliers: Record<string, number> = {
    B: 1,
    KB: 1000,
    MB: 1000 ** 2,
    GB: 1000 ** 3,
    TB: 1000 ** 4,
    KIB: 1024,
    MIB: 1024 ** 2,
    GIB: 1024 ** 3,
    TIB: 1024 ** 4,
  };

  const multiplier = multipliers[unit];
  return multiplier ? value * multiplier : undefined;
}

async function readStream(
  stream: ReadableStream<Uint8Array> | null | undefined,
  onLine?: (line: string) => void | Promise<void>,
): Promise<string> {
  if (!stream) {
    return "";
  }

  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let output = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    const chunk = decoder.decode(value, { stream: true });
    output += chunk;
    buffer += chunk;

    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (line) {
        await onLine?.(line);
      }
      newlineIndex = buffer.indexOf("\n");
    }
  }

  const tail = decoder.decode();
  if (tail) {
    output += tail;
    buffer += tail;
  }

  const finalLine = buffer.trim();
  if (finalLine) {
    await onLine?.(finalLine);
  }

  return output;
}

export async function runYtDlpCommand(
  cmd: string[],
  hooks: YtDlpCommandHooks = {},
): Promise<YtDlpCommandResult> {
  const prepared = prepareYtDlpCommand(cmd);
  const signal = hooks.signal;
  logger.debug(`running yt-dlp command: ${prepared.cmd.join(" ")}`);
  const process = Bun.spawn({
    cmd: prepared.cmd,
    stdout: "pipe",
    stderr: "pipe",
  });

  const execution = Promise.all([
    process.exited,
    readStream(process.stdout, hooks.onStdoutLine),
    readStream(process.stderr, hooks.onStderrLine),
  ]);

  let timeoutId: Timer | null = null;
  let abortHandler: (() => void) | null = null;
  const abortPromise = signal
    ? new Promise<never>((_, reject) => {
        abortHandler = () => {
          try {
            process.kill();
          } catch {}
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new DownloadError("operation cancelled"),
          );
        };
        signal.addEventListener("abort", abortHandler, { once: true });
      })
    : null;
  const timedExecution =
    typeof hooks.timeoutMs === "number" && hooks.timeoutMs > 0
      ? Promise.race([
          execution,
          ...(abortPromise ? [abortPromise] : []),
          new Promise<never>((_, reject) => {
            timeoutId = setTimeout(() => {
              try {
                process.kill();
              } catch {}

              reject(new DownloadError("timeout exceeded"));
            }, hooks.timeoutMs);
          }),
        ])
      : abortPromise
        ? Promise.race([execution, abortPromise])
        : execution;

  try {
    const [exitCode, stdout, stderr] = await timedExecution;
    // yt-dlp can include the full value of a malformed cookie in a warning.
    const safeStderr = stderr.replace(
      /^WARNING: skipping cookie file entry due to [^\r\n]*/gm,
      "WARNING: yt-dlp skipped a malformed cookies file entry",
    );
    if (exitCode !== 0 && cmd.includes("--cookies")) {
      const cookieFailure = getYtDlpCookieFailure(safeStderr);
      if (cookieFailure) {
        throw new DownloadError(cookieFailure);
      }
    }

    return {
      exitCode,
      stdout,
      stderr: safeStderr,
    };
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
    if (signal && abortHandler) {
      signal.removeEventListener("abort", abortHandler);
    }
    prepared.cleanup();
  }
}

export function parseYtDlpMetadata<T>(stdout: string): T | null {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const candidate = lines.at(-1);

  if (!candidate) {
    return null;
  }

  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

// yt-dlp ranks the original audio track above auto-dubbed and descriptive ones
// via language_preference (missing counts as -1, same as yt-dlp's "lang" sort).
export function keepOriginalAudioTrackFormats<
  T extends { language_preference?: number },
>(formats: T[]): T[] {
  const getPreference = (format: T) => format.language_preference ?? -1;
  const bestPreference = Math.max(...formats.map(getPreference));
  return formats.filter((format) => getPreference(format) === bestPreference);
}

function parseProgressLine(line: string): DownloadProgress | null {
  const percentMatch = line.match(
    /^\[download\]\s+(\d+(?:\.\d+)?)% of\s+(.+?)(?: at\s+(.+?)\s+ETA\s+(.+))?$/,
  );
  if (percentMatch) {
    const totalBytes = parseSizeToBytes(percentMatch[2] || "");
    const percent = Number(percentMatch[1]);
    return {
      stage: "download",
      percent,
      bytesDownloaded:
        totalBytes !== undefined ? (totalBytes * percent) / 100 : undefined,
      totalBytes,
      speed: percentMatch[3]?.trim(),
      eta: percentMatch[4]?.trim(),
    };
  }

  if (
    line.startsWith("[Merger]") ||
    line.startsWith("[VideoRemuxer]") ||
    line.startsWith("[ExtractAudio]") ||
    line.startsWith("[Fixup")
  ) {
    const message = normalizePostprocessMessage(line);
    if (!message) {
      return null;
    }

    return {
      stage: "postprocess",
      message,
    };
  }

  return null;
}

export async function emitProgressFromYtDlpLine(
  line: string,
  onProgress?: (progress: DownloadProgress) => void | Promise<void>,
) {
  const progress = parseProgressLine(line);
  if (!progress) {
    return;
  }

  logger.debug(`yt-dlp progress: ${JSON.stringify(progress)}`);
  await onProgress?.(progress);
}

export function resolveYtDlpFinalPath(
  tempDir: string,
  basename: string,
  expectedExtension?: string,
): string {
  if (expectedExtension) {
    const expectedPath = path.join(tempDir, `${basename}.${expectedExtension}`);
    if (existsSync(expectedPath)) {
      logger.debug(`resolved yt-dlp output path: ${expectedPath}`);
      return expectedPath;
    }
  }

  const matchedPath = readdirSync(tempDir)
    .filter((entry) => entry.startsWith(`${basename}.`))
    .filter((entry) => !entry.endsWith(".part"))
    .map((entry) => path.join(tempDir, entry))
    .find((entryPath) => existsSync(entryPath));
  if (matchedPath) {
    logger.debug(`resolved yt-dlp fallback output path: ${matchedPath}`);
    return matchedPath;
  }

  throw new DownloadError("yt-dlp completed but produced no output file");
}

export function cleanupYtDlpArtifacts(tempDir: string, basename: string) {
  if (!existsSync(tempDir)) {
    return;
  }

  for (const entry of readdirSync(tempDir)) {
    if (!entry.startsWith(`${basename}.`)) {
      continue;
    }

    const entryPath = path.join(tempDir, entry);
    if (!existsSync(entryPath)) {
      continue;
    }

    try {
      rmSync(entryPath, { force: true, recursive: true });
    } catch {}
  }
}
