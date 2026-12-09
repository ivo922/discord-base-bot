# Clash Base Bot

- `/base` posts a Clash of Clans base with an install button and a "Used by" claim list, `/pack` forwards a PDF base pack to the Cloud Run `pdf-parser/` service to post each base, plus a "Delete base post" message action.

## Architecture

- Entry point is `src/worker.ts`. It verifies Discord's Ed25519 signature (`src/verify.ts`), then calls `handleInteraction` (`src/interactions.ts`).
- `handleInteraction` returns an immediate response plus optional background work, which runs through `ctx.waitUntil`.
- Claims live only in the post embed. `src/claimLock.ts` is a Durable Object, one per message ID, that applies clicks one at a time through `KeyedQueue` (`src/claims.ts`). It stores nothing.
- `src/discordApi.ts` is a small fetch-based client. It uses the interaction token for `@original` and follow-ups, and the bot token only for `deleteMessage`.
- `src/post.ts` builds and parses the embed.
- `hallLabel` (`src/shareLink.ts`) derives the embed title from the share link's ID.

## Rules

- Runtime code in `src/` runs on Cloudflare Workers: use Web APIs only, no Node built-ins, no discord.js.
- Claims live in the post. Never add storage for them without a design change.
- Keep embed images as `attachment://<name>` when editing. Pointing the embed at the CDN URL makes Discord show the upload twice.
- Images over `MAX_IMAGE_BYTES` (`src/classify.ts`) are refused before deferring.
- Never commit `wrangler.jsonc`, `.env`, or real Discord IDs, including in test fixtures. They are git-ignored; commit only `wrangler.example.jsonc` and `.env.example`.
- Tests live in `tests/`, use Vitest in Node, and use fakes from `tests/fakes.ts`.

## Commands

- `npm test`: run the Vitest suite.
- `npm run typecheck`: type-check with `tsc --noEmit`.
- `npm run dev`: run the Worker locally with `wrangler dev`.
- `npm run deploy`: deploy the Worker with `wrangler deploy`.
- `npm run register`: register the commands from `src/commands.ts` with Discord, reading `.env`.

## Design docs

- Current: `docs/superpowers/specs/2026-11-19-workers-command-only-design.md`.
- Superseded history (gateway bot on discord.js): `docs/superpowers/specs/2026-11-18-clash-base-bot-design.md` and `docs/superpowers/plans/2026-11-18-clash-base-bot.md`.
