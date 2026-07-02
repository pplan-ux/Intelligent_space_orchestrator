"""Capture one frame from a local webcam using OpenCV."""

from __future__ import annotations

from pathlib import Path

try:
    from . import CACHE_DIR, LATEST_IMAGE
except ImportError:  # pragma: no cover
    from __init__ import CACHE_DIR, LATEST_IMAGE


def capture_webcam_frame(camera_index: int = 0, cache_dir: Path = CACHE_DIR) -> Path:
    """Capture one webcam frame into cache/latest.jpg."""

    try:
        import cv2
    except ImportError as exc:
        raise RuntimeError("opencv-python-headless/cv2 is not available for webcam capture.") from exc

    cache_dir.mkdir(parents=True, exist_ok=True)
    capture = cv2.VideoCapture(camera_index)
    try:
        if not capture.isOpened():
            raise RuntimeError(
                f"OpenCV could not open webcam index {camera_index}. "
                "This is common under WSL unless camera forwarding is configured."
            )
        ok, frame = capture.read()
        if not ok or frame is None:
            raise RuntimeError(f"OpenCV opened webcam index {camera_index}, but no frame was read.")
        output_path = cache_dir / LATEST_IMAGE.name
        if not cv2.imwrite(str(output_path), frame):
            raise RuntimeError(f"OpenCV failed to write captured frame to {output_path}.")
        return output_path
    finally:
        capture.release()
