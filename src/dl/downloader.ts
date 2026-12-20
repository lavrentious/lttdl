import { rmSync } from "fs";
import { DownloadError, toDownloadError } from "src/errors/download-error";
import { mapWithConcurrency, throwIfAborted } from "src/utils/async";
import { config } from "src/utils/env-validation";
import { createVideoThumbnail } from "src/utils/video";
import { AssetDownloader } from "./asset-downloader";
import { AssetProcessor } from "./asset-processor";
import type { PlatformHandler, ResolveContext } from "./platform-handler";
import { E621PlatformHandler } from "./platforms/e621/e621-platform-handler";
import { InstagramPlatformHandler } from "./platforms/instagram/instagram-platform-handler";
import { PinterestPlatformHandler } from "./platforms/pinterest/pinterest-platform-handler";
import { TiktokPlatformHandler } from "./platforms/tiktok/tiktok-platform-handler";
import { XPlatformHandler } from "./platforms/x/x-platform-handler";
import { YoutubePlatformHandler } from "./platforms/youtube/youtube-platform-handler";
import type {
  DownloadExecutionResult,
  DownloadOptions,
  DownloadProgress,
  DownloadResult,
  MusicVariant,
  PhotoVariant,
  ResolvedContent,
  VideoVariant,
} from "./types";

const MAX_DOWNLOAD_CONCURRENCY = 8;
const MAX_IMAGE_ENTRY_CONCURRENCY = 8;

function cleanupVariant(variant: { cleanup?: () => void }) {
  try {
    variant.cleanup?.();
  } catch {}
}

function sortByResolution<T extends VideoVariant | PhotoVariant>(
  variants: T[],
): T[] {
  return [...variants].sort((a, b) =>
    a.downloaded && b.downloaded
      ? b.payload.resolution.width * b.payload.resolution.height -
        a.payload.resolution.width * a.payload.resolution.height
      : 0,
  );
}

export class DownloadRouter {
  constructor(private readonly handlers: readonly PlatformHandler[]) {}

  resolveHandler(url: string): PlatformHandler {
    const handler = this.handlers.find((candidate) => candidate.canHandle(url));
    if (!handler) {
      throw new DownloadError("unsupported link");
    }

    return handler;
  }
}

const defaultRouter = new DownloadRouter([
  new TiktokPlatformHandler(),
  new YoutubePlatformHandler(),
  new PinterestPlatformHandler(),
  new InstagramPlatformHandler(),
  new XPlatformHandler(),
  new E621PlatformHandler(),
]);

const assetProcessor = new AssetProcessor(new AssetDownloader());

type AggregateDownloadState = {
  percent?: number;
  bytesDownloaded?: number;
  totalBytes?: number;
  speed?: string;
  eta?: string;
};

type AggregateDownloadSummary = {
  percentSum: number;
  percentCount: number;
  bytesDownloaded: number;
  totalBytes: number;
};

function createSequentialProgressMapper(options: {
  index: number;
  total: number;
  message: string;
  onProgress?: (progress: DownloadProgress) => void | Promise<void>;
}) {
  return async (progress: DownloadProgress) => {
    if (!options.onProgress) {
      return;
    }

    if (progress.stage !== "download") {
      await options.onProgress(progress);
      return;
    }

    const sequentialPercent =
      typeof progress.percent === "number"
        ? ((options.index + progress.percent / 100) /
            Math.max(options.total, 1)) *
          100
        : undefined;

    await options.onProgress({
      stage: "download",
      message: options.message,
      percent: sequentialPercent,
      bytesDownloaded: progress.bytesDownloaded,
      totalBytes: progress.totalBytes,
      speed: progress.speed,
      eta: progress.eta,
    });
  };
}

function createAggregateProgressMapper(options: {
  total: number;
  message: string;
  onProgress?: (progress: DownloadProgress) => void | Promise<void>;
}) {
  const states: AggregateDownloadState[] = Array.from(
    { length: options.total },
    () => ({}),
  );

  return (index: number) => async (progress: DownloadProgress) => {
    if (!options.onProgress) {
      return;
    }

    if (progress.stage !== "download") {
      await options.onProgress(progress);
      return;
    }

    states[index] = {
      percent: progress.percent,
      bytesDownloaded: progress.bytesDownloaded,
      totalBytes: progress.totalBytes,
      speed: progress.speed,
      eta: progress.eta,
    };

    const aggregate = states.reduce<AggregateDownloadSummary>(
      (acc, state) => {
        if (typeof state.percent === "number") {
          acc.percentSum += state.percent;
          acc.percentCount += 1;
        }

        if (typeof state.bytesDownloaded === "number") {
          acc.bytesDownloaded += state.bytesDownloaded;
        }

        if (typeof state.totalBytes === "number") {
          acc.totalBytes += state.totalBytes;
        }

        return acc;
      },
      {
        percentSum: 0,
        percentCount: 0,
        bytesDownloaded: 0,
        totalBytes: 0,
      },
    );

    const currentState = states[index];
    const totalBytes =
      aggregate.totalBytes > 0 ? aggregate.totalBytes : undefined;
    const bytesDownloaded =
      totalBytes !== undefined ? aggregate.bytesDownloaded : undefined;
    const percent =
      totalBytes !== undefined && totalBytes > 0
        ? (aggregate.bytesDownloaded / totalBytes) * 100
        : aggregate.percentCount > 0
          ? aggregate.percentSum / Math.max(options.total, 1)
          : undefined;

    await options.onProgress({
      stage: "download",
      message: options.message,
      percent,
      bytesDownloaded,
      totalBytes,
      speed: currentState?.speed,
      eta: currentState?.eta,
    });
  };
}

