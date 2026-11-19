# Command-Only Bot on Cloudflare Workers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the gateway bot with a Cloudflare Worker that handles `/base`, claims, and deletion.

**Architecture:** The Worker verifies each request, routes it to a pure interaction handler that returns a response plus optional background work, and runs that work with `waitUntil`. A Durable Object per post serializes claims. A small fetch-based client talks to Discord.

**Tech Stack:** TypeScript, Cloudflare Workers, Wrangler 4, discord-api-types, Vitest in Node.

**Spec:** `docs/superpowers/specs/2026-11-19-workers-command-only-design.md`

## Global Constraints

- No commits, pushes, branches, or deployments without the user's explicit request.
- No runtime dependency on discord.js. Runtime code uses only Web APIs.
- The Durable Object is a plain class with `fetch`, so it can be tested in Node.
- Keep `shareLink.ts`, the post layout, and the claim rules unchanged.

## Review Focus

- A request with a bad signature, including an empty body, gets `401`.
- Two simultaneous clicks on one post both appear.
- A failed image upload leaves no empty public reply behind.
- A claim on a post made by the old gateway bot still works.
- Commands used outside a server get a private error, not a crash.

---

### Task 1: Toolchain and shared modules

- Remove discord.js, `src/index.ts`, `src/handlers.ts`, `src/publish.ts`, and their tests. Add `wrangler`, `@cloudflare/workers-types`, and `discord-api-types`.
- Convert `post.ts` to plain objects. Trim `classify.ts` to `classifyCommand` and `uploadName`. Move `commands.ts` to plain JSON.
- Expected: existing post, claim, link, and classification tests pass.

### Task 2: Signature verification and Discord client

- `verifyDiscordRequest(body: string, signature: string | null, timestamp: string | null, publicKeyHex: string): Promise<boolean>`
- `createDiscordApi({ applicationId, botToken, fetch, retryDelayMs })` with `getOriginal`, `editOriginal(token, body, file?)`, `deleteOriginal`, `followUp`, `deleteMessage`.
- Expected: tests for valid, tampered, and missing signatures, request shapes, multipart upload, error codes, and the `getOriginal` retry pass.

### Task 3: Interactions, base posts, and the claim lock

- `handleInteraction(interaction, deps): { response: unknown; background?: () => Promise<void> }`
- `completeBasePost(api, token, request, download)`
- `ClaimLock` Durable Object
- Expected: tests for every interaction path, image success and failure, and simultaneous clicks pass.

### Task 4: Worker entry, registration, and docs

- `src/worker.ts` default export and `ClaimLock` export, plus `wrangler.jsonc` with the Durable Object binding and migration.
- `scripts/register-commands.ts` and `npm run register`.
- README setup for Cloudflare and Discord.
- Expected: tests, typecheck, and `wrangler deploy --dry-run` succeed. A local `wrangler dev` run answers a signed `PING` and rejects an unsigned one.
