from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from plutus.parsers.ocr.base import OcrCharBox, OcrPageResult

# GlyphKey = (fontname, glyph_id) where glyph_id is e.g. "cid:125" or "tok:A"
GlyphKey = tuple[str, str]

_PUNCT_TABLE = str.maketrans(
    {
        "（": "(",
        "）": ")",
        "：": ":",
        "，": ",",
        "\u2212": "-",  # Unicode minus
        "\u2013": "-",  # en-dash
        "\u2014": "-",  # em-dash
        "\uff0d": "-",  # full-width hyphen-minus
    }
)


def normalize_ocr_char(ch: str) -> str:
    return ch.translate(_PUNCT_TABLE)


@dataclass(frozen=True)
class PdfGlyph:
    key: GlyphKey
    raw_text: str
    page_index: int
    x0: float
    top: float
    x1: float
    bottom: float
    nx0: float
    ntop: float
    nx1: float
    nbottom: float

    @property
    def width(self) -> float:
        return self.x1 - self.x0

    @property
    def height(self) -> float:
        return self.bottom - self.top

    @property
    def cy(self) -> float:
        return 0.5 * (self.top + self.bottom)

    @property
    def ncx(self) -> float:
        return 0.5 * (self.nx0 + self.nx1)

    @property
    def ncy(self) -> float:
        return 0.5 * (self.ntop + self.nbottom)

    @property
    def nwidth(self) -> float:
        return max(self.nx1 - self.nx0, 1e-6)

    @property
    def nheight(self) -> float:
        return max(self.nbottom - self.ntop, 1e-6)


@dataclass(frozen=True)
class GlyphSpan:
    page_index: int
    glyphs: tuple[PdfGlyph, ...]
    nx0: float
    ntop: float
    nx1: float
    nbottom: float

    @classmethod
    def from_glyphs(cls, glyphs: Sequence[PdfGlyph]) -> GlyphSpan:
        gs = tuple(glyphs)
        return cls(
            page_index=gs[0].page_index,
            glyphs=gs,
            nx0=min(g.nx0 for g in gs),
            ntop=min(g.ntop for g in gs),
            nx1=max(g.nx1 for g in gs),
            nbottom=max(g.nbottom for g in gs),
        )


@dataclass
class GlyphMapResult:
    mapping: dict[GlyphKey, str]
    confidence: dict[GlyphKey, float]
    vote_counts: dict[GlyphKey, int]
    low_confidence_keys: set[GlyphKey] = field(default_factory=set)
    warnings: list[str] = field(default_factory=list)

    def decode_key(self, key: GlyphKey) -> str:
        if key in self.low_confidence_keys:
            return "\ufffd"
        return self.mapping.get(key, "\ufffd")

    def decode_glyphs(self, glyphs: Sequence[PdfGlyph]) -> str:
        return "".join(self.decode_key(g.key) for g in glyphs)


def extract_font_unichr_to_cid(pdf: Any) -> dict[str, dict[str, int]]:
    """Build {basefont_name: {mapped_char: int_cid}} from embedded PDF font resources."""
    from pdfminer.pdfinterp import PDFResourceManager
    from pdfminer.pdfpage import PDFPage
    from pdfminer.pdftypes import resolve1

    result: dict[str, dict[str, int]] = {}
    rsrcmgr = PDFResourceManager()
    for page in PDFPage.create_pages(pdf.doc):
        resources = resolve1(page.resources) or {}
        fonts = resolve1(resources.get("Font", {})) or {}
        for _tag, font_ref in fonts.items():
            spec = resolve1(font_ref)
            if not isinstance(spec, dict):
                continue
            font = rsrcmgr.get_font(None, spec)
            basefont = getattr(font, "basefont", None)
            umap = getattr(font, "unicode_map", None)
            cid2u = getattr(umap, "cid2unichr", None) if umap else None
            if basefont and isinstance(cid2u, dict) and basefont not in result:
                # Only invert if 1-to-1 injective; otherwise keep empty so raw text fallback is used.
                if len(set(cid2u.values())) == len(cid2u):
                    result[basefont] = {u: int(cid) for cid, u in cid2u.items()}
    return result


