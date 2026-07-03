"""Shared scene and DeviceCommand policy helpers for the Tongyu Hub."""

from __future__ import annotations

from typing import Any, Dict, List, Mapping, Optional, Tuple


MICRO_SCENE_ID = "micro_scene_campus_gate_transit_stop"

MICRO_SCENE_TRIGGER_TAGS = {
    "micro_scene",
    "campus_gate",
    "transit_stop",
    "traffic",
    "pedestrian",
    "vehicle",
    "crossing_conflict_risk:medium",
    "crossing_conflict_risk:high",
    "vehicle_level:medium",
    "vehicle_level:high",
    "pedestrian_level:medium",
    "pedestrian_level:high",
    "queue_pressure:medium",
    "queue_pressure:high",
}

ALLOWED_COMMAND_TYPES = {
    "g1.unitree_sdk_sequence",
    "spray.scene",
    "spray.stop",
    "speaker.play",
    "speaker.stop",
    "speaker.speak",
    "projection.play",
    "projection.stop",
    "projection.show_scene",
    "show_message",
    "say",
    "notify",
    "log_event",
}

ALLOWED_TARGET_TYPES = {
    "robot",
    "spray_gateway",
    "speaker_gateway",
    "projection_gateway",
    "virtual_display",
    "virtual_speaker",
    "virtual_operator",
    "virtual_logger",
}

MICRO_SCENE_ALLOWED_TARGETS = {
    "virtual_display": {"target_id": "virtual_display_board", "command_types": {"show_message"}},
    "virtual_speaker": {"target_id": "virtual_voice_broadcast", "command_types": {"say"}},
    "virtual_operator": {"target_id": "virtual_operator_notice", "command_types": {"notify"}},
    "virtual_logger": {"target_id": "virtual_event_logger", "command_types": {"log_event"}},
}


def semantic_level(value: Any, fallback: str = "none") -> str:
    normalized = str(value or fallback).strip().lower()
    return normalized if normalized in {"none", "low", "medium", "high"} else fallback


def frame_semantics(frame: Mapping[str, Any]) -> Mapping[str, Any]:
    semantics = frame.get("semantics") or {}
    return semantics if isinstance(semantics, Mapping) else {}


def _nested_mapping(parent: Mapping[str, Any], key: str) -> Mapping[str, Any]:
    value = parent.get(key)
    return value if isinstance(value, Mapping) else {}


def fusion_risk_modifiers(frame: Mapping[str, Any]) -> List[str]:
    fusion = _nested_mapping(frame_semantics(frame), "fusion")
    return [str(item).lower() for item in (fusion.get("risk_modifiers") or [])]


def micro_scene_action_intensity(frame: Mapping[str, Any]) -> str:
    fusion = _nested_mapping(frame_semantics(frame), "fusion")
    return str(fusion.get("action_intensity") or "normal").lower()


def micro_scene_levels(frame: Mapping[str, Any]) -> Dict[str, str]:
    semantics = frame_semantics(frame)
    safety = frame.get("safety") or {}
    safety = safety if isinstance(safety, Mapping) else {}
    return {
        "pedestrian_level": semantic_level(semantics.get("pedestrian_level")),
        "vehicle_level": semantic_level(semantics.get("vehicle_level")),
        "queue_pressure": semantic_level(semantics.get("queue_pressure"), "low"),
        "crossing_conflict_risk": semantic_level(semantics.get("crossing_conflict_risk"), "low"),
        "risk_level": semantic_level(safety.get("risk_level"), "low"),
    }


def is_micro_scene_frame(frame: Mapping[str, Any]) -> bool:
    scene = frame.get("scene") or {}
    tags = {str(item).lower() for item in (frame.get("semantic_tags") or [])}
    tags.update(str(item).lower() for item in (scene.get("tags") or []))
    return (
        str(scene.get("situation_id") or "").lower() == MICRO_SCENE_ID
        or "micro_scene" in tags
        or bool(tags & MICRO_SCENE_TRIGGER_TAGS)
    )


def should_plan_micro_scene(frame: Mapping[str, Any]) -> bool:
    if not is_micro_scene_frame(frame):
        return False
    levels = micro_scene_levels(frame)
    if is_rainy_queue_medium_context(frame):
        return True
    if levels["crossing_conflict_risk"] in {"medium", "high"}:
        return True
    pedestrian_busy = levels["pedestrian_level"] in {"medium", "high"}
    vehicle_busy = levels["vehicle_level"] in {"medium", "high"}
    return pedestrian_busy and vehicle_busy


