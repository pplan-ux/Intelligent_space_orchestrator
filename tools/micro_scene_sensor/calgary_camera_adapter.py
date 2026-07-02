"""Fetch one still image from Calgary Traffic Cameras via Socrata."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Mapping, Optional

import requests

try:
    from . import CACHE_DIR, LATEST_IMAGE
except ImportError:  # pragma: no cover - allows direct script-style imports
    from __init__ import CACHE_DIR, LATEST_IMAGE


API_URL = "https://data.calgary.ca/resource/k7p9-kppz.json"
IMAGE_FIELD_HINTS = (
    "camera_url",
    "camera_image_url",
    "image_url",
    "image",
    "url",
    "photo_url",
    "picture_url",
    "snapshot_url",
    "web_url",
)
IMAGE_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")


def _looks_like_image_url(value: str) -> bool:
    lower = value.lower().split("?", 1)[0]
    return value.startswith(("http://", "https://")) and (
        lower.endswith(IMAGE_EXTENSIONS) or "image" in lower or "camera" in lower
    )


def _find_image_url(record: Mapping[str, Any]) -> Optional[str]:
    for key in IMAGE_FIELD_HINTS:
        value = record.get(key)
        if isinstance(value, str) and _looks_like_image_url(value):
            return value

    for key, value in record.items():
        if isinstance(value, str) and _looks_like_image_url(value):
            return value
        if isinstance(value, Mapping):
            nested = _find_image_url(value)
            if nested:
                return nested
    return None


def fetch_latest_image(cache_dir: Path = CACHE_DIR, timeout: float = 20.0) -> Path:
    """Download a Calgary traffic camera image into cache/latest.jpg."""

    cache_dir.mkdir(parents=True, exist_ok=True)
    try:
        response = requests.get(API_URL, params={"$limit": 50}, timeout=timeout)
        response.raise_for_status()
        records = response.json()
    except Exception as exc:
        raise RuntimeError(f"Calgary Socrata API unavailable: {exc}") from exc

    if not isinstance(records, list) or not records:
        raise RuntimeError("Calgary Socrata API returned no camera records.")

    selected_url = None
    selected_record = None
    for record in records:
        if not isinstance(record, Mapping):
            continue
        selected_url = _find_image_url(record)
        if selected_url:
            selected_record = record
            break

    if not selected_url:
        print("Could not find an image URL in Calgary camera records. First 3 record keys:")
        for index, record in enumerate(records[:3], start=1):
            keys = sorted(record.keys()) if isinstance(record, Mapping) else []
            print(f"  record {index}: {keys}")
        raise RuntimeError("Calgary camera records did not include a recognizable image URL.")

    try:
        image_response = requests.get(selected_url, timeout=timeout)
        image_response.raise_for_status()
    except Exception as exc:
        title = ""
        if isinstance(selected_record, Mapping):
            title = str(selected_record.get("camera_name") or selected_record.get("name") or "")
        raise RuntimeError(f"Could not download Calgary camera image {title}: {exc}") from exc

    if not image_response.content:
        raise RuntimeError("Calgary camera image download returned an empty body.")

    output_path = cache_dir / LATEST_IMAGE.name
    output_path.write_bytes(image_response.content)
    return output_path