def resolve_glyph_key(
    fontname: str,
    raw_text: str,
    unichr_to_cid: dict[str, dict[str, int]] | None = None,
) -> GlyphKey:
    if raw_text.startswith("(cid:") and raw_text.endswith(")"):
        return (fontname, f"cid:{raw_text[5:-1]}")
    if unichr_to_cid and fontname in unichr_to_cid and raw_text in unichr_to_cid[fontname]:
        return (fontname, f"cid:{unichr_to_cid[fontname][raw_text]}")
    return (fontname, f"tok:{raw_text}")


def page_chars_to_glyphs(
    page: Any,
    page_index: int,
    unichr_to_cid: dict[str, dict[str, int]] | None = None,
) -> list[PdfGlyph]:
    width = float(page.width)
    height = float(page.height)
    glyphs: list[PdfGlyph] = []
    for ch in page.chars:
        raw_text = str(ch.get("text", ""))
        if not raw_text:
            continue
        fontname = str(ch.get("fontname", ""))
        x0 = float(ch["x0"])
        top = float(ch["top"])
        x1 = float(ch["x1"])
        bottom = float(ch["bottom"])
        key = resolve_glyph_key(fontname, raw_text, unichr_to_cid)
        glyphs.append(
            PdfGlyph(
                key=key,
                raw_text=raw_text,
                page_index=page_index,
                x0=x0,
                top=top,
                x1=x1,
                bottom=bottom,
                nx0=x0 / width,
                ntop=top / height,
                nx1=x1 / width,
                nbottom=bottom / height,
            )
        )
    return glyphs


def build_spans_from_glyphs(
    glyphs: Sequence[PdfGlyph],
    vertical_rulings: Sequence[tuple[float, float, float]] = (),
) -> list[GlyphSpan]:
    """
    Group page glyphs into horizontal spans separated by vertical table rulings or wide gaps.
    `vertical_rulings` holds (x, top, bottom) in PDF point coordinates.
    """
    if not glyphs:
        return []

    sorted_by_y = sorted(glyphs, key=lambda g: (g.cy, g.x0))
    lines: list[list[PdfGlyph]] = []
    line_cys: list[float] = []

    for g in sorted_by_y:
        placed = False
        tol = max(g.height, 4.0) * 0.48
        for idx in range(len(lines) - 1, max(-1, len(lines) - 6), -1):
            if abs(g.cy - line_cys[idx]) <= tol:
                lines[idx].append(g)
                # Running mean of cy
                n = len(lines[idx])
                line_cys[idx] = line_cys[idx] + (g.cy - line_cys[idx]) / n
                placed = True
                break
        if not placed:
            lines.append([g])
            line_cys.append(g.cy)

    spans: list[GlyphSpan] = []
    for line_glyphs, lcy in zip(lines, line_cys, strict=True):
        row = sorted(line_glyphs, key=lambda g: g.x0)
        active_vx = [
            vx
            for vx, vtop, vbot in vertical_rulings
            if (vtop - 2.0) <= lcy <= (vbot + 2.0)
        ]
        cur: list[PdfGlyph] = [row[0]]
        for prev, curr in zip(row, row[1:], strict=False):
            gap = curr.x0 - prev.x1
            crossed_ruling = any((prev.x1 - 1.5) <= vx <= (curr.x0 + 1.5) for vx in active_vx)
            wide_gap = gap > max(prev.height, curr.height, 4.0) * 0.65
            if crossed_ruling or wide_gap:
                spans.append(GlyphSpan.from_glyphs(cur))
                cur = [curr]
            else:
                cur.append(curr)
        if cur:
            spans.append(GlyphSpan.from_glyphs(cur))

    return spans


