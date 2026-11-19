# Clash of Clans Base Bot

Posts Clash of Clans bases in Discord with an install button and a list of who is using each base.
It runs on Cloudflare Workers, so nothing has to stay running on your computer.

## Using the bot

In a configured channel, run `/base` with a `link`, and optionally a `description` and an `image`.

Each post has two buttons:

- **Open Link** opens the base in Clash of Clans.
- **I will use this base** adds you to the "Used by" list. Click again to remove yourself.

To remove a post, right-click it (long-press on mobile) and choose **Apps > Delete base post**. This
works for the original poster and anyone with the Manage Messages permission.

## Setup

Requires Node.js 22.12 or newer and a free [Cloudflare account](https://dash.cloudflare.com/sign-up).

1. Install the dependencies and sign in to Cloudflare:

   ```sh
   npm install
   npx wrangler login
   ```

2. Copy the example Cloudflare configuration:

   ```sh
   cp wrangler.example.jsonc wrangler.jsonc
   ```

   In the [Discord Developer Portal](https://discord.com/developers/applications), open your app's
   **General Information** page. In `wrangler.jsonc`, fill in:

   | Setting | Value |
   |---|---|
   | `DISCORD_CLIENT_ID` | Application ID |
   | `DISCORD_PUBLIC_KEY` | Public Key |
   | `BASE_CHANNEL_IDS` | Comma-separated IDs of the channels for base posts |

   To copy a channel ID, enable **Developer Mode** in Discord's advanced settings, then
   right-click the channel.

3. Deploy the Worker and add the bot token as a secret:

   ```sh
   npm run deploy
   npx wrangler secret put DISCORD_TOKEN
   ```

   The deploy prints the Worker's address, such as `https://clash-base-bot.<you>.workers.dev`.

4. On the app's **General Information** page, paste that address into **Interactions Endpoint URL**
   and save. Discord checks the address before accepting it.

5. Copy `.env.example` to `.env`, fill it in, and register the commands in your server:

   ```sh
   npm run register
   ```

Message Content Intent is not needed and can stay off. The bot needs these permissions in the
base channels: View Channels, Send Messages, Embed Links, Attach Files, and Read Message History.

After changing the code or `wrangler.jsonc`, run `npm run deploy` again.

## Development

```sh
npm test           # Run the tests
npm run typecheck  # Check types
npm run dev        # Run the Worker locally
```

## Manual test checklist

Run these in your server after a deploy:

- [ ] `/base` with a link, description, and image posts all three.
- [ ] `/base` with only a link posts immediately.
- [ ] `/base` in another channel, or with an invalid link, shows a private error.
- [ ] **I will use this base** adds your name, and clicking again removes it.
- [ ] Two people clicking at once both appear.
- [ ] The image stays inside the embed, with no duplicate, after claim changes.
- [ ] **Open Link** opens the base.
- [ ] **Delete base post** works for the poster and a moderator, and is refused for other members.
- [ ] Posts made before the switch to Workers still respond to clicks.
