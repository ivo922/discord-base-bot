import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageFlags } from "discord-api-types/v10";
import { completePackPost, dispatchPdfPack, type PackPostRequest } from "../src/packPost.js";
import { APP_ID, fakeApi } from "./fakes.js";

const REQUEST: PackPostRequest = {
  pdfUrl: "https://cdn.discordapp.com/attachments/1/2/pack.pdf",
  applicationId: APP_ID,
  interactionToken: "tok",
  posterId: "1",
  posterName: "ivo922",
  postedAt: "2026-11-18T17:40:00.000Z",
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("dispatchPdfPack", () => {
  it("posts the request with bearer auth to /parse", async () => {
    const fetchMock = vi.fn(async () => Response.json({ posted: 3 }));
    await dispatchPdfPack("https://parser.run.app/", "super-secret", REQUEST, fetchMock as unknown as typeof fetch);

    expect(fetchMock).toHaveBeenCalledWith(
      "https://parser.run.app/parse",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer super-secret",
        },
        body: JSON.stringify(REQUEST),
      }),
    );
  });

  it("throws when the parser returns a non-OK status", async () => {
    const fetchMock = vi.fn(async () => new Response("Unauthorized", { status: 401 }));
    await expect(
      dispatchPdfPack("https://parser.run.app", "bad", REQUEST, fetchMock as unknown as typeof fetch),
    ).rejects.toThrow("401");
  });
});

describe("completePackPost", () => {
  it("resolves silently when dispatch succeeds", async () => {
    const { api } = fakeApi();
    const dispatch = vi.fn(async () => undefined);
    await completePackPost(api, "tok", REQUEST, dispatch);

    expect(dispatch).toHaveBeenCalledWith(REQUEST);
    expect(api.deleteOriginal).not.toHaveBeenCalled();
    expect(api.followUp).not.toHaveBeenCalled();
  });

  it("deletes @original and sends an ephemeral error when dispatch fails", async () => {
    const { api } = fakeApi();
    const dispatch = vi.fn(async () => {
      throw new Error("parser down");
    });
    await completePackPost(api, "tok", REQUEST, dispatch);

    expect(api.deleteOriginal).toHaveBeenCalledWith("tok");
    expect(api.followUp).toHaveBeenCalledWith("tok", {
      content: expect.stringContaining("couldn't process"),
      flags: MessageFlags.Ephemeral,
    });
  });
});