def _interval_overlap(a0: float, a1: float, b0: float, b1: float) -> float:
    return max(0.0, min(a1, b1) - max(a0, b0))


def _collect_span_ocr_chars(span: GlyphSpan, ocr_page: OcrPageResult) -> tuple[list[OcrCharBox], float]:
    span_h = max(span.nbottom - span.ntop, 1e-5)
    span_w = max(span.nx1 - span.nx0, 1e-5)
    avg_gw = sum(g.nwidth for g in span.glyphs) / len(span.glyphs)
    x_pad = avg_gw * 0.45

    matched_blocks = []
    for blk in ocr_page.blocks:
        blk_h = max(blk.bottom - blk.top, 1e-5)
        v_ov = _interval_overlap(span.ntop, span.nbottom, blk.top, blk.bottom)
        if v_ov / min(span_h, blk_h) < 0.38:
            continue
        blk_w = max(blk.x1 - blk.x0, 1e-5)
        h_ov = _interval_overlap(span.nx0 - x_pad * 0.5, span.nx1 + x_pad * 0.5, blk.x0, blk.x1)
        if h_ov / min(span_w, blk_w) < 0.30:
            continue
        matched_blocks.append(blk)

    if not matched_blocks:
        return [], 0.0

    matched_blocks.sort(key=lambda b: b.x0)
    chars: list[OcrCharBox] = []
    conf_sum = 0.0
    for blk in matched_blocks:
        conf_sum += max(blk.confidence, 0.2)
        if blk.chars:
            # If the block fits wholly inside the span (with tolerance), keep all chars;
            # otherwise slice chars whose horizontal center falls within the span.
            if blk.x0 >= span.nx0 - x_pad and blk.x1 <= span.nx1 + x_pad:
                chars.extend(blk.chars)
            else:
                for c in blk.chars:
                    cx = 0.5 * (c.x0 + c.x1)
                    if (span.nx0 - x_pad) <= cx <= (span.nx1 + x_pad):
                        chars.append(c)
        else:
            # Fallback if synthetic test block did not supply per-char boxes: synthesize evenly spaced boxes
            text = blk.text
            if text:
                step = (blk.x1 - blk.x0) / len(text)
                for idx, ch in enumerate(text):
                    cx0 = blk.x0 + idx * step
                    cx1 = cx0 + step
                    cx = 0.5 * (cx0 + cx1)
                    if (span.nx0 - x_pad) <= cx <= (span.nx1 + x_pad):
                        chars.append(OcrCharBox(ch=ch, x0=cx0, top=blk.top, x1=cx1, bottom=blk.bottom))

    avg_conf = conf_sum / len(matched_blocks)
    return chars, avg_conf


def _align_by_geometry_dp(glyphs: Sequence[PdfGlyph], chars: Sequence[OcrCharBox]) -> list[tuple[int, int]]:
    """Monotonic sequence alignment matching glyphs to OCR char boxes by horizontal proximity."""
    m = len(glyphs)
    n = len(chars)
    if m == 0 or n == 0:
        return []

    # Maximize total similarity score via DP
    neg_inf = -1e9
    dp = [[0.0] * (n + 1) for _ in range(m + 1)]
    choice = [[0] * (n + 1) for _ in range(m + 1)]  # 1: match, 2: skip glyph, 3: skip char

    for i in range(1, m + 1):
        g = glyphs[i - 1]
        max_dist = max(g.nwidth * 0.95, 0.008)
        for j in range(1, n + 1):
            c = chars[j - 1]
            ccx = 0.5 * (c.x0 + c.x1)
            dist = abs(g.ncx - ccx)

            # Skip glyph or skip char
            best = dp[i - 1][j]
            act = 2
            if dp[i][j - 1] > best:
                best = dp[i][j - 1]
                act = 3

            if dist <= max_dist:
                sim = 1.0 - (dist / max_dist) * 0.5
                cand = dp[i - 1][j - 1] + sim
                if cand >= best and cand > neg_inf:
                    best = cand
                    act = 1

            dp[i][j] = best
            choice[i][j] = act

    pairs: list[tuple[int, int]] = []
    i, j = m, n
    while i > 0 and j > 0:
        act = choice[i][j]
        if act == 1:
            pairs.append((i - 1, j - 1))
            i -= 1
            j -= 1
        elif act == 2:
            i -= 1
        else:
            j -= 1
    pairs.reverse()
    return pairs


