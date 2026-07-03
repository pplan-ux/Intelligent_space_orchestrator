"""Campus-level command arbitration for Dingxiang micro-scene commands."""

from __future__ import annotations

import time
import json
import hashlib
from datetime import datetime
from typing import Any, Dict, Iterable, List, Mapping, Optional, Tuple


PRIORITY_RANK = {"high": 3, "medium": 2, "low": 1}
COOLDOWN_SECONDS = {
    ("virtual_display_board", "show_message"): 30,
    ("virtual_voice_broadcast", "say"): 60,
    ("virtual_operator_notice", "notify"): 120,
}


def _command_type(command: Mapping[str, Any]) -> str:
    body = command.get("command") or {}
    return str(body.get("type") or command.get("type") or "")


def _command_params(command: Mapping[str, Any]) -> Mapping[str, Any]:
    body = command.get("command") or {}
    params = body.get("params") or {}
    return params if isinstance(params, Mapping) else {}


def _priority(command: Mapping[str, Any]) -> str:
    params = _command_params(command)
    priority = str(params.get("priority") or command.get("priority") or "").lower()
    return priority if priority in PRIORITY_RANK else "low"


def _message(command: Mapping[str, Any]) -> str:
    return str(_command_params(command).get("message") or "")


def _risk_phase(command: Mapping[str, Any], world_state: Mapping[str, Any]) -> str:
    return str(_command_params(command).get("risk_phase") or world_state.get("risk_phase") or "").lower()


def _state_signature(command: Mapping[str, Any], world_state: Mapping[str, Any]) -> str:
    return str(_command_params(command).get("state_signature") or world_state.get("state_signature") or "")


def _space_id(command: Mapping[str, Any], world_state: Mapping[str, Any]) -> str:
    return str(command.get("space_id") or world_state.get("space_id") or "unknown")


def _timestamp_ms(command: Mapping[str, Any]) -> int:
    raw = command.get("timestamp")
    if isinstance(raw, (int, float)):
        return int(raw)
    if isinstance(raw, str):
        try:
            normalized = raw.replace("Z", "+00:00")
            return int(datetime.fromisoformat(normalized).timestamp() * 1000)
        except ValueError:
            return 0
    return 0


def _recent_history(
    command_history: Iterable[Mapping[str, Any]],
    *,
    now_ms: int,
    max_age_sec: int,
) -> Iterable[Mapping[str, Any]]:
    cutoff = now_ms - max_age_sec * 1000
    for command in command_history:
        if _timestamp_ms(command) >= cutoff:
            yield command


