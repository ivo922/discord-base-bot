import { describe, expect, it } from "vitest";
import type { APIMessage } from "discord-api-types/v10";
import { ClaimLock } from "../src/claimLock.js";
import { parsePost } from "../src/post.js";
import { POST, fakeApi, postMessage } from "./fakes.js";

const env = { DISCORD_CLIENT_ID: "900", DISCORD_TOKEN: "secret" };

function click(lock: ClaimLock, userId: string, token = `tok-${userId}`) {
  return lock.fetch(
    new Request("https://claim-lock/toggle", {
      method: "POST",
      body: JSON.stringify({ messageId: "post", userId, token }),
    }),
  );
}

const claims = (message: APIMessage) =>
  parsePost({ embeds: message.embeds, components: message.components ?? [] } as Parameters<typeof parsePost>[0])
    ?.claims;

describe("ClaimLock", () => {
  it("adds a claim by editing the clicked post", async () => {
    const { api, current } = fakeApi();
    const response = await click(new ClaimLock({}, env, api), "7");

    expect(response.status).toBe(200);
    expect(claims(current())).toEqual(["7"]);
    expect(api.editOriginal.mock.calls[0]?.[0]).toBe("tok-7");
  });

  it("keeps both members when they click at the same moment", async () => {
    const { api, current } = fakeApi();
    const lock = new ClaimLock({}, env, api);
    await Promise.all([click(lock, "7"), click(lock, "8"), click(lock, "9")]);
    expect(claims(current())).toEqual(["7", "8", "9"]);
  });

  it("tells the member privately when the list is full", async () => {
    const full = Array.from({ length: 84 }, (_, index) => String(200000000000000000n + BigInt(index)));
    const { api } = fakeApi(postMessage({ ...POST, description: "a".repeat(4000), claims: full }));
    await click(new ClaimLock({}, env, api), "300000000000000000");

    expect(api.editOriginal).not.toHaveBeenCalled();
    expect(api.followUp).toHaveBeenCalledWith("tok-300000000000000000", {
      content: expect.stringContaining("full"),
      flags: 64,
    });
  });

  it("keeps the uploaded image inside the embed", async () => {
    const image = "https://cdn.discordapp.com/attachments/1/2/base.png?ex=1";
    const { api, current } = fakeApi(postMessage({ ...POST, imageUrl: image }));
    await click(new ClaimLock({}, env, api), "7");
    expect(current().embeds[0]?.image?.url).toBe("attachment://base.png");
    expect(api.editOriginal.mock.calls[0]?.[1]).not.toHaveProperty("attachments");
  });

  it("continues with later clicks after one fails", async () => {
    const { api, current } = fakeApi();
    api.getOriginal.mockRejectedValueOnce(new Error("gone"));
    const lock = new ClaimLock({}, env, api);

    const failed = await click(lock, "7").catch((error: unknown) => error);
    await click(lock, "8");
    expect(failed).toBeInstanceOf(Error);
    expect(claims(current())).toEqual(["8"]);
  });

  it("rejects a malformed request", async () => {
    const { api } = fakeApi();
    const response = await new ClaimLock({}, env, api).fetch(
      new Request("https://claim-lock/toggle", { method: "POST", body: "{}" }),
    );
    expect(response.status).toBe(400);
  });
});
