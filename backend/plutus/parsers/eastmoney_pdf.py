from __future__ import annotations

import datetime as dt
import hashlib
import re
from collections import defaultdict
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

import pdfplumber

from plutus.config import Settings, get_settings
from plutus.models import CashFlowKind
from plutus.parsers.base import ParsedCashFlow, ParsedHolding, ParsedStatement
from plutus.parsers.glyphmap import (
    GlyphMapResult,
    PdfGlyph,
    build_glyph_map,
    build_spans_from_glyphs,
    extract_font_unichr_to_cid,
    page_chars_to_glyphs,
)
from plutus.parsers.ocr.vision import VisionOcrEngine

KNOWN_RAW_KINDS: dict[str, str] = {
    "证券买入": CashFlowKind.BUY.value,
    "配售缴款": CashFlowKind.BUY.value,
    "新股申购确认缴款": CashFlowKind.BUY.value,
    "证券卖出": CashFlowKind.SELL.value,
    "融券回购": CashFlowKind.REPO_LEND.value,
    "质押回购拆出": CashFlowKind.REPO_LEND.value,
    "融券购回": CashFlowKind.REPO_RETURN.value,
    "拆出质押购回": CashFlowKind.REPO_RETURN.value,
    "利息归本": CashFlowKind.INTEREST.value,
    "银行转证券": CashFlowKind.BANK_IN.value,
    "证券转银行": CashFlowKind.BANK_OUT.value,
    "红利入账": CashFlowKind.DIVIDEND.value,
    "港股通红利入账": CashFlowKind.DIVIDEND.value,
    "股息红利差异扣税": CashFlowKind.TAX.value,
    "股息红利税补缴": CashFlowKind.TAX.value,
    "红利税补缴": CashFlowKind.TAX.value,
    "新股入账": CashFlowKind.OTHER.value,
    "股份转入": CashFlowKind.OTHER.value,
    "股份转出": CashFlowKind.OTHER.value,
    "红股入账": CashFlowKind.OTHER.value,
    "托管转入": CashFlowKind.OTHER.value,
    "托管转出": CashFlowKind.OTHER.value,
}


def snap_raw_kind(raw: str) -> tuple[str, str, bool]:
    """
    Normalize `买卖类别` to known East Money vocabulary.
    Returns (snapped_raw_kind, normalized_kind, is_known).
    """
    cleaned = raw.strip().replace(" ", "")
    if cleaned in KNOWN_RAW_KINDS:
        return cleaned, KNOWN_RAW_KINDS[cleaned], True

    # Snap single-character OCR substitutions when length >= 3 and match is unique
    if len(cleaned) >= 3:
        matches = [
            vocab
            for vocab in KNOWN_RAW_KINDS
            if len(vocab) == len(cleaned)
            and sum(1 for a, b in zip(vocab, cleaned, strict=True) if a != b) == 1
        ]
        if len(matches) == 1:
            snapped = matches[0]
            return snapped, KNOWN_RAW_KINDS[snapped], True

    return cleaned or "OTHER", CashFlowKind.OTHER.value, False


def infer_market(code: str | None, market_label: str | None = None) -> str | None:
    if market_label:
        ml = market_label.strip()
        if "港" in ml or ml.upper() == "HK":
            return "HK"
        if "沪" in ml or "上海" in ml or ml.upper() == "SH":
            return "SH"
        if "深" in ml or "深圳" in ml or ml.upper() == "SZ":
            return "SZ"

    if not code:
        return None
    c = code.strip()
    if not c:
        return None
    if len(c) == 5:
        return "HK"
    if c.startswith(("5", "6", "7", "11", "204")):
        return "SH"
    if c.startswith(("0", "12", "13", "15", "16", "30", "37")):
        return "SZ"
    return None


def _parse_decimal(raw: str, default: Decimal = Decimal("0")) -> Decimal:
    s = raw.strip().replace(",", "").replace(" ", "")
    if not s or s in {"-", "--", "---"}:
        return default
    try:
        return Decimal(s)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid decimal value: {raw!r}") from exc


