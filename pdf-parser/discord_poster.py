from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import Any

import httpx

from extractor import ExtractedBase, ExtractedImage
from share_link import hall_label

DISCORD_API_BASE = "https://discord.com/api/v10"
USER_AGENT = "DiscordBot (discord-base-bot-pdf-parser, 1.0.0)"
ACCENT_COLOR = 0xE8A33D
CLAIM_BUTTON_PREFIX = "base:claim:"
EPHEMERAL_FLAG = 64
MAX_RATE_LIMIT_WAIT_S = 10.0


@dataclass(frozen=True)
class PostContext:
    application_id: str
    interaction_token: str
    poster_id: str
    poster_name: str
    posted_at: str


def build_post_body(
    link: str,
    poster_id: str,
    poster_name: str,
    posted_at: str,
    image_name: str | None = None,
) -> dict[str, Any]:
    """Match src/post.ts buildPost() so claims and Delete base post work identically."""
    embed: dict[str, Any] = {
        "color": ACCENT_COLOR,
        "fields": [{"name": "Used by", "value": "Nobody yet"}],
        "footer": {"text": f"Posted by {poster_name} • 0 downloads"},
        "timestamp": posted_at,
    }
    title = hall_label(link)
    if title:
        embed["title"] = title
    if image_name:
        embed["image"] = {"url": f"attachment://{image_name}"}

    body: dict[str, Any] = {
        "embeds": [embed],
        "components": [
            {
                "type": 1,  # ActionRow
                "components": [
                    {
                        "type": 2,  # Button
                        "style": 5,  # Link
                        "label": "Open Link",
                        "emoji": {"name": "🔗"},
                        "url": link,
                    },
                    {
                        "type": 2,  # Button
                        "style": 2,  # Secondary
                        "label": "I will use this base (0)",
                        "emoji": {"name": "✅"},
                        "custom_id": f"{CLAIM_BUTTON_PREFIX}{poster_id}",
                    },
                ],
            }
        ],
        "allowed_mentions": {"parse": []},
    }
    if image_name:
        body["attachments"] = [{"id": 0, "filename": image_name}]
    return body


async def _discord_request(
    client: httpx.AsyncClient,
    method: str,
    path: str,
    *,
    body: dict[str, Any] | None = None,
    image: ExtractedImage | None = None,
) -> None:
    url = f"{DISCORD_API_BASE}{path}"
    headers = {"User-Agent": USER_AGENT}

    for attempt in range(3):
        if image is not None:
            response = await client.request(
                method,
                url,
                headers=headers,
                data={"payload_json": json.dumps(body or {})},
                files={"files[0]": (image.name, image.data, image.content_type)},
            )
        elif body is not None:
            response = await client.request(method, url, headers=headers, json=body)
        else:
            response = await client.request(method, url, headers=headers)

        if response.status_code == 429 and attempt < 2:
            try:
                retry_after = float(response.json().get("retry_after", 1.0))
            except Exception:
                retry_after = 1.0
            await asyncio.sleep(min(max(retry_after, 0.25), MAX_RATE_LIMIT_WAIT_S))
            continue

        if response.is_success:
            return

        raise RuntimeError(f"Discord API {method} {path} failed ({response.status_code}): {response.text[:200]}")


async def post_bases_to_discord(
    client: httpx.AsyncClient,
    ctx: PostContext,
    bases: list[ExtractedBase],
) -> int:
    original_path = f"/webhooks/{ctx.application_id}/{ctx.interaction_token}/messages/@original"
    followup_path = f"/webhooks/{ctx.application_id}/{ctx.interaction_token}"

    if not bases:
        await _safe_delete_original(client, original_path)
        await _discord_request(
            client,
            "POST",
            followup_path,
            body={"content": "No Clash of Clans base links were found in that PDF.", "flags": EPHEMERAL_FLAG},
        )
        return 0

    for index, base in enumerate(bases):
        image = base.image
        payload = build_post_body(
            link=base.link,
            poster_id=ctx.poster_id,
            poster_name=ctx.poster_name,
            posted_at=ctx.posted_at,
            image_name=image.name if image else None,
        )
        if index == 0:
            await _discord_request(client, "PATCH", original_path, body=payload, image=image)
        else:
            await _discord_request(client, "POST", followup_path, body=payload, image=image)

    return len(bases)


async def report_error_to_discord(client: httpx.AsyncClient, ctx: PostContext, message: str) -> None:
    original_path = f"/webhooks/{ctx.application_id}/{ctx.interaction_token}/messages/@original"
    followup_path = f"/webhooks/{ctx.application_id}/{ctx.interaction_token}"
    await _safe_delete_original(client, original_path)
    await _discord_request(
        client,
        "POST",
        followup_path,
        body={"content": message, "flags": EPHEMERAL_FLAG},
    )


async def _safe_delete_original(client: httpx.AsyncClient, original_path: str) -> None:
    try:
        await _discord_request(client, "DELETE", original_path)
    except Exception:
        pass
