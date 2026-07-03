"""Build Hub-compatible SceneSemanticFrame payloads from image analysis."""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional


CST = timezone(timedelta(hours=8))
SPACE_ID = "demo_campus_gate_stop"
SITE_NAME = "校门口候车点"
SCENE_TYPE = "campus_gate_or_transit_stop"
SOURCE_ID = "micro_scene_sensor"


def _now_cst() -> str:
    return datetime.now(CST).isoformat(timespec="milliseconds")


def _level(count: int, low: int, medium: int, high: int) -> str:
    if count <= 0:
        return "none"
    if count < medium:
        return "low"
    if count < high:
        return "medium"
    return "high"


def _queue_pressure(pedestrians: int, bus_presence: bool) -> str:
    if pedestrians >= 7 or (bus_presence and pedestrians >= 4):
        return "high"
    if pedestrians >= 3 or bus_presence:
        return "medium"
    return "low"


def _conflict_risk(pedestrians: int, vehicles: int) -> str:
    if pedestrians >= 3 and vehicles >= 4:
        return "high"
    if pedestrians > 0 and vehicles > 0:
        return "medium"
    return "low"


def _risk_level(queue_pressure: str, conflict_risk: str, vehicle_level: str) -> str:
    if "high" in {queue_pressure, conflict_risk, vehicle_level}:
        return "high"
    if "medium" in {queue_pressure, conflict_risk, vehicle_level}:
        return "medium"
    return "low"


def _thermal_comfort(temperature_c: float, humidity_pct: float) -> str:
    if temperature_c >= 30 and humidity_pct >= 70:
        return "humid_hot"
    if temperature_c >= 28 and humidity_pct >= 70:
        return "warm_humid"
    if temperature_c <= 5:
        return "cold"
    return "comfortable"


def _build_demo_multimodal_semantics(
    *,
    enabled: bool,
    weather_condition: str,
    temperature_c: float,
    humidity_pct: float,
    wifi_people_count: int,
    queue_pressure: str,
    risk_level: str,
    visibility_condition: str,
) -> Dict[str, Any]:
    if not enabled:
        return {
            "weather": {},
            "environment": {},
            "occupancy": {},
            "fusion": {
                "risk_phase": risk_level,
                "state_signature": "",
                "risk_modifiers": [],
                "action_intensity": "normal" if risk_level == "low" else risk_level,
            },
        }

    condition = str(weather_condition or "clear").lower()
    thermal_comfort = _thermal_comfort(float(temperature_c), float(humidity_pct))
    modifiers: List[str] = []
    if condition in {"rain", "snow"}:
        modifiers.append(condition)
    if thermal_comfort in {"humid_hot", "warm_humid"}:
        modifiers.append("humid_hot")
    if queue_pressure in {"medium", "high"}:
        modifiers.append(f"queue_pressure_{queue_pressure}")
    if int(wifi_people_count or 0) >= 40:
        modifiers.append("occupancy_high")
    if visibility_condition == "poor" or condition in {"rain", "snow"}:
        modifiers.append("visibility_watch")

    if risk_level == "high" and {"rain", "snow", "visibility_watch"} & set(modifiers):
        action_intensity = "elevated"
    elif risk_level == "medium" and modifiers:
        action_intensity = "moderate"
    elif risk_level == "low":
        action_intensity = "observe"
    else:
        action_intensity = risk_level

    return {
        "weather": {
            "condition": condition,
            "source": "demo_multimodal_context",
        },
        "environment": {
            "temperature_c": float(temperature_c),
            "humidity_pct": float(humidity_pct),
            "thermal_comfort": thermal_comfort,
            "source": "demo_multimodal_context",
        },
        "occupancy": {
            "wifi_people_count": int(wifi_people_count or 0),
            "source": "demo_multimodal_context",
        },
        "fusion": {
            "risk_phase": risk_level,
            "state_signature": "",
            "risk_modifiers": modifiers,
            "action_intensity": action_intensity,
        },
    }


