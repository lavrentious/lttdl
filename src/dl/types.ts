export type Platform =
  "tiktok" | "youtube" | "pinterest" | "instagram" | "x" | "e621";
export type YoutubePreset =
  | "auto-video-audio"
  | "auto-audio-only"
  | "best"
  | "fast-1080"
  | "fast-720"
  | "best-audio"
  | "mid-audio";

export type ContentKind = "video" | "image" | "audio";

// s = safe, q = questionable, e = explicit
export type ContentRating = "s" | "q" | "e";

export type ResolvedVariant = {
  url: string;
  provider: string;
  format?: string;
  qualityLabel?: string;
  width?: number;
  height?: number;
  name?: string;
  durationSeconds?: number;
  estimatedSizeBytes?: number;
};

export type ResolvedContentEntry = {
  entryId: string;
  role: "primary" | "gallery";
  variants: ResolvedVariant[];
};

export type ResolvedContent = {
  platform: Platform;
  kind: ContentKind;
  title: string | null;
  // Author's caption for the entire post, independent of media variants.
  description?: string | null;
  entries: ResolvedContentEntry[];
};

export type ContentVariant<T> = {
  downloadUrl: string;
  contentRating?: ContentRating;
  cleanup?: () => void;
} & (
  | {
      downloaded: false;
      skippedForSize?: true;
    }
  | {
      downloaded: true;
      path: string;
      size: number;
      payload: T;
    }
);

export type VideoVariant = ContentVariant<{
  resolution: { width: number; height: number };
  details?: string;
  durationSeconds?: number;
  thumbnailPath?: string;
}>;

export type PhotoVariant = ContentVariant<{
  resolution: { width: number; height: number };
}>;

export type MusicVariant = ContentVariant<{
  name?: string;
  filename?: string;
  performer?: string;
  details?: string;
  durationSeconds?: number;
  thumbnailPath?: string;
}>;

export type GalleryEntry =
  | {
      kind: "image";
      variants: PhotoVariant[];
    }
  | {
      kind: "video";
      variants: VideoVariant[];
    };

export type DownloadResult = { description?: string | null } & (
  | {
      contentType: "video";
      variants: VideoVariant[];
    }
  | {
      contentType: "image";
      variants: PhotoVariant[][];
    }
  | {
      contentType: "music";
      variants: MusicVariant[];
    }
  | {
      contentType: "gallery";
      entries: GalleryEntry[];
    }
);

export type DownloadStrategy = "all" | "single";

export type DownloadProgress = { percent?: number } & (
  | {
      stage: "status";
      message: string;
    }
  | {
      stage: "download";
      percent?: number;
      bytesDownloaded?: number;
      totalBytes?: number;
      speed?: string;
      eta?: string;
      message?: string;
    }
  | {
      stage: "batch";
      current: number;
      total: number;
      message: string;
    }
  | {
      stage: "postprocess";
      message: string;
    }
  | {
      stage: "completed";
      message: string;
    }
);

export type DownloadOptions = {
  tempDir?: string;
  strategy?: DownloadStrategy;
  maxFileSize?: number;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void | Promise<void>;
};

export type DownloadExecutionResult = {
  res: DownloadResult;
  cleanup: () => void;
};
