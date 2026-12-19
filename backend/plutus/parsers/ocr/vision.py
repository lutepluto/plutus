from __future__ import annotations

import hashlib
import json
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium

from plutus.config import Settings, get_settings
from plutus.parsers.ocr.base import OcrCharBox, OcrPageResult, OcrTextBlock

SWIFT_SOURCE = Path(__file__).with_name("vision_ocr.swift")


def ensure_vision_binary(settings: Settings | None = None) -> Path:
    cfg = settings or get_settings()
    cfg.ensure_dirs()
    bin_path = cfg.bin_dir / "vision_ocr"
    stamp_path = cfg.bin_dir / "vision_ocr.sha256"
    src_sha = hashlib.sha256(SWIFT_SOURCE.read_bytes()).hexdigest()

    if bin_path.exists() and stamp_path.exists():
        if stamp_path.read_text(encoding="utf-8").strip() == src_sha:
            return bin_path

    module_cache = Path("/tmp/plutus-swift-cache")
    module_cache.mkdir(parents=True, exist_ok=True)
    tmp_bin = cfg.bin_dir / "vision_ocr.tmp"

    proc = subprocess.run(
        [
            "swiftc",
            "-O",
            "-module-cache-path",
            str(module_cache),
            str(SWIFT_SOURCE),
            "-o",
            str(tmp_bin),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Failed to compile vision_ocr.swift:\n{proc.stderr}")

    tmp_bin.replace(bin_path)
    stamp_path.write_text(src_sha, encoding="utf-8")
    return bin_path


def _parse_page_payload(page_index: int, raw: dict[str, Any]) -> OcrPageResult:
    blocks: list[OcrTextBlock] = []
    for blk in raw.get("blocks", []):
        chars = tuple(
            OcrCharBox(
                ch=c["ch"],
                x0=float(c["x0"]),
                top=float(c["top"]),
                x1=float(c["x1"]),
                bottom=float(c["bottom"]),
            )
            for c in blk.get("chars", [])
        )
        blocks.append(
            OcrTextBlock(
                text=str(blk["text"]),
                confidence=float(blk.get("confidence", 0.0)),
                x0=float(blk["x0"]),
                top=float(blk["top"]),
                x1=float(blk["x1"]),
                bottom=float(blk["bottom"]),
                chars=chars,
            )
        )
    return OcrPageResult(
        page_index=page_index,
        width=int(raw.get("width", 0)),
        height=int(raw.get("height", 0)),
        blocks=tuple(blocks),
    )


class VisionOcrEngine:
    def __init__(self, settings: Settings | None = None, batch_size: int = 8) -> None:
        self.settings = settings or get_settings()
        self.batch_size = batch_size

    def recognize_images(self, image_paths: list[Path], page_indices: list[int] | None = None) -> list[OcrPageResult]:
        if not image_paths:
            return []
        indices = page_indices if page_indices is not None else list(range(len(image_paths)))
        bin_path = ensure_vision_binary(self.settings)

        results: list[OcrPageResult] = []
        for start in range(0, len(image_paths), self.batch_size):
            chunk_paths = image_paths[start : start + self.batch_size]
            chunk_indices = indices[start : start + self.batch_size]
            proc = subprocess.run(
                [str(bin_path), *[str(p) for p in chunk_paths]],
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode != 0:
                raise RuntimeError(f"vision_ocr failed:\n{proc.stderr}")
            payload = json.loads(proc.stdout)
            for idx, page_raw in zip(chunk_indices, payload, strict=True):
                results.append(_parse_page_payload(idx, page_raw))
        return results

    def ocr_pdf(
        self,
        pdf_path: Path,
        file_sha256: str,
        page_indices: list[int] | None = None,
        dpi: int = 300,
    ) -> list[OcrPageResult]:
        self.settings.ensure_dirs()
        doc = pdfium.PdfDocument(str(pdf_path))
        try:
            total_pages = len(doc)
            targets = page_indices if page_indices is not None else list(range(total_pages))

            cached: dict[int, OcrPageResult] = {}
            missing: list[int] = []
            for p_idx in targets:
                cache_file = self.settings.ocr_cache_dir / f"{file_sha256}_p{p_idx:04d}_{dpi}.json"
                if cache_file.exists():
                    try:
                        raw = json.loads(cache_file.read_text(encoding="utf-8"))
                        cached[p_idx] = _parse_page_payload(p_idx, raw)
                        continue
                    except Exception:
                        pass
                missing.append(p_idx)

            if missing:
                scale = dpi / 72.0
                with tempfile.TemporaryDirectory(prefix="plutus_ocr_") as tmp_dir:
                    tmp_root = Path(tmp_dir)
                    rendered_paths: list[Path] = []
                    for p_idx in missing:
                        page = doc[p_idx]
                        bitmap = page.render(scale=scale)
                        pil_img = bitmap.to_pil()
                        img_path = tmp_root / f"page_{p_idx:04d}.png"
                        pil_img.save(img_path, format="PNG")
                        rendered_paths.append(img_path)

                    fresh_results = self.recognize_images(rendered_paths, page_indices=missing)
                    for res in fresh_results:
                        cached[res.page_index] = res
                        cache_file = self.settings.ocr_cache_dir / f"{file_sha256}_p{res.page_index:04d}_{dpi}.json"
                        raw_out = {
                            "width": res.width,
                            "height": res.height,
                            "blocks": [
                                {
                                    "text": b.text,
                                    "confidence": b.confidence,
                                    "x0": b.x0,
                                    "top": b.top,
                                    "x1": b.x1,
                                    "bottom": b.bottom,
                                    "chars": [
                                        {
                                            "ch": c.ch,
                                            "x0": c.x0,
                                            "top": c.top,
                                            "x1": c.x1,
                                            "bottom": c.bottom,
                                        }
                                        for c in b.chars
                                    ],
                                }
                                for b in res.blocks
                            ],
                        }
                        tmp_cache = cache_file.with_suffix(".json.tmp")
                        tmp_cache.write_text(json.dumps(raw_out, ensure_ascii=False), encoding="utf-8")
                        tmp_cache.replace(cache_file)

            return [cached[p_idx] for p_idx in targets]
        finally:
            doc.close()
