import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ChannelType,
  ComponentType,
  InteractionResponseType,
  InteractionType,
  type APIInteraction,
} from "discord-api-types/v10";
import { MAX_IMAGE_BYTES, MAX_PDF_BYTES } from "../src/classify.js";
import { handleInteraction, snowflakeTime, type InteractionDeps } from "../src/interactions.js";
import { parsePost, type PostPayload } from "../src/post.js";
import { APP_ID, LINK, POST, fakeApi, postMessage } from "./fakes.js";

const EPHEMERAL = 64;
const MANAGE_MESSAGES = String(1n << 13n);
// Created 2026-11-18T17:40:00.000Z.
const INTERACTION_ID = String((BigInt(Date.parse("2026-11-18T17:40:00.000Z")) - 1420070400000n) << 22n);

function deps(overrides: Partial<Omit<InteractionDeps, "api">> = {}) {
  const { api } = fakeApi();
  const result = {
    applicationId: APP_ID,
    channelIds: new Set(["bases"]),
    api,
    download: vi.fn(async (_url: string) => new Uint8Array([1, 2, 3])),
    toggleClaim: vi.fn(async (_input: { messageId: string; userId: string; token: string }) => undefined),
    ...overrides,
  };
  return result;
}

const member = (overrides: Record<string, unknown> = {}) => ({
  user: { id: "1", username: "ivo922_user", global_name: "Ivo" },
  nick: "ivo922",
  permissions: "0",
  ...overrides,
});

function baseCommand(
  options: { link?: string; description?: string; image?: boolean; imageSize?: number } = { link: LINK },
  extra: Record<string, unknown> = {},
) {
  const commandOptions = [
    ...(options.link ? [{ name: "link", type: ApplicationCommandOptionType.String, value: options.link }] : []),
    ...(options.description
      ? [{ name: "description", type: ApplicationCommandOptionType.String, value: options.description }]
      : []),
    ...(options.image ? [{ name: "image", type: ApplicationCommandOptionType.Attachment, value: "a1" }] : []),
  ];
  return {
    id: INTERACTION_ID,
    type: InteractionType.ApplicationCommand,
    token: "tok",
    guild_id: "guild",
    channel: { id: "bases" },
    member: member(),
    data: {
      name: "base",
      type: ApplicationCommandType.ChatInput,
      options: commandOptions,
      resolved: {
        attachments: {
          a1: {
            id: "a1",
            filename: "war.png",
            content_type: "image/png",
            url: "https://cdn.test/war.png",
            ...(options.imageSize !== undefined ? { size: options.imageSize } : {}),
          },
        },
      },
    },
    ...extra,
  } as unknown as APIInteraction;
}

function packCommand(
  file: { filename?: string; contentType?: string | null; size?: number } = {},
  extra: Record<string, unknown> = {},
) {
  return {
    id: INTERACTION_ID,
    type: InteractionType.ApplicationCommand,
    token: "tok",
    guild_id: "guild",
    channel: { id: "bases" },
    member: member(),
    data: {
      name: "pack",
      type: ApplicationCommandType.ChatInput,
      options: [{ name: "file", type: ApplicationCommandOptionType.Attachment, value: "p1" }],
      resolved: {
        attachments: {
          p1: {
            id: "p1",
            filename: file.filename ?? "pack.pdf",
            content_type: file.contentType === undefined ? "application/pdf" : file.contentType,
            url: "https://cdn.discordapp.com/attachments/1/2/pack.pdf",
            ...(file.size !== undefined ? { size: file.size } : {}),
          },
        },
      },
    },
    ...extra,
  } as unknown as APIInteraction;
}

function deleteCommand(userId: string, permissions = "0", target = postMessage()) {
  return {
    id: INTERACTION_ID,
    type: InteractionType.ApplicationCommand,
    token: "tok",
    guild_id: "guild",
    channel: { id: "bases" },
    member: member({ user: { id: userId, username: "someone" }, permissions }),
    data: {
      name: "Delete base post",
      type: ApplicationCommandType.Message,
      target_id: target.id,
      resolved: { messages: { [target.id]: target } },
    },
  } as unknown as APIInteraction;
}

function claimClick(customId = `base:claim:${POST.posterId}`) {
  return {
    id: INTERACTION_ID,
    type: InteractionType.MessageComponent,
    token: "tok",
    guild_id: "guild",
    channel: { id: "bases" },
    member: member({ user: { id: "7", username: "member" } }),
    message: postMessage(),
    data: { custom_id: customId, component_type: ComponentType.Button },
  } as unknown as APIInteraction;
}

const responseData = (response: object) => (response as { data: PostPayload & { content?: string; flags?: number } }).data;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("snowflakeTime", () => {
  it("reads the creation time from an ID", () => {
    expect(snowflakeTime(INTERACTION_ID).toISOString()).toBe("2026-11-18T17:40:00.000Z");
  });
});

