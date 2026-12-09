import {
  ApplicationCommandType,
  ChannelType,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
  type APIApplicationCommandInteractionDataBasicOption,
  type APIChatInputApplicationCommandInteraction,
  type APIInteraction,
  type APIMessageApplicationCommandInteraction,
  type APIMessageComponentInteraction,
} from "discord-api-types/v10";
import { completeBasePost, postBody, type BasePostRequest } from "./basePost.js";
import { classifyCommand, classifyPackCommand, type IncomingAttachment } from "./classify.js";
import { BASE_COMMAND, DELETE_COMMAND, PACK_COMMAND } from "./commands.js";
import type { DiscordApi } from "./discordApi.js";
import { completePackPost, type PackPostRequest } from "./packPost.js";
import { CLAIM_BUTTON_PREFIX, canDeletePost, parsePost, type PostPayload } from "./post.js";

const DISCORD_EPOCH = 1420070400000n;
const THREAD_CHANNEL_TYPES = new Set<ChannelType>([
  ChannelType.AnnouncementThread,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
]);

function isAllowedChannel(
  channel: APIChatInputApplicationCommandInteraction["channel"] | undefined,
  channelIds: Set<string>,
): boolean {
  if (!channel?.id) return false;
  if (channelIds.has(channel.id)) return true;
  const parentId = "parent_id" in channel ? channel.parent_id : null;
  return Boolean(parentId && THREAD_CHANNEL_TYPES.has(channel.type) && channelIds.has(parentId));
}

function rejectDisallowedLocation(
  interaction: APIChatInputApplicationCommandInteraction,
  deps: InteractionDeps,
): InteractionResult | null {
  if (!interaction.guild_id || !interaction.member || !interaction.channel?.id) {
    return privateReply("This command only works in a server channel.");
  }
  if (deps.guildIds && deps.guildIds.size > 0 && !deps.guildIds.has(interaction.guild_id)) {
    return privateReply("This command isn't enabled in this server.");
  }
  if (deps.channelIds.size > 0 && !isAllowedChannel(interaction.channel, deps.channelIds)) {
    return privateReply("Bases can't be posted in this channel.");
  }
  return null;
}

export interface InteractionDeps {
  applicationId: string;
  channelIds: Set<string>;
  guildIds?: Set<string>;
  api: DiscordApi;
  download(url: string): Promise<Uint8Array<ArrayBuffer>>;
  toggleClaim(input: { messageId: string; userId: string; token: string }): Promise<void>;
  dispatchPack?: (request: PackPostRequest) => Promise<void>;
}

export interface InteractionResult {
  response: object;
  background?: () => Promise<void>;
}

export function snowflakeTime(id: string): Date {
  return new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH));
}

function privateReply(content: string): InteractionResult {
  return {
    response: {
      type: InteractionResponseType.ChannelMessageWithSource,
      data: { content, flags: MessageFlags.Ephemeral },
    },
  };
}

/** Runs background work, reporting any unexpected failure privately to the member. */
function guarded(deps: InteractionDeps, token: string, task: () => Promise<void>): () => Promise<void> {
  return async () => {
    try {
      await task();
    } catch (error) {
      console.error("Interaction failed", error);
      await deps.api
        .followUp(token, { content: "Something went wrong. Please try again.", flags: MessageFlags.Ephemeral })
        .catch((reportError: unknown) => console.error("Could not report the failure", reportError));
    }
  };
}

function handleBaseCommand(
  interaction: APIChatInputApplicationCommandInteraction,
  deps: InteractionDeps,
): InteractionResult {
  const rejected = rejectDisallowedLocation(interaction, deps);
  if (rejected) return rejected;
  const member = interaction.member!;

  const options = (interaction.data.options ?? []) as APIApplicationCommandInteractionDataBasicOption[];
  const option = (name: string) => options.find((candidate) => candidate.name === name)?.value;
  const description = option("description");
  const imageId = option("image");
  const attachment = typeof imageId === "string" ? interaction.data.resolved?.attachments?.[imageId] : undefined;
  const image: IncomingAttachment | undefined = attachment
    ? { name: attachment.filename, contentType: attachment.content_type ?? null, url: attachment.url, size: attachment.size }
    : undefined;

  const classification = classifyCommand({
    link: String(option("link") ?? ""),
    ...(typeof description === "string" ? { description } : {}),
    ...(image ? { image } : {}),
  });
  if (classification.kind === "reject") return privateReply(classification.reason);

  const { kind: _kind, ...content } = classification;
  const request: BasePostRequest = {
    ...content,
    posterId: member.user.id,
    posterName: member.nick ?? member.user.global_name ?? member.user.username,
    postedAt: snowflakeTime(interaction.id),
  };

  const withImage = request.image;
  if (!withImage) {
    return { response: { type: InteractionResponseType.ChannelMessageWithSource, data: postBody(request) } };
  }
  return {
    response: { type: InteractionResponseType.DeferredChannelMessageWithSource },
    background: guarded(deps, interaction.token, () =>
      completeBasePost(deps.api, interaction.token, { ...request, image: withImage }, deps.download),
    ),
  };
}