def _intent_hash(command: Mapping[str, Any], world_state: Mapping[str, Any]) -> str:
    body = {
        "space_id": _space_id(command, world_state),
        "target_id": command.get("target_id"),
        "command_type": _command_type(command),
        "message": _message(command),
        "risk_phase": _risk_phase(command, world_state),
        "state_signature": _state_signature(command, world_state),
    }
    raw = json.dumps(body, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


class CampusCommandArbiter:
    def __init__(self) -> None:
        self.last_decision: Dict[str, Any] = {}
        self.approved_count = 0
        self.suppressed_count = 0
        self.recent_suppressed_commands: List[Dict[str, Any]] = []

    @property
    def rules(self) -> Dict[str, Any]:
        return {
            "priority_order": ["high", "medium", "low"],
            "deduplication_window_sec": 60,
            "cooldown_sec": {
                "virtual_display_board.show_message": 30,
                "virtual_voice_broadcast.say": 60,
                "virtual_operator_notice.notify": 120,
                "virtual_event_logger.log_event": 0,
            },
            "resource_lock": "same target_id in the same second approves only one command",
            "operator_approval": "virtual_* commands do not require operator approval by default",
        }

    def status(self) -> Dict[str, Any]:
        return {
            "mode": "active",
            "last_decision": self.last_decision,
            "approved_count": self.approved_count,
            "suppressed_count": self.suppressed_count,
            "rules": self.rules,
            "recent_suppressed_commands": self.recent_suppressed_commands[-20:],
        }

    def arbitrate(
        self,
        candidate_commands: List[Dict[str, Any]],
        *,
        command_history: List[Dict[str, Any]],
        world_state: Mapping[str, Any],
    ) -> Dict[str, Any]:
        now_ms = int(time.time() * 1000)
        sorted_candidates = sorted(
            enumerate(candidate_commands),
            key=lambda item: (-PRIORITY_RANK.get(_priority(item[1]), 1), item[0]),
        )
        approved: List[Dict[str, Any]] = []
        suppressed: List[Dict[str, Any]] = []
        resource_locks: Dict[Tuple[str, int], Dict[str, Any]] = {}

        for _index, command in sorted_candidates:
            candidate = dict(command)
            params = dict(_command_params(candidate))
            space_id = _space_id(candidate, world_state)
            target_id = str(candidate.get("target_id") or "")
            command_type = _command_type(candidate)
            message = _message(candidate)
            candidate["requires_operator_approval"] = bool(candidate.get("requires_operator_approval", False))
            params["intent_hash"] = _intent_hash(candidate, world_state)
            candidate["command"] = {"type": command_type, "params": params}

            reason = self._suppression_reason(
                candidate,
                command_history=command_history,
                approved=approved,
                world_state=world_state,
                now_ms=now_ms,
            )

            lock_key = (target_id, now_ms // 1000)
            if not reason and lock_key in resource_locks:
                reason = "resource_lock_conflict"

            if reason:
                suppressed.append(self._suppressed_record(candidate, reason, space_id))
                continue

            params.setdefault("priority", _priority(candidate))
            params.setdefault("intent_hash", _intent_hash(candidate, world_state))
            candidate["command"] = {"type": command_type, "params": params}
            resource_locks[lock_key] = candidate
            approved.append(candidate)

        self.approved_count += len(approved)
        self.suppressed_count += len(suppressed)
        self.recent_suppressed_commands = (self.recent_suppressed_commands + suppressed)[-80:]
        self.last_decision = {
            "decision_id": f"arbiter_{now_ms}",
            "mode": "active",
            "space_id": world_state.get("space_id"),
            "candidate_count": len(candidate_commands),
            "approved_count": len(approved),
            "suppressed_count": len(suppressed),
            "approval_policy": {
                "requires_operator_approval_supported": True,
                "virtual_commands_require_operator_approval": False,
            },
            "approved_message_ids": [command.get("message_id") for command in approved],
            "suppressed": suppressed,
        }
        return {
            "approved_commands": approved,
            "suppressed_commands": suppressed,
            "decision": self.last_decision,
        }

    def _suppression_reason(
        self,
        command: Mapping[str, Any],
        *,
        command_history: List[Dict[str, Any]],
        approved: List[Dict[str, Any]],
        world_state: Mapping[str, Any],
        now_ms: int,
    ) -> Optional[str]:
        space_id = _space_id(command, world_state)
        target_id = str(command.get("target_id") or "")
        command_type = _command_type(command)
        message = _message(command)
        state_signature = _state_signature(command, world_state)
        risk_phase = _risk_phase(command, world_state)

        if state_signature:
            for previous in reversed(command_history):
                if _space_id(previous, world_state) != space_id:
                    continue
                previous_signature = _state_signature(previous, world_state)
                previous_phase = _risk_phase(previous, world_state)
                if previous_signature == state_signature and previous_phase == risk_phase:
                    return "no_state_change"
                break

        for previous in _recent_history(command_history, now_ms=now_ms, max_age_sec=60):
            if (
                _space_id(previous, world_state) == space_id
                and previous.get("target_id") == target_id
                and _command_type(previous) == command_type
                and _message(previous) == message
            ):
                return "duplicate_within_cooldown"

        cooldown = COOLDOWN_SECONDS.get((target_id, command_type), 0)
        if cooldown:
            for previous in _recent_history(command_history, now_ms=now_ms, max_age_sec=cooldown):
                if (
                    _space_id(previous, world_state) == space_id
                    and previous.get("target_id") == target_id
                    and _command_type(previous) == command_type
                ):
                    return "cooldown_active"
            for previous in approved:
                if (
                    _space_id(previous, world_state) == space_id
                    and previous.get("target_id") == target_id
                    and _command_type(previous) == command_type
                ):
                    return "cooldown_active"

        return None

    def _suppressed_record(self, command: Mapping[str, Any], reason: str, space_id: str) -> Dict[str, Any]:
        params = _command_params(command)
        return {
            "message_id": command.get("message_id"),
            "space_id": space_id,
            "target_id": command.get("target_id"),
            "target_type": command.get("target_type"),
            "command_type": _command_type(command),
            "message": params.get("message"),
            "priority": _priority(command),
            "reason": reason,
            "state_signature": params.get("state_signature"),
            "risk_phase": params.get("risk_phase"),
            "intent_hash": params.get("intent_hash"),
            "suppressed_at_ms": int(time.time() * 1000),
        }
