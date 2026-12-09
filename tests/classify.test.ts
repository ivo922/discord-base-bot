import { describe, expect, it } from "vitest";
import {
  MAX_IMAGE_BYTES,
  MAX_PDF_BYTES,
  classifyCommand,
  classifyPackCommand,
  uploadName,
  type IncomingAttachment,
} from "../src/classify.js";

const link = "https://link.clashofclans.com/en?action=OpenLayout&id=TH16%3AWB%3AAAAA";
const png: IncomingAttachment = { name: "war.png", contentType: "image/png", url: "https://cdn.test/war.png" };


describe("classifyCommand", () => {
  it("accepts a link with a description and image", () => {
    expect(classifyCommand({ link, description: "  Nice base  ", image: png })).toEqual({
      kind: "post",
      link,
      description: "Nice base",
      image: png,
    });
  });

  it("accepts a link wrapped in angle brackets", () => {
    expect(classifyCommand({ link: `<${link}>` })).toEqual({ kind: "post", link });
  });

  it("omits a blank description", () => {
    expect(classifyCommand({ link, description: "   " })).toEqual({ kind: "post", link });
  });

  it("rejects an invalid link", () => {
    expect(classifyCommand({ link: "https://example.com" }).kind).toBe("reject");
  });

  it("rejects extra text in the link field", () => {
    expect(classifyCommand({ link: `look ${link}` }).kind).toBe("reject");
  });

  it("rejects an unsupported image", () => {
    const svg = { name: "base.svg", contentType: "image/svg+xml", url: "https://cdn.test/base.svg" };
    expect(classifyCommand({ link, image: svg }).kind).toBe("reject");
  });

  it("rejects an image over the size limit", () => {
    const result = classifyCommand({ link, image: { ...png, size: MAX_IMAGE_BYTES + 1 } });
    expect(result.kind).toBe("reject");
    expect(result).toMatchObject({ reason: expect.stringContaining("too large") });
  });

  it("accepts an image exactly at the size limit", () => {
    expect(classifyCommand({ link, image: { ...png, size: MAX_IMAGE_BYTES } }).kind).toBe("post");
  });

  it("accepts an image whose size is unknown", () => {
    expect(classifyCommand({ link, image: png }).kind).toBe("post");
  });
});

describe("uploadName", () => {
  it.each([
    ["image/png", "base.png"],
    ["image/jpeg", "base.jpg"],
    ["image/webp", "base.webp"],
    ["image/gif", "base.gif"],
    ["image/PNG; charset=binary", "base.png"],
  ])("maps %s to %s", (contentType, expected) => {
    expect(uploadName({ ...png, contentType })).toBe(expected);
  });

  it.each([
    ["war.PNG", "base.png"],
    ["war.jpeg", "base.jpg"],
    ["war.jpg", "base.jpg"],
  ])("falls back to the extension of %s", (name, expected) => {
    expect(uploadName({ ...png, name, contentType: null })).toBe(expected);
  });

  it("returns null for an unsupported file", () => {
    expect(uploadName({ ...png, name: "war.bmp", contentType: "image/bmp" })).toBeNull();
  });
});

describe("classifyPackCommand", () => {
  const pdf: IncomingAttachment = {
    name: "th16-pack.pdf",
    contentType: "application/pdf",
    url: "https://cdn.discordapp.com/attachments/1/2/th16-pack.pdf",
  };

  it("accepts a PDF by content type", () => {
    expect(classifyPackCommand(pdf)).toEqual({ kind: "pack", pdf });
  });

  it("accepts a PDF by filename extension when content type is missing", () => {
    const noType = { ...pdf, contentType: null };
    expect(classifyPackCommand(noType)).toEqual({ kind: "pack", pdf: noType });
  });

  it("rejects non-PDF files", () => {
    expect(classifyPackCommand(png).kind).toBe("reject");
  });

  it("rejects missing files", () => {
    expect(classifyPackCommand(undefined).kind).toBe("reject");
  });

  it("rejects PDFs over the size limit", () => {
    const result = classifyPackCommand({ ...pdf, size: MAX_PDF_BYTES + 1 });
    expect(result.kind).toBe("reject");
    expect(result).toMatchObject({ reason: expect.stringContaining("too large") });
  });
});
