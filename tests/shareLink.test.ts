import { describe, expect, it } from "vitest";
import { extractShareLinks, hallLabel, isShareLink } from "../src/shareLink.js";

const link = "https://link.clashofclans.com/en?action=OpenLayout&id=TH16%3AWB%3AAAAAKQAAAAKabc";

describe("isShareLink", () => {
  it("accepts a share link with a language path", () => {
    expect(isShareLink(link)).toBe(true);
  });

  it("accepts a share link with no path", () => {
    expect(isShareLink("https://link.clashofclans.com/?action=OpenLayout&id=abc")).toBe(true);
  });

  it("accepts any casing of the action", () => {
    expect(isShareLink("https://link.clashofclans.com/en?action=openlayout&id=abc")).toBe(true);
  });

  it.each([
    ["http", "http://link.clashofclans.com/en?action=OpenLayout&id=abc"],
    ["another host", "https://link.clashofclans.com.evil.test/en?action=OpenLayout&id=abc"],
    ["another action", "https://link.clashofclans.com/en?action=CopyArmy&id=abc"],
    ["no action", "https://link.clashofclans.com/en?id=abc"],
    ["no id", "https://link.clashofclans.com/en?action=OpenLayout"],
    ["an empty id", "https://link.clashofclans.com/en?action=OpenLayout&id="],
    ["a nested path", "https://link.clashofclans.com/en/more?action=OpenLayout&id=abc"],
    ["over 512 characters", `https://link.clashofclans.com/en?action=OpenLayout&id=${"a".repeat(512)}`],
    ["text that is not a URL", "not a url"],
  ])("rejects %s", (_name, url) => {
    expect(isShareLink(url)).toBe(false);
  });
});

describe("hallLabel", () => {
  const withId = (id: string) => `https://link.clashofclans.com/en?action=OpenLayout&id=${id}`;

  it.each([
    ["TH16%3AHV%3AAAAA", "Town Hall 16"],
    ["TH9%3AHV%3AAAAA", "Town Hall 9"],
    ["th17%3AHV%3AAAAA", "Town Hall 17"],
    ["TH16:HV:AAAA", "Town Hall 16"],
    ["BH10%3ABB%3AAAAA", "Builder Hall 10"],
  ])("labels %s as %s", (id, expected) => {
    expect(hallLabel(withId(id))).toBe(expected);
  });

  it.each([
    ["TH0%3AHV%3AAAAA"],
    ["TH16AAAA"],
    ["abc"],
    ["TH123%3AHV%3AAAAA"],
  ])("returns null for %s", (id) => {
    expect(hallLabel(withId(id))).toBeNull();
  });

  it("returns null for text that is not a URL", () => {
    expect(hallLabel("not a url")).toBeNull();
  });
});

describe("extractShareLinks", () => {
  it("separates the link from the surrounding text", () => {
    expect(extractShareLinks(`Great war base\n${link}\nAnti-air heavy`)).toEqual({
      links: [link],
      remainder: "Great war base\n\nAnti-air heavy",
    });
  });

  it("returns no links for ordinary chat", () => {
    expect(extractShareLinks("hello there")).toEqual({ links: [], remainder: "hello there" });
  });

  it("returns an empty remainder for a link on its own", () => {
    expect(extractShareLinks(link)).toEqual({ links: [link], remainder: "" });
  });

  it.each([".", ",", "!", "?", ";", ":"])("leaves a trailing %s out of the link", (mark) => {
    expect(extractShareLinks(`Use ${link}${mark}`).links).toEqual([link]);
  });

  it("removes angle brackets with the link", () => {
    expect(extractShareLinks(`Base <${link}> here`)).toEqual({
      links: [link],
      remainder: "Base  here",
    });
  });

  it("removes a masked link completely", () => {
    expect(extractShareLinks(`Base [install](${link}) here`)).toEqual({
      links: [link],
      remainder: "Base  here",
    });
  });

  it("finds every share link", () => {
    expect(extractShareLinks(`${link} and ${link}`).links).toEqual([link, link]);
  });

  it("keeps invalid Clash links in the text", () => {
    const invalid = "https://link.clashofclans.com/en?action=CopyArmy&id=abc";
    expect(extractShareLinks(`Army ${invalid}`)).toEqual({
      links: [],
      remainder: `Army ${invalid}`,
    });
  });

  it("keeps unrelated links in the text", () => {
    expect(extractShareLinks(`${link} guide https://example.com/x`)).toEqual({
      links: [link],
      remainder: "guide https://example.com/x",
    });
  });
});
