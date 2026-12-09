import type { APIInteraction } from "discord-api-types/v10";
import { downloadImage } from "./basePost.js";
import { ClaimLock } from "./claimLock.js";
import { createDiscordApi } from "./discordApi.js";
import { handleInteraction } from "./interactions.js";
import { dispatchPdfPack } from "./packPost.js";
import { verifyDiscordRequest } from "./verify.js";

export interface Env {
  DISCORD_TOKEN: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_CLIENT_ID: string;
  ALLOWED_GUILD_IDS?: string;
  BASE_CHANNEL_IDS?: string;
  PDF_PARSER_URL?: string;
  PDF_PARSER_SECRET?: string;
  CLAIM_LOCK: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(input: string, init?: RequestInit): Promise<Response> };
  };
}

interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

const REQUIRED_SETTINGS = ["DISCORD_TOKEN", "DISCORD_PUBLIC_KEY", "DISCORD_CLIENT_ID"] as const;

function parseIdList(value?: string): Set<string> {
  return new Set((value ?? "").split(",").map((id) => id.trim()).filter(Boolean));
}

export default {
  async fetch(request: Request, env: Env, ctx: WorkerContext): Promise<Response> {
    if (request.method !== "POST") return new Response("Clash base bot is running.");

    const missing: string[] = REQUIRED_SETTINGS.filter((name) => !env[name]?.trim());
    const guildIds = parseIdList(env.ALLOWED_GUILD_IDS);
    const channelIds = parseIdList(env.BASE_CHANNEL_IDS);
    if (guildIds.size === 0 && channelIds.size === 0) {
      missing.push("ALLOWED_GUILD_IDS or BASE_CHANNEL_IDS");
    }
    if (missing.length > 0) {
      console.error(`Missing required settings: ${missing.join(", ")}`);
      return new Response("Bot is not configured", { status: 500 });
    }

    const body = await request.text();
    const valid = await verifyDiscordRequest(
      body,
      request.headers.get("X-Signature-Ed25519"),
      request.headers.get("X-Signature-Timestamp"),
      env.DISCORD_PUBLIC_KEY,
    );
    if (!valid) return new Response("Invalid request signature", { status: 401 });

    const api = createDiscordApi({ applicationId: env.DISCORD_CLIENT_ID, botToken: env.DISCORD_TOKEN });
    const parserUrl = env.PDF_PARSER_URL?.trim();
    const parserSecret = env.PDF_PARSER_SECRET?.trim();
    const { response, background } = handleInteraction(JSON.parse(body) as APIInteraction, {
      applicationId: env.DISCORD_CLIENT_ID,
      channelIds,
      ...(guildIds.size > 0 ? { guildIds } : {}),
      api,
      download: downloadImage,
      ...(parserUrl && parserSecret
        ? { dispatchPack: (packRequest) => dispatchPdfPack(parserUrl, parserSecret, packRequest) }
        : {}),
      async toggleClaim(claim) {
        const lock = env.CLAIM_LOCK.get(env.CLAIM_LOCK.idFromName(claim.messageId));
        const result = await lock.fetch("https://claim-lock/toggle", { method: "POST", body: JSON.stringify(claim) });
        if (!result.ok) throw new Error(`Claim lock failed with status ${result.status}`);
      },
    });

    if (background) ctx.waitUntil(background());
    return Response.json(response);
  },
};

export { ClaimLock };
