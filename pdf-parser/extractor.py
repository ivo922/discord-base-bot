from __future__ import annotations

import math
from dataclasses import dataclass

import fitz

from share_link import extract_share_links_from_text, is_share_link

MIN_IMAGE_DIM = 150
MAX_ASPECT_RATIO = 5.0
BACKGROUND_COVERAGE_THRESHOLD = 0.85
MAX_RAW_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_DISCORD_UPLOAD_BYTES = 25 * 1024 * 1024

DIRECT_FORMATS: dict[str, tuple[str, str]] = {
    "png": ("base.png", "image/png"),
    "jpeg": ("base.jpg", "image/jpeg"),
    "jpg": ("base.jpg", "image/jpeg"),
    "webp": ("base.webp", "image/webp"),
    "gif": ("base.gif", "image/gif"),
}


@dataclass(frozen=True)
class ExtractedImage:
    name: str
    content_type: str
    data: bytes


@dataclass(frozen=True)
class ExtractedBase:
    link: str
    image: ExtractedImage | None
    page: int


@dataclass(frozen=True)
class _LocatedLink:
    url: str
    rect: fitz.Rect


@dataclass(frozen=True)
class _LocatedImage:
    xref: int
    rect: fitz.Rect
    width: int
    height: int

    @property
    def bbox_area(self) -> float:
        return max(0.0, self.rect.width) * max(0.0, self.rect.height)


def _rect_distance(a: fitz.Rect, b: fitz.Rect) -> float:
    """Shortest Euclidean distance between two rectangles (0 if overlapping)."""
    dx = max(a.x0 - b.x1, b.x0 - a.x1, 0.0)
    dy = max(a.y0 - b.y1, b.y0 - a.y1, 0.0)
    return math.hypot(dx, dy)


def _center_distance(a: fitz.Rect, b: fitz.Rect) -> float:
    ax = (a.x0 + a.x1) / 2
    ay = (a.y0 + a.y1) / 2
    bx = (b.x0 + b.x1) / 2
    by = (b.y0 + b.y1) / 2
    return math.hypot(ax - bx, ay - by)


def _extract_page_links(page: fitz.Page) -> list[_LocatedLink]:
    found: list[_LocatedLink] = []
    seen_urls: set[str] = set()

    # 1. Clickable URI annotations (e.g. "Base Link" buttons or linked text).
    for link in page.get_links():
        uri = link.get("uri")
        if not isinstance(uri, str):
            continue
        url = uri.strip()
        if is_share_link(url) and url not in seen_urls:
            seen_urls.add(url)
            rect = fitz.Rect(link["from"]) if "from" in link else fitz.Rect(0, 0, 0, 0)
            found.append(_LocatedLink(url=url, rect=rect))

    # 2. Visible text links not already captured by annotations.
    for block in page.get_text("blocks"):
        if len(block) < 5 or not isinstance(block[4], str):
            continue
        block_rect = fitz.Rect(block[0], block[1], block[2], block[3])
        for url in extract_share_links_from_text(block[4]):
            if url not in seen_urls:
                seen_urls.add(url)
                found.append(_LocatedLink(url=url, rect=block_rect))

    # Reading order: top-to-bottom, then left-to-right.
    found.sort(key=lambda item: (round(item.rect.y0, 1), round(item.rect.x0, 1)))
    return found


def _is_candidate_image(width: int, height: int) -> bool:
    if width < MIN_IMAGE_DIM or height < MIN_IMAGE_DIM:
        return False
    ratio = max(width / height, height / width)
    return ratio <= MAX_ASPECT_RATIO


def _recurring_digests(doc: fitz.Document) -> set[bytes]:
    """Identify image content digests repeated across >50% of pages (backgrounds, logos, watermarks)."""
    page_count = len(doc)
    if page_count < 3:
        return set()
    counts: dict[bytes, int] = {}
    for page in doc:
        page_digests = {
            info["digest"]
            for info in page.get_image_info(hashes=True, xrefs=True)
            if isinstance(info.get("digest"), bytes) and info.get("xref", 0) > 0
        }
        for digest in page_digests:
            counts[digest] = counts.get(digest, 0) + 1
    threshold = page_count / 2
    return {digest for digest, count in counts.items() if count > threshold}


