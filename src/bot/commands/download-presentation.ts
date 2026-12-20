import type { Context } from "grammy";
import type {
  GalleryEntry,
  MusicVariant,
  PhotoVariant,
  VideoVariant,
} from "src/dl/downloader";
import { fileSizeToHumanReadable } from "src/utils/utils";

export const MAX_LINK_MESSAGE_LENGTH = 4000;

export function getSingleMediaFallbackText(
  kind: "video" | "music",
  variants: readonly (VideoVariant | MusicVariant)[],
  maxFileSizeMb: number,
): string {
  const maxFileSize = maxFileSizeMb * 1024 * 1024;
  const allOversized =
    variants.length > 0 &&
    variants.every((variant) =>
      variant.downloaded ? variant.size > maxFileSize : variant.skippedForSize,
    );

  return allOversized
    ? `${kind} exceeds Telegram's ${maxFileSizeMb} MB upload limit. sending links instead.`
    : `could not download ${kind}. sending links instead.`;
}

export function splitLinkBlock(
  block: string,
  maxLength = MAX_LINK_MESSAGE_LENGTH,
): string[] {
  if (block.length <= maxLength) {
    return [block];
  }

  const chunks: string[] = [];
  let currentChunk = "";

  for (const line of block.split("\n")) {
    if (line.length > maxLength) {
      if (currentChunk) {
        chunks.push(currentChunk);
        currentChunk = "";
      }

      for (let i = 0; i < line.length; i += maxLength) {
        chunks.push(line.slice(i, i + maxLength));
      }
      continue;
    }

    if (!currentChunk) {
      currentChunk = line;
      continue;
    }

    if (currentChunk.length + line.length + 1 > maxLength) {
      chunks.push(currentChunk);
      currentChunk = line;
      continue;
    }

    currentChunk = `${currentChunk}\n${line}`;
  }

  if (currentChunk) {
    chunks.push(currentChunk);
  }

  return chunks;
}

export async function sendChunkedLinks(
  ctx: Context,
  linkBlocks: string[],
): Promise<void> {
  const normalizedBlocks = linkBlocks.flatMap((block) => splitLinkBlock(block));
  let currentMsg = "";

  for (const linkBlock of normalizedBlocks) {
    if (currentMsg.length + linkBlock.length + 2 > MAX_LINK_MESSAGE_LENGTH) {
      if (currentMsg) {
        await ctx.reply(currentMsg, {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        });
      }
      currentMsg = linkBlock;
      continue;
    }

    currentMsg = currentMsg ? `${currentMsg}\n\n${linkBlock}` : linkBlock;
  }

  if (currentMsg) {
    await ctx.reply(currentMsg, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  }
}

// telegram takes no more than this under a photo, video or audio file
export const MAX_CAPTION_LENGTH = 1024;
// closes a caption whose rest follows in the next message
const CAPTION_CONTINUATION = "…";
// how far back from the limit a line or word break is still preferred
const CAPTION_BREAK_WINDOW = 200;

export type SplitDescription = {
  // what fits under the media; empty when there is nothing to caption
  caption: string;
  // what didn't fit, to be sent as a message of its own
  remainder: string;
};

// moves an index that would cut through a character, an emoji plus whatever
// is joined to it, back to where that character starts
function snapToCharacterStart(text: string, index: number): number {
  if (index <= 0 || index >= text.length) {
    return index;
  }

  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, {
      granularity: "grapheme",
    });
    const start = segmenter.segment(text).containing(index)?.index;
    if (start) return start;
  }

  // Even a single oversized grapheme must make progress. Keep pairs intact.
  const preceding = text.charCodeAt(index - 1);
  return preceding >= 0xd800 && preceding <= 0xdbff ? index - 1 : index;
}

function findCaptionCut(text: string, limit: number): number {
  const hardCut = snapToCharacterStart(text, limit);
  const window = text.slice(
    Math.max(0, hardCut - CAPTION_BREAK_WINDOW),
    hardCut,
  );
  // a cut after a whole line reads best, one between words next best
  const lineBreak = window.lastIndexOf("\n");
  const wordBreak = window.search(/\s\S*$/);
  const preferred = lineBreak >= 0 ? lineBreak + 1 : wordBreak;

  // with no break anywhere near, or one that would leave only a sliver
  // behind, cut right at the limit instead
  return preferred > 0
    ? snapToCharacterStart(text, hardCut - window.length + preferred)
    : hardCut;
}