def build_glyph_map(
    spans_by_page: dict[int, Sequence[GlyphSpan]],
    ocr_by_page: dict[int, OcrPageResult],
    min_confidence: float = 0.5,
) -> GlyphMapResult:
    weighted_votes: dict[GlyphKey, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    raw_counts: dict[GlyphKey, Counter[str]] = defaultdict(Counter)
    all_seen_keys: set[GlyphKey] = set()

    for page_idx, spans in spans_by_page.items():
        ocr_page = ocr_by_page.get(page_idx)
        for span in spans:
            for g in span.glyphs:
                all_seen_keys.add(g.key)
            if ocr_page is None:
                continue

            ocr_chars, conf = _collect_span_ocr_chars(span, ocr_page)
            if not ocr_chars:
                continue

            norm_chars = [
                OcrCharBox(
                    ch=normalize_ocr_char(c.ch),
                    x0=c.x0,
                    top=c.top,
                    x1=c.x1,
                    bottom=c.bottom,
                )
                for c in ocr_chars
                if len(normalize_ocr_char(c.ch)) == 1
            ]

            m = len(span.glyphs)
            n = len(norm_chars)
            if n == 0:
                continue

            if m == n:
                w = 2.0 * conf
                for g, c in zip(span.glyphs, norm_chars, strict=True):
                    weighted_votes[g.key][c.ch] += w
                    raw_counts[g.key][c.ch] += 1
            else:
                no_space = [c for c in norm_chars if c.ch != " "]
                if len(no_space) == m:
                    w = 1.5 * conf
                    for g, c in zip(span.glyphs, no_space, strict=True):
                        weighted_votes[g.key][c.ch] += w
                        raw_counts[g.key][c.ch] += 1
                else:
                    w = 0.6 * conf
                    for gi, cj in _align_by_geometry_dp(span.glyphs, norm_chars):
                        ch = norm_chars[cj].ch
                        if ch == " " and span.glyphs[gi].width > span.glyphs[gi].height * 0.75:
                            continue
                        weighted_votes[span.glyphs[gi].key][ch] += w
                        raw_counts[span.glyphs[gi].key][ch] += 1

    mapping: dict[GlyphKey, str] = {}
    confidence: dict[GlyphKey, float] = {}
    vote_counts: dict[GlyphKey, int] = {}
    low_conf: set[GlyphKey] = set()
    warnings: list[str] = []

    for key in sorted(all_seen_keys):
        candidates = weighted_votes.get(key)
        if not candidates:
            low_conf.add(key)
            vote_counts[key] = 0
            confidence[key] = 0.0
            warnings.append(f"Unmapped glyph {key[0]}:{key[1]} (0 OCR votes)")
            continue

        best_ch, best_w = max(candidates.items(), key=lambda kv: (kv[1], raw_counts[key][kv[0]]))
        total_w = sum(candidates.values())
        share = best_w / total_w if total_w > 0 else 0.0
        total_cnt = sum(raw_counts[key].values())

        mapping[key] = best_ch
        confidence[key] = share
        vote_counts[key] = total_cnt

        if share < min_confidence:
            low_conf.add(key)
            warnings.append(
                f"Low-confidence glyph {key[0]}:{key[1]} -> {best_ch!r} "
                f"(share={share:.2f}, total_votes={total_cnt})"
            )

    return GlyphMapResult(
        mapping=mapping,
        confidence=confidence,
        vote_counts=vote_counts,
        low_confidence_keys=low_conf,
        warnings=warnings,
    )
