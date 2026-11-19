import { beforeAll, describe, expect, it } from "vitest";
import { verifyDiscordRequest } from "../src/verify.js";

const encoder = new TextEncoder();
const toHex = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("hex");

let publicKey: string;
let sign: (message: string) => Promise<string>;

beforeAll(async () => {
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  publicKey = toHex(await crypto.subtle.exportKey("raw", keys.publicKey));
  sign = async (message) => toHex(await crypto.subtle.sign("Ed25519", keys.privateKey, encoder.encode(message)));
});

describe("verifyDiscordRequest", () => {
  it("accepts a correctly signed request", async () => {
    const signature = await sign("1700000000" + '{"type":1}');
    await expect(verifyDiscordRequest('{"type":1}', signature, "1700000000", publicKey)).resolves.toBe(true);
  });

  it("rejects a changed body", async () => {
    const signature = await sign("1700000000" + '{"type":1}');
    await expect(verifyDiscordRequest('{"type":2}', signature, "1700000000", publicKey)).resolves.toBe(false);
  });

  it("rejects a changed timestamp", async () => {
    const signature = await sign("1700000000" + '{"type":1}');
    await expect(verifyDiscordRequest('{"type":1}', signature, "1700000001", publicKey)).resolves.toBe(false);
  });

  it.each([
    ["no signature", null, "1700000000"],
    ["no timestamp", "ab".repeat(64), null],
    ["a signature that is not hex", "zz".repeat(64), "1700000000"],
    ["a signature of the wrong length", "ab", "1700000000"],
  ])("rejects %s", async (_name, signature, timestamp) => {
    await expect(verifyDiscordRequest("", signature, timestamp, publicKey)).resolves.toBe(false);
  });

  it("rejects when the configured key is malformed", async () => {
    const signature = await sign("1700000000" + "{}");
    await expect(verifyDiscordRequest("{}", signature, "1700000000", "not-a-key")).resolves.toBe(false);
  });
});
