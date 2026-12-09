from __future__ import annotations

import hmac
import logging
import os
from urllib.parse import urlparse

import httpx
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from discord_poster import PostContext, post_bases_to_discord, report_error_to_discord
from extractor import extract_bases_from_pdf

logger = logging.getLogger("pdf-parser")
logging.basicConfig(level=logging.INFO)

ALLOWED_PDF_HOSTS = {"cdn.discordapp.com", "media.discordapp.net"}
MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_BASES_PER_PDF = 25


def _is_allowed_pdf_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    return parsed.scheme == "https" and parsed.hostname in ALLOWED_PDF_HOSTS


def _authorized(request: Request, expected_secret: str) -> bool:
    if not expected_secret:
        return False
    header = request.headers.get("authorization", "")
    prefix = "Bearer "
    if not header.startswith(prefix):
        return False
    provided = header[len(prefix) :].strip()
    return hmac.compare_digest(provided, expected_secret)


async def _download_pdf(client: httpx.AsyncClient, url: str) -> bytes:
    chunks: list[bytes] = []
    total = 0
    async with client.stream("GET", url, timeout=30.0) as response:
        response.raise_for_status()
        declared = response.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > MAX_PDF_BYTES:
            raise ValueError("PDF exceeds 25 MB limit.")
        async for chunk in response.aiter_bytes():
            total += len(chunk)
            if total > MAX_PDF_BYTES:
                raise ValueError("PDF exceeds 25 MB limit.")
            chunks.append(chunk)
    return b"".join(chunks)


async def health(_request: Request) -> JSONResponse:
    return JSONResponse({"status": "ok"})


async def parse_pack(request: Request) -> JSONResponse:
    secret = os.environ.get("PDF_PARSER_SECRET", "").strip()
    if not secret:
        logger.error("PDF_PARSER_SECRET is not configured")
        return JSONResponse({"error": "Service not configured"}, status_code=500)
    if not _authorized(request, secret):
        return JSONResponse({"error": "Unauthorized"}, status_code=401)

    try:
        payload = await request.json()
    except Exception:
        return JSONResponse({"error": "Invalid JSON"}, status_code=400)

    required = ("pdfUrl", "applicationId", "interactionToken", "posterId", "posterName", "postedAt")
    if not isinstance(payload, dict) or any(not isinstance(payload.get(k), str) or not payload[k] for k in required):
        return JSONResponse({"error": "Missing required fields"}, status_code=400)

    pdf_url: str = payload["pdfUrl"]
    if not _is_allowed_pdf_url(pdf_url):
        return JSONResponse({"error": "PDF URL host is not allowed"}, status_code=400)

    ctx = PostContext(
        application_id=payload["applicationId"],
        interaction_token=payload["interactionToken"],
        poster_id=payload["posterId"],
        poster_name=payload["posterName"],
        posted_at=payload["postedAt"],
    )

    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            pdf_bytes = await _download_pdf(client, pdf_url)
            bases = extract_bases_from_pdf(pdf_bytes, max_bases=MAX_BASES_PER_PDF)
        except ValueError as err:
            await report_error_to_discord(client, ctx, str(err))
            return JSONResponse({"posted": 0, "error": str(err)})
        except Exception:
            logger.exception("Failed to download or parse PDF")
            await report_error_to_discord(client, ctx, "I couldn't read that PDF. Make sure it's a valid PDF file.")
            return JSONResponse({"posted": 0, "error": "parse_failed"})

        try:
            posted = await post_bases_to_discord(client, ctx, bases)
        except Exception:
            logger.exception("Failed to post bases to Discord")
            return JSONResponse({"error": "Failed to post bases"}, status_code=502)

    return JSONResponse({"posted": posted})


app = Starlette(
    routes=[
        Route("/health", health, methods=["GET"]),
        Route("/parse", parse_pack, methods=["POST"]),
    ]
)
