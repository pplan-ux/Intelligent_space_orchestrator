"""Prepare and rotate a small Calgary camera frame set for demos."""

from __future__ import annotations

from pathlib import Path
from typing import List

import requests

try:
    from . import CACHE_DIR, LATEST_IMAGE
    from .calgary_camera_adapter import API_URL, _find_image_url
    from .sample_image_adapter import get_sample_image
except ImportError:  # pragma: no cover - allows direct script-style imports
    from __init__ import CACHE_DIR, LATEST_IMAGE
    from calgary_camera_adapter import API_URL, _find_image_url
    from sample_image_adapter import get_sample_image


DEMO_DIR = CACHE_DIR / "demo_frames"
DEFAULT_FRAME_COUNT = 2
_DEMO_FRAMES: List[Path] = []


def _download_image(url: str, output_path: Path, timeout: float = 20.0) -> bool:
    try:
        response = requests.get(url, timeout=timeout)
        response.raise_for_status()
    except Exception as exc:
        print(f"Could not download Calgary demo image {url}: {exc}")
        return False
    if not response.content:
        print(f"Calgary demo image {url} returned an empty body.")
        return False
    output_path.write_bytes(response.content)
    return True


def _fallback_frames(frame_count: int) -> List[Path]:
    fallback = CACHE_DIR / LATEST_IMAGE.name
    if not fallback.exists():
        fallback = get_sample_image()
    return [fallback for _ in range(max(frame_count, 1))]


def prepare_calgary_demo_frames(frame_count: int = DEFAULT_FRAME_COUNT) -> List[Path]:
    """Download a tiny Calgary frame sequence, falling back without crashing."""

    global _DEMO_FRAMES

    frame_count = max(int(frame_count or DEFAULT_FRAME_COUNT), 1)
    DEMO_DIR.mkdir(parents=True, exist_ok=True)

    try:
        response = requests.get(API_URL, params={"$limit": max(frame_count * 20, 50)}, timeout=20.0)
        response.raise_for_status()
        records = response.json()
        if not isinstance(records, list) or not records:
            raise RuntimeError("Calgary Socrata API returned no camera records.")

        urls: List[str] = []
        for record in records:
            if not isinstance(record, dict):
                continue
            url = _find_image_url(record)
            if url and url not in urls:
                urls.append(url)
            if len(urls) >= frame_count:
                break

        if len(urls) < frame_count:
            sample_keys = [sorted(item.keys()) for item in records[:3] if isinstance(item, dict)]
            raise RuntimeError(f"Could not find {frame_count} Calgary image URLs. First keys: {sample_keys}")

        frames: List[Path] = []
        for index, url in enumerate(urls[:frame_count], start=1):
            output_path = DEMO_DIR / f"calgary_{index:02d}.jpg"
            if _download_image(url, output_path):
                frames.append(output_path)

        if len(frames) < frame_count:
            raise RuntimeError(f"Only downloaded {len(frames)} of {frame_count} Calgary demo images.")
        _DEMO_FRAMES = frames
    except Exception as exc:
        print(f"Calgary demo preparation failed: {exc}")
        print("Falling back to cached latest/sample image for demo playback.")
        _DEMO_FRAMES = _fallback_frames(frame_count)

    return _DEMO_FRAMES


def get_demo_frame(index: int) -> Path:
    """Return a prepared demo frame by index, preparing the sequence if needed."""

    global _DEMO_FRAMES
    if not _DEMO_FRAMES:
        _DEMO_FRAMES = prepare_calgary_demo_frames(DEFAULT_FRAME_COUNT)
    return _DEMO_FRAMES[index % len(_DEMO_FRAMES)]