def micro_scene_risk_level(frame: Mapping[str, Any]) -> str:
    levels = micro_scene_levels(frame)
    fusion = _nested_mapping(frame_semantics(frame), "fusion")
    fusion_phase = semantic_level(fusion.get("risk_phase"), "low")
    if "high" in {
        levels["risk_level"],
        levels["crossing_conflict_risk"],
        levels["queue_pressure"],
        fusion_phase,
    }:
        return "high"
    if fusion_phase == "medium" or should_plan_micro_scene(frame):
        return "medium"
    return "low"


def is_rainy_queue_medium_context(frame: Mapping[str, Any]) -> bool:
    semantics = frame_semantics(frame)
    weather = _nested_mapping(semantics, "weather")
    levels = micro_scene_levels(frame)
    return (
        str(weather.get("condition") or "").lower() == "rain"
        and levels["risk_level"] == "medium"
        and levels["queue_pressure"] in {"medium", "high"}
    )


def is_high_multimodal_escalation(frame: Mapping[str, Any]) -> bool:
    semantics = frame_semantics(frame)
    weather = _nested_mapping(semantics, "weather")
    levels = micro_scene_levels(frame)
    modifiers = set(fusion_risk_modifiers(frame))
    return (
        micro_scene_risk_level(frame) == "high"
        and (
            str(weather.get("condition") or "").lower() in {"rain", "snow"}
            or "visibility_watch" in modifiers
            or levels["vehicle_level"] == "high"
        )
    )


def micro_scene_command_profile(frame: Mapping[str, Any]) -> str:
    risk = micro_scene_risk_level(frame)
    if risk == "low":
        return "observe_only"
    if is_rainy_queue_medium_context(frame):
        return "medium_log_operator"
    if risk == "high" and is_high_multimodal_escalation(frame):
        return "high_escalated"
    return f"{risk}_standard"


def _command_body(command: Mapping[str, Any]) -> Mapping[str, Any]:
    body = command.get("command") or {}
    return body if isinstance(body, Mapping) else {}


def validate_planned_command(
    command: Mapping[str, Any],
    *,
    scenario_id: str,
    source_frame_id: Optional[str] = None,
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Normalize and validate a planned command before it reaches command_history."""

    if not isinstance(command, Mapping):
        return None, "command is not an object"

    body = _command_body(command)
    command_type = str(body.get("type") or command.get("type") or command.get("command_type") or "").strip()
    target_type = str(command.get("target_type") or "").strip()
    target_id = str(command.get("target_id") or "").strip()
    params = body.get("params") if isinstance(body.get("params"), Mapping) else command.get("params")
    params = dict(params or {})

    if not target_type or target_type not in ALLOWED_TARGET_TYPES:
        return None, f"target_type not allowed: {target_type or '<missing>'}"
    if not command_type or command_type not in ALLOWED_COMMAND_TYPES:
        return None, f"command.type not allowed: {command_type or '<missing>'}"

    if scenario_id == MICRO_SCENE_ID:
        policy = MICRO_SCENE_ALLOWED_TARGETS.get(target_type)
        if not policy:
            return None, "micro-scene scenario only allows virtual target types"
        expected_target = str(policy["target_id"])
        if target_id != expected_target:
            return None, f"micro-scene target_id must be {expected_target}, got {target_id or '<missing>'}"
        if command_type not in policy["command_types"]:
            return None, f"micro-scene command.type not allowed for {target_type}: {command_type}"

        for key in ("reason", "priority", "source_frame_id"):
            if key in command and key not in params:
                params[key] = command[key]
        if source_frame_id and not params.get("source_frame_id"):
            params["source_frame_id"] = source_frame_id
        missing = [key for key in ("reason", "priority", "source_frame_id") if params.get(key) in (None, "")]
        if missing:
            return None, f"micro-scene command.params missing required keys: {', '.join(missing)}"

    if not target_id:
        return None, "target_id is required"

    return {
        "target_id": target_id,
        "target_type": target_type,
        "command": {"type": command_type, "params": params},
        "routing": dict(command.get("routing") or {}),
        "ack_required": bool(command.get("ack_required", True)),
        "timeout_ms": int(command.get("timeout_ms") or 15000),
    }, None


def validate_planned_commands(
    commands: Any,
    *,
    scenario_id: str,
    source_frame_id: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], List[str]]:
    valid: List[Dict[str, Any]] = []
    errors: List[str] = []
    if not isinstance(commands, list):
        return valid, ["commands must be a list"]
    for index, command in enumerate(commands, start=1):
        normalized, error = validate_planned_command(
            command,
            scenario_id=scenario_id,
            source_frame_id=source_frame_id,
        )
        if normalized:
            valid.append(normalized)
        elif error:
            errors.append(f"command[{index}]: {error}")
    return valid, errors