async function buildVideoResult(
  resolved: ResolvedContent,
  tempDir: string,
  strategy: NonNullable<DownloadOptions["strategy"]>,
  maxFileSize?: number,
  onProgress?: (progress: DownloadProgress) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<Extract<DownloadResult, { contentType: "video" }>> {
  const entry = resolved.entries[0];
  if (!entry) {
    throw new DownloadError("could not get download links");
  }

  const variants: VideoVariant[] = [];
  try {
    if (strategy === "all") {
      const progressMapper = createAggregateProgressMapper({
        total: entry.variants.length,
        message: "downloading video variants",
        onProgress,
      });
      const downloadedVariants = await mapWithConcurrency(
        entry.variants,
        MAX_DOWNLOAD_CONCURRENCY,
        async (variant, index) => {
          const downloaded = await assetProcessor.downloadVideoVariant(
            variant,
            tempDir,
            maxFileSize,
            progressMapper(index),
            signal,
          );
          variants[index] = downloaded;
          return downloaded;
        },
        { signal },
      );
      variants.splice(
        0,
        variants.length,
        ...sortByResolution(downloadedVariants),
      );
    } else {
      for (const [index, variant] of entry.variants.entries()) {
        throwIfAborted(signal);
        const downloaded = await assetProcessor.downloadVideoVariant(
          variant,
          tempDir,
          maxFileSize,
          createSequentialProgressMapper({
            index,
            total: entry.variants.length,
            message: "downloading video",
            onProgress,
          }),
          signal,
        );
        variants.push(downloaded);
        if (
          downloaded.downloaded &&
          (maxFileSize === undefined || downloaded.size <= maxFileSize)
        ) {
          break;
        }
      }
    }
  } catch (error) {
    variants.forEach(cleanupVariant);
    throw error;
  }

  return {
    contentType: "video",
    variants,
  };
}

async function buildImageResult(
  resolved: ResolvedContent,
  tempDir: string,
  strategy: NonNullable<DownloadOptions["strategy"]>,
  onProgress?: (progress: DownloadProgress) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<Extract<DownloadResult, { contentType: "image" }>> {
  const variants: PhotoVariant[][] = [];
  try {
    const downloadedVariants = await mapWithConcurrency(
      resolved.entries,
      MAX_IMAGE_ENTRY_CONCURRENCY,
      async (entry, entryIndex) => {
        if (strategy === "all") {
          const partialEntryVariants: PhotoVariant[] = [];
          const entryVariants = await mapWithConcurrency(
            entry.variants,
            MAX_DOWNLOAD_CONCURRENCY,
            async (variant, variantIndex) => {
              const downloaded = await assetProcessor.downloadImageVariant(
                variant,
                tempDir,
                undefined,
                signal,
              );
              partialEntryVariants[variantIndex] = downloaded;
              return downloaded;
            },
            { signal },
          );
          variants[entryIndex] = entryVariants;
          return sortByResolution(entryVariants);
        }

        const attempted: PhotoVariant[] = [];
        for (const variant of entry.variants) {
          throwIfAborted(signal);
          const total = Math.max(resolved.entries.length, 1);
          const downloaded = await assetProcessor.downloadImageVariant(
            variant,
            tempDir,
            createSequentialProgressMapper({
              index: entryIndex,
              total,
              message: `downloading image ${entryIndex + 1}/${resolved.entries.length}`,
              onProgress,
            }),
            signal,
          );
          attempted.push(downloaded);
          if (downloaded.downloaded) {
            variants[entryIndex] = attempted;
            return attempted;
          }
        }

        const fallback = attempted.length
          ? attempted
          : [
              {
                downloaded: false,
                downloadUrl: entry.variants[0]?.url || "",
              } satisfies PhotoVariant,
            ];
        variants[entryIndex] = fallback;
        return fallback;
      },
      { signal },
    );

    return {
      contentType: "image",
      variants: downloadedVariants,
    };
  } catch (error) {
    variants.flat().forEach(cleanupVariant);
    throw error;
  }
}

async function buildAudioResult(
  resolved: ResolvedContent,
  tempDir: string,
  strategy: NonNullable<DownloadOptions["strategy"]>,
  maxFileSize?: number,
  onProgress?: (progress: DownloadProgress) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<Extract<DownloadResult, { contentType: "music" }>> {
  const entry = resolved.entries[0];
  if (!entry) {
    throw new DownloadError("could not get download links");
  }

  const variants: MusicVariant[] = [];
  try {
    if (strategy === "all") {
      const progressMapper = createAggregateProgressMapper({
        total: entry.variants.length,
        message: "downloading audio variants",
        onProgress,
      });
      const downloadedVariants = await mapWithConcurrency(
        entry.variants,
        MAX_DOWNLOAD_CONCURRENCY,
        async (variant, index) => {
          const downloaded = await assetProcessor.downloadAudioVariant(
            variant,
            tempDir,
            resolved.title,
            maxFileSize,
            progressMapper(index),
            signal,
          );
          variants[index] = downloaded;
          return downloaded;
        },
        { signal },
      );
      variants.push(...downloadedVariants);
    } else {
      for (const [index, variant] of entry.variants.entries()) {
        throwIfAborted(signal);
        const downloaded = await assetProcessor.downloadAudioVariant(
          variant,
          tempDir,
          resolved.title,
          maxFileSize,
          createSequentialProgressMapper({
            index,
            total: entry.variants.length,
            message: "downloading audio",
            onProgress,
          }),
          signal,
        );
        variants.push(downloaded);
        if (
          downloaded.downloaded &&
          (maxFileSize === undefined || downloaded.size <= maxFileSize)
        ) {
          break;
        }
      }
    }
  } catch (error) {
    variants.forEach(cleanupVariant);
    throw error;
  }

  return {
    contentType: "music",
    variants,
  };
}

type DownloadedVideoVariant = Extract<VideoVariant, { downloaded: true }>;

function listDownloadedVideoVariants(
  res: DownloadResult,
): DownloadedVideoVariant[] {
  const candidates: VideoVariant[] =
    res.contentType === "video"
      ? res.variants
      : res.contentType === "gallery"
        ? res.entries.flatMap((entry) =>
            entry.kind === "video" ? entry.variants : [],
          )
        : [];
  return candidates.filter(
    (variant): variant is DownloadedVideoVariant => variant.downloaded,
  );
}

// the one place every platform's video goes through, whichever way it was
// downloaded: telegram clients show no preview for a video that arrives
// without a thumbnail until it is fully downloaded, so each one leaves with
// a thumbnail that is cleaned up together with its video
async function attachVideoThumbnails(
  result: DownloadExecutionResult,
): Promise<DownloadExecutionResult> {
  const variants = listDownloadedVideoVariants(result.res);
  const thumbnailPaths = await mapWithConcurrency(
    variants,
    MAX_DOWNLOAD_CONCURRENCY,
    async (variant) => {
      const thumbnailPath = await createVideoThumbnail(variant.path);
      if (thumbnailPath) {
        variant.payload.thumbnailPath = thumbnailPath;
      }
      return thumbnailPath;
    },
  );
  const generated = thumbnailPaths.filter(
    (thumbnailPath): thumbnailPath is string => !!thumbnailPath,
  );
  if (!generated.length) {
    return result;
  }

  return {
    res: result.res,
    cleanup: () => {
      for (const thumbnailPath of generated) {
        try {
          rmSync(thumbnailPath, { force: true });
        } catch {}
      }
      result.cleanup();
    },
  };
}

export async function downloadContent(
  url: string,
  context: ResolveContext = {},
  options: DownloadOptions = {},
  router: DownloadRouter = defaultRouter,
): Promise<DownloadExecutionResult> {
  try {
    throwIfAborted(options.signal);
    const handler = router.resolveHandler(url);
    if (handler.download) {
      return await attachVideoThumbnails(
        await handler.download(url, context, options),
      );
    }

    if (!handler.resolve) {
      throw new DownloadError(
        `platform ${handler.platform} is not implemented`,
      );
    }

    const resolved = await handler.resolve(url, context, options);
    const tempDir = options.tempDir || config.get("TEMP_DIR");
    const strategy = options.strategy || "all";
    const maxFileSize = options.maxFileSize;
    const onProgress = options.onProgress;

    let res: DownloadResult;
    if (resolved.kind === "video") {
      res = await buildVideoResult(
        resolved,
        tempDir,
        strategy,
        maxFileSize,
        onProgress,
        options.signal,
      );
    } else if (resolved.kind === "image") {
      res = await buildImageResult(
        resolved,
        tempDir,
        strategy,
        onProgress,
        options.signal,
      );
    } else {
      res = await buildAudioResult(
        resolved,
        tempDir,
        strategy,
        maxFileSize,
        onProgress,
        options.signal,
      );
    }

    if (context.extractDescription) {
      res.description = resolved.description;
    }
    return await attachVideoThumbnails({
      res,
      cleanup: () => {
        res.variants.flat(1).forEach(cleanupVariant);
      },
    });
  } catch (error) {
    throw toDownloadError(error);
  }
}

export type {
  DownloadOptions,
  DownloadResult,
  GalleryEntry,
  MusicVariant,
  PhotoVariant,
  VideoVariant,
} from "./types";
