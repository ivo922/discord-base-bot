const SHARE_HOST = "link.clashofclans.com";
const MAX_LINK_LENGTH = 512;
const LANGUAGE_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i;

const URL_BODY = String.raw`https:\/\/link\.clashofclans\.com[^\s<>()*~|\x60]*`;
const LINK_FORMS = new RegExp(
  String.raw`\[[^\]]*\]\(<?(${URL_BODY})>?\)|<(${URL_BODY})>|(${URL_BODY})`,
  "gi",
);
const TRAILING_PUNCTUATION = /[.,!?;:]+$/;
const HALL_PREFIX = /^(TH|BH)(\d{1,2}):/i;

export function isShareLink(url: string): boolean {
  if (url.length > MAX_LINK_LENGTH) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  return (
    parsed.protocol === "https:" &&
    parsed.hostname === SHARE_HOST &&
    parsed.port === "" &&
    LANGUAGE_PATH.test(parsed.pathname) &&
    parsed.searchParams.get("action")?.toLowerCase() === "openlayout" &&
    Boolean(parsed.searchParams.get("id"))
  );
}

/** "Town Hall 16" or "Builder Hall 10" from a share link's layout ID, or null if unrecognized. */
export function hallLabel(link: string): string | null {
  let id: string | null;
  try {
    id = new URL(link).searchParams.get("id");
  } catch {
    return null;
  }
  const match = id?.match(HALL_PREFIX);
  if (!match) return null;
  const level = Number(match[2]);
  if (level < 1) return null;
  return `${match[1]!.toUpperCase() === "TH" ? "Town Hall" : "Builder Hall"} ${level}`;
}

export function extractShareLinks(text: string): { links: string[]; remainder: string } {
  const links: string[] = [];

  const remainder = text.replace(
    LINK_FORMS,
    (match, masked?: string, bracketed?: string, bare?: string) => {
      const url = masked ?? bracketed ?? bare?.replace(TRAILING_PUNCTUATION, "") ?? "";
      if (!isShareLink(url)) return match;
      links.push(url);
      return "";
    },
  );

  return { links, remainder: remainder.trim() };
}