def _aggregate_entities(detected: Dict[str, int]) -> List[Dict[str, Any]]:
    entities: List[Dict[str, Any]] = []
    if detected.get("person", 0) > 0:
        entities.append({
            "id": "aggregate_pedestrians",
            "type": "pedestrian_group",
            "count": detected["person"],
            "identity_policy": "aggregate_only_no_person_identity",
        })
    vehicle_count = sum(detected.get(name, 0) for name in ("car", "bus", "truck", "bicycle", "motorcycle"))
    if vehicle_count > 0:
        entities.append({
            "id": "aggregate_vehicles",
            "type": "vehicle_flow",
            "count": vehicle_count,
            "breakdown": {name: detected.get(name, 0) for name in ("car", "bus", "truck", "bicycle", "motorcycle")},
        })
    if detected.get("bus", 0) > 0:
        entities.append({
            "id": "aggregate_buses",
            "type": "transit_vehicle",
            "count": detected["bus"],
        })
    return entities


def _events(total_vehicles: int, conflict_risk: str, queue_pressure: str, bus_presence: bool) -> List[Dict[str, Any]]:
    events: List[Dict[str, Any]] = []
    if total_vehicles >= 6:
        events.append({"type": "high_vehicle_flow", "severity": "watch", "confidence": 0.72})
    if conflict_risk in {"medium", "high"}:
        events.append({"type": "pedestrian_vehicle_conflict_risk", "severity": conflict_risk, "confidence": 0.74})
    if bus_presence and queue_pressure in {"medium", "high"}:
        events.append({"type": "bus_stop_queue_pressure", "severity": queue_pressure, "confidence": 0.7})
    return events


