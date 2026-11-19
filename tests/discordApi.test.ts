import { describe, expect, it } from "vitest";
import { createDiscordApi, DiscordApiError } from "../src/discordApi.js";

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: BodyInit | null | undefined;
}

function fakeFetch(responses: Response[]) {
  const calls: Call[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body,
    });
    const response = responses.shift();
    if (!response) throw new Error("No response queued");
    return response;
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const empty = () => new Response(null, { status: 204 });

function api(responses: Response[]) {
  const fake = fakeFetch(responses);
  return {
    ...fake,
    api: createDiscordApi({ applicationId: "app", botToken: "secret", fetch: fake.fetch, retryDelayMs: 0 }),
  };
}

const ORIGINAL = "https://discord.com/api/v10/webhooks/app/tok/messages/@original";

describe("createDiscordApi", () => {
  it("reads the original response without the bot token", async () => {
    const { api: client, calls } = api([json({ id: "m1" })]);
    await expect(client.getOriginal("tok")).resolves.toEqual({ id: "m1" });
    expect(calls[0]).toMatchObject({ url: ORIGINAL, method: "GET" });
    expect(calls[0]?.headers.get("Authorization")).toBeNull();
  });

  it("retries reading the original while Discord has not recorded the reply", async () => {
    const { api: client, calls } = api([
      json({ code: 10015, message: "Unknown Webhook" }, 404),
      json({ id: "m1" }),
    ]);
    await expect(client.getOriginal("tok")).resolves.toEqual({ id: "m1" });
    expect(calls).toHaveLength(2);
  });

  it("gives up reading the original after four attempts", async () => {
    const notFound = () => json({ code: 10015, message: "Unknown Webhook" }, 404);
    const { api: client, calls } = api([notFound(), notFound(), notFound(), notFound()]);
    await expect(client.getOriginal("tok")).rejects.toBeInstanceOf(DiscordApiError);
    expect(calls).toHaveLength(4);
  });

  it("edits the original response with JSON", async () => {
    const { api: client, calls } = api([json({ id: "m1" })]);
    await client.editOriginal("tok", { content: "hi" });
    expect(calls[0]).toMatchObject({ url: ORIGINAL, method: "PATCH", body: '{"content":"hi"}' });
    expect(calls[0]?.headers.get("Content-Type")).toBe("application/json");
  });

  it("uploads a file as multipart form data", async () => {
    const { api: client, calls } = api([json({ id: "m1" })]);
    await client.editOriginal(
      "tok",
      { attachments: [{ id: 0, filename: "base.png" }] },
      { name: "base.png", data: new Uint8Array([1, 2, 3]), contentType: "image/png" },
    );

    const form = calls[0]?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("payload_json")).toBe('{"attachments":[{"id":0,"filename":"base.png"}]}');
    const file = form.get("files[0]") as File;
    expect(file.name).toBe("base.png");
    expect(file.type).toBe("image/png");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("deletes the original response", async () => {
    const { api: client, calls } = api([empty()]);
    await client.deleteOriginal("tok");
    expect(calls[0]).toMatchObject({ url: ORIGINAL, method: "DELETE" });
  });

  it("sends a follow-up message", async () => {
    const { api: client, calls } = api([json({ id: "m2" })]);
    await client.followUp("tok", { content: "hi", flags: 64 });
    expect(calls[0]).toMatchObject({
      url: "https://discord.com/api/v10/webhooks/app/tok",
      method: "POST",
      body: '{"content":"hi","flags":64}',
    });
  });

  it("deletes a channel message with the bot token", async () => {
    const { api: client, calls } = api([empty()]);
    await client.deleteMessage("c1", "m1");
    expect(calls[0]).toMatchObject({ url: "https://discord.com/api/v10/channels/c1/messages/m1", method: "DELETE" });
    expect(calls[0]?.headers.get("Authorization")).toBe("Bot secret");
  });

  it("identifies itself as a bot", async () => {
    const { api: client, calls } = api([empty()]);
    await client.deleteOriginal("tok");
    expect(calls[0]?.headers.get("User-Agent")).toMatch(/^DiscordBot \(/);
  });

  it("waits and retries once when rate limited", async () => {
    const { api: client, calls } = api([json({ retry_after: 0, message: "Rate limited" }, 429), empty()]);
    await client.deleteOriginal("tok");
    expect(calls).toHaveLength(2);
  });

  it("reports Discord's error code and status", async () => {
    const { api: client } = api([json({ code: 40005, message: "Request entity too large" }, 413)]);
    const error = await client.editOriginal("tok", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DiscordApiError);
    expect(error).toMatchObject({ status: 413, code: 40005 });
  });

  it("reports a status when the error body is not JSON", async () => {
    const { api: client } = api([new Response("<html>Too large</html>", { status: 413 })]);
    await expect(client.editOriginal("tok", {})).rejects.toMatchObject({ status: 413, code: undefined });
  });
});
