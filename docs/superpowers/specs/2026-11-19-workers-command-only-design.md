# Command-Only Bot on Cloudflare Workers: Design

Supersedes the hosting and message-scanning parts of `2026-11-18-clash-base-bot-design.md`. The
post layout, link rules, claim rules, and delete permissions there still apply.

## Intent

The claim counter has to work when nobody is running the bot. Discord delivers commands and button
clicks to a web address, and a Cloudflare Worker answers each one, so nothing has to stay running.

## Decisions

**Made by the user:**

- Command-only. Normal messages are no longer scanned or replaced.
- Hosted on Cloudflare Workers.
- Simultaneous clicks are handled by a per-post lock using a Durable Object.

**Builder's calls:**

- The `/base` reply is the post. Discord shows "<name> used /base" above it.
- Claims still live in the post. The Durable Object only serializes the work and stores nothing.
- Message-related intents and the Manage Messages permission are no longer needed.
- The existing environment variable names are kept, and `DISCORD_PUBLIC_KEY` is added.

## Approaches

| Approach | Trade-off | Outcome |
|---|---|---|
| **Per-post lock** | Every claim is kept, with one extra Cloudflare component | **Chosen** |
| Accept a rare lost claim | Simpler, but a near-simultaneous click can drop one name | Rejected |

## How it works

### Requests

Every request is checked against Discord's Ed25519 signature using `DISCORD_PUBLIC_KEY`. Invalid
requests get `401`. Discord's `PING` gets `PONG`.

### `/base`

1. A channel that is not configured, an invalid link, or an unsupported image gets a private error.
2. Without an image, the bot replies immediately with the public post.
3. With an image, the bot sends a deferred public reply, downloads the image, and edits the reply
   to include the post with the image uploaded as `base.<ext>`.
4. If step 3 fails, the bot deletes the deferred reply and tells the poster privately why, using
   the same reasons as before, including the too-large case.

The poster name is the member's server nickname, then global name, then username. The post time
comes from the interaction ID.

### I will use this base

1. The Worker acknowledges the click immediately without changing the post.
2. In the background it sends the click to the post's Durable Object, keyed by message ID.
3. The Durable Object runs one click at a time per post. It reads the current post, toggles the
   member, and edits the post using the click's interaction token.
4. A full list produces a private message, as before.

Edits keep the image as `attachment://<name>` and leave attachments untouched.

### Delete base post

The Worker defers a private reply. In the background it checks that the message was posted by this
app, is a base post, and that the member is the poster or has Manage Messages. It deletes the post
with the bot token and updates the private reply.

## Configuration

| Name | Kind | Purpose |
|---|---|---|
| `DISCORD_TOKEN` | Secret | Deleting posts and registering commands |
| `DISCORD_PUBLIC_KEY` | Variable | Request signature checks |
| `DISCORD_CLIENT_ID` | Variable | Application ID |
| `BASE_CHANNEL_IDS` | Variable | Channels where `/base` works |
| `DISCORD_GUILD_ID` | Local only | Command registration |

Commands are registered by a local script, `npm run register`.

## Limits and risks

- The free plan allows 10 ms of CPU per request. Waiting on Discord does not count, and this work
  fits easily.
- Background work after a reply may reach Discord before it has recorded the reply. The first
  read of a post retries briefly on "unknown webhook".

## Testing

Unit tests cover signature checks, each interaction type, the image flow and its failures, the
lock with simultaneous clicks, and the Discord API client. A local `wrangler dev` run confirms
that the Worker starts and answers a signed `PING`. The real Discord flow is checked manually after
deployment.
