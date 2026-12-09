from __future__ import annotations

import re
from urllib.parse import parse_qs, urlparse

SHARE_HOST = "link.clashofclans.com"
MAX_LINK_LENGTH = 512
LANGUAGE_PATH = re.compile(r"^/(?:[a-z]{2}(?:-[a-z]{2})?/?)?$", re.IGNORECASE)
URL_PATTERN = re.compile(r"https://link\.clashofclans\.com[^\s<>()*~|`\"']*", re.IGNORECASE)
TRAILING_PUNCTUATION = re.compile(r"[.,!?;:]+$")
HALL_PREFIX = re.compile(r"^(TH|BH)(\d{1,2}):", re.IGNORECASE)


def is_share_link(url: str) -> bool:
    if not url or len(url) > MAX_LINK_LENGTH:
        return False
    try:
        parsed = urlparse(url)
    except ValueError:
        return False

    if parsed.scheme != "https" or parsed.hostname != SHARE_HOST or parsed.port is not None:
        return False
    if not LANGUAGE_PATH.match(parsed.path or "/"):
        return False

    params = parse_qs(parsed.query)
    action = params.get("action", [""])[0].lower()
    layout_id = params.get("id", [""])[0]
    return action == "openlayout" and bool(layout_id)


def hall_label(link: str) -> str | None:
    try:
        params = parse_qs(urlparse(link).query)
    except ValueError:
        return None
    layout_id = params.get("id", [""])[0]
    match = HALL_PREFIX.match(layout_id)
    if not match:
        return None
    level = int(match.group(2))
    if level < 1:
        return None
    kind = "Town Hall" if match.group(1).upper() == "TH" else "Builder Hall"
    return f"{kind} {level}"


def extract_share_links_from_text(text: str) -> list[str]:
    """Extract valid Clash share links from text, rejoining URLs wrapped across lines."""
    # Join lines where a Clash URL was broken across a newline.
    joined = re.sub(
        r"(https://link\.clashofclans\.com[^\s]*)\r?\n([^\s]+)",
        r"\1\2",
        text,
        flags=re.IGNORECASE,
    )
    links: list[str] = []
    for match in URL_PATTERN.finditer(joined):
        candidate = TRAILING_PUNCTUATION.sub("", match.group(0))
        if is_share_link(candidate):
            links.append(candidate)
    return links
