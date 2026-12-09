import { extractShareLinks } from "./shareLink.js";

export interface IncomingAttachment {
  name: string;
  contentType: string | null;
  url: string;
  /** Size in bytes, when the source reports it. */
  size?: number;
}

export type Classification =
  | { kind: "reject"; reason: string }
  | { kind: "post"; link: string; description?: string; image?: IncomingAttachment };

const UPLOAD_NAMES: Record<string, string> = {
  "image/png": "base.png",
  "image/jpeg": "base.jpg",
  "image/webp": "base.webp",
  "image/gif": "base.gif",
};

const EXTENSION_NAMES: Record<string, string> = {
  png: "base.png",
  jpg: "base.jpg",
  jpeg: "base.jpg",
  webp: "base.webp",
  gif: "base.gif",
};

const UNSUPPORTED_IMAGE = "The image must be a PNG, JPEG, WebP, or GIF file.";

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const IMAGE_TOO_LARGE = "That image is too large for me to upload. Please use a smaller one.";
export const MAX_PDF_BYTES = 25 * 1024 * 1024;
export const PDF_TOO_LARGE = "That PDF is too large to process. Please use one under 25 MB.";
const UNSUPPORTED_PDF = "Please attach a PDF file.";

export type PackClassification =
  | { kind: "reject"; reason: string }
  | { kind: "pack"; pdf: IncomingAttachment };

function isPdfAttachment(attachment: IncomingAttachment): boolean {
  if (attachment.contentType) {
    const type = attachment.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    if (type === "application/pdf") return true;
  }
  return attachment.name.toLowerCase().endsWith(".pdf");
}

export function classifyPackCommand(file?: IncomingAttachment): PackClassification {
  if (!file || !isPdfAttachment(file)) {
    return { kind: "reject", reason: UNSUPPORTED_PDF };
  }
  if (typeof file.size === "number" && file.size > MAX_PDF_BYTES) {
    return { kind: "reject", reason: PDF_TOO_LARGE };
  }
  return { kind: "pack", pdf: file };
}

export function uploadName(attachment: IncomingAttachment): string | null {
  if (attachment.contentType) {
    const type = attachment.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    return UPLOAD_NAMES[type] ?? null;
  }
  const extension = attachment.name.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_NAMES[extension] ?? null;
}

function toPost(link: string, description: string, image?: IncomingAttachment): Classification {
  return {
    kind: "post",
    link,
    ...(description ? { description } : {}),
    ...(image ? { image } : {}),
  };
}

export function classifyCommand(input: {
  link: string;
  description?: string;
  image?: IncomingAttachment;
}): Classification {
  const { links, remainder } = extractShareLinks(input.link);
  const [link] = links;
  if (!link || links.length > 1 || remainder) {
    return { kind: "reject", reason: "That isn't a valid Clash of Clans base link." };
  }
  if (input.image && !uploadName(input.image)) {
    return { kind: "reject", reason: UNSUPPORTED_IMAGE };
  }
  if (typeof input.image?.size === "number" && input.image.size > MAX_IMAGE_BYTES) {
    return { kind: "reject", reason: IMAGE_TOO_LARGE };
  }

  return toPost(link, input.description?.trim() ?? "", input.image);
}
