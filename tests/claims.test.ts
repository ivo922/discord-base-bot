import { describe, expect, it } from "vitest";
import { KeyedQueue, toggleClaimOnPost, type ClaimTarget } from "../src/claims.js";
import { buildPost, parsePost, type PostData, type PostPayload } from "../src/post.js";

const base: PostData = {
  link: "https://link.clashofclans.com/en?action=OpenLayout&id=TH16%3AWB%3AAAAA",
  description: "War base",
  imageUrl: "https://cdn.test/base.png?ex=1",
  posterId: "1",
  posterName: "ivo922",
  postedAt: new Date("2026-11-18T17:40:00.000Z"),
  claims: [],
};

function fakePost(initial: PostPayload) {
  let current = initial;
  let edits = 0;
  const target: ClaimTarget = {
    id: "post",
    read: async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return current;
    },
    edit: async (payload) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      current = payload;
      edits += 1;
    },
  };
  return { target, claims: () => parsePost(current)?.claims, edits: () => edits, current: () => current };
}

describe("toggleClaimOnPost", () => {
  it("adds a member and edits the post", async () => {
    const post = fakePost(buildPost(base));
    await expect(toggleClaimOnPost(post.target, "7", new KeyedQueue())).resolves.toBe("updated");
    expect(post.claims()).toEqual(["7"]);
    expect(post.edits()).toBe(1);
  });

  it("removes a member who clicks again", async () => {
    const post = fakePost(buildPost({ ...base, claims: ["7"] }));
    await toggleClaimOnPost(post.target, "7", new KeyedQueue());
    expect(post.claims()).toEqual([]);
  });

  it("keeps the image and description when editing", async () => {
    const post = fakePost(buildPost(base));
    await toggleClaimOnPost(post.target, "7", new KeyedQueue());
    expect(post.current().embeds[0]?.image?.url).toBe(base.imageUrl);
    expect(post.current().embeds[0]?.description).toBe(base.description);
  });

  it("keeps both members when they click at the same moment", async () => {
    const post = fakePost(buildPost(base));
    const queue = new KeyedQueue();
    await Promise.all([
      toggleClaimOnPost(post.target, "7", queue),
      toggleClaimOnPost(post.target, "8", queue),
    ]);
    expect(post.claims()).toEqual(["7", "8"]);
  });

  it("leaves a full post unchanged", async () => {
    const claims = Array.from({ length: 84 }, (_, index) => String(200000000000000000n + BigInt(index)));
    const post = fakePost(buildPost({ ...base, description: "a".repeat(4000), claims }));
    await expect(toggleClaimOnPost(post.target, "300000000000000000", new KeyedQueue())).resolves.toBe("full");
    expect(post.edits()).toBe(0);
  });

  it("still lets a member leave a full post", async () => {
    const claims = Array.from({ length: 84 }, (_, index) => String(200000000000000000n + BigInt(index)));
    const post = fakePost(buildPost({ ...base, description: "a".repeat(4000), claims }));
    await expect(toggleClaimOnPost(post.target, claims[0]!, new KeyedQueue())).resolves.toBe("updated");
  });

  it("does not edit a message that is not a base post", async () => {
    const post = fakePost({ embeds: [], components: [] });
    await expect(toggleClaimOnPost(post.target, "7", new KeyedQueue())).resolves.toBe("not-a-post");
    expect(post.edits()).toBe(0);
  });
});

describe("KeyedQueue", () => {
  it("continues after a failed task", async () => {
    const queue = new KeyedQueue();
    await expect(queue.run("a", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(queue.run("a", async () => "next")).resolves.toBe("next");
  });

  it("runs tasks for one key in order", async () => {
    const queue = new KeyedQueue();
    const order: number[] = [];
    await Promise.all([
      queue.run("a", async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(1);
      }),
      queue.run("a", async () => {
        order.push(2);
      }),
    ]);
    expect(order).toEqual([1, 2]);
  });
});
