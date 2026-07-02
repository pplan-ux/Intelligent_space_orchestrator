"""Analyze a still frame with YOLOv8n when available, otherwise fallback safely."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path
from statistics import mean
from typing import Any, Dict


os.environ.setdefault("MPLCONFIGDIR", str(Path(tempfile.gettempdir()) / "micro_scene_matplotlib"))
TARGET_CLASSES = ("person", "car", "bus", "truck", "bicycle", "motorcycle")
VEHICLE_CLASSES = ("car", "bus", "truck", "bicycle", "motorcycle")
_MODEL = None
_MODEL_ERROR = None


def _fallback(image_path: Path, error: str = "") -> Dict[str, Any]:
    detected = {name: 0 for name in TARGET_CLASSES}
    return {
        "analyzer_mode": "fallback_no_yolo",
        "detected_objects": detected,
        "total_pedestrians": 0,
        "total_vehicles": 0,
        "confidence_summary": {
            "detections": 0,
            "average_confidence": 0.0,
            "max_confidence": 0.0,
            "error": error,
        },
        "image_path": str(image_path),
    }


def _load_model():
    global _MODEL, _MODEL_ERROR
    if _MODEL is not None:
        return _MODEL
    if _MODEL_ERROR:
        raise RuntimeError(_MODEL_ERROR)
    try:
        from ultralytics import YOLO

        _MODEL = YOLO("yolov8n.pt")
        return _MODEL
    except Exception as exc:
        _MODEL_ERROR = str(exc)
        raise RuntimeError(_MODEL_ERROR) from exc


def analyze_frame(image_path: str | Path) -> Dict[str, Any]:
    """Return traffic/pedestrian counts for a frame."""

    path = Path(image_path)
    if not path.exists():
        return _fallback(path, f"image does not exist: {path}")

    try:
        model = _load_model()
        results = model(str(path), verbose=False, device="cpu")
    except Exception as exc:
        return _fallback(path, f"YOLO unavailable: {exc}")

    detected = {name: 0 for name in TARGET_CLASSES}
    confidences = []
    try:
        result = results[0]
        names = result.names or {}
        boxes = result.boxes
        if boxes is not None:
            for box in boxes:
                class_id = int(box.cls[0].item())
                label = str(names.get(class_id, class_id))
                if label not in detected:
                    continue
                detected[label] += 1
                confidences.append(float(box.conf[0].item()))
    except Exception as exc:
        return _fallback(path, f"YOLO result parsing failed: {exc}")

    total_pedestrians = detected["person"]
    total_vehicles = sum(detected[name] for name in VEHICLE_CLASSES)
    return {
        "analyzer_mode": "yolo_v8n_cpu",
        "detected_objects": detected,
        "total_pedestrians": total_pedestrians,
        "total_vehicles": total_vehicles,
        "confidence_summary": {
            "detections": len(confidences),
            "average_confidence": round(mean(confidences), 4) if confidences else 0.0,
            "max_confidence": round(max(confidences), 4) if confidences else 0.0,
        },
        "image_path": str(path),
    }