export function splitDescription(
  description: string | null | undefined,
): SplitDescription {
  const text = (description ?? "").toWellFormed().trim();
  if (!text) {
    return { caption: "", remainder: "" };
  }

  if (text.length <= MAX_CAPTION_LENGTH) {
    return { caption: text, remainder: "" };
  }

  const cut = findCaptionCut(
    text,
    MAX_CAPTION_LENGTH - CAPTION_CONTINUATION.length,
  );

  return {
    caption: `${text.slice(0, cut).trimEnd()}${CAPTION_CONTINUATION}`,
    remainder: text.slice(cut).trimStart(),
  };
}

export function splitDescriptionRemainder(text: string): string[] {
  const messages: string[] = [];
  while (text.length > MAX_LINK_MESSAGE_LENGTH) {
    const cut = findCaptionCut(text, MAX_LINK_MESSAGE_LENGTH);
    messages.push(text.slice(0, cut).trimEnd());
    text = text.slice(cut).trimStart();
  }
  if (text) messages.push(text);
  return messages;
}

export function generateVideoLinksEntry(
  variant: VideoVariant,
  best?: VideoVariant,
): string {
  if (variant.downloaded) {
    return (
      `<a href="${variant.downloadUrl}">${variant.payload.resolution.width}x${variant.payload.resolution.height}</a> - ${fileSizeToHumanReadable(variant.size)}` +
      (variant.payload.details ? ` - <i>${variant.payload.details}</i>` : "") +
      (best?.downloaded && variant.path === best.path
        ? " ← <i>this version</i>"
        : "")
    );
  }
  return `<a href="${variant.downloadUrl}">?x?</a>`;
}

export function generatePhotosLinksEntry(
  imgVariants: PhotoVariant[],
  best?: PhotoVariant,
): string {
  return imgVariants
    .map((variant) => {
      if (variant.downloaded) {
        return (
          `<a href="${variant.downloadUrl}">${variant.payload.resolution.width}x${variant.payload.resolution.height}</a> - ${fileSizeToHumanReadable(variant.size)}` +
          (best?.downloaded &&
          variant.path === best.path &&
          imgVariants.length > 1
            ? " ← <i>this version</i>"
            : "")
        );
      }
      return `<a href="${variant.downloadUrl}">?x?</a>`;
    })
    .join("\n");
}

export function generateMusicLinksEntry(
  variant: MusicVariant,
  best?: MusicVariant,
): string {
  if (variant.downloaded) {
    return (
      `<a href="${variant.downloadUrl}">${fileSizeToHumanReadable(variant.size)}</a>` +
      (variant.payload.details ? ` - <i>${variant.payload.details}</i>` : "") +
      (best?.downloaded && variant.path === best.path
        ? " ← <i>this version</i>"
        : "")
    );
  }

  return `<a href="${variant.downloadUrl}">? MB</a>`;
}

export function buildSingleMediaLinksMessage(links: string[]): string {
  return (
    `selected link:\n${links[0]}` +
    (links.length > 1
      ? `\n\nother attempted links:\n${links.slice(1).join("\n")}`
      : "")
  );
}

export function buildImageLinksMessages(images: PhotoVariant[][]): string[] {
  return images.map(
    (img, i) =>
      `image ${i + 1}:\n` +
      generatePhotosLinksEntry(
        img,
        img.find((variant) => variant.downloaded),
      ),
  );
}

export function buildGalleryLinksMessages(entries: GalleryEntry[]): string[] {
  return entries.map((entry, i) => {
    if (entry.kind === "image") {
      return (
        `item ${i + 1} (image):\n` +
        generatePhotosLinksEntry(
          entry.variants,
          entry.variants.find((variant) => variant.downloaded),
        )
      );
    }

    return (
      `item ${i + 1} (video):\n` +
      entry.variants
        .map((variant) =>
          generateVideoLinksEntry(
            variant,
            entry.variants.find((candidate) => candidate.downloaded),
          ),
        )
        .join("\n")
    );
  });
}
