import { describe, expect, it } from "vitest";
import {
  buildPost,
  canDeletePost,
  parsePost,
  postFits,
  toggleClaim,
  type PostData,
} from "../src/post.js";

const base: PostData = {
  link: "https://link.clashofclans.com/en?action=OpenLayout&id=TH16%3AWB%3AAAAA",
  posterId: "100000000000000001",
  posterName: "ivo922",
  postedAt: new Date("2026-11-18T17:40:00.000Z"),
  claims: [],
};

const unknownLevelLink = "https://link.clashofclans.com/en?action=OpenLayout&id=abc";

const memberId = (index: number) => String(200000000000000000n + BigInt(index));
const members = (count: number) => Array.from({ length: count }, (_, index) => memberId(index));

function buttons(data: PostData) {
  const [row] = buildPost(data).components;
  return row?.components ?? [];
}

describe("buildPost", () => {
  it("shows the description and image when provided", () => {
    const [embed] = buildPost({
      ...base,
      description: "War base",
      imageUrl: "attachment://base.png",
    }).embeds;
    expect(embed?.description).toBe("War base");
    expect(embed?.image?.url).toBe("attachment://base.png");
  });

  it("omits the description and image when not provided", () => {
    const [embed] = buildPost(base).embeds;
    expect(embed?.description).toBeUndefined();
    expect(embed?.image).toBeUndefined();
  });

  it("titles the post with the hall level", () => {
    expect(buildPost(base).embeds[0]?.title).toBe("Town Hall 16");
  });

  it("omits the title when the level is unknown", () => {
    expect(buildPost({ ...base, link: unknownLevelLink }).embeds[0]?.title).toBeUndefined();
  });

  it("shows an empty claim list", () => {
    expect(buildPost(base).embeds[0]?.fields).toEqual([{ name: "Used by", value: "Nobody yet" }]);
  });

  it("lists claims as mentions", () => {
    const fields = buildPost({ ...base, claims: ["1", "2"] }).embeds[0]?.fields;
    expect(fields).toEqual([{ name: "Used by", value: "<@1>, <@2>" }]);
  });

  it("shows the poster and count in the footer", () => {
    expect(buildPost({ ...base, claims: ["1", "2"] }).embeds[0]?.footer?.text).toBe(
      "Posted by ivo922 • 2 downloads",
    );
  });

  it("uses the singular for one download", () => {
    expect(buildPost({ ...base, claims: ["1"] }).embeds[0]?.footer?.text).toBe(
      "Posted by ivo922 • 1 download",
    );
  });

  it("shows the post time", () => {
    expect(buildPost(base).embeds[0]?.timestamp).toBe("2026-11-18T17:40:00.000Z");
  });

  it("has exactly the two agreed buttons", () => {
    const labels = buttons({ ...base, claims: ["1"] }).map((button) =>
      "label" in button ? button.label : undefined,
    );
    expect(labels).toEqual(["Open Link", "I will use this base (1)"]);
  });

  it("points Open Link at the share link", () => {
    expect(buttons(base)[0]).toMatchObject({ url: base.link });
  });

  it("splits a long list across fields within Discord's limit", () => {
    const fields = buildPost({ ...base, claims: members(50) }).embeds[0]?.fields ?? [];
    expect(fields.length).toBeGreaterThan(1);
    for (const field of fields) expect(field.value.length).toBeLessThanOrEqual(1024);
  });
});

describe("parsePost", () => {
  it("round-trips a minimal post", () => {
    expect(parsePost(buildPost(base))).toEqual(base);
  });

  it("round-trips every field", () => {
    const full = {
      ...base,
      description: "War base",
      imageUrl: "https://cdn.test/base.png?ex=1",
      claims: ["1", "2"],
    };
    expect(parsePost(buildPost(full))).toEqual(full);
  });

  it.each([
    "https://cdn.discordapp.com/attachments/100000000000000001/100000000000000002/base.png?ex=1&is=2&hm=3",
    "https://media.discordapp.net/attachments/100000000000000001/100000000000000002/base.png?ex=1",
  ])("refers to the post's own uploaded image by attachment name: %s", (imageUrl) => {
    expect(parsePost(buildPost({ ...base, imageUrl }))?.imageUrl).toBe("attachment://base.png");
  });

  it("keeps a display name containing the footer separator", () => {
    const named = { ...base, posterName: "Clan • Leader • 5 downloads" };
    expect(parsePost(buildPost(named))?.posterName).toBe(named.posterName);
  });

  it("keeps every claim when the list spans several fields", () => {
    const long = { ...base, claims: members(50) };
    expect(parsePost(buildPost(long))?.claims).toEqual(long.claims);
  });

  it("does not read mentions from the description as claims", () => {
    const mentioned = { ...base, description: "Thanks <@999>" };
    expect(parsePost(buildPost(mentioned))?.claims).toEqual([]);
  });

  it("returns null for a message without base buttons", () => {
    expect(parsePost({ embeds: buildPost(base).embeds, components: [] })).toBeNull();
  });

  it("returns null for a message without an embed", () => {
    expect(parsePost({ embeds: [], components: buildPost(base).components })).toBeNull();
  });
});

describe("toggleClaim", () => {
  it("adds a new member at the end", () => {
    expect(toggleClaim(["1"], "2")).toEqual(["1", "2"]);
  });

  it("removes a member who already claimed", () => {
    expect(toggleClaim(["1", "2"], "1")).toEqual(["2"]);
  });
});

describe("postFits", () => {
  it("counts the title toward the limit", () => {
    const description = "a".repeat(5953);
    expect(postFits({ ...base, link: unknownLevelLink, description })).toBe(true);
    expect(postFits({ ...base, description })).toBe(false);
  });

  it("accepts a full clan alongside a maximum description", () => {
    expect(postFits({ ...base, description: "a".repeat(4000), claims: members(50) })).toBe(true);
  });

  it("rejects a post beyond 6000 characters", () => {
    expect(postFits({ ...base, description: "a".repeat(4000), claims: members(100) })).toBe(false);
  });
});

describe("canDeletePost", () => {
  it("allows the original poster", () => {
    expect(canDeletePost({ userId: "1", posterId: "1", canManageMessages: false })).toBe(true);
  });

  it("allows a moderator", () => {
    expect(canDeletePost({ userId: "2", posterId: "1", canManageMessages: true })).toBe(true);
  });

  it("refuses anyone else", () => {
    expect(canDeletePost({ userId: "2", posterId: "1", canManageMessages: false })).toBe(false);
  });
});
