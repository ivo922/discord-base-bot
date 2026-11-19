import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageTooLargeError, completeBasePost, downloadImage, postBody, type BasePostRequest } from "../src/basePost.js";
import type { IncomingAttachment } from "../src/classify.js";
import { DiscordApiError } from "../src/discordApi.js";
import { parsePost } from "../src/post.js";
import { LINK, fakeApi } from "./fakes.js";

const request: BasePostRequest & { image: IncomingAttachment } = {
  link: LINK,
  description: "War base",
  image: { name: "war.png", contentType: "image/png", url: "https://cdn.test/war.png" },
  posterId: "1",
  posterName: "ivo922",
  postedAt: new Date("2026-11-18T17:40:00.000Z"),
};
const imageBytes = new Uint8Array([1, 2, 3]);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("postBody", () => {
  it("builds the post without notifying anyone", () => {
    const body = postBody(request);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(parsePost(body)).toMatchObject({ link: LINK, description: "War base", posterName: "ivo922" });
  });

  it("references the uploaded image by name", () => {
    expect(postBody(request, "base.png").embeds[0]?.image?.url).toBe("attachment://base.png");
  });
});

describe("downloadImage", () => {
  const url = "https://cdn.test/x.png";

  it("refuses a declared size over the limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("abcd", { headers: { "Content-Length": "4" } })));
    await expect(downloadImage(url, 3)).rejects.toBeInstanceOf(ImageTooLargeError);
  });

  it("refuses an undeclared size over the limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(4))));
    await expect(downloadImage(url, 3)).rejects.toBeInstanceOf(ImageTooLargeError);
  });

  it("returns the bytes within the limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(3))));
    expect((await downloadImage(url, 3)).byteLength).toBe(3);
  });
});

describe("completeBasePost", () => {
  it("edits the deferred reply into the post with the image uploaded", async () => {
    const { api } = fakeApi();
    await completeBasePost(api, "tok", request, async () => imageBytes);

    const [token, body, file] = api.editOriginal.mock.calls[0] ?? [];
    expect(token).toBe("tok");
    expect(body).toMatchObject({ attachments: [{ id: 0, filename: "base.png" }] });
    expect(file).toEqual({ name: "base.png", data: imageBytes, contentType: "image/png" });
  });

  it("removes the empty reply and explains privately when the download fails", async () => {
    const { api } = fakeApi();
    await completeBasePost(api, "tok", request, async () => {
      throw new Error("network");
    });

    expect(api.editOriginal).not.toHaveBeenCalled();
    expect(api.deleteOriginal).toHaveBeenCalledWith("tok");
    expect(api.followUp).toHaveBeenCalledWith("tok", { content: expect.stringContaining("download"), flags: 64 });
  });

  it("explains an oversized download", async () => {
    const { api } = fakeApi();
    await completeBasePost(api, "tok", request, async () => {
      throw new ImageTooLargeError("big");
    });

    expect(api.editOriginal).not.toHaveBeenCalled();
    expect(api.deleteOriginal).toHaveBeenCalledWith("tok");
    expect(api.followUp).toHaveBeenCalledWith("tok", { content: expect.stringContaining("too large"), flags: 64 });
  });

  it.each([
    ["Discord's error code", new DiscordApiError(413, 40005, "Request entity too large")],
    ["a bare 413", new DiscordApiError(413, undefined, "Payload Too Large")],
  ])("explains a too-large image from %s", async (_name, error) => {
    const { api } = fakeApi();
    api.editOriginal.mockRejectedValueOnce(error);
    await completeBasePost(api, "tok", request, async () => imageBytes);

    expect(api.deleteOriginal).toHaveBeenCalledWith("tok");
    expect(api.followUp).toHaveBeenCalledWith("tok", { content: expect.stringContaining("too large"), flags: 64 });
  });

  it("still explains privately when the empty reply can't be removed", async () => {
    const { api } = fakeApi();
    api.editOriginal.mockRejectedValueOnce(new Error("send failed"));
    api.deleteOriginal.mockRejectedValueOnce(new Error("delete failed"));
    await completeBasePost(api, "tok", request, async () => imageBytes);

    expect(api.followUp).toHaveBeenCalledOnce();
  });
});
