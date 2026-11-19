> **Superseded (2026-11-19):** This describes the original gateway bot built on discord.js, which
> scanned normal messages. The bot is now command-only on Cloudflare Workers. See
> `docs/superpowers/specs/2026-11-19-workers-command-only-design.md`. Kept for history.

# Clash of Clans Base Bot: Design

## Intent

Clan members share Clash of Clans base layouts in Discord. Posting one should take a single
normal message, without filling in a bot command line by line. The bot turns that message into a
tidy post with an install button and a visible list of who is using the base, so members can see
what is taken and avoid using the same layout.

## Goals

- Turn a normal message containing a base share link into a formatted bot post.
- Offer `/base` as an alternative way to create the same post.
- Show who has claimed each base, kept up to date by editing the post in place.
- Let the poster or a moderator remove a post.
- Never lose what someone posted because of a failure.

## Non-goals

- A Copy Link button. Discord bots cannot write to the clipboard, and the button was dropped.
- Exclusive claims or duplicate warnings. Anyone can claim, and the list is informational.
- Editing a post after it is created. Posters delete and post again.
- Cross-base features such as "show every base I'm using", statistics, or a database.
- Support for several Discord servers from one running bot.
- Hosting or deployment automation.

## Anti-goals

The bot has failed, even if it technically works, if it:

- deletes a message without a successful repost,
- silently drops text, images, or files from a post,
- reformats ordinary chat that was not meant as a base post,
- loses claims when it restarts.

## Approaches

Claim storage was the main build decision.

| Approach | Trade-off | Outcome |
|---|---|---|
| **Store claims in the Discord post** | No extra infrastructure, survives restarts, and is removed with the post. Cross-base features are hard to add. | **Chosen by the user** |
| Small SQLite database | Makes cross-base features easy, but needs permanent storage and backups, and must stay in sync with posts. | Rejected |
| Hosted database | Same benefits as SQLite with more cost and setup than this bot needs. | Rejected without detailed comparison |

## User-facing behavior

### The post

```text
┃ Description text goes here
┃
┃ [base image]
┃
┃ Used by
┃ @member1, @member2
┃
┃ Posted by ivo922 • 2 downloads • Today at 17:40

[ 🔗 Open Link ]  [ ✅ I will use this base (2) ]
```

- The embed has an orange accent, matching the reference screenshot.
- Description and image are omitted when not provided.
- "Used by" shows `Nobody yet` when empty. Mentions in embeds do not notify anyone.
- The footer shows the poster's server display name, the claim count, and the post time.

### Posting with a normal message

A message in a configured channel is treated as a base post when it contains exactly one valid
share link. The link is removed from the text and the remaining text becomes the description.

| Message | Result |
|---|---|
| No share link | Ignored |
| Sent by a bot or webhook | Ignored |
| A reply to another message | Ignored, because replies are conversation |
| Edited after sending | Ignored |
| One link, with optional text and at most one supported image | Reposted, then the original is deleted |
| More than one share link | Left in place, with a notice |
| More than one attachment | Left in place, with a notice |
| An attachment that is not PNG, JPEG, WebP, or GIF | Left in place, with a notice |
| An image too large for the bot to upload | Left in place, with a notice |
| A base link sent with a sticker | Left in place, with a notice |

A notice is a short reply to the poster saying what to fix. It deletes itself after 10 seconds.

### Posting with `/base`

| Field | Required | Notes |
|---|---|---|
| `link` | Yes | Must be a valid share link |
| `description` | No | Up to 4000 characters |
| `image` | No | PNG, JPEG, WebP, or GIF |

Success and errors are shown only to the person who ran the command. The public post is identical
to one created from a normal message. Using the command outside a configured channel returns a
private error.

### Open Link

A Discord link button that opens the share URL. Discord does not report these clicks to the bot,
so opening a link does not count as a claim.

### I will use this base

Clicking adds the member to the list. Clicking again removes them. Every change edits the existing
post, updating the list, the footer count, and the button count. The bot never reposts for a claim
change.

### Delete base post

A right-click action under **Apps** on a message. It deletes the post immediately when used by the
original poster or a member with the Manage Messages permission. Anyone else, or use on a message
that is not a base post, gets a private error. Discord shows this action on every message, and that
cannot be limited to base posts.

