"""Loop the micro-scene sensor and POST frames to the Hub."""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tools.micro_scene_sensor.calgary_demo_player import prepare_calgary_demo_frames
from tools.micro_scene_sensor.run_sensor_once import AGENT_MODES, execute_once, resolve_agent_mode
from tools.micro_scene_sensor.video_file_adapter import (
    DEFAULT_FRAME_INTERVAL_SEC,
    DEFAULT_MAX_FRAMES,
    DEFAULT_VIDEO_PATH,
    extract_video_frames,
)


def parse_bool(value: str | bool) -> bool:
    if isinstance(value, bool):
        return value
    normalized = str(value).strip().lower()
    if normalized in {"1", "true", "yes", "y", "on"}:
        return True
    if normalized in {"0", "false", "no", "n", "off"}:
        return False
    raise argparse.ArgumentTypeError(f"Expected true/false, got {value!r}")


def run_video_file_sequence(
    *,
    video_path: str | Path = DEFAULT_VIDEO_PATH,
    hub_url: str = "http://127.0.0.1:8798",
    frame_interval_sec: float = DEFAULT_FRAME_INTERVAL_SEC,
    max_frames: int = DEFAULT_MAX_FRAMES,
    playback_realtime: bool = True,
    profile: str = "detected",
    agent_mode: Optional[str] = None,
    agent_every_n: int = 10,
    demo_multimodal: bool = False,
    weather_condition: str = "clear",
    temperature_c: float = 29,
    humidity_pct: float = 78,
    wifi_people_count: int = 42,
    space_id: str = "demo_campus_gate_stop",
    site_name: str = "校门口候车点",
    scene_type: str = "campus_gate_or_transit_stop",
    print_summary: bool = False,
    stop_requested: Optional[Callable[[], bool]] = None,
    on_frame_start: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> List[Dict[str, Any]]:
    resolved_agent_mode = resolve_agent_mode("video-file", agent_mode)
    frame_metas = extract_video_frames(
        video_path,
        frame_interval_sec=frame_interval_sec,
        max_frames=max_frames,
    )
    results: List[Dict[str, Any]] = []
    print(
        "Starting video-file micro-scene sequence: video={video}, frames={frames}, interval={interval}s, agent_mode={agent_mode}, hub={hub}".format(
            video=video_path,
            frames=len(frame_metas),
            interval=frame_interval_sec,
            agent_mode=resolved_agent_mode,
            hub=hub_url,
        )
    )
    for index, meta in enumerate(frame_metas, start=1):
        if stop_requested and stop_requested():
            break
        if on_frame_start:
            on_frame_start(meta)
        result = execute_once(
            source="video-file",
            hub_url=hub_url,
            profile=profile,
            agent_mode=resolved_agent_mode,
            agent_every_n=agent_every_n,
            frame_number=index,
            video_path=video_path,
            frame_interval_sec=frame_interval_sec,
            max_frames=max_frames,
            video_frame_meta=meta,
            demo_multimodal=demo_multimodal,
            weather_condition=weather_condition,
            temperature_c=temperature_c,
            humidity_pct=humidity_pct,
            wifi_people_count=wifi_people_count,
            space_id=space_id,
            site_name=site_name,
            scene_type=scene_type,
            print_summary=print_summary,
        )
        results.append(result)
        payload = result["payload"]
        safety = payload.get("safety") or {}
        runtime_hints = payload.get("runtime_hints") or {}
        hub_response = result.get("hub_response") or {}
        print(
            "frame_id={frame_id} video_frame={frame_index}/{frame_count} video_timestamp_ms={timestamp} risk_level={risk_level} agent_mode={agent_mode} skip_llm={skip_llm} post_status={status}".format(
                frame_id=payload.get("frame_id"),
                frame_index=runtime_hints.get("frame_index"),
                frame_count=runtime_hints.get("frame_count"),
                timestamp=runtime_hints.get("video_timestamp_ms"),
                risk_level=safety.get("risk_level"),
                agent_mode=runtime_hints.get("agent_mode"),
                skip_llm=runtime_hints.get("skip_llm"),
                status=hub_response.get("status_code"),
            )
        )
        if playback_realtime and index < len(frame_metas):
            time.sleep(max(float(frame_interval_sec or DEFAULT_FRAME_INTERVAL_SEC), 0.1))
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the Campus / Street micro-scene sensor loop.")
    parser.add_argument("--interval", type=float, default=None)
    parser.add_argument("--source", choices=["calgary", "calgary-demo", "sample", "webcam", "video-file"], default="sample")
    parser.add_argument("--hub", default="http://127.0.0.1:8798")
    parser.add_argument("--camera-index", type=int, default=0)
    parser.add_argument("--profile", choices=["detected", "empty", "vehicle_only", "high_conflict"], default="detected")
    parser.add_argument("--agent-mode", choices=AGENT_MODES, default=None)
    parser.add_argument("--agent-every-n", type=int, default=10)
    parser.add_argument("--demo-frame-count", type=int, default=2)
    parser.add_argument("--video-path", default=str(DEFAULT_VIDEO_PATH))
    parser.add_argument("--frame-interval-sec", type=float, default=DEFAULT_FRAME_INTERVAL_SEC)
    parser.add_argument("--max-frames", type=int, default=DEFAULT_MAX_FRAMES)
    parser.add_argument("--playback-realtime", type=parse_bool, default=True)
    parser.add_argument("--demo-multimodal", type=parse_bool, default=False)
    parser.add_argument("--weather-condition", choices=["clear", "rain", "snow"], default="clear")
    parser.add_argument("--temperature-c", type=float, default=29)
    parser.add_argument("--humidity-pct", type=float, default=78)
    parser.add_argument("--wifi-people-count", type=int, default=42)
    parser.add_argument("--space-id", default="demo_campus_gate_stop")
    parser.add_argument("--site-name", default="校门口候车点")
    parser.add_argument("--scene-type", default="campus_gate_or_transit_stop")
    args = parser.parse_args()
    interval = args.interval if args.interval is not None else (3.0 if args.source == "calgary-demo" else 10.0)
    agent_mode = resolve_agent_mode(args.source, args.agent_mode)
    if args.source == "video-file":
        run_video_file_sequence(
            video_path=args.video_path,
            hub_url=args.hub,
            frame_interval_sec=args.frame_interval_sec,
            max_frames=args.max_frames,
            playback_realtime=args.playback_realtime,
            profile=args.profile,
            agent_mode=agent_mode,
            agent_every_n=args.agent_every_n,
            demo_multimodal=args.demo_multimodal,
            weather_condition=args.weather_condition,
            temperature_c=args.temperature_c,
            humidity_pct=args.humidity_pct,
            wifi_people_count=args.wifi_people_count,
            space_id=args.space_id,
            site_name=args.site_name,
            scene_type=args.scene_type,
        )
        return 0
    demo_frames = prepare_calgary_demo_frames(args.demo_frame_count) if args.source == "calgary-demo" else None

    print(
        "Starting micro-scene loop: source={source}, profile={profile}, space_id={space_id}, interval={interval}s, agent_mode={agent_mode}, hub={hub}".format(
            source=args.source,
            profile=args.profile,
            space_id=args.space_id,
            interval=interval,
            agent_mode=agent_mode,
            hub=args.hub,
        )
    )
    try:
        frame_number = 0
        while True:
            frame_number += 1
            result = execute_once(
                source=args.source,
                hub_url=args.hub,
                camera_index=args.camera_index,
                profile=args.profile,
                agent_mode=agent_mode,
                agent_every_n=args.agent_every_n,
                frame_number=frame_number,
                demo_frame_index=frame_number - 1,
                demo_frame_count=args.demo_frame_count,
                demo_frames=demo_frames,
                space_id=args.space_id,
                site_name=args.site_name,
                scene_type=args.scene_type,
                print_summary=False,
            )
            payload = result["payload"]
            safety = payload.get("safety") or {}
            runtime_hints = payload.get("runtime_hints") or {}
            hub_response = result.get("hub_response") or {}
            print(
                "frame_id={frame_id} demo_frame={demo_frame} risk_level={risk_level} agent_mode={agent_mode} skip_llm={skip_llm} post_status={status}".format(
                    frame_id=payload.get("frame_id"),
                    demo_frame=runtime_hints.get("demo_frame_name") or "-",
                    risk_level=safety.get("risk_level"),
                    agent_mode=runtime_hints.get("agent_mode"),
                    skip_llm=runtime_hints.get("skip_llm"),
                    status=hub_response.get("status_code"),
                )
            )
            time.sleep(max(interval, 0.1))
    except KeyboardInterrupt:
        print("\nMicro-scene sensor loop stopped by Ctrl+C.")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
