import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ComponentType, InteractionType } from "discord-api-types/v10";
import worker, { type Env } from "../src/worker.js";
import { POST, postMessage } from "./fakes.js";

const encoder = new TextEncoder();
const toHex = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("hex");

let publicKey: string;
let sign: (message: string) => Promise<string>;

beforeAll(async () => {
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  publicKey = toHex(await crypto.subtle.exportKey("raw", keys.publicKey));
  sign = async (message) => toHex(await crypto.subtle.sign("Ed25519", keys.privateKey, encoder.encode(message)));
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(overrides: Partial<Env> = {}) {
  const lockFetch = vi.fn(async (_input: string, _init?: RequestInit) => Response.json({ result: "updated" }));
  const env: Env = {
    DISCORD_TOKEN: "secret",
    DISCORD_PUBLIC_KEY: publicKey,
    DISCORD_CLIENT_ID: "900",
    BASE_CHANNEL_IDS: "bases, other",
    CLAIM_LOCK: {
      idFromName: (name: string) => `id:${name}`,
      get: vi.fn((_id: unknown) => ({ fetch: lockFetch })),
    },
    ...overrides,
  };
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: vi.fn((promise: Promise<unknown>) => void pending.push(promise)) };
  return { env, ctx, lockFetch, settle: () => Promise.all(pending) };
}

async function signedRequest(body: string, timestamp = "1700000000") {
  return new Request("https://bot.test/", {
    method: "POST",
    body,
    headers: { "X-Signature-Ed25519": await sign(timestamp + body), "X-Signature-Timestamp": timestamp },
  });
}

describe("worker", () => {
  it("answers a browser visit so the deployment can be checked", async () => {
    const { env, ctx } = setup();
    const response = await worker.fetch(new Request("https://bot.test/"), env, ctx);
    expect(response.status).toBe(200);
  });

  it("rejects an unsigned request", async () => {
    const { env, ctx } = setup();
    const request = new Request("https://bot.test/", { method: "POST", body: '{"type":1}' });
    expect((await worker.fetch(request, env, ctx)).status).toBe(401);
  });

  it("rejects an empty body with a forged signature", async () => {
    const { env, ctx } = setup();
    const request = new Request("https://bot.test/", {
      method: "POST",
      body: "",
      headers: { "X-Signature-Ed25519": "ab".repeat(64), "X-Signature-Timestamp": "1700000000" },
    });
    expect((await worker.fetch(request, env, ctx)).status).toBe(401);
  });

  it("answers a signed ping with a pong", async () => {
    const { env, ctx } = setup();
    const response = await worker.fetch(await signedRequest(JSON.stringify({ type: InteractionType.Ping })), env, ctx);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ type: 1 });
  });

  it("sends a claim click to the post's lock in the background", async () => {
    const { env, ctx, lockFetch, settle } = setup();
    const click = {
      id: "1",
      type: InteractionType.MessageComponent,
      token: "tok",
      guild_id: "guild",
      channel: { id: "bases" },
      member: { user: { id: "7", username: "member" }, permissions: "0" },
      message: postMessage(),
      data: { custom_id: `base:claim:${POST.posterId}`, component_type: ComponentType.Button },
    };

    const response = await worker.fetch(await signedRequest(JSON.stringify(click)), env, ctx);
    await expect(response.json()).resolves.toEqual({ type: 6 });
    await settle();

    expect(env.CLAIM_LOCK.get).toHaveBeenCalledWith("id:post");
    const body = JSON.parse(String(lockFetch.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({ messageId: "post", userId: "7", token: "tok" });
  });

  it("fails clearly when configuration is missing", async () => {
    const { env, ctx } = setup({ DISCORD_PUBLIC_KEY: "" });
    const response = await worker.fetch(await signedRequest('{"type":1}'), env, ctx);
    expect(response.status).toBe(500);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("DISCORD_PUBLIC_KEY"));
  });
});
