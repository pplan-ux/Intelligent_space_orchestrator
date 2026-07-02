"""Run one micro-scene sensing cycle and POST it to the Hub."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, Tuple

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tools.micro_scene_sensor.calgary_camera_adapter import fetch_latest_image
from tools.micro_scene_sensor.frame_analyzer import analyze_frame
from tools.micro_scene_sensor.hub_client import post_scene_frame
from tools.micro_scene_sensor.sample_image_adapter import get_sample_image
from tools.micro_scene_sensor.scene_frame_builder import build_scene_frame
from tools.micro_scene_sensor.webcam_adapter import capture_webcam_frame


PROFILE_OBJECTS = {
    "empty": {"person": 0, "car": 0, "bus": 0, "truck": 0, "bicycle": 0, "motorcycle": 0},
    "vehicle_only": {"person": 0, "car": 8, "bus": 1, "truck": 1, "bicycle": 0, "motorcycle": 0},
    "high_conflict": {"person": 8, "car": 10, "bus": 1, "truck": 0, "bicycle": 0, "motorcycle": 0},
}


def _get_image(source: str, camera_index: int) -> Tuple[Path, str, str]:
    if source == "sample":
        return get_sample_image(), "local_sample_image", "sample_image_adapter"
    if source == "webcam":
        try:
            return capture_webcam_frame(camera_index), "local_webcam", "webcam_adapter"
        except Exception as exc:
            print(f"Webcam source failed: {exc}")
            print("Falling back to local sample image.")
            return get_sample_image(), "local_sample_image_fallback", "sample_image_adapter"
    if source == "calgary":
        try:
            return fetch_latest_image(), "calgary_traffic_camera", "calgary_camera_adapter"
        except Exception as exc:
            print(f"Calgary source failed: {exc}")
            print("Falling back to local sample image.")
            return get_sample_image(), "local_sample_image_fallback", "sample_image_adapter"
    raise ValueError(f"Unsupported source: {source}")


def _apply_profile(analysis: Dict[str, Any], profile: str) -> Dict[str, Any]:
    if profile == "detected":
        return analysis
    detected = dict(PROFILE_OBJECTS[profile])
    vehicles = sum(detected.get(name, 0) for name in ("car", "bus", "truck", "bicycle", "motorcycle"))
    total_objects = sum(detected.values())
    profiled = dict(analysis)
    profiled["analyzer_mode"] = f"{analysis.get('analyzer_mode') or 'detected'}+synthetic_{profile}"
    profiled["detected_objects"] = detected
    profiled["total_pedestrians"] = detected.get("person", 0)
    profiled["total_vehicles"] = vehicles
    profiled["confidence_summary"] = {
        "average_confidence": 0.91 if total_objects else 0.62,
        "max_confidence": 0.96 if total_objects else 0.0,
        "detection_count": total_objects,
        "synthetic_profile": profile,
    }
    return profiled


def execute_once(
    *,
    source: str,
    hub_url: str,
    camera_index: int = 0,
    profile: str = "detected",
    print_summary: bool = True,
) -> Dict[str, Any]:
    image_path, source_type, sensor_adapter = _get_image(source, camera_index)
    base_analysis = analyze_frame(image_path) if profile == "detected" else {
        "analyzer_mode": "synthetic_profile",
        "image_path": str(image_path),
    }
    analysis = _apply_profile(base_analysis, profile)
    payload = build_scene_frame(analysis, source_type=source_type, sensor_adapter=sensor_adapter)
    hub_response = post_scene_frame(payload, hub_url=hub_url)

    result = {
        "image_path": str(image_path),
        "analysis": analysis,
        "payload": payload,
        "hub_response": hub_response,
    }
    if print_summary:
        semantics = payload.get("semantics") or {}
        print("")
        print("Micro-scene sensor summary")
        print(f"profile: {profile}")
        print(f"image_path: {image_path}")
        print(f"detected_objects: {analysis.get('detected_objects')}")
        print(f"pedestrian_level: {semantics.get('pedestrian_level')}")
        print(f"vehicle_level: {semantics.get('vehicle_level')}")
        print(f"crossing_conflict_risk: {semantics.get('crossing_conflict_risk')}")
        print("hub response:")
        print(json.dumps(hub_response, ensure_ascii=False, indent=2, default=str))
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Run one Campus / Street micro-scene sensor cycle.")
    parser.add_argument("--source", choices=["calgary", "sample", "webcam"], default="sample")
    parser.add_argument("--hub", default="http://127.0.0.1:8798")
    parser.add_argument("--camera-index", type=int, default=0)
    parser.add_argument("--profile", choices=["detected", "empty", "vehicle_only", "high_conflict"], default="detected")
    args = parser.parse_args()
    execute_once(source=args.source, hub_url=args.hub, camera_index=args.camera_index, profile=args.profile)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
