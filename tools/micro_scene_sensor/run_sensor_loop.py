"""Loop the micro-scene sensor and POST frames to the Hub."""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tools.micro_scene_sensor.calgary_demo_player import prepare_calgary_demo_frames
from tools.micro_scene_sensor.run_sensor_once import AGENT_MODES, execute_once, resolve_agent_mode


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the Campus / Street micro-scene sensor loop.")
    parser.add_argument("--interval", type=float, default=None)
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
    interval = args.interval if args.interval is not None else (3.0 if args.source == "calgary-demo" else 10.0)
    agent_mode = resolve_agent_mode(args.source, args.agent_mode)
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
