from __future__ import annotations

import json
import sys
from pathlib import Path

import fitz
import httpx
import pytest
from starlette.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import app as parser_app
from discord_poster import PostContext, build_post_body, post_bases_to_discord
from extractor import ExtractedBase, ExtractedImage, extract_bases_from_pdf
from share_link import extract_share_links_from_text, hall_label, is_share_link

LINK_1 = "https://link.clashofclans.com/en?action=OpenLayout&id=TH16%3AWB%3AAAAA"
LINK_2 = "https://link.clashofclans.com/en?action=OpenLayout&id=TH16%3AHV%3ABBBBB"
LINK_3 = "https://link.clashofclans.com/en?action=OpenLayout&id=BH10%3ABB%3ACCCCC"


def _make_png(width: int, height: int, color: tuple[int, int, int]) -> bytes:
    pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, width, height), 0)
    pix.set_rect(pix.irect, color)
    return pix.tobytes("png")


def test_share_link_validation_and_hall_label() -> None:
    assert is_share_link(LINK_1)
    assert not is_share_link("https://example.com/?action=OpenLayout&id=TH16:WB:AAA")
    assert not is_share_link("http://link.clashofclans.com/en?action=OpenLayout&id=TH16:WB:AAA")
    assert hall_label(LINK_1) == "Town Hall 16"
    assert hall_label(LINK_3) == "Builder Hall 10"


def test_extract_line_wrapped_share_link() -> None:
    wrapped = "Base link:\nhttps://link.clashofclans.com/en?action=OpenLayout&\nid=TH16%3AWB%3AAAAA."
    assert extract_share_links_from_text(wrapped) == [LINK_1]


def test_extract_one_base_per_page_with_cover_and_annotations() -> None:
    img1 = _make_png(400, 300, (255, 0, 0))
    img2 = _make_png(400, 300, (0, 255, 0))
    cover_img = _make_png(500, 500, (10, 10, 10))

    doc = fitz.open()
    # Cover page: image, no Clash link -> should be skipped.
    p0 = doc.new_page(width=600, height=800)
    p0.insert_image(fitz.Rect(50, 50, 550, 550), stream=cover_img)
    p0.insert_text((50, 600), "TH16 War Pack")

    # Page 2: clickable link annotation + screenshot.
    p1 = doc.new_page(width=600, height=800)
    p1.insert_image(fitz.Rect(50, 50, 550, 450), stream=img1)
    p1.insert_text((50, 500), "Click here for Base 1")
    p1.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(50, 480, 250, 520), "uri": LINK_1})

    # Page 3: plain-text URL + screenshot.
    p2 = doc.new_page(width=600, height=800)
    p2.insert_image(fitz.Rect(50, 50, 550, 450), stream=img2)
    p2.insert_text((50, 500), LINK_2)

    bases = extract_bases_from_pdf(doc.tobytes())
    assert len(bases) == 2
    assert bases[0].link == LINK_1
    assert bases[0].image is not None and bases[0].image.data == img1
    assert bases[1].link == LINK_2
    assert bases[1].image is not None and bases[1].image.data == img2


def test_extract_multiple_bases_on_same_page_pairs_by_proximity() -> None:
    top_img = _make_png(320, 240, (200, 10, 10))
    bottom_img = _make_png(320, 240, (10, 10, 200))

    doc = fitz.open()
    page = doc.new_page(width=600, height=800)
    # Top base
    page.insert_image(fitz.Rect(50, 40, 400, 300), stream=top_img)
    page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(50, 310, 250, 340), "uri": LINK_1})
    # Bottom base
    page.insert_image(fitz.Rect(50, 420, 400, 680), stream=bottom_img)
    page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(50, 690, 250, 720), "uri": LINK_2})

    bases = extract_bases_from_pdf(doc.tobytes())
    assert len(bases) == 2
    assert bases[0].link == LINK_1
    assert bases[0].image is not None and bases[0].image.data == top_img
    assert bases[1].link == LINK_2
    assert bases[1].image is not None and bases[1].image.data == bottom_img


def test_recurring_logo_across_pages_is_ignored() -> None:
    logo = _make_png(200, 200, (128, 128, 128))
    base_a = _make_png(300, 200, (255, 0, 0))
    base_b = _make_png(300, 200, (0, 255, 0))
    base_c = _make_png(300, 200, (0, 0, 255))

    doc = fitz.open()
    # Insert the exact same logo xref on all 3 pages (large enough to pass MIN_IMAGE_DIM).
    logo_xref = 0
    for idx, (link, shot) in enumerate([(LINK_1, base_a), (LINK_2, base_b), (LINK_3, base_c)]):
        page = doc.new_page(width=600, height=800)
        if idx == 0:
            logo_xref = page.insert_image(fitz.Rect(10, 10, 590, 590), stream=logo)
        else:
            page.insert_image(fitz.Rect(10, 10, 590, 590), xref=logo_xref)
        page.insert_image(fitz.Rect(50, 400, 350, 600), stream=shot)
        page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(50, 620, 250, 650), "uri": link})

    bases = extract_bases_from_pdf(doc.tobytes())
    assert [b.link for b in bases] == [LINK_1, LINK_2, LINK_3]
    assert bases[0].image is not None and bases[0].image.data == base_a
    assert bases[1].image is not None and bases[1].image.data == base_b
    assert bases[2].image is not None and bases[2].image.data == base_c


