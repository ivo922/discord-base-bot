> **Superseded (2026-11-19):** This describes the original gateway bot built on discord.js, which
> scanned normal messages. The bot is now command-only on Cloudflare Workers. See
> `docs/superpowers/specs/2026-11-19-workers-command-only-design.md`. Kept for history.

# Clash of Clans Base Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Discord bot that turns base share links into formatted posts with a live claim list.

**Architecture:** Pure modules decide what to do (link parsing, classification, post building and parsing). A small publish pipeline and claim updater take injected Discord-like objects, so failure ordering is testable. A thin handler layer connects them to discord.js.

**Tech Stack:** TypeScript (ESM, NodeNext), Node.js 24, discord.js 14, Vitest, tsx.

**Spec:** `docs/superpowers/specs/2026-11-18-clash-base-bot-design.md`

## Global Constraints

- Never commit, push, or create branches. The user's global rules forbid it without an explicit request, so this plan has no commit steps.
- The original message is deleted only after the repost succeeds.
- Claims live only in the post. No database.
- Buttons are exactly `Open Link` and `I will use this base (N)`.
- Supported images: PNG, JPEG, WebP, GIF.
- `description` is limited to 4000 characters, and share links to 512.
- Notices delete themselves after 10 seconds.
- Secrets come from environment variables, and `.env` is git-ignored.

## Review Focus

- A link followed by punctuation, or wrapped in `<...>` or `[text](...)`, is still recognized and fully removed from the description.
- Two members clicking at the same moment both end up on the list.
- A display name containing ` • ` survives a claim edit unchanged.
- A claim list longer than one 1024-character field survives a build and parse round trip.
- If deleting the original fails after the repost, the repost is removed and the original stays.

---

### Task 1: Project setup and configuration

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `.gitignore`, `.env.example`, `src/config.ts`
- Test: `tests/config.test.ts`

**Interfaces:**
- Produces: `loadConfig(env: Record<string, string | undefined>): Config`, where `Config = { token: string; clientId: string; guildId: string; channelIds: Set<string> }`

- [ ] **Step 1:** Create the project files and install `discord.js`, with dev dependencies `typescript`, `tsx`, `vitest`, `@types/node@24`.
- [ ] **Step 2:** Write tests: all four variables load, `BASE_CHANNEL_IDS=" 1, 2 ,,"` gives `{1, 2}`, and each missing variable throws an error naming it.
- [ ] **Step 3:** Run `npm test -- config`. Expected: FAIL, module not found.
- [ ] **Step 4:** Implement `loadConfig`.
- [ ] **Step 5:** Run `npm test -- config`. Expected: PASS.

### Task 2: Share link parsing

**Files:**
- Create: `src/shareLink.ts`
- Test: `tests/shareLink.test.ts`

**Interfaces:**
- Produces: `isShareLink(url: string): boolean`, `extractShareLinks(text: string): { links: string[]; remainder: string }`

- [ ] **Step 1:** Write tests for the spec's validation rules, plus the Review Focus wrappers: trailing `.,!?;:`, `<url>`, and `[text](url)`. Invalid Clash links stay in `remainder`.
- [ ] **Step 2:** Run `npm test -- shareLink`. Expected: FAIL.
- [ ] **Step 3:** Implement using `URL` for validation.
- [ ] **Step 4:** Run `npm test -- shareLink`. Expected: PASS.

### Task 3: Message and command classification

**Files:**
- Create: `src/classify.ts`
- Test: `tests/classify.test.ts`

**Interfaces:**
- Consumes: `extractShareLinks`
- Produces: `IncomingAttachment = { name: string; contentType: string | null; url: string }`, `IncomingMessage = { content: string; fromBot: boolean; isReply: boolean; attachments: IncomingAttachment[] }`, `Classification = { kind: "ignore" } | { kind: "reject"; reason: string } | { kind: "post"; link: string; description?: string; image?: IncomingAttachment }`, `classifyMessage(message: IncomingMessage): Classification`, `classifyCommand(input: { link: string; description?: string; image?: IncomingAttachment }): Classification`, `uploadName(attachment: IncomingAttachment): string | null`

