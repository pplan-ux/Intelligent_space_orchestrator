"""Local sample image fallback for the micro-scene sensor."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

try:
    from . import CACHE_DIR, SAMPLE_IMAGE
except ImportError:  # pragma: no cover
    from __init__ import CACHE_DIR, SAMPLE_IMAGE


def get_sample_image(cache_dir: Path = CACHE_DIR) -> Path:
    """Return cache/sample.jpg, creating a simple placeholder if needed."""

    cache_dir.mkdir(parents=True, exist_ok=True)
    sample_path = cache_dir / SAMPLE_IMAGE.name
    if sample_path.exists():
        return sample_path

    image = Image.new("RGB", (960, 540), color=(24, 42, 58))
    draw = ImageDraw.Draw(image)
    text = "Sample Micro Scene Frame"
    draw.rectangle((40, 40, 920, 500), outline=(220, 170, 70), width=4)
    draw.text((70, 240), text, fill=(245, 245, 245))
    image.save(sample_path, "JPEG", quality=92)
    return sample_path

