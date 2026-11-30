import { randomUUIDv7 } from "bun";
import { existsSync, mkdirSync, readdirSync, rmSync } from "fs";
import path from "path";
import {
  DownloadError,
  OperationCancelledError,
} from "src/errors/download-error";
import { throwIfAborted, withTimeout } from "src/utils/async";
import { config } from "src/utils/env-validation";
import { getImageResolution } from "src/utils/image";
import { logger } from "src/utils/logger";
import { getVideoMetadata } from "src/utils/video";
import type { PlatformHandler } from "../../platform-handler";
import type {
  DownloadExecutionResult,
  DownloadOptions,
  DownloadProgress,
  GalleryEntry,
  PhotoVariant,
  VideoVariant,
} from "../../types";

const INSTALOADER_BINARY = "instaloader";
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm"]);
const INSTAGRAM_HOSTNAMES = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
  "instagr.am",
  "www.instagr.am",
]);
const POST_SECTIONS = new Set(["p", "reel", "reels", "tv"]);
const SHORTCODE_PATTERN = /^[A-Za-z0-9_-]+$/;
const SHARE_LINK_TIMEOUT_MS = 10_000;
const SHARE_LINK_MAX_REDIRECTS = 5;
// instagram only hands out the /share/ redirect to recognized crawlers; a
// desktop-browser ua gets a client-rendered shell page with no post data (no
// redirect, no canonical, no og:url - confirmed against live instagram).
// facebookexternalhit is the link-preview crawler ua instagram unfurls share
// links for, so try it first; the browser ua stays as a fallback for networks
// where the crawler ua is throttled.
const SHARE_LINK_USER_AGENTS = [
  "facebookexternalhit/1.1",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
];

type CommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

type InstagramHandlerDeps = {
  which: (binary: string) => string | null;
  /** resolves a share link to the post shortcode; defaults to an http lookup */
  resolveShareLink?: (url: string, signal?: AbortSignal) => Promise<string>;
  runCommand: (
    cmd: string[],
    workdir: string,
    onProgress?: (progress: DownloadProgress) => void | Promise<void>,
    signal?: AbortSignal,
  ) => Promise<CommandResult>;
  getImageResolution: (
    filePath: string,
  ) => Promise<{ width: number; height: number }>;
  getVideoMetadata: (filePath: string) => Promise<{
    width: number;
    height: number;
    durationSeconds?: number;
  }>;
};

async function runCommand(
  cmd: string[],
  workdir: string,
  onProgress?: (progress: DownloadProgress) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<CommandResult> {
  logger.debug(`running instaloader command: ${cmd.join(" ")}`);
  await onProgress?.({
    stage: "status",
    message: "downloading instagram media...",
  });
  const process = Bun.spawn({
    cmd,
    cwd: workdir,
    stdout: "pipe",
    stderr: "pipe",
  });

  let abortHandler: (() => void) | null = null;
  const execution = Promise.all([
    process.exited,
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
  ]);
  const abortPromise = signal
    ? new Promise<never>((_, reject) => {
        abortHandler = () => {
          try {
            process.kill();
          } catch {}
          reject(
            signal.reason instanceof Error
              ? signal.reason
              : new OperationCancelledError("operation cancelled"),
          );
        };
        signal.addEventListener("abort", abortHandler, { once: true });
      })
    : null;

  const [exitCode, stdout, stderr] = await (abortPromise
    ? Promise.race([execution, abortPromise])
    : execution);

  if (signal && abortHandler) {
    signal.removeEventListener("abort", abortHandler);
  }

  return { exitCode, stdout, stderr };
}

function isInstagramHostname(hostname: string): boolean {
  return INSTAGRAM_HOSTNAMES.has(hostname.toLowerCase());
}

function shortcodeFromPath(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  // /p/<code>, /reel/<code>, /reels/<code>, /tv/<code>
  // and the profile-scoped variant /<username>/p/<code>, /<username>/reel/<code>
  for (const offset of [0, 1]) {
    const section = segments[offset]?.toLowerCase();
    const shortcode = segments[offset + 1];
    if (
      section &&
      POST_SECTIONS.has(section) &&
      shortcode &&
      SHORTCODE_PATTERN.test(shortcode)
    ) {
      return shortcode;
    }
  }
  return null;
}

/**
 * Returns the post shortcode from a canonical instagram url, or null if the url
 * is not an instagram post/reel link. Also understands login-wall redirects
 * (`/accounts/login/?next=/reel/<code>/`).
 */
export function parseInstagramShortcode(url: string): string | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  if (!isInstagramHostname(parsedUrl.hostname)) {
    return null;
  }

  const direct = shortcodeFromPath(parsedUrl.pathname);
  if (direct) {
    return direct;
  }

  const next = parsedUrl.searchParams.get("next");
  if (next) {
    try {
      return shortcodeFromPath(new URL(next, parsedUrl).pathname);
    } catch {}
  }

  return null;
}

