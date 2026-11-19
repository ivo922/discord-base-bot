import { buildPost, parsePost, postFits, toggleClaim, type PostPayload } from "./post.js";

export interface ClaimTarget {
  id: string;
  read(): Promise<PostPayload>;
  edit(payload: PostPayload): Promise<unknown>;
}

export type ClaimResult = "updated" | "full" | "not-a-post";

export class KeyedQueue {
  private readonly tails = new Map<string, Promise<void>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }
}

export function toggleClaimOnPost(
  target: ClaimTarget,
  userId: string,
  queue: KeyedQueue,
): Promise<ClaimResult> {
  return queue.run(target.id, async () => {
    const post = parsePost(await target.read());
    if (!post) return "not-a-post";

    const claims = toggleClaim(post.claims, userId);
    const next = { ...post, claims };
    if (claims.length > post.claims.length && !postFits(next)) return "full";

    await target.edit(buildPost(next));
    return "updated";
  });
}
