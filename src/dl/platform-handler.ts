import type {
  DownloadExecutionResult,
  DownloadOptions,
  Platform,
  ResolvedContent,
  YoutubePreset,
} from "./types";

export type ResolveContext = {
  tiktokProviders?: string[];
  youtubePreset?: YoutubePreset;
  // Opt in to fetching the author's caption (currently TikTok only).
  extractDescription?: boolean;
};

export interface PlatformHandler {
  readonly platform: Platform;

  canHandle(url: string): boolean;

  resolve?(
    url: string,
    context?: ResolveContext,
    options?: DownloadOptions,
  ): Promise<ResolvedContent>;

  download?(
    url: string,
    context?: ResolveContext,
    options?: DownloadOptions,
  ): Promise<DownloadExecutionResult>;
}