def build_scene_frame(
    analysis: Dict[str, Any],
    *,
    source_type: str,
    sensor_adapter: str,
    space_id: str = SPACE_ID,
    site_name: str = SITE_NAME,
    scene_type: str = SCENE_TYPE,
    runtime_hints: Optional[Dict[str, Any]] = None,
    demo_frame_name: Optional[str] = None,
    source_profile: Optional[str] = None,
    source_metadata: Optional[Dict[str, Any]] = None,
    multimodal_context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Convert analysis into the current Hub's SceneSemanticFrame payload."""

    runtime_hints = dict(runtime_hints or {})
    source_metadata = dict(source_metadata or {})
    multimodal_context = dict(multimodal_context or {})
    if demo_frame_name:
        runtime_hints.setdefault("demo_frame_name", demo_frame_name)
    if source_profile:
        runtime_hints.setdefault("source_profile", source_profile)
    for key in ("video_name", "video_timestamp_ms", "frame_index", "frame_count", "run_id"):
        if key in source_metadata:
            runtime_hints.setdefault(key, source_metadata[key])

    detected = dict(analysis.get("detected_objects") or {})
    pedestrians = int(analysis.get("total_pedestrians") or detected.get("person") or 0)
    vehicles = int(analysis.get("total_vehicles") or 0)
    bus_presence = int(detected.get("bus") or 0) > 0

    pedestrian_level = _level(pedestrians, low=1, medium=3, high=7)
    vehicle_level = _level(vehicles, low=1, medium=4, high=9)
    queue_pressure = _queue_pressure(pedestrians, bus_presence)
    crossing_conflict_risk = _conflict_risk(pedestrians, vehicles)
    visibility_condition = "poor" if analysis.get("analyzer_mode") == "fallback_no_yolo" else "normal"
    risk_level = _risk_level(queue_pressure, crossing_conflict_risk, vehicle_level)
    multimodal_semantics = _build_demo_multimodal_semantics(
        enabled=bool(multimodal_context.get("demo_multimodal")),
        weather_condition=str(multimodal_context.get("weather_condition") or "clear"),
        temperature_c=float(multimodal_context.get("temperature_c") or 29),
        humidity_pct=float(multimodal_context.get("humidity_pct") or 78),
        wifi_people_count=int(multimodal_context.get("wifi_people_count") or 42),
        queue_pressure=queue_pressure,
        risk_level=risk_level,
        visibility_condition=visibility_condition,
    )

    semantic_tags = [
        "micro_scene",
        "campus_gate",
        "transit_stop",
        "traffic",
        "pedestrian",
        "vehicle",
        space_id,
        scene_type,
        f"pedestrian:{pedestrian_level}",
        f"pedestrian_level:{pedestrian_level}",
        f"vehicle:{vehicle_level}",
        f"vehicle_level:{vehicle_level}",
        f"queue_pressure:{queue_pressure}",
        f"crossing_conflict_risk:{crossing_conflict_risk}",
        f"risk:{risk_level}",
    ]
    if bus_presence:
        semantic_tags.append("bus_present")
    if runtime_hints.get("demo_playback"):
        semantic_tags.append("demo_playback")
    if (runtime_hints.get("source_profile") or source_profile) == "calgary_demo":
        semantic_tags.append("calgary_demo")
    if runtime_hints.get("video_playback"):
        semantic_tags.extend(["video_file", "local_mp4"])
    if multimodal_context.get("demo_multimodal"):
        semantic_tags.append("demo_multimodal")
        for modifier in multimodal_semantics["fusion"].get("risk_modifiers") or []:
            semantic_tags.append(f"risk_modifier:{modifier}")
    if runtime_hints.get("frame_index"):
        semantic_tags.append(f"frame_index:{runtime_hints.get('frame_index')}")
    agent_mode = str(runtime_hints.get("agent_mode") or "").strip()
    if agent_mode:
        semantic_tags.append(f"agent_mode:{agent_mode}")

    summary = (
        f"Micro-scene sensor observed {pedestrians} pedestrians and {vehicles} vehicles "
        f"near {site_name}."
    )

    raw_ref = {
        "source_image_path": analysis.get("image_path"),
        "source_type": source_type,
        "sensor_adapter": sensor_adapter,
        "demo_frame_name": runtime_hints.get("demo_frame_name"),
        "source_profile": runtime_hints.get("source_profile") or source_profile,
    }
    for key in ("video_name", "video_timestamp_ms", "frame_index", "frame_count", "run_id"):
        if key in source_metadata:
            raw_ref[key] = source_metadata[key]

    video_semantics = {
        "source_type": source_type,
        "sensor_adapter": sensor_adapter,
        "detected_objects": detected,
        "pedestrian_level": pedestrian_level,
        "vehicle_level": vehicle_level,
        "queue_pressure": queue_pressure,
        "crossing_conflict_risk": crossing_conflict_risk,
        "visibility_condition": visibility_condition,
    }
    for key in ("video_name", "video_timestamp_ms", "frame_index", "frame_count", "run_id"):
        if key in source_metadata:
            video_semantics[key] = source_metadata[key]

    return {
        # Current Hub accepts only None or "scene_semantic_frame".
        # The requested dotted name can be added server-side later as an alias.
        "message_type": "scene_semantic_frame",
        "frame_id": f"ssf_micro_scene_{int(time.time() * 1000)}",
        "timestamp": _now_cst(),
        "source_id": SOURCE_ID,
        "space_id": space_id,
        "time_window": {"aggregation": "single_image_frame", "duration_sec": 0},
        "scene": {
            "situation_id": "micro_scene_campus_gate_transit_stop",
            "summary": summary,
            "intent_hint": "micro_scene_observe",
            "tags": semantic_tags,
            "scene_type": scene_type,
            "site_id": space_id,
            "site_name": site_name,
            "protocol_alias": "scene.semantic.frame",
        },
        "semantics": {
            "pedestrian_level": pedestrian_level,
            "vehicle_level": vehicle_level,
            "bus_presence": bus_presence,
            "queue_pressure": queue_pressure,
            "crossing_conflict_risk": crossing_conflict_risk,
            "visibility_condition": visibility_condition,
            "analyzer_mode": analysis.get("analyzer_mode"),
            "detected_objects": detected,
            "confidence_summary": analysis.get("confidence_summary") or {},
            "video": video_semantics,
            "audio": {},
            "weather": multimodal_semantics["weather"],
            "environment": multimodal_semantics["environment"],
            "occupancy": multimodal_semantics["occupancy"],
            "commerce": {},
            "energy": {},
            "access_control": {},
            "robot_feedback": {},
            "fusion": multimodal_semantics["fusion"],
        },
        "entities": _aggregate_entities(detected),
        "events": _events(vehicles, crossing_conflict_risk, queue_pressure, bus_presence),
        "affordances": [
            {"action": "observe_micro_scene", "target_zone": space_id},
            {"action": "raise_operator_attention", "risk_level": risk_level},
        ],
        "safety": {
            "risk_level": risk_level,
            "reason": f"queue_pressure={queue_pressure}, crossing_conflict_risk={crossing_conflict_risk}",
            "recommended_attention": "operator_watch" if risk_level == "medium" else "operator_review" if risk_level == "high" else "normal_monitoring",
        },
        "raw_refs": [raw_ref],
        "semantic_tags": semantic_tags,
        "runtime_hints": runtime_hints,
        "confidence": float((analysis.get("confidence_summary") or {}).get("average_confidence") or 0.62),
        "priority": {"low": 0.42, "medium": 0.68, "high": 0.86}.get(risk_level, 0.5),
    }
