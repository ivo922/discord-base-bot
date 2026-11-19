import {
  ButtonStyle,
  ComponentType,
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIEmbed,
} from "discord-api-types/v10";
import { hallLabel } from "./shareLink.js";

export interface PostData {
  link: string;
  description?: string;
  imageUrl?: string;
  posterId: string;
  posterName: string;
  postedAt: Date;
  claims: string[];
}

export interface PostPayload {
  embeds: APIEmbed[];
  components: APIActionRowComponent<APIButtonComponent>[];
}

export const CLAIM_BUTTON_PREFIX = "base:claim:";

const ACCENT_COLOR = 0xe8a33d;
const CLAIMS_FIELD = "Used by";
const CLAIMS_CONTINUED_FIELD = `${CLAIMS_FIELD} (continued)`;
const NO_CLAIMS = "Nobody yet";
const MAX_FIELD_LENGTH = 1024;
const MAX_FIELDS = 25;
const MAX_EMBED_LENGTH = 6000;
const FOOTER_PATTERN = /^Posted by (.*) • \d+ downloads?$/s;
const MENTION_PATTERN = /<@!?(\d+)>/g;

const DISCORD_ATTACHMENT_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

// An embed that points at its own message's upload by web address makes Discord show the upload
// a second time, so edits must keep referring to it as attachment://<name>.
function attachmentReference(imageUrl: string): string {
  try {
    const url = new URL(imageUrl);
    const name = url.pathname.split("/").pop();
    if (DISCORD_ATTACHMENT_HOSTS.has(url.hostname) && url.pathname.startsWith("/attachments/") && name) {
      return `attachment://${name}`;
    }
  } catch {
    // Not a parseable URL, so keep it as it is.
  }
  return imageUrl;
}

function claimFields(claims: string[]): { name: string; value: string }[] {
  if (claims.length === 0) return [{ name: CLAIMS_FIELD, value: NO_CLAIMS }];

  const values: string[] = [];
  let current = "";
  for (const id of claims) {
    const mention = `<@${id}>`;
    const next = current ? `${current}, ${mention}` : mention;
    if (next.length > MAX_FIELD_LENGTH) {
      values.push(current);
      current = mention;
    } else {
      current = next;
    }
  }
  values.push(current);

  return values.map((value, index) => ({
    name: index === 0 ? CLAIMS_FIELD : CLAIMS_CONTINUED_FIELD,
    value,
  }));
}

function footerText(posterName: string, count: number): string {
  return `Posted by ${posterName} • ${count} ${count === 1 ? "download" : "downloads"}`;
}

export function buildPost(data: PostData): PostPayload {
  const title = hallLabel(data.link);
  const embed: APIEmbed = {
    color: ACCENT_COLOR,
    ...(title ? { title } : {}),
    ...(data.description ? { description: data.description } : {}),
    ...(data.imageUrl ? { image: { url: data.imageUrl } } : {}),
    fields: claimFields(data.claims),
    footer: { text: footerText(data.posterName, data.claims.length) },
    timestamp: data.postedAt.toISOString(),
  };

  const row: APIActionRowComponent<APIButtonComponent> = {
    type: ComponentType.ActionRow,
    components: [
      {
        type: ComponentType.Button,
        style: ButtonStyle.Link,
        label: "Open Link",
        emoji: { name: "🔗" },
        url: data.link,
      },
      {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        label: `I will use this base (${data.claims.length})`,
        emoji: { name: "✅" },
        custom_id: `${CLAIM_BUTTON_PREFIX}${data.posterId}`,
      },
    ],
  };

  return { embeds: [embed], components: [row] };
}

export function parsePost(payload: PostPayload): PostData | null {
  const [embed] = payload.embeds;
  if (!embed) return null;

  const buttons = payload.components
    .filter((row) => row.type === ComponentType.ActionRow)
    .flatMap((row) => row.components);

  let link: string | undefined;
  let posterId: string | undefined;
  for (const button of buttons) {
    if ("url" in button && button.url) link = button.url;
    if ("custom_id" in button && button.custom_id.startsWith(CLAIM_BUTTON_PREFIX)) {
      posterId = button.custom_id.slice(CLAIM_BUTTON_PREFIX.length);
    }
  }

  const posterName = embed.footer?.text.match(FOOTER_PATTERN)?.[1];
  if (!link || !posterId || posterName === undefined || !embed.timestamp) return null;

  const claims = (embed.fields ?? [])
    .filter((field) => field.name.startsWith(CLAIMS_FIELD))
    .flatMap((field) => [...field.value.matchAll(MENTION_PATTERN)].map((match) => match[1] as string));

  return {
    link,
    ...(embed.description ? { description: embed.description } : {}),
    ...(embed.image?.url ? { imageUrl: attachmentReference(embed.image.url) } : {}),
    posterId,
    posterName,
    postedAt: new Date(embed.timestamp),
    claims,
  };
}

export function toggleClaim(claims: string[], userId: string): string[] {
  return claims.includes(userId) ? claims.filter((id) => id !== userId) : [...claims, userId];
}

export function postFits(data: PostData): boolean {
  const fields = claimFields(data.claims);
  const fieldsLength = fields.reduce((total, field) => total + field.name.length + field.value.length, 0);
  const footerLength = footerText(data.posterName, data.claims.length).length;
  const total =
    (hallLabel(data.link)?.length ?? 0) + (data.description?.length ?? 0) + fieldsLength + footerLength;
  return fields.length <= MAX_FIELDS && total <= MAX_EMBED_LENGTH;
}

export function canDeletePost(input: {
  userId: string;
  posterId: string;
  canManageMessages: boolean;
}): boolean {
  return input.canManageMessages || input.userId === input.posterId;
}