export function extractInstagramShortcode(url: string): string {
  try {
    new URL(url);
  } catch {
    throw new DownloadError("invalid instagram link");
  }

  const shortcode = parseInstagramShortcode(url);
  if (!shortcode) {
    throw new DownloadError("unsupported instagram link");
  }
  return shortcode;
}

/**
 * Share links (`/share/<id>`, `/share/reel/<id>`, `/share/p/<id>`) carry an
 * opaque id rather than the post shortcode; instagram redirects them to the
 * real post url.
 */
export function isInstagramShareLink(url: string): boolean {
  try {
    const parsedUrl = new URL(url);
    return (
      isInstagramHostname(parsedUrl.hostname) &&
      parsedUrl.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ===
        "share"
    );
  } catch {
    return false;
  }
}

function shortcodeFromHtml(html: string): string | null {
  const candidates = [
    /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i,
    /<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i,
  ];
  for (const pattern of candidates) {
    const href = html.match(pattern)?.[1];
    const shortcode = href ? parseInstagramShortcode(href) : null;
    if (shortcode) {
      return shortcode;
    }
  }
  return null;
}

export async function resolveShareLink(
  url: string,
  signal?: AbortSignal,
): Promise<string> {
  for (const userAgent of SHARE_LINK_USER_AGENTS) {
    const shortcode = await resolveShareLinkWithUserAgent(
      url,
      userAgent,
      signal,
    );
    if (shortcode) {
      return shortcode;
    }
  }

  throw new DownloadError("could not resolve instagram share link");
}

async function resolveShareLinkWithUserAgent(
  url: string,
  userAgent: string,
  signal?: AbortSignal,
): Promise<string | null> {
  let current = url;
  for (let hop = 0; hop <= SHARE_LINK_MAX_REDIRECTS; hop++) {
    const response = await withTimeout(
      fetch(current, {
        redirect: "manual",
        signal,
        headers: { "user-agent": userAgent },
      }),
      SHARE_LINK_TIMEOUT_MS,
      "instagram share link resolution",
      signal,
    );

    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      try {
        await response.body?.cancel();
      } catch {}
      current = new URL(location, current).toString();
      const shortcode = parseInstagramShortcode(current);
      if (shortcode) {
        return shortcode;
      }
      continue;
    }

    const shortcode = response.ok
      ? shortcodeFromHtml(await response.text())
      : null;
    try {
      await response.body?.cancel();
    } catch {}
    return shortcode;
  }

  return null;
}

function describeInstaloaderFailure(stderr: string): string {
  const message = stderr.trim();
  if (!message) {
    return "instaloader failed";
  }
  if (
    /fetching post metadata failed|please wait a few minutes|401 unauthorized|403 forbidden|login required/i.test(
      message,
    )
  ) {
    logger.warn(`instaloader failure: ${message}`);
    return "instagram refused to return this post (rate limited or login required). try again later";
  }
  return message;
}

function classifyPath(filePath: string): "image" | "video" | null {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) {
    return "image";
  }
  if (VIDEO_EXTENSIONS.has(ext)) {
    return "video";
  }
  return null;
}

function listDownloadedMediaFiles(workdir: string): string[] {
  return readdirSync(workdir)
    .map((entry) => path.join(workdir, entry))
    .filter((entryPath) => existsSync(entryPath))
    .filter((entryPath) => {
      const name = path.basename(entryPath);
      if (name.startsWith(".")) {
        return false;
      }
      return classifyPath(entryPath) !== null;
    })
    .sort((a, b) => a.localeCompare(b));
}

export class InstagramPlatformHandler implements PlatformHandler {
  readonly platform = "instagram" as const;