## Technical design

### Stack

TypeScript on Node.js with discord.js. Tests use Vitest.

### Share link validation

A valid link:

- uses `https`,
- has the host `link.clashofclans.com`,
- has `action=OpenLayout` (case-insensitive),
- has a non-empty `id` query parameter,
- is no longer than 512 characters, the limit for a Discord link button.

The path may be empty or a language code such as `/en`. Links wrapped in `<...>` are recognized,
and the brackets are removed with the link.

### Data stored on the post

The post is the only source of truth.

- **Claims:** user IDs parsed from the mentions in the "Used by" fields.
- **Poster ID:** kept in the claim button's custom ID, in the form `base:claim:<posterId>`. This
  also identifies a message as a base post.
- **Poster name and time:** kept in the footer and embed timestamp. When parsing the footer, split
  on the last ` • ` separators, since display names may contain that text.

### Embed limits

A field value holds at most 1024 characters, so a long list continues into further fields. Total
embed text must stay within Discord's 6000-character limit. If a new claim would exceed it, the
member is told privately that the list is full and the post does not change.

### Creating a post

Messages and `/base` share one pipeline:

1. Validate the link and attachment.
2. Check the bot's channel permissions.
3. Download the image.
4. Send the post with the image attached under a fixed name, such as `base.png`.
5. For message posts, delete the original.

Failures in steps 1 to 4 leave the original untouched. If step 5 fails, the bot deletes its new
post and sends a notice, so there is never a duplicate. If the original is already gone, the post
stands.

### Updating claims

1. Acknowledge the click immediately, because Discord requires a response within 3 seconds.
2. Queue the work per message, so simultaneous clicks cannot overwrite each other.
3. Fetch the current post, toggle the member, and edit the post.
4. Keep the image by referring to it as `attachment://<filename>`, with the name taken from the
   embed's image URL, and omit `attachments` from the edit so Discord keeps the upload. Reusing the
   image's web address instead makes Discord show the upload a second time, outside the embed.

The queue is held in memory. The bot runs as one process, and a restart loses no saved claims.

### Configuration

Environment variables, loaded from a git-ignored `.env`, with a committed `.env.example`:

| Variable | Purpose |
|---|---|
| `DISCORD_TOKEN` | Bot token |
| `DISCORD_CLIENT_ID` | Application ID |
| `DISCORD_GUILD_ID` | The server the bot serves |
| `BASE_CHANNEL_IDS` | Comma-separated channels where posting works |

The bot exits with a clear error if a variable is missing. Commands are registered to the
configured server at startup, so changes appear immediately.

### Discord requirements

- **Gateway intents:** Guilds, Guild Messages, and Message Content. Message Content must be enabled
  in the Discord Developer Portal.
- **Channel permissions:** View Channel, Send Messages, Embed Links, Attach Files, Read Message
  History, and Manage Messages.
- **Install scopes:** `bot` and `applications.commands`.

### Error handling

Unexpected errors are logged with the channel and message IDs, and must not stop the process. The
member sees a short private message or notice instead of a silent failure.

## Testing

- **Automated:** link parsing, message classification, embed building and parsing, claim toggling,
  list splitting and limits, and permission rules for deletion.
- **Pipeline:** fake Discord objects confirm that the original is deleted only after a successful
  repost, and that the repost is removed if the delete fails.
- **Manual:** a checklist in a real test server covers image display after claim edits, restart
  survival, and both posting methods. This needs a bot token and test server from the user.

The README explains how to create the bot, set permissions, configure it, and run it.

## Decisions

**Made by the user:**

- Normal-message posting and `/base` with link, description, and image fields.
- Open Link and I will use this base as the only buttons.
- A shared claim list where clicking again removes the claim.
- Claims stored in the post, with the bot editing its own post on every change.
- A right-click delete action for the poster and moderators.

**Proposed during design, without objection:**

- Posting only works in configured channels.
- Content that cannot be carried over leaves the original in place with a notice.
- TypeScript and discord.js.

**Builder's calls, open to correction:**

- Replies and edited messages are ignored.
- One server per running bot.
- Delete base post has no confirmation step.
- Threads count only if their own channel ID is configured.
- Notices disappear after 10 seconds.