describe("ping", () => {
  it("answers with a pong", () => {
    expect(handleInteraction({ type: InteractionType.Ping } as APIInteraction, deps()).response).toEqual({
      type: InteractionResponseType.Pong,
    });
  });
});

describe("/base", () => {
  it("replies with the public post when there is no image", () => {
    const { response, background } = handleInteraction(baseCommand({ link: LINK, description: "War base" }), deps());
    expect(response).toMatchObject({ type: InteractionResponseType.ChannelMessageWithSource });
    expect(responseData(response).flags).toBeUndefined();
    expect(parsePost(responseData(response))).toEqual({ ...POST, description: "War base" });
    expect(background).toBeUndefined();
  });

  it("never notifies anyone mentioned in the post", () => {
    const { response } = handleInteraction(baseCommand(), deps());
    expect(responseData(response)).toMatchObject({ allowed_mentions: { parse: [] } });
  });

  it.each([
    ["server nickname", {}, "ivo922"],
    ["global name", { nick: null }, "Ivo"],
    ["username", { nick: null, user: { id: "1", username: "ivo922_user", global_name: null } }, "ivo922_user"],
  ])("names the poster by %s", (_name, memberOverrides, expected) => {
    const { response } = handleInteraction(baseCommand({ link: LINK }, { member: member(memberOverrides) }), deps());
    expect(parsePost(responseData(response))?.posterName).toBe(expected);
  });

  it("refuses an oversized image privately without deferring", () => {
    const d = deps();
    const { response, background } = handleInteraction(
      baseCommand({ link: LINK, image: true, imageSize: MAX_IMAGE_BYTES + 1 }),
      d,
    );
    expect(response).toMatchObject({ data: { flags: EPHEMERAL, content: expect.stringContaining("too large") } });
    expect(background).toBeUndefined();
    expect(d.download).not.toHaveBeenCalled();
  });

  it("defers and uploads the image in the background", async () => {
    const d = deps();
    const { response, background } = handleInteraction(baseCommand({ link: LINK, image: true }), d);
    expect(response).toEqual({ type: InteractionResponseType.DeferredChannelMessageWithSource });

    await background?.();
    expect(d.download).toHaveBeenCalledWith("https://cdn.test/war.png");
    expect(d.api.editOriginal.mock.calls[0]?.[2]).toMatchObject({ name: "base.png" });
  });

  it("refuses a channel that is not configured", () => {
    const { response } = handleInteraction(baseCommand({ link: LINK }, { channel: { id: "general" } }), deps());
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("channel") });
  });

  it.each([ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread])(
    "allows threads (type %s) inside a configured channel",
    (type) => {
      const { response } = handleInteraction(
        baseCommand({ link: LINK }, { channel: { id: "thread-1", type, parent_id: "bases" } }),
        deps(),
      );
      expect(response).toMatchObject({ type: InteractionResponseType.ChannelMessageWithSource });
      expect(responseData(response).flags).toBeUndefined();
    },
  );

  it("refuses a thread inside an unconfigured channel", () => {
    const { response } = handleInteraction(
      baseCommand({ link: LINK }, { channel: { id: "thread-1", type: ChannelType.PublicThread, parent_id: "general" } }),
      deps(),
    );
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("channel") });
  });

  it("refuses a non-thread channel whose parent_id matches a configured ID", () => {
    const { response } = handleInteraction(
      baseCommand({ link: LINK }, { channel: { id: "other", type: ChannelType.GuildText, parent_id: "bases" } }),
      deps(),
    );
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("channel") });
  });

  it("allows any channel in an allowed guild when channelIds is empty", () => {
    const { response } = handleInteraction(
      baseCommand({ link: LINK }, { guild_id: "guild", channel: { id: "any-channel" } }),
      deps({ channelIds: new Set(), guildIds: new Set(["guild"]) }),
    );
    expect(response).toMatchObject({ type: InteractionResponseType.ChannelMessageWithSource });
    expect(responseData(response).flags).toBeUndefined();
  });

  it("refuses commands in a guild outside guildIds", () => {
    const { response } = handleInteraction(
      baseCommand({ link: LINK }, { guild_id: "other-guild", channel: { id: "any-channel" } }),
      deps({ channelIds: new Set(), guildIds: new Set(["guild"]) }),
    );
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("server") });
  });

  it("shows validation errors privately", () => {
    const { response } = handleInteraction(baseCommand({ link: "https://example.com" }), deps());
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("valid") });
  });

  it("refuses use outside a server", () => {
    const { response } = handleInteraction(
      baseCommand({ link: LINK }, { guild_id: undefined, member: undefined, user: { id: "1" } }),
      deps(),
    );
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL });
  });
});