  constructor(
    private readonly deps: InstagramHandlerDeps = {
      which: (binary) => Bun.which(binary),
      resolveShareLink,
      runCommand,
      getImageResolution,
      getVideoMetadata,
    },
  ) {}

  canHandle(url: string): boolean {
    try {
      return isInstagramHostname(new URL(url).hostname);
    } catch {
      return false;
    }
  }

  private async resolveShortcode(
    url: string,
    options?: DownloadOptions,
  ): Promise<string> {
    if (!isInstagramShareLink(url)) {
      return extractInstagramShortcode(url);
    }

    await options?.onProgress?.({
      stage: "status",
      message: "resolving instagram share link...",
    });
    try {
      const shortcode = await (this.deps.resolveShareLink ?? resolveShareLink)(
        url,
        options?.signal,
      );
      logger.debug(`resolved instagram share link ${url} -> ${shortcode}`);
      return shortcode;
    } catch (error) {
      throwIfAborted(options?.signal);
      if (error instanceof DownloadError) {
        throw error;
      }
      logger.warn(
        `failed to resolve instagram share link ${url}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new DownloadError("could not resolve instagram share link");
    }
  }

  async download(
    url: string,
    _context = {},
    options?: DownloadOptions,
  ): Promise<DownloadExecutionResult> {
    if (!this.deps.which(INSTALOADER_BINARY)) {
      throw new DownloadError("instaloader is not installed");
    }

    const shortcode = await this.resolveShortcode(url, options);
    const tempDir = options?.tempDir || config.get("TEMP_DIR");
    const workdir = path.join(
      tempDir,
      `instagram-${shortcode}-${randomUUIDv7()}`,
    );
    mkdirSync(workdir, { recursive: true });
    const cleanup = () => {
      rmSync(workdir, { recursive: true, force: true });
    };

    try {
      await options?.onProgress?.({
        stage: "status",
        message: "resolving instagram media...",
      });
      throwIfAborted(options?.signal);

      const { exitCode, stderr } = await this.deps.runCommand(
        [
          INSTALOADER_BINARY,
          "--no-metadata-json",
          "--no-captions",
          "--no-video-thumbnails",
          "--dirname-pattern",
          ".",
          "--filename-pattern",
          "lttdl_",
          "--",
          `-${shortcode}`,
        ],
        workdir,
        options?.onProgress,
        options?.signal,
      );

      if (exitCode !== 0) {
        throw new DownloadError(describeInstaloaderFailure(stderr));
      }

      const files = listDownloadedMediaFiles(workdir);
      if (!files.length) {
        throw new DownloadError("instaloader returned no media files");
      }

      const entries: GalleryEntry[] = [];
      for (const filePath of files) {
        throwIfAborted(options?.signal);
        const kind = classifyPath(filePath);
        if (kind === "image") {
          const resolution = await this.deps.getImageResolution(filePath);
          entries.push({
            kind: "image",
            variants: [
              {
                downloaded: true,
                downloadUrl: url,
                path: filePath,
                size: Bun.file(filePath).size,
                payload: { resolution },
              } satisfies PhotoVariant,
            ],
          });
        } else if (kind === "video") {
          const metadata = await this.deps.getVideoMetadata(filePath);
          entries.push({
            kind: "video",
            variants: [
              {
                downloaded: true,
                downloadUrl: url,
                path: filePath,
                size: Bun.file(filePath).size,
                payload: {
                  resolution: {
                    width: metadata.width,
                    height: metadata.height,
                  },
                  durationSeconds: metadata.durationSeconds,
                },
              } satisfies VideoVariant,
            ],
          });
        }
      }

      if (!entries.length) {
        throw new DownloadError("instaloader returned no supported media");
      }

      await options?.onProgress?.({
        stage: "completed",
        message: "instagram download complete",
      });

      if (entries.length === 1) {
        const [entry] = entries;
        if (!entry) {
          throw new DownloadError("instaloader returned no supported media");
        }

        return {
          res:
            entry.kind === "image"
              ? {
                  contentType: "image",
                  variants: [entry.variants],
                }
              : {
                  contentType: "video",
                  variants: entry.variants,
                },
          cleanup,
        };
      }

      return {
        res: {
          contentType: "gallery",
          entries,
        },
        cleanup,
      };
    } catch (error) {
      cleanup();
      throw error;
    }
  }
}
