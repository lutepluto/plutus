from __future__ import annotations

from plutus.parsers.glyphmap import GlyphSpan, PdfGlyph, build_glyph_map
from plutus.parsers.ocr.base import OcrPageResult, OcrTextBlock


def _make_row_span(
    page_idx: int,
    row_idx: int,
    cids: list[int],
    x_start: float = 0.1,
    char_w: float = 0.03,
) -> tuple[GlyphSpan, tuple[float, float, float, float]]:
    top = 0.1 + row_idx * 0.05
    bottom = top + 0.02
    glyphs: list[PdfGlyph] = []
    for i, cid in enumerate(cids):
        nx0 = x_start + i * char_w
        nx1 = nx0 + char_w
        glyphs.append(
            PdfGlyph(
                key=("F1", f"cid:{cid}"),
                raw_text=f"(cid:{cid})",
                page_index=page_idx,
                x0=nx0 * 595,
                top=top * 842,
                x1=nx1 * 595,
                bottom=bottom * 842,
                nx0=nx0,
                ntop=top,
                nx1=nx1,
                nbottom=bottom,
            )
        )
    span = GlyphSpan.from_glyphs(glyphs)
    return span, (span.nx0, span.ntop, span.nx1, span.nbottom)


def test_majority_voting_outvotes_ocr_typos() -> None:
    # CIDs: 10=证, 11=券, 12=买, 13=入, 14=融, 15=回, 16=购
    rows_cids = [
        [10, 11, 12, 13],  # 证券买入
        [10, 11, 12, 13],  # OCR typo: 证券头入
        [10, 11, 12, 13],  # 证券买入
        [14, 11, 15, 16],  # 融券回购
        [14, 11, 15, 16],  # OCR typo: 融劵回购
        [14, 11, 15, 16],  # 融券回购
    ]
    ocr_texts = [
        "证券买入",
        "证券头入",
        "证券买入",
        "融券回购",
        "融劵回购",
        "融券回购",
    ]

    spans: list[GlyphSpan] = []
    blocks: list[OcrTextBlock] = []
    for idx, (cids, text) in enumerate(zip(rows_cids, ocr_texts, strict=True)):
        span, (x0, top, x1, bottom) = _make_row_span(0, idx, cids)
        spans.append(span)
        blocks.append(
            OcrTextBlock(
                text=text,
                confidence=0.9,
                x0=x0,
                top=top,
                x1=x1,
                bottom=bottom,
            )
        )

    res = build_glyph_map({0: spans}, {0: OcrPageResult(page_index=0, width=2480, height=3509, blocks=tuple(blocks))})

    assert res.low_confidence_keys == set()
    assert res.decode_glyphs(spans[1].glyphs) == "证券买入"
    assert res.decode_glyphs(spans[4].glyphs) == "融券回购"


def test_inserted_space_and_punctuation_normalization() -> None:
    # "证券市值(RMB):" -> 10 glyphs, OCR produces "证券市值 （RMB）：" (11 chars with inserted space & full-width punct)
    cids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    span, (x0, top, x1, bottom) = _make_row_span(0, 0, cids, char_w=0.02)
    blk = OcrTextBlock(
        text="证券市值 （RMB）：",
        confidence=0.8,
        x0=x0,
        top=top,
        x1=x1,
        bottom=bottom,
    )
    res = build_glyph_map({0: [span]}, {0: OcrPageResult(page_index=0, width=2480, height=3509, blocks=(blk,))})
    assert res.decode_glyphs(span.glyphs) == "证券市值(RMB):"


def test_low_confidence_glyph_replaced_with_replacement_char() -> None:
    # Three 3-way split votes -> max share 1/3 < 0.5 threshold -> replacement char '' + warning
    spans: list[GlyphSpan] = []
    blocks: list[OcrTextBlock] = []
    for idx, ch in enumerate(["甲", "乙", "丙"]):
        span, (x0, top, x1, bottom) = _make_row_span(0, idx, [99])
        spans.append(span)
        blocks.append(OcrTextBlock(text=ch, confidence=0.8, x0=x0, top=top, x1=x1, bottom=bottom))

    res = build_glyph_map(
        {0: spans},
        {0: OcrPageResult(page_index=0, width=2480, height=3509, blocks=tuple(blocks))},
        min_confidence=0.5,
    )
    assert ("F1", "cid:99") in res.low_confidence_keys
    assert res.decode_glyphs(spans[0].glyphs) == "\ufffd"
    assert any("cid:99" in w for w in res.warnings)