def test_recurring_background_with_distinct_xrefs_is_ignored() -> None:
    bg = _make_png(600, 800, (20, 20, 80))
    base_a = _make_png(300, 200, (255, 0, 0))
    base_b = _make_png(300, 200, (0, 255, 0))
    base_c = _make_png(300, 200, (0, 0, 255))

    doc = fitz.open()
    for link, shot in [(LINK_1, base_a), (LINK_2, base_b), (LINK_3, base_c)]:
        page = doc.new_page(width=600, height=800)
        # Re-inserting via stream creates a distinct xref per page (like Canva exports).
        page.insert_image(fitz.Rect(0, 0, 600, 800), stream=bg)
        page.insert_image(fitz.Rect(50, 200, 550, 500), stream=shot)
        page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(50, 600, 250, 630), "uri": link})

    bases = extract_bases_from_pdf(doc.tobytes())
    assert [b.link for b in bases] == [LINK_1, LINK_2, LINK_3]
    assert bases[0].image is not None and bases[0].image.data == base_a
    assert bases[1].image is not None and bases[1].image.data == base_b
    assert bases[2].image is not None and bases[2].image.data == base_c


def test_unique_full_page_background_is_ignored_when_base_image_exists() -> None:
    bg = _make_png(600, 800, (30, 30, 90))
    shot = _make_png(300, 200, (255, 128, 0))

    doc = fitz.open()
    page = doc.new_page(width=600, height=800)
    page.insert_image(fitz.Rect(0, 0, 600, 800), stream=bg)
    page.insert_image(fitz.Rect(50, 200, 550, 500), stream=shot)
    page.insert_link({"kind": fitz.LINK_URI, "from": fitz.Rect(50, 600, 250, 630), "uri": LINK_1})

    bases = extract_bases_from_pdf(doc.tobytes())
    assert len(bases) == 1
    assert bases[0].image is not None and bases[0].image.data == shot


def test_build_post_body_matches_worker_format() -> None:
    body = build_post_body(LINK_1, "42", "ivo922", "2026-11-18T17:40:00.000Z", "base.png")
    embed = body["embeds"][0]
    assert embed["title"] == "Town Hall 16"
    assert embed["image"] == {"url": "attachment://base.png"}
    assert embed["footer"] == {"text": "Posted by ivo922 • 0 downloads"}
    assert embed["fields"] == [{"name": "Used by", "value": "Nobody yet"}]
    buttons = body["components"][0]["components"]
    assert buttons[0]["url"] == LINK_1
    assert buttons[1]["custom_id"] == "base:claim:42"
    assert body["allowed_mentions"] == {"parse": []}


@pytest.mark.anyio
async def test_post_bases_uses_patch_then_followup() -> None:
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        return httpx.Response(200, json={"id": "msg"})

    ctx = PostContext("900", "tok", "42", "ivo922", "2026-11-18T17:40:00.000Z")
    bases = [
        ExtractedBase(LINK_1, ExtractedImage("base.png", "image/png", b"img1"), page=1),
        ExtractedBase(LINK_2, None, page=2),
    ]
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        posted = await post_bases_to_discord(client, ctx, bases)

    assert posted == 2
    assert calls == [
        ("PATCH", "/api/v10/webhooks/900/tok/messages/@original"),
        ("POST", "/api/v10/webhooks/900/tok"),
    ]


@pytest.mark.anyio
async def test_post_empty_bases_deletes_original_and_reports_ephemerally() -> None:
    calls: list[tuple[str, str, bytes]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path, request.content))
        return httpx.Response(204)

    ctx = PostContext("900", "tok", "42", "ivo922", "2026-11-18T17:40:00.000Z")
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        posted = await post_bases_to_discord(client, ctx, [])

    assert posted == 0
    assert calls[0][:2] == ("DELETE", "/api/v10/webhooks/900/tok/messages/@original")
    assert calls[1][:2] == ("POST", "/api/v10/webhooks/900/tok")
    assert json.loads(calls[1][2])["flags"] == 64


def test_app_auth_and_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PDF_PARSER_SECRET", "top-secret")
    client = TestClient(parser_app.app)

    assert client.get("/health").status_code == 200
    assert client.post("/parse", json={}).status_code == 401
    assert client.post("/parse", headers={"Authorization": "Bearer wrong"}, json={}).status_code == 401

    bad_host = client.post(
        "/parse",
        headers={"Authorization": "Bearer top-secret"},
        json={
            "pdfUrl": "https://evil.example/pack.pdf",
            "applicationId": "900",
            "interactionToken": "tok",
            "posterId": "1",
            "posterName": "ivo922",
            "postedAt": "2026-11-18T17:40:00.000Z",
        },
    )
    assert bad_host.status_code == 400
