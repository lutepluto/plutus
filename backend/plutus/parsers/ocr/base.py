from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol


@dataclass(frozen=True)
class OcrCharBox:
    ch: str
    x0: float
    top: float
    x1: float
    bottom: float


@dataclass(frozen=True)
class OcrTextBlock:
    text: str
    confidence: float
    x0: float  # normalized [0.0, 1.0] left
    top: float  # normalized [0.0, 1.0] top
    x1: float  # normalized [0.0, 1.0] right
    bottom: float  # normalized [0.0, 1.0] bottom
    chars: tuple[OcrCharBox, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class OcrPageResult:
    page_index: int
    width: int
    height: int
    blocks: tuple[OcrTextBlock, ...]


class OcrEngine(Protocol):
    def recognize_images(self, image_paths: list[Path]) -> list[OcrPageResult]:
        ...
