"""Rule-based prediction MVP for Dingxiang dining shared spaces."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional


CST = timezone(timedelta(hours=8))
DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "dingxiang_prediction_demo" / "dining_hall_shared_space_timeseries.json"
DEFAULT_SITE_ID = "dining_hall_shared_space"
SPACE_SWITCH_EVENING_PROFILE = "space_switch_evening"
SPACE_MODE_LABELS = {
    "dining": "就餐",
    "transition": "过渡",
    "study_social": "轻学习 / 交流",
    "self_study_social": "自习优先 / 交流混合",
    "cleaning": "清洁",
}


def _now_cst() -> datetime:
    return datetime.now(CST)


def _parse_timestamp(value: Any) -> datetime:
    text = str(value or "")
    if text.endswith("+08:00"):
        return datetime.fromisoformat(text)
    return datetime.fromisoformat(text).replace(tzinfo=CST)


def load_prediction_demo_data(site_id: str = DEFAULT_SITE_ID) -> Dict[str, Any]:
    if not DATA_PATH.exists():
        raise FileNotFoundError(str(DATA_PATH))
    payload = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    records = [
        dict(item)
        for item in payload.get("records", [])
        if str(item.get("site_id") or "") == site_id
    ]
    records.sort(key=lambda item: str(item.get("timestamp") or ""))
    return {
        "metadata": payload.get("metadata") or {},
        "records": records,
    }


def _profile_records(records: List[Dict[str, Any]], profile: Optional[str]) -> List[Dict[str, Any]]:
    if not profile:
        return records
    matches = [item for item in records if str(item.get("profile") or "") == profile]
    return matches or records


def _minutes_of_day(record: Mapping[str, Any]) -> int:
    ts = _parse_timestamp(record.get("timestamp"))
    return ts.hour * 60 + ts.minute


def _select_record(records: List[Dict[str, Any]], *, day_type: str, minute: int) -> Dict[str, Any]:
    same_day = [item for item in records if item.get("day_type") == day_type] or records
    past = [item for item in same_day if _minutes_of_day(item) <= minute]
    if past:
        return past[-1]
    return same_day[0]


def _record_at_or_after(records: List[Dict[str, Any]], *, day_type: str, minute: int) -> Dict[str, Any]:
    same_day = [item for item in records if item.get("day_type") == day_type] or records
    future = [item for item in same_day if _minutes_of_day(item) >= minute]
    if future:
        return future[0]
    return same_day[-1]


def _record_nearest(records: List[Dict[str, Any]], *, minute: int) -> Dict[str, Any]:
    return min(records, key=lambda item: abs(_minutes_of_day(item) - minute))


def _pressure(rate: float, idle_seats: int) -> str:
    if rate >= 0.85 or idle_seats < 20:
        return "high"
    if rate >= 0.58 or idle_seats < 70:
        return "medium"
    return "low"


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(value, high))


def _current_state(record: Mapping[str, Any]) -> Dict[str, Any]:
    keys = [
        "day_type",
        "class_schedule_phase",
        "seat_capacity",
        "occupied_seats",
        "idle_seats",
        "occupancy_rate",
        "wifi_people_count",
        "transaction_count",
        "video_seat_occupancy_level",
        "table_stay_level",
        "weather_condition",
        "temperature_c",
        "humidity_pct",
        "energy_load_kw",
        "cleaning_staff_available",
        "flexible_space_mode",
    ]
    current = {key: record.get(key) for key in keys}
    if "current_space_mode" in record:
        current["current_space_mode"] = record.get("current_space_mode")
    return current


def _space_mode(
    *,
    current: Mapping[str, Any],
    forecast_record: Mapping[str, Any],
    predicted_rate: float,
    predicted_idle: int,
    direction: str,
) -> str:
    capacity = int(current.get("seat_capacity") or 0)
    day_type = str(current.get("day_type") or "weekday")
    phase = str(current.get("class_schedule_phase") or "")
    table_stay = str(current.get("table_stay_level") or "normal")
    cleaning_available = bool(current.get("cleaning_staff_available"))
    current_rate = float(current.get("occupancy_rate") or 0)

    if predicted_rate >= 0.72:
        return "dining"
    if day_type == "weekend" and predicted_rate < 0.52:
        return "study_social"
    if predicted_rate < 0.45 and predicted_idle > capacity * 0.45:
        return "study_social"
    if direction == "down" and current_rate >= 0.58:
        return "transition"
    if cleaning_available and predicted_idle > capacity * 0.55 and table_stay in {"short", "normal"}:
        if phase == "free_time" or predicted_rate < 0.35:
            return "cleaning"
    return str(forecast_record.get("flexible_space_mode") or "transition")


def _recommendations(
    *,
    current: Mapping[str, Any],
    forecast: Mapping[str, Any],
    trend: Mapping[str, Any],
) -> List[Dict[str, str]]:
    pressure = str(forecast.get("predicted_seat_pressure") or "low")
    mode = str(forecast.get("predicted_flexible_space_mode") or "transition")
    table_stay = str(current.get("table_stay_level") or "normal")
    recommendations: List[Dict[str, str]] = []

    if pressure == "high":
        recommendations.extend([
            {"level": "attention", "message": "电子屏提示错峰就餐与减少长时间占座。", "target": "display"},
            {"level": "attention", "message": "运营人员关注座位周转和长桌占用。", "target": "operator"},
        ])
    if mode == "transition":
        recommendations.append({"level": "info", "message": "准备局部清洁，观察可释放桌面。", "target": "cleaning"})
    if mode == "study_social":
        recommendations.extend([
            {"level": "action", "message": "将靠窗区域切换为轻学习/交流模式。", "target": "operator"},
            {"level": "info", "message": "灯光调为柔和模式，背景音乐切换为低干扰模式。", "target": "lighting"},
            {"level": "info", "message": "清洁已空置桌面，开放闲置座位。", "target": "cleaning"},
        ])
    if mode == "cleaning":
        recommendations.append({"level": "action", "message": "优先清洁高闲置区域，为下一轮使用做准备。", "target": "cleaning"})
    if table_stay == "long" and pressure in {"medium", "high"}:
        recommendations.append({"level": "attention", "message": "提示减少长时间停留，再安排清洁。", "target": "display"})
    if not recommendations:
        recommendations.append({"level": "info", "message": "保持当前空间模式，继续观察座位释放趋势。", "target": "log"})
    return recommendations[:5]


def _evidence(current: Mapping[str, Any], previous: Mapping[str, Any], forecast: Mapping[str, Any], trend: Mapping[str, Any]) -> List[str]:
    evidence: List[str] = []
    if float(trend.get("occupancy_delta_15min") or 0) < -0.05:
        evidence.append("座位占用率过去15分钟下降")
    elif float(trend.get("occupancy_delta_15min") or 0) > 0.05:
        evidence.append("座位占用率过去15分钟上升")
    if int(trend.get("transaction_delta_15min") or 0) < 0:
        evidence.append("消费笔数下降，午餐高峰接近结束")
    if int(forecast.get("predicted_idle_seats") or 0) > int(current.get("seat_capacity") or 0) * 0.45:
        evidence.append(f"预计{forecast.get('recommended_switch_in_minutes')}分钟后闲置座位超过可灵活置换阈值")
    if str(current.get("weather_condition") or "") in {"rain", "snow"}:
        evidence.append("雨雪天气下学生更可能滞留，清场时间上调")
    if not evidence:
        evidence.append("当前座位、交易和 WiFi 估计保持平稳")
    return evidence


def _predict_space_switch_evening(site_id: str, horizon_minutes: int) -> Dict[str, Any]:
    data = load_prediction_demo_data(site_id)
    records = _profile_records(data["records"], SPACE_SWITCH_EVENING_PROFILE)
    if not records:
        raise FileNotFoundError(f"no demo records for {site_id}")

    # Keep the demo stable and presentation-friendly while still deriving values from backend data.
    current_minute = 18 * 60
    current_record = _record_nearest(records, minute=current_minute)
    forecast_record = _record_at_or_after(
        records,
        day_type=str(current_record.get("day_type") or "weekday"),
        minute=min(24 * 60 - 1, current_minute + int(horizon_minutes or 30)),
    )
    previous_record = _record_nearest(records, minute=max(0, current_minute - 20))

    current = _current_state(current_record)
    if "current_space_mode" not in current:
        current["current_space_mode"] = current.get("flexible_space_mode") or "dining"
    predicted_rate = float(forecast_record.get("occupancy_rate") or current.get("occupancy_rate") or 0)
    predicted_idle = int(forecast_record.get("idle_seats") or current.get("idle_seats") or 0)
    switch_minutes = int(current_record.get("recommended_switch_in_minutes") or 20)
    switch_time = str(current_record.get("recommended_switch_time") or "18:20")
    duration = int(current_record.get("estimated_duration_minutes") or 90)
    mode = str(current_record.get("predicted_flexible_space_mode") or "self_study_social")
    mode_label = str(current_record.get("predicted_flexible_space_mode_label") or SPACE_MODE_LABELS.get(mode) or mode)
    confidence = float(current_record.get("confidence") or 0.86)
    occupancy_delta = round(float(current_record.get("occupancy_rate") or 0) - float(previous_record.get("occupancy_rate") or 0), 3)
    tx_delta = int(current_record.get("transaction_count") or 0) - int(previous_record.get("transaction_count") or 0)
    wifi_delta = int(current_record.get("wifi_people_count") or 0) - int(previous_record.get("wifi_people_count") or 0)

    forecast = {
        "horizon_minutes": int(horizon_minutes or 30),
        "predicted_occupancy_rate": round(predicted_rate, 3),
        "predicted_idle_seats": predicted_idle,
        "predicted_seat_pressure": _pressure(predicted_rate, predicted_idle),
        "predicted_flexible_space_mode": mode,
        "predicted_flexible_space_mode_label": mode_label,
        "recommended_switch_in_minutes": switch_minutes,
        "recommended_switch_time": switch_time,
        "estimated_duration_minutes": duration,
        "estimated_clearance_minutes": duration,
        "confidence": round(confidence, 2),
    }
    occupancy_series = [item.get("occupancy_rate") for item in records]
    transaction_series = [item.get("transaction_count") for item in records]
    trend = {
        "direction": "down",
        "occupancy_delta_15min": occupancy_delta,
        "wifi_people_delta_15min": wifi_delta,
        "transaction_delta_15min": tx_delta,
        "seat_pressure_direction": "down",
        "space_mode_direction": "switch_to_self_study_social",
        "occupancy_rate_series": occupancy_series,
        "transaction_count_series": transaction_series,
    }
    signature_payload = {
        "site_id": site_id,
        "demo_profile": SPACE_SWITCH_EVENING_PROFILE,
        "horizon_minutes": int(horizon_minutes or 30),
        "current_state": {
            "occupancy_rate": current.get("occupancy_rate"),
            "idle_seats": current.get("idle_seats"),
            "wifi_people_count": current.get("wifi_people_count"),
            "transaction_count": current.get("transaction_count"),
            "current_space_mode": current.get("current_space_mode"),
        },
        "forecast": forecast,
        "trend": trend,
    }
    state_signature = hashlib.sha1(
        json.dumps(signature_payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()

    return {
        "site_id": site_id,
        "site_name": current_record.get("site_name") or "食堂共享区",
        "demo_profile": SPACE_SWITCH_EVENING_PROFILE,
        "data_source": "synthetic_demo_timeseries_backend",
        "prediction_type": "dining_space_flex",
        "prediction_id": f"dining_space_flex_{site_id}_{SPACE_SWITCH_EVENING_PROFILE}_{state_signature[:12]}",
        "state_signature": state_signature,
        "horizon_minutes": int(horizon_minutes or 30),
        "metadata": data.get("metadata") or {},
        "current_state": current,
        "forecast": forecast,
        "trend": trend,
        "recommendations": [
            {
                "action_type": "space_mode_switch",
                "target": "dining_hall_shared_space",
                "message": "开启静音自习模式，保留西侧共享区。",
                "priority": "medium",
                "level": "action",
            },
            {
                "action_type": "lighting_music_adjust",
                "target": "dining_hall_shared_space",
                "message": "灯光调为柔和模式，背景音乐切换为低干扰模式。",
                "priority": "low",
                "level": "info",
            },
            {
                "action_type": "cleaning_prepare",
                "target": "dining_hall_shared_space",
                "message": "提醒清洁人员优先整理空置桌面。",
                "priority": "medium",
                "level": "action",
            },
        ],
        "evidence": [
            "座位占用率连续下降",
            "消费笔数下降，午餐高峰接近结束",
            "WiFi 人数仍稳定，适合学习/交流",
            "闲置座位超过阈值",
        ],
        "recent_series": [
            {
                "timestamp": item.get("timestamp"),
                "occupancy_rate": item.get("occupancy_rate"),
                "idle_seats": item.get("idle_seats"),
                "transaction_count": item.get("transaction_count"),
                "wifi_people_count": item.get("wifi_people_count"),
            }
            for item in records
        ],
        "generated_at": _now_cst().isoformat(timespec="milliseconds"),
    }


def predict_dining_space_flex(site_id: str = DEFAULT_SITE_ID, horizon_minutes: int = 30, demo_profile: Optional[str] = None) -> Dict[str, Any]:
    if demo_profile == SPACE_SWITCH_EVENING_PROFILE:
        return _predict_space_switch_evening(site_id, horizon_minutes)

    data = load_prediction_demo_data(site_id)
    records = data["records"]
    if not records:
        raise FileNotFoundError(f"no demo records for {site_id}")

    now = _now_cst()
    day_type = "weekend" if now.weekday() >= 5 else "weekday"
    minute = now.hour * 60 + now.minute
    if minute < 9 * 60 + 30 or minute > 15 * 60:
        minute = 12 * 60 + 45

    current_record = _select_record(records, day_type=day_type, minute=minute)
    previous_record = _select_record(records, day_type=day_type, minute=max(9 * 60 + 30, minute - 15))
    forecast_record = _record_at_or_after(records, day_type=day_type, minute=min(15 * 60, minute + int(horizon_minutes or 30)))

    current = _current_state(current_record)
    capacity = int(current.get("seat_capacity") or 0)
    predicted_rate = float(forecast_record.get("occupancy_rate") or current.get("occupancy_rate") or 0)
    predicted_idle = int(forecast_record.get("idle_seats") or max(capacity - int(capacity * predicted_rate), 0))
    occupancy_delta = round(float(current_record.get("occupancy_rate") or 0) - float(previous_record.get("occupancy_rate") or 0), 3)
    wifi_delta = int(current_record.get("wifi_people_count") or 0) - int(previous_record.get("wifi_people_count") or 0)
    tx_delta = int(current_record.get("transaction_count") or 0) - int(previous_record.get("transaction_count") or 0)
    direction = "down" if occupancy_delta < -0.04 else ("up" if occupancy_delta > 0.04 else "stable")

    switch_minutes = 0
    if predicted_rate < 0.45 and predicted_idle > capacity * 0.45:
        switch_minutes = 10 if current.get("day_type") == "weekend" else 15
    elif direction == "down":
        switch_minutes = 20

    weather = str(current.get("weather_condition") or "clear")
    clearance = int(forecast_record.get("observed_clearance_minutes") or current_record.get("observed_clearance_minutes") or 18)
    if weather in {"rain", "snow"}:
        clearance += 8
    if float(current.get("humidity_pct") or 0) >= 75 or float(current.get("temperature_c") or 0) >= 30:
        clearance += 4

    pressure = _pressure(predicted_rate, predicted_idle)
    mode = _space_mode(
        current=current,
        forecast_record=forecast_record,
        predicted_rate=predicted_rate,
        predicted_idle=predicted_idle,
        direction=direction,
    )
    mode_direction = {
        "dining": "keep_dining",
        "transition": "prepare_transition",
        "study_social": "switch_to_study_social",
        "cleaning": "switch_to_cleaning",
    }.get(mode, "prepare_transition")
    confidence = _clamp(0.72 + (0.08 if direction != "stable" else 0) - (0.06 if weather in {"rain", "snow"} else 0), 0.55, 0.88)

    forecast = {
        "predicted_occupancy_rate": round(predicted_rate, 3),
        "predicted_idle_seats": predicted_idle,
        "predicted_seat_pressure": pressure,
        "predicted_flexible_space_mode": mode,
        "recommended_switch_in_minutes": switch_minutes,
        "estimated_clearance_minutes": clearance,
        "confidence": round(confidence, 2),
    }
    trend = {
        "occupancy_delta_15min": occupancy_delta,
        "wifi_people_delta_15min": wifi_delta,
        "transaction_delta_15min": tx_delta,
        "seat_pressure_direction": direction,
        "space_mode_direction": mode_direction,
    }
    signature_payload = {
        "site_id": site_id,
        "horizon_minutes": int(horizon_minutes or 30),
        "current_state": {
            "day_type": current.get("day_type"),
            "class_schedule_phase": current.get("class_schedule_phase"),
            "occupancy_rate": current.get("occupancy_rate"),
            "idle_seats": current.get("idle_seats"),
            "wifi_people_count": current.get("wifi_people_count"),
            "transaction_count": current.get("transaction_count"),
            "flexible_space_mode": current.get("flexible_space_mode"),
        },
        "forecast": forecast,
        "trend": trend,
    }
    state_signature = hashlib.sha1(
        json.dumps(signature_payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()

    return {
        "site_id": site_id,
        "site_name": current_record.get("site_name") or "食堂共享区",
        "prediction_type": "dining_space_flex",
        "prediction_id": f"dining_space_flex_{site_id}_{state_signature[:12]}",
        "state_signature": state_signature,
        "horizon_minutes": int(horizon_minutes or 30),
        "metadata": data.get("metadata") or {},
        "current_state": current,
        "forecast": forecast,
        "trend": trend,
        "recommendations": _recommendations(current=current, forecast=forecast, trend=trend),
        "evidence": _evidence(current, previous_record, forecast, trend),
        "recent_series": [
            {
                "timestamp": item.get("timestamp"),
                "occupancy_rate": item.get("occupancy_rate"),
                "idle_seats": item.get("idle_seats"),
                "transaction_count": item.get("transaction_count"),
            }
            for item in records
            if item.get("day_type") == current.get("day_type") and abs(_minutes_of_day(item) - minute) <= 60
        ],
        "generated_at": _now_cst().isoformat(timespec="milliseconds"),
    }