def _extract_page_images(page: fitz.Page, ignored_digests: set[bytes]) -> list[_LocatedImage]:
    images: list[_LocatedImage] = []
    seen_xrefs: set[int] = set()
    for info in page.get_image_info(hashes=True, xrefs=True):
        xref = info.get("xref")
        digest = info.get("digest")
        if not isinstance(xref, int) or xref <= 0 or xref in seen_xrefs:
            continue
        if isinstance(digest, bytes) and digest in ignored_digests:
            continue
        width = int(info.get("width", 0))
        height = int(info.get("height", 0))
        if not _is_candidate_image(width, height):
            continue
        bbox = info.get("bbox")
        rect = fitz.Rect(bbox) if bbox else fitz.Rect(0, 0, width, height)
        seen_xrefs.add(xref)
        images.append(_LocatedImage(xref=xref, rect=rect, width=width, height=height))

    # Drop full-page background images when smaller foreground images exist on the same page.
    page_area = max(1.0, page.rect.width * page.rect.height)
    foreground = [img for img in images if (img.bbox_area / page_area) < BACKGROUND_COVERAGE_THRESHOLD]
    return foreground if foreground else images


def _load_image_bytes(doc: fitz.Document, xref: int) -> ExtractedImage | None:
    raw = doc.extract_image(xref)
    if raw:
        ext = str(raw.get("ext", "")).lower()
        smask = int(raw.get("smask", 0) or 0)
        colorspace = int(raw.get("cs-name", 0) == "DeviceCMYK")
        data = raw.get("image")
        if (
            ext in DIRECT_FORMATS
            and smask == 0
            and not colorspace
            and isinstance(data, (bytes, bytearray))
            and len(data) <= MAX_RAW_UPLOAD_BYTES
        ):
            name, content_type = DIRECT_FORMATS[ext]
            return ExtractedImage(name=name, content_type=content_type, data=bytes(data))

    # Fallback: decode via Pixmap (handles FlateDecode, CMYK, SMask, JP2, oversized PNGs).
    pix = fitz.Pixmap(doc, xref)
    if pix.n - pix.alpha > 3:  # CMYK or other non-RGB colorspace
        pix = fitz.Pixmap(fitz.csRGB, pix)
    if pix.alpha:
        pix = fitz.Pixmap(fitz.csRGB, pix)

    png_bytes = pix.tobytes("png")
    if len(png_bytes) <= MAX_RAW_UPLOAD_BYTES:
        return ExtractedImage(name="base.png", content_type="image/png", data=png_bytes)

    jpg_bytes = pix.tobytes("jpeg", jpg_quality=90)
    if len(jpg_bytes) <= MAX_DISCORD_UPLOAD_BYTES:
        return ExtractedImage(name="base.jpg", content_type="image/jpeg", data=jpg_bytes)

    return None


def _pair_links_and_images(
    links: list[_LocatedLink],
    images: list[_LocatedImage],
) -> list[tuple[_LocatedLink, _LocatedImage | None]]:
    if not links:
        return []
    if not images:
        return [(link, None) for link in links]

    # Single base on the page: pick the largest image by rendered area.
    if len(links) == 1:
        best = max(images, key=lambda img: (img.bbox_area, img.width * img.height))
        return [(links[0], best)]

    # Multiple bases on the page: greedy closest-pair matching so each image is used at most once.
    candidates: list[tuple[float, float, int, int]] = []
    for li, link in enumerate(links):
        for ii, img in enumerate(images):
            edge_dist = _rect_distance(link.rect, img.rect)
            center_dist = _center_distance(link.rect, img.rect)
            candidates.append((edge_dist, center_dist, li, ii))

    candidates.sort(key=lambda item: (item[0], item[1]))
    assigned_image: dict[int, _LocatedImage] = {}
    used_images: set[int] = set()
    for _, _, li, ii in candidates:
        if li in assigned_image or ii in used_images:
            continue
        assigned_image[li] = images[ii]
        used_images.add(ii)

    return [(link, assigned_image.get(li)) for li, link in enumerate(links)]


def extract_bases_from_pdf(pdf_bytes: bytes, max_bases: int = 25) -> list[ExtractedBase]:
    """Extract (Clash link, image) pairs from a PDF with 1 or more bases per page."""
    bases: list[ExtractedBase] = []
    seen_links: set[str] = set()

    with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
        ignored_digests = _recurring_digests(doc)

        for page_index, page in enumerate(doc):
            links = [link for link in _extract_page_links(page) if link.url not in seen_links]
            if not links:
                continue

            images = _extract_page_images(page, ignored_digests)
            for link, image in _pair_links_and_images(links, images):
                if link.url in seen_links:
                    continue
                seen_links.add(link.url)
                extracted_image = _load_image_bytes(doc, image.xref) if image else None
                bases.append(ExtractedBase(link=link.url, image=extracted_image, page=page_index + 1))
                if len(bases) >= max_bases:
                    return bases

    return bases
