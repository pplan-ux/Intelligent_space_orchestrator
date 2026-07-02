"""Run one micro-scene sensing cycle and POST it to the Hub."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tools.micro_scene_sensor.calgary_camera_adapter import fetch_latest_image
from tools.micro_scene_sensor.calgary_demo_player import prepare_calgary_demo_frames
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


AGENT_MODES = ("observe_only", "trigger", "every_n", "always")


def resolve_agent_mode(source: str, agent_mode: Optional[str]) -> str:
    if agent_mode:
        return agent_mode
    if source == "calgary-demo":
        return "observe_only"
    return "trigger"


def _get_image(
    source: str,
    camera_index: int,
    *,
    demo_frame_index: int = 0,
    demo_frames: Optional[List[Path]] = None,
    demo_frame_count: int = 2,
) -> Tuple[Path, str, str, str]:
    if source == "sample":
        return get_sample_image(), "local_sample_image", "sample_image_adapter", "sample"
    if source == "webcam":
        try:
            return capture_webcam_frame(camera_index), "local_webcam", "webcam_adapter", "latest"
        except Exception as exc:
            print(f"Webcam source failed: {exc}")
            print("Falling back to local sample image.")
            return get_sample_image(), "local_sample_image_fallback", "sample_image_adapter", "sample"
    if source == "calgary":
        try:
            return fetch_latest_image(), "calgary_traffic_camera", "calgary_camera_adapter", "latest"
        except Exception as exc:
            print(f"Calgary source failed: {exc}")
            print("Falling back to local sample image.")
            return get_sample_image(), "local_sample_image_fallback", "sample_image_adapter", "sample"
    if source == "calgary-demo":
        frames = demo_frames or prepare_calgary_demo_frames(demo_frame_count)
        image_path = frames[demo_frame_index % len(frames)]
        frame_name = image_path.stem if image_path.stem else f"calgary_{demo_frame_index + 1:02d}"
        return image_path, "calgary_demo_camera_sequence", "calgary_demo_player", frame_name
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


def _should_trigger_agent(payload: Dict[str, Any]) -> bool:
    semantics = payload.get("semantics") or {}
    safety = payload.get("safety") or {}
    risk_level = str(safety.get("risk_level") or "low").lower()
    conflict = str(semantics.get("crossing_conflict_risk") or "low").lower()
    pedestrian_level = str(semantics.get("pedestrian_level") or "none").lower()
    vehicle_level = str(semantics.get("vehicle_level") or "none").lower()
    return (
        risk_level in {"medium", "high"}
        or conflict in {"medium", "high"}
        or (pedestrian_level in {"medium", "high"} and vehicle_level in {"medium", "high"})
    )


def _skip_llm_for_mode(agent_mode: str, payload: Dict[str, Any], frame_number: int, agent_every_n: int) -> Tuple[bool, str]:
    if agent_mode == "observe_only":
        return True, "demo_playback_observe_only" if (payload.get("runtime_hints") or {}).get("demo_playback") else "observe_only"
    if agent_mode == "trigger":
        if _should_trigger_agent(payload):
            return False, "trigger_condition_met"
        return True, "trigger_condition_not_met"
    if agent_mode == "every_n":
        every_n = max(int(agent_every_n or 1), 1)
        if frame_number % every_n == 0:
            return False, f"every_{every_n}_frame_triggered"
        return True, f"waiting_for_every_{every_n}_frame"
    if agent_mode == "always":
        return False, "always_trigger"
    return True, f"unknown_agent_mode:{agent_mode}"


def execute_once(
    *,
    source: str,
    hub_url: str,
    camera_index: int = 0,
    profile: str = "detected",
    space_id: str = "demo_campus_gate_stop",
    site_name: str = "校门口候车点",
    scene_type: str = "campus_gate_or_transit_stop",
    agent_mode: Optional[str] = None,
    agent_every_n: int = 10,
    frame_number: int = 1,
    demo_frame_index: int = 0,
    demo_frame_count: int = 2,
    demo_frames: Optional[List[Path]] = None,
    print_summary: bool = True,
) -> Dict[str, Any]:
    resolved_agent_mode = resolve_agent_mode(source, agent_mode)
    if resolved_agent_mode == "always":
        print("Warning: --agent-mode always can trigger LLM/API calls every frame and may consume credits.")

    image_path, source_type, sensor_adapter, demo_frame_name = _get_image(
        source,
        camera_index,
        demo_frame_index=demo_frame_index,
        demo_frames=demo_frames,
        demo_frame_count=demo_frame_count,
    )
    base_analysis = analyze_frame(image_path) if profile == "detected" else {
        "analyzer_mode": "synthetic_profile",
        "image_path": str(image_path),
    }
    analysis = _apply_profile(base_analysis, profile)
    source_profile = "calgary_demo" if source == "calgary-demo" else profile
    runtime_hints = {
        "agent_mode": resolved_agent_mode,
        "agent_every_n": max(int(agent_every_n or 1), 1),
        "frame_number": int(frame_number or 1),
        "demo_playback": source == "calgary-demo",
        "demo_frame_name": demo_frame_name,
        "source_profile": source_profile,
    }
    payload = build_scene_frame(
        analysis,
        source_type=source_type,
        sensor_adapter=sensor_adapter,
        space_id=space_id,
        site_name=site_name,
        scene_type=scene_type,
        runtime_hints=runtime_hints,
        demo_frame_name=demo_frame_name,
        source_profile=source_profile,
    )
    skip_llm, skip_reason = _skip_llm_for_mode(resolved_agent_mode, payload, int(frame_number or 1), agent_every_n)
    payload["runtime_hints"]["skip_llm"] = skip_llm
    payload["runtime_hints"]["skip_reason"] = skip_reason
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
        print(f"space_id: {space_id}")
        print(f"site_name: {site_name}")
        print(f"scene_type: {scene_type}")
        print(f"agent_mode: {resolved_agent_mode}")
        print(f"skip_llm: {skip_llm} ({skip_reason})")
        print(f"demo_frame_name: {demo_frame_name}")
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
    parser.add_argument("--source", choices=["calgary", "calgary-demo", "sample", "webcam"], default="sample")
    parser.add_argument("--hub", default="http://127.0.0.1:8798")
    parser.add_argument("--camera-index", type=int, default=0)
    parser.add_argument("--profile", choices=["detected", "empty", "vehicle_only", "high_conflict"], default="detected")
    parser.add_argument("--agent-mode", choices=AGENT_MODES, default=None)
    parser.add_argument("--agent-every-n", type=int, default=10)
    parser.add_argument("--demo-frame-count", type=int, default=2)
    parser.add_argument("--space-id", default="demo_campus_gate_stop")
    parser.add_argument("--site-name", default="校门口候车点")
    parser.add_argument("--scene-type", default="campus_gate_or_transit_stop")
    args = parser.parse_args()
    execute_once(
        source=args.source,
        hub_url=args.hub,
        camera_index=args.camera_index,
        profile=args.profile,
        agent_mode=args.agent_mode,
        agent_every_n=args.agent_every_n,
        demo_frame_count=args.demo_frame_count,
        space_id=args.space_id,
        site_name=args.site_name,
        scene_type=args.scene_type,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