function handlePackCommand(
  interaction: APIChatInputApplicationCommandInteraction,
  deps: InteractionDeps,
): InteractionResult {
  const rejected = rejectDisallowedLocation(interaction, deps);
  if (rejected) return rejected;
  const member = interaction.member!;
  if (!deps.dispatchPack) return privateReply("PDF pack parsing isn't configured yet.");

  const options = (interaction.data.options ?? []) as APIApplicationCommandInteractionDataBasicOption[];
  const fileId = options.find((candidate) => candidate.name === "file")?.value;
  const attachment = typeof fileId === "string" ? interaction.data.resolved?.attachments?.[fileId] : undefined;
  const file: IncomingAttachment | undefined = attachment
    ? { name: attachment.filename, contentType: attachment.content_type ?? null, url: attachment.url, size: attachment.size }
    : undefined;

  const classification = classifyPackCommand(file);
  if (classification.kind === "reject") return privateReply(classification.reason);

  const request: PackPostRequest = {
    pdfUrl: classification.pdf.url,
    applicationId: deps.applicationId,
    interactionToken: interaction.token,
    posterId: member.user.id,
    posterName: member.nick ?? member.user.global_name ?? member.user.username,
    postedAt: snowflakeTime(interaction.id).toISOString(),
  };

  const dispatch = deps.dispatchPack;
  return {
    response: { type: InteractionResponseType.DeferredChannelMessageWithSource },
    background: guarded(deps, interaction.token, () => completePackPost(deps.api, interaction.token, request, dispatch)),
  };
}

function handleDeleteCommand(
  interaction: APIMessageApplicationCommandInteraction,
  deps: InteractionDeps,
): InteractionResult {
  const reply = (content: string) => deps.api.editOriginal(interaction.token, { content });

  return {
    response: {
      type: InteractionResponseType.DeferredChannelMessageWithSource,
      data: { flags: MessageFlags.Ephemeral },
    },
    background: guarded(deps, interaction.token, async () => {
      const target = interaction.data.resolved.messages[interaction.data.target_id];
      const member = interaction.member;
      const post =
        target && target.author.id === deps.applicationId
          ? parsePost({ embeds: target.embeds, components: target.components ?? [] } as PostPayload)
          : null;
      if (!target || !post || !member) {
        await reply("That message isn't a base post.");
        return;
      }

      const allowed = canDeletePost({
        userId: member.user.id,
        posterId: post.posterId,
        canManageMessages: (BigInt(member.permissions) & PermissionFlagsBits.ManageMessages) !== 0n,
      });
      if (!allowed) {
        await reply("Only the poster or a moderator can delete this base.");
        return;
      }

      await deps.api.deleteMessage(target.channel_id ?? interaction.channel?.id ?? "", target.id);
      await reply("Base post deleted.");
    }),
  };
}

function handleButton(interaction: APIMessageComponentInteraction, deps: InteractionDeps): InteractionResult {
  const response = { type: InteractionResponseType.DeferredMessageUpdate };
  const userId = interaction.member?.user.id ?? interaction.user?.id;
  if (!interaction.data.custom_id.startsWith(CLAIM_BUTTON_PREFIX) || !userId) return { response };

  return {
    response,
    background: guarded(deps, interaction.token, () =>
      deps.toggleClaim({ messageId: interaction.message.id, userId, token: interaction.token }),
    ),
  };
}

export function handleInteraction(interaction: APIInteraction, deps: InteractionDeps): InteractionResult {
  switch (interaction.type) {
    case InteractionType.Ping:
      return { response: { type: InteractionResponseType.Pong } };

    case InteractionType.ApplicationCommand:
      if (interaction.data.name === BASE_COMMAND && interaction.data.type === ApplicationCommandType.ChatInput) {
        return handleBaseCommand(interaction as APIChatInputApplicationCommandInteraction, deps);
      }
      if (interaction.data.name === PACK_COMMAND && interaction.data.type === ApplicationCommandType.ChatInput) {
        return handlePackCommand(interaction as APIChatInputApplicationCommandInteraction, deps);
      }
      if (interaction.data.name === DELETE_COMMAND && interaction.data.type === ApplicationCommandType.Message) {
        return handleDeleteCommand(interaction as APIMessageApplicationCommandInteraction, deps);
      }
      return privateReply("Unknown command.");

    case InteractionType.MessageComponent:
      return handleButton(interaction, deps);

    default:
      return privateReply("Unsupported interaction.");
  }
}

