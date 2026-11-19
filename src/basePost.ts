import { MessageFlags } from "discord-api-types/v10";
import { IMAGE_TOO_LARGE, MAX_IMAGE_BYTES, uploadName, type IncomingAttachment } from "./classify.js";
import { DiscordApiError, type DiscordApi } from "./discordApi.js";
import { buildPost, type PostPayload } from "./post.js";

const REQUEST_TOO_LARGE = 40005;
const DOWNLOAD_TIMEOUT_MS = 15_000;

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export interface BasePostRequest {
  link: string;
  description?: string;
  image?: IncomingAttachment;
  posterId: string;
  posterName: string;
  postedAt: Date;
}

export type PostBody = PostPayload & { allowed_mentions: { parse: [] } };

export function postBody(request: BasePostRequest, imageName?: string): PostBody {
  const post = buildPost({
    link: request.link,
    ...(request.description ? { description: request.description } : {}),
    ...(imageName ? { imageUrl: `attachment://${imageName}` } : {}),
    posterId: request.posterId,
    posterName: request.posterName,
    postedAt: request.postedAt,
    claims: [],
  });
  return { ...post, allowed_mentions: { parse: [] } };
}

export class ImageTooLargeError extends Error {
  override name = "ImageTooLargeError";
}

export async function downloadImage(
  url: string,
  maxBytes: number = MAX_IMAGE_BYTES,
): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Image download failed with status ${response.status}`);
  const declared = Number(response.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ImageTooLargeError(`Image is ${declared} bytes, over the ${maxBytes} byte limit`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw new ImageTooLargeError(`Image is ${bytes.byteLength} bytes, over the ${maxBytes} byte limit`);
  }
  return bytes;
}

function isTooLarge(error: unknown): boolean {
  return error instanceof DiscordApiError && (error.code === REQUEST_TOO_LARGE || error.status === 413);
}

/** Turns a deferred /base reply into the post, uploading the image. */
export async function completeBasePost(
  api: DiscordApi,
  token: string,
  request: BasePostRequest & { image: IncomingAttachment },
  download: (url: string) => Promise<Uint8Array<ArrayBuffer>>,
): Promise<void> {
  const name = uploadName(request.image);
  let reason = "The image must be a PNG, JPEG, WebP, or GIF file.";

  if (name) {
    let data: Uint8Array<ArrayBuffer> | undefined;
    try {
      data = await download(request.image.url);
    } catch (error) {
      console.error("Image download failed", error);
      reason = error instanceof ImageTooLargeError ? IMAGE_TOO_LARGE : "I couldn't download that image. Please try again.";
    }

    if (data) {
      try {
        const contentType = CONTENT_TYPES[name.split(".").pop() ?? ""] ?? "application/octet-stream";
        await api.editOriginal(
          token,
          { ...postBody(request, name), attachments: [{ id: 0, filename: name }] },
          { name, data, contentType },
        );
        return;
      } catch (error) {
        if (isTooLarge(error)) {
          reason = IMAGE_TOO_LARGE;
        } else {
          console.error("Posting the base failed", error);
          reason = "I couldn't post that base. Please try again.";
        }
      }
    }
  }

  await api.deleteOriginal(token).catch((error: unknown) => console.error("Could not remove the empty reply", error));
  await api.followUp(token, { content: reason, flags: MessageFlags.Ephemeral });
}
