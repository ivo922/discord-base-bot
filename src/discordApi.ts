import type { APIMessage } from "discord-api-types/v10";

const API_BASE = "https://discord.com/api/v10";
const USER_AGENT = "DiscordBot (discord-base-bot, 1.0.0)";
const UNKNOWN_WEBHOOK = 10015;
const UNKNOWN_MESSAGE = 10008;
const ORIGINAL_READ_ATTEMPTS = 4;
const MAX_RATE_LIMIT_WAIT_MS = 5_000;

export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
  ) {
    super(message);
    this.name = "DiscordApiError";
  }
}

export interface UploadFile {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  contentType: string;
}

export interface DiscordApi {
  getOriginal(token: string): Promise<APIMessage>;
  editOriginal(token: string, body: object, file?: UploadFile): Promise<void>;
  deleteOriginal(token: string): Promise<void>;
  followUp(token: string, body: object): Promise<void>;
  deleteMessage(channelId: string, messageId: string): Promise<void>;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function toError(response: Response): Promise<DiscordApiError> {
  const text = await response.text();
  try {
    const body = JSON.parse(text) as { code?: number; message?: string };
    return new DiscordApiError(response.status, body.code, body.message ?? response.statusText);
  } catch {
    return new DiscordApiError(response.status, undefined, response.statusText || text.slice(0, 200));
  }
}

export function createDiscordApi(options: {
  applicationId: string;
  botToken: string;
  fetch?: typeof fetch;
  retryDelayMs?: number;
}): DiscordApi {
  const fetchImpl = options.fetch ?? fetch;
  const retryDelayMs = options.retryDelayMs ?? 250;

  async function request(
    path: string,
    init: { method: string; body?: object; file?: UploadFile; auth?: boolean },
    rateLimitRetry = true,
  ): Promise<unknown> {
    const headers = new Headers({ "User-Agent": USER_AGENT });
    if (init.auth) headers.set("Authorization", `Bot ${options.botToken}`);

    let body: BodyInit | undefined;
    if (init.file) {
      const form = new FormData();
      form.set("payload_json", JSON.stringify(init.body ?? {}));
      form.set("files[0]", new Blob([init.file.data], { type: init.file.contentType }), init.file.name);
      body = form;
    } else if (init.body) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(init.body);
    }

    const response = await fetchImpl(`${API_BASE}${path}`, { method: init.method, headers, body });

    if (response.status === 429 && rateLimitRetry) {
      const limit = (await response.json().catch(() => ({}))) as { retry_after?: number };
      await wait(Math.min((limit.retry_after ?? 1) * 1000, MAX_RATE_LIMIT_WAIT_MS));
      return request(path, init, false);
    }
    if (!response.ok) throw await toError(response);
    return response.status === 204 ? undefined : response.json();
  }

  const original = (token: string) => `/webhooks/${options.applicationId}/${token}/messages/@original`;

  return {
    async getOriginal(token) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return (await request(original(token), { method: "GET" })) as APIMessage;
        } catch (error) {
          const notYetRecorded =
            error instanceof DiscordApiError && (error.code === UNKNOWN_WEBHOOK || error.code === UNKNOWN_MESSAGE);
          if (!notYetRecorded || attempt >= ORIGINAL_READ_ATTEMPTS) throw error;
          await wait(retryDelayMs * attempt);
        }
      }
    },

    async editOriginal(token, body, file) {
      await request(original(token), { method: "PATCH", body, ...(file ? { file } : {}) });
    },

    async deleteOriginal(token) {
      await request(original(token), { method: "DELETE" });
    },

    async followUp(token, body) {
      await request(`/webhooks/${options.applicationId}/${token}`, { method: "POST", body });
    },

    async deleteMessage(channelId, messageId) {
      await request(`/channels/${channelId}/messages/${messageId}`, { method: "DELETE", auth: true });
    },
  };
}
