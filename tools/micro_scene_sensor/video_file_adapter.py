"""Extract still frames from allowlisted local MP4 files for micro-scene demos."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import CACHE_DIR, PACKAGE_DIR


DEFAULT_VIDEO_PATH = PACKAGE_DIR / "input_videos" / "demo.mp4"
INPUT_VIDEOS_DIR = PACKAGE_DIR / "input_videos"
UPLOADS_DIR = CACHE_DIR / "uploads"
VIDEO_FRAME_CACHE_DIR = CACHE_DIR / "video_frames"
DEFAULT_FRAME_INTERVAL_SEC = 7
DEFAULT_MAX_FRAMES = 3


def _resolve_under_allowed_dir(video_path: str | Path) -> Path:
    raw = Path(video_path).expanduser()
    allowed_roots = [INPUT_VIDEOS_DIR.resolve(), UPLOADS_DIR.resolve()]
    repo_root = PACKAGE_DIR.parents[1]
    candidates = [raw.resolve()] if raw.is_absolute() else [
        (Path.cwd() / raw).resolve(),
        (repo_root / raw).resolve(),
        (PACKAGE_DIR / raw).resolve(),
    ]
    last_candidate = candidates[0]
    for candidate in candidates:
        last_candidate = candidate
        for root in allowed_roots:
            try:
                candidate.relative_to(root)
                return candidate
            except ValueError:
                continue
    allowed = ", ".join(str(root) for root in allowed_roots)
    raise ValueError(f"video_path must be under one of: {allowed}; got {last_candidate}")


def validate_video_path(video_path: str | Path) -> Path:
    path = _resolve_under_allowed_dir(video_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"video file does not exist: {path}")
    if path.suffix.lower() != ".mp4":
        raise ValueError(f"only .mp4 video files are allowed: {path}")
    return path


def _target_timestamps(frame_interval_sec: float, max_frames: int) -> List[int]:
    interval_ms = int(max(float(frame_interval_sec or DEFAULT_FRAME_INTERVAL_SEC), 0.1) * 1000)
    count = max(int(max_frames or DEFAULT_MAX_FRAMES), 1)
    return [index * interval_ms for index in range(count)]


def extract_video_frames(
    video_path: str | Path = DEFAULT_VIDEO_PATH,
    *,
    frame_interval_sec: float = DEFAULT_FRAME_INTERVAL_SEC,
    max_frames: int = DEFAULT_MAX_FRAMES,
    run_id: Optional[str] = None,
    output_dir: Optional[str | Path] = None,
) -> List[Dict[str, Any]]:
    """Sequentially read a local MP4 and save target timestamps as JPEG frames."""

    import cv2

    path = validate_video_path(video_path)
    run_id = run_id or f"video_{int(time.time() * 1000)}"
    output_root = Path(output_dir).expanduser() if output_dir else VIDEO_FRAME_CACHE_DIR / run_id
    if not output_root.is_absolute():
        output_root = (Path.cwd() / output_root).resolve()
    output_root.mkdir(parents=True, exist_ok=True)

    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open video file with OpenCV VideoCapture: {path}")

    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
    if fps <= 0:
        cap.release()
        raise RuntimeError(f"Could not determine FPS for video file: {path}")

    targets_ms = _target_timestamps(frame_interval_sec, max_frames)
    target_indices = [max(int(round((timestamp_ms / 1000.0) * fps)), 0) for timestamp_ms in targets_ms]
    saved: List[Dict[str, Any]] = []
    next_target = 0
    frame_index = 0

    try:
        while next_target < len(target_indices):
            ok, frame = cap.read()
            if not ok:
                break
            if frame_index >= target_indices[next_target]:
                timestamp_ms = targets_ms[next_target]
                output_path = output_root / f"frame_{next_target + 1:03d}_t{timestamp_ms:05d}.jpg"
                if not cv2.imwrite(str(output_path), frame):
                    raise RuntimeError(f"Could not write extracted video frame: {output_path}")
                saved.append({
                    "frame_index": next_target + 1,
                    "frame_count": len(target_indices),
                    "video_timestamp_ms": timestamp_ms,
                    "video_name": path.name,
                    "source_image_path": str(output_path),
                    "run_id": run_id,
                    "video_path": str(path),
                    "fps": round(fps, 3),
                    "target_frame_index": target_indices[next_target],
                })
                next_target += 1
            frame_index += 1
    finally:
        cap.release()

    if not saved:
        raise RuntimeError(f"No frames could be extracted from video file: {path}")

    frame_count = len(saved)
    for item in saved:
        item["frame_count"] = frame_count
    return saved