describe("claim button", () => {
  it("acknowledges without changes and toggles in the background", async () => {
    const d = deps();
    const { response, background } = handleInteraction(claimClick(), d);
    expect(response).toEqual({ type: InteractionResponseType.DeferredMessageUpdate });

    await background?.();
    expect(d.toggleClaim).toHaveBeenCalledWith({ messageId: "post", userId: "7", token: "tok" });
  });

  it("reports a failed toggle privately", async () => {
    const d = deps({
      toggleClaim: vi.fn(async () => {
        throw new Error("lock failed");
      }),
    });
    await handleInteraction(claimClick(), d).background?.();
    expect(d.api.followUp).toHaveBeenCalledWith("tok", {
      content: expect.stringContaining("went wrong"),
      flags: EPHEMERAL,
    });
  });

  it("ignores other buttons", () => {
    const d = deps();
    const { response, background } = handleInteraction(claimClick("other"), d);
    expect(response).toEqual({ type: InteractionResponseType.DeferredMessageUpdate });
    expect(background).toBeUndefined();
  });
});

describe("Delete base post", () => {
  async function run(interaction: APIInteraction, d = deps()) {
    const { response, background } = handleInteraction(interaction, d);
    expect(response).toEqual({
      type: InteractionResponseType.DeferredChannelMessageWithSource,
      data: { flags: EPHEMERAL },
    });
    await background?.();
    return d;
  }

  it("lets the poster delete their post", async () => {
    const d = await run(deleteCommand(POST.posterId));
    expect(d.api.deleteMessage).toHaveBeenCalledWith("bases", "post");
    expect(d.api.editOriginal).toHaveBeenCalledWith("tok", { content: "Base post deleted." });
  });

  it("lets a moderator delete a post", async () => {
    const d = await run(deleteCommand("7", MANAGE_MESSAGES));
    expect(d.api.deleteMessage).toHaveBeenCalledOnce();
  });

  it("refuses other members", async () => {
    const d = await run(deleteCommand("7"));
    expect(d.api.deleteMessage).not.toHaveBeenCalled();
    expect(d.api.editOriginal).toHaveBeenCalledWith("tok", { content: expect.stringContaining("Only the poster") });
  });

  it("refuses a message from another author", async () => {
    const d = await run(deleteCommand(POST.posterId, MANAGE_MESSAGES, postMessage(POST, "someone")));
    expect(d.api.deleteMessage).not.toHaveBeenCalled();
    expect(d.api.editOriginal).toHaveBeenCalledWith("tok", { content: expect.stringContaining("isn't a base post") });
  });
});

describe("/pack", () => {
  it("defers and dispatches the PDF to the parser service", async () => {
    const dispatchPack = vi.fn(async () => undefined);
    const d = deps({ dispatchPack });
    const { response, background } = handleInteraction(packCommand(), d);

    expect(response).toEqual({ type: InteractionResponseType.DeferredChannelMessageWithSource });
    await background?.();

    expect(dispatchPack).toHaveBeenCalledWith({
      pdfUrl: "https://cdn.discordapp.com/attachments/1/2/pack.pdf",
      applicationId: APP_ID,
      interactionToken: "tok",
      posterId: "1",
      posterName: "ivo922",
      postedAt: "2026-11-18T17:40:00.000Z",
    });
  });

  it("refuses when the parser is not configured", () => {
    const { response, background } = handleInteraction(packCommand(), deps());
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("configured") });
    expect(background).toBeUndefined();
  });

  it("refuses non-PDF attachments without deferring", () => {
    const dispatchPack = vi.fn(async () => undefined);
    const { response, background } = handleInteraction(
      packCommand({ filename: "war.png", contentType: "image/png" }),
      deps({ dispatchPack }),
    );
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("PDF") });
    expect(background).toBeUndefined();
    expect(dispatchPack).not.toHaveBeenCalled();
  });

  it("refuses oversized PDFs without deferring", () => {
    const dispatchPack = vi.fn(async () => undefined);
    const { response, background } = handleInteraction(
      packCommand({ size: MAX_PDF_BYTES + 1 }),
      deps({ dispatchPack }),
    );
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("too large") });
    expect(background).toBeUndefined();
  });

  it("refuses channels not in BASE_CHANNEL_IDS", () => {
    const dispatchPack = vi.fn(async () => undefined);
    const { response } = handleInteraction(packCommand({}, { channel: { id: "general" } }), deps({ dispatchPack }));
    expect(responseData(response)).toMatchObject({ flags: EPHEMERAL, content: expect.stringContaining("channel") });
  });

  it("allows /pack in a thread of a configured channel", () => {
    const dispatchPack = vi.fn(async () => undefined);
    const { response } = handleInteraction(
      packCommand({}, { channel: { id: "thread-1", type: ChannelType.PublicThread, parent_id: "bases" } }),
      deps({ dispatchPack }),
    );
    expect(response).toEqual({ type: InteractionResponseType.DeferredChannelMessageWithSource });
  });
});
