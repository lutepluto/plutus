from __future__ import annotations

from pathlib import Path

from plutus.parsers.base import ParsedStatement, StatementParser
from plutus.parsers.eastmoney_pdf import EastMoneyPdfParser

REGISTRY: list[StatementParser] = [EastMoneyPdfParser()]


def detect_parser(path: Path, min_confidence: float = 0.5) -> StatementParser:
    best_parser: StatementParser | None = None
    best_score = 0.0
    for parser in REGISTRY:
        score = parser.sniff(path)
        if score > best_score:
            best_score = score
            best_parser = parser
    if best_parser is None or best_score < min_confidence:
        raise ValueError(f"No statement parser matched {path.name} (max confidence={best_score:.2f})")
    return best_parser


def parse_statement(path: Path) -> ParsedStatement:
    parser = detect_parser(path)
    return parser.parse(path)


__all__ = [
    "EastMoneyPdfParser",
    "ParsedStatement",
    "REGISTRY",
    "StatementParser",
    "detect_parser",
    "parse_statement",
]