def _parse_yyyymmdd(raw: str) -> dt.date:
    s = re.sub(r"[^0-9]", "", raw)
    if len(s) != 8:
        raise ValueError(f"Invalid date string: {raw!r}")
    return dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def _needs_ocr_decoding(page0: Any) -> bool:
    chars = page0.chars
    if not chars:
        return True
    for ch in chars:
        txt = str(ch.get("text", ""))
        if txt.startswith("(cid:") or "\ufffd" in txt:
            return True
    direct_text = page0.extract_text() or ""
    return not any(kw in direct_text for kw in ("东方财富", "资金账号", "证券代码", "发生日期"))


class EastMoneyPdfParser:
    name = "eastmoney_pdf"
    version = "1.0.0"

    def __init__(
        self,
        settings: Settings | None = None,
        ocr_engine: VisionOcrEngine | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.ocr_engine = ocr_engine or VisionOcrEngine(self.settings)

    def sniff(self, path: Path) -> float:
        if not path.is_file() or path.suffix.lower() != ".pdf":
            return 0.0
        try:
            with pdfplumber.open(path) as pdf:
                if not pdf.pages:
                    return 0.0
                p0 = pdf.pages[0]
                if not _needs_ocr_decoding(p0):
                    txt = p0.extract_text() or ""
                    if "东方财富" in txt and ("对账单" in txt or "资金流水" in txt):
                        return 0.98
                    if "发生日期" in txt and "买卖类别" in txt and "资金余额" in txt:
                        return 0.85

                tables = p0.find_tables()
                col_counts = [len(t.rows[0].cells) for t in tables if t.rows]
                if col_counts == [7, 11]:
                    return 0.92
                if 11 in col_counts:
                    return 0.75
        except Exception:
            return 0.0
        return 0.0

    def parse(self, path: Path) -> ParsedStatement:
        file_bytes = path.read_bytes()
        file_sha256 = hashlib.sha256(file_bytes).hexdigest()
        warnings: list[str] = []

        with pdfplumber.open(path) as pdf:
            if not pdf.pages:
                raise ValueError(f"PDF has 0 pages: {path}")

            use_ocr = _needs_ocr_decoding(pdf.pages[0])
            unichr_to_cid = extract_font_unichr_to_cid(pdf) if use_ocr else None

            glyphs_by_page: dict[int, list[PdfGlyph]] = {}
            spans_by_page = {}
            for idx, page in enumerate(pdf.pages):
                v_lines = [
                    (float(ln["x0"]), float(ln["top"]), float(ln["bottom"]))
                    for ln in page.lines
                    if abs(float(ln["x0"]) - float(ln["x1"])) < 1.0
                ]
                gs = page_chars_to_glyphs(page, idx, unichr_to_cid)
                glyphs_by_page[idx] = gs
                spans_by_page[idx] = build_spans_from_glyphs(gs, v_lines)

            glyph_map: GlyphMapResult | None = None
            if use_ocr:
                ocr_list = self.ocr_engine.ocr_pdf(path, file_sha256)
                ocr_by_page = {r.page_index: r for r in ocr_list}
                glyph_map = build_glyph_map(spans_by_page, ocr_by_page)
                warnings.extend(glyph_map.warnings)

            def decode_glyph_seq(gs: list[PdfGlyph] | tuple[PdfGlyph, ...]) -> str:
                if glyph_map is not None:
                    return glyph_map.decode_glyphs(gs)
                return "".join(g.raw_text for g in gs)

            def decode_cell(page_idx: int, bbox: tuple[float, float, float, float] | None) -> str:
                if bbox is None:
                    return ""
                x0, top, x1, bottom = bbox
                cell_glyphs = [
                    g
                    for g in glyphs_by_page[page_idx]
                    if (x0 - 1.5) <= (0.5 * (g.x0 + g.x1)) <= (x1 + 1.5)
                    and (top - 1.5) <= g.cy <= (bottom + 1.5)
                ]
                cell_glyphs.sort(key=lambda g: (round(g.cy, 1), g.x0))
                return decode_glyph_seq(cell_glyphs).strip()

            # 1. Decode header spans above the first table on page 0
            p0_tables = pdf.pages[0].find_tables()
            first_table_top = p0_tables[0].bbox[1] if p0_tables else float(pdf.pages[0].height)
            first_table_ntop = first_table_top / float(pdf.pages[0].height)
            header_spans = [
                sp for sp in spans_by_page[0] if sp.nbottom <= first_table_ntop + 0.002
            ]
            header_spans.sort(key=lambda sp: (round(sp.ntop, 3), sp.nx0))
            decoded_header_spans = [decode_glyph_seq(sp.glyphs).strip() for sp in header_spans]
            header_meta = self._parse_header_spans(decoded_header_spans)

            # 2. Decode holdings (7-col) and cash flows (11-col) across all pages
            holdings: list[ParsedHolding] = []
            raw_flow_rows: list[tuple[int, list[str]]] = []

            for page_idx, page in enumerate(pdf.pages):
                for tb in page.find_tables():
                    rows = [[decode_cell(page_idx, cell) for cell in row.cells] for row in tb.rows]
                    if not rows or not rows[0]:
                        continue
                    ncols = len(rows[0])
                    if ncols == 7 and page_idx == 0:
                        for r in rows[1:]:
                            if not any(r):
                                continue
                            mkt_raw, code, name, qty_s, price_s, cost_s, mv_s = r
                            mkt = infer_market(code, mkt_raw) or mkt_raw.strip() or "SH"
                            holdings.append(
                                ParsedHolding(
                                    market=mkt,
                                    code=code.strip(),
                                    name=name.strip(),
                                    qty=_parse_decimal(qty_s),
                                    price=_parse_decimal(price_s),
                                    cost_price=_parse_decimal(cost_s),
                                    market_value=_parse_decimal(mv_s),
                                )
                            )
                    elif ncols == 11:
                        start_idx = 0
                        first_cell = rows[0][0].replace(" ", "")
                        if "日期" in first_cell or not re.search(r"\d{8}", first_cell):
                            start_idx = 1
                        for r in rows[start_idx:]:
                            if not any(r) or not r[0].strip():
                                continue
                            raw_flow_rows.append((page_idx + 1, r))

            # 3. Convert newest-first PDF rows into chronological order with per-date 1-based seq
            chron_rows = list(reversed(raw_flow_rows))
            seq_by_date: dict[dt.date, int] = defaultdict(int)
            cash_flows: list[ParsedCashFlow] = []

            for page_num, r in chron_rows:
                (
                    date_s,
                    raw_kind_cell,
                    code_s,
                    name_s,
                    qty_s,
                    price_s,
                    amt_s,
                    fee_s,
                    tax_s,
                    xfer_s,
                    bal_s,
                ) = r
                flow_date = _parse_yyyymmdd(date_s)
                seq_by_date[flow_date] += 1
                seq = seq_by_date[flow_date]

                snapped_raw, kind, is_known = snap_raw_kind(raw_kind_cell)
                if not is_known:
                    warnings.append(
                        f"Unknown cash-flow category {raw_kind_cell!r} on {flow_date} (page {page_num})"
                    )

                code = code_s.strip() or None
                name = name_s.strip() or None
                market = infer_market(code)

                qty = _parse_decimal(qty_s)
                price = _parse_decimal(price_s)
                amount = _parse_decimal(amt_s)
                fee = _parse_decimal(fee_s)
                stamp_tax = _parse_decimal(tax_s)
                transfer_fee = _parse_decimal(xfer_s)
                balance = _parse_decimal(bal_s)

                price_exec: Decimal | None = None
                currency_exec: str | None = None
                if code is not None:
                    price_exec = price
                    currency_exec = "HKD" if market == "HK" else "CNY"

                cash_flows.append(
                    ParsedCashFlow(
                        date=flow_date,
                        seq=seq,
                        kind=kind,
                        raw_kind=snapped_raw,
                        code=code,
                        name=name,
                        market=market,
                        qty=qty,
                        price=price,
                        amount=amount,
                        price_exec=price_exec,
                        currency_exec=currency_exec,
                        fee=fee,
                        stamp_tax=stamp_tax,
                        transfer_fee=transfer_fee,
                        balance=balance,
                        page=page_num,
                    )
                )

            account_no = str(header_meta.get("account_no") or header_meta.get("customer_no") or "")
            if not account_no:
                raise ValueError(f"Failed to extract 资金账号 from statement header in {path.name}")

            holder_name = str(header_meta.get("holder_name") or "Unknown")
            period_start = header_meta.get("period_start")
            period_end = header_meta.get("period_end")
            if not isinstance(period_start, dt.date) or not isinstance(period_end, dt.date):
                if cash_flows:
                    period_start = cash_flows[0].date
                    period_end = cash_flows[-1].date
                else:
                    raise ValueError(f"Failed to extract 查询区间 from statement header in {path.name}")

            printed_at = header_meta.get("printed_at")
            if not isinstance(printed_at, dt.datetime):
                printed_at = None

            serializable_header = dict(header_meta.get("kv", {}))
            serializable_header["page_count"] = len(pdf.pages)
            serializable_header["ocr_used"] = use_ocr

            return ParsedStatement(
                broker="eastmoney",
                parser_name=self.name,
                parser_version=self.version,
                account_no=account_no,
                holder_name=holder_name,
                sh_holder_id=header_meta.get("sh_holder_id"),
                sz_holder_id=header_meta.get("sz_holder_id"),
                period_start=period_start,
                period_end=period_end,
                printed_at=printed_at,
                header=serializable_header,
                holdings=holdings,
                cash_flows=cash_flows,
                warnings=warnings,
            )

    @staticmethod
    def _parse_header_spans(spans: list[str]) -> dict[str, Any]:
        """Extract structured metadata and key-value metrics from page-0 header spans."""
        kv: dict[str, str] = {}
        pending_key: str | None = None

        for raw in spans:
            text = raw.strip().replace("：", ":")
            if not text:
                continue
            if text.endswith(":"):
                pending_key = text[:-1].strip()
                continue
            if ":" in text and not re.match(r"^\d{2}:\d{2}:\d{2}$", text):
                k, v = text.split(":", 1)
                k = k.strip()
                v = v.strip()
                if v:
                    kv[k] = v
                    pending_key = None
                else:
                    pending_key = k
                continue
            if pending_key is not None:
                kv[pending_key] = text
                pending_key = None

        result: dict[str, Any] = {"kv": kv}
        if "资金账号" in kv:
            result["account_no"] = kv["资金账号"]
        if "客户编号" in kv:
            result["customer_no"] = kv["客户编号"]
        if "客户姓名" in kv:
            result["holder_name"] = kv["客户姓名"]
        if "沪市股东账号" in kv:
            result["sh_holder_id"] = kv["沪市股东账号"]
        if "深市股东账号" in kv:
            result["sz_holder_id"] = kv["深市股东账号"]

        if "查询区间" in kv:
            m = re.search(r"(\d{4}[/-]\d{2}[/-]\d{2})\s*[-~至]\s*(\d{4}[/-]\d{2}[/-]\d{2})", kv["查询区间"])
            if m:
                result["period_start"] = _parse_yyyymmdd(m.group(1))
                result["period_end"] = _parse_yyyymmdd(m.group(2))

        if "打印日期" in kv:
            m = re.search(r"(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})", kv["打印日期"])
            if m:
                result["printed_at"] = dt.datetime.fromisoformat(f"{m.group(1)}T{m.group(2)}+08:00")

        return result