- [ ] **Step 1:** Write one test per row of the spec's message table, plus command cases: invalid link and unsupported image reject. `uploadName` returns `base.png`, `base.jpg`, `base.webp`, or `base.gif`, falling back to the file extension when `contentType` is null.
- [ ] **Step 2:** Run `npm test -- classify`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test -- classify`. Expected: PASS.

### Task 4: Building and parsing posts

**Files:**
- Create: `src/post.ts`
- Test: `tests/post.test.ts`

**Interfaces:**
- Produces: `PostData = { link: string; description?: string; imageUrl?: string; posterId: string; posterName: string; postedAt: Date; claims: string[] }`, `PostPayload = { embeds: APIEmbed[]; components: APIActionRowComponent<APIButtonComponent>[] }`, `buildPost(data: PostData): PostPayload`, `parsePost(payload: PostPayload): PostData | null`, `toggleClaim(claims: string[], userId: string): string[]`, `postFits(data: PostData): boolean`, `canDeletePost(input: { userId: string; posterId: string; canManageMessages: boolean }): boolean`

- [ ] **Step 1:** Write tests: round trip with and without optional fields, `Nobody yet`, singular `1 download`, button labels, the Review Focus name and long-list cases, `parsePost` returning null for other messages, toggle add and remove, `postFits` false beyond 6000 characters, and the delete rules.
- [ ] **Step 2:** Run `npm test -- post`. Expected: FAIL.
- [ ] **Step 3:** Implement with discord.js builders, so Discord's limits are validated.
- [ ] **Step 4:** Run `npm test -- post`. Expected: PASS.

### Task 5: Publish pipeline and claim updates

**Files:**
- Create: `src/publish.ts`, `src/claims.ts`
- Test: `tests/publish.test.ts`, `tests/claims.test.ts`

**Interfaces:**
- Consumes: `buildPost`, `parsePost`, `toggleClaim`, `postFits`, `uploadName`
- Produces: `publishPost(deps: PublishDeps, request: PublishRequest): Promise<PublishResult>`, `PublishResult = { ok: true } | { ok: false; reason: string }`, `KeyedQueue.run<T>(key: string, task: () => Promise<T>): Promise<T>`, `toggleClaimOnPost(target: ClaimTarget, userId: string, queue: KeyedQueue): Promise<"updated" | "full" | "not-a-post">`

- [ ] **Step 1:** Write publish tests: send happens before delete, a failed download or send never deletes, a too-large upload returns its own reason, a failed delete removes the repost, and an already-deleted original counts as success.
- [ ] **Step 2:** Write claim tests: two concurrent toggles keep both members, a full list makes no edit, and a non-post makes no edit.
- [ ] **Step 3:** Run `npm test -- publish claims`. Expected: FAIL.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Run `npm test -- publish claims`. Expected: PASS.

### Task 6: Discord wiring and documentation

**Files:**
- Create: `src/commands.ts`, `src/handlers.ts`, `src/index.ts`, `README.md`

**Interfaces:**
- Consumes: everything above
- Produces: the runnable bot

- [ ] **Step 1:** Define `/base` and the `Delete base post` message command.
- [ ] **Step 2:** Implement the message, button, slash command, and context menu handlers, with errors logged and never fatal.
- [ ] **Step 3:** Implement startup: load config, register commands to the guild, log in.
- [ ] **Step 4:** Write the README, including setup and the manual test checklist.
- [ ] **Step 5:** Run `npm run typecheck && npm test && npm run build`. Expected: all succeed.
- [ ] **Step 6:** Run the built bot with a fake token. Expected: a clean login error, and a clear config error when variables are missing.
