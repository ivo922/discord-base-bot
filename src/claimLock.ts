import { MessageFlags } from "discord-api-types/v10";
import { KeyedQueue, toggleClaimOnPost } from "./claims.js";
import { createDiscordApi, type DiscordApi } from "./discordApi.js";
import type { PostPayload } from "./post.js";

export interface ClaimLockEnv {
  DISCORD_CLIENT_ID: string;
  DISCORD_TOKEN: string;
}

export interface ClaimRequest {
  messageId: string;
  userId: string;
  token: string;
}

function isClaimRequest(value: unknown): value is ClaimRequest {
  if (typeof value !== "object" || value === null) return false;
  const { messageId, userId, token } = value as Record<string, unknown>;
  return typeof messageId === "string" && typeof userId === "string" && typeof token === "string";
}

/**
 * A Durable Object, one per post, that applies claim clicks one at a time so simultaneous clicks
 * can't overwrite each other. The claims themselves stay in the post.
 */
export class ClaimLock {
  private readonly queue = new KeyedQueue();
  private readonly api: DiscordApi;

  constructor(_state: unknown, env: ClaimLockEnv, api?: DiscordApi) {
    this.api = api ?? createDiscordApi({ applicationId: env.DISCORD_CLIENT_ID, botToken: env.DISCORD_TOKEN });
  }

  async fetch(request: Request): Promise<Response> {
    const claim: unknown = await request.json().catch(() => null);
    if (!isClaimRequest(claim)) return new Response("Invalid claim request", { status: 400 });

    const result = await toggleClaimOnPost(
      {
        id: claim.messageId,
        read: async () => {
          const message = await this.api.getOriginal(claim.token);
          return { embeds: message.embeds, components: message.components ?? [] } as PostPayload;
        },
        edit: (payload) => this.api.editOriginal(claim.token, payload),
      },
      claim.userId,
      this.queue,
    );

    if (result === "full") {
      await this.api.followUp(claim.token, {
        content: "This base's list is full, so I couldn't add you.",
        flags: MessageFlags.Ephemeral,
      });
    }
    return Response.json({ result });
  }
}
