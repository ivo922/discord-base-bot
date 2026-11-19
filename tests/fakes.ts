import { vi } from "vitest";
import type { APIMessage } from "discord-api-types/v10";
import type { DiscordApi } from "../src/discordApi.js";
import { buildPost, type PostData } from "../src/post.js";

export const LINK = "https://link.clashofclans.com/en?action=OpenLayout&id=TH16%3AWB%3AAAAA";
export const APP_ID = "900";

export const POST: PostData = {
  link: LINK,
  posterId: "1",
  posterName: "ivo922",
  postedAt: new Date("2026-11-18T17:40:00.000Z"),
  claims: [],
};

export function postMessage(data: PostData = POST, authorId = APP_ID): APIMessage {
  return { id: "post", author: { id: authorId }, ...buildPost(data) } as unknown as APIMessage;
}

/** A fake API whose @original message lives in memory, with a delay on every call. */
export function fakeApi(original: APIMessage = postMessage()) {
  let current = original;
  const delay = () => new Promise((resolve) => setTimeout(resolve, 1));
  const api = {
    getOriginal: vi.fn(async (_token: string) => {
      await delay();
      return current;
    }),
    editOriginal: vi.fn(async (_token: string, body: object, _file?: unknown) => {
      await delay();
      current = { ...current, ...body } as APIMessage;
    }),
    deleteOriginal: vi.fn(async (_token: string) => undefined),
    followUp: vi.fn(async (_token: string, _body: object) => undefined),
    deleteMessage: vi.fn(async (_channelId: string, _messageId: string) => undefined),
  } satisfies DiscordApi;
  return { api, current: () => current };
}

export function apiError(status: number, code?: number) {
  return Object.assign(new Error(`API error ${status}`), { name: "DiscordApiError", status, code });
}
