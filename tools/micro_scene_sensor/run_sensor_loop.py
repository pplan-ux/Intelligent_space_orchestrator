"""Loop the micro-scene sensor and POST frames to the Hub."""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tools.micro_scene_sensor.run_sensor_once import execute_once


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the Campus / Street micro-scene sensor loop.")
    parser.add_argument("--interval", type=float, default=10.0)
    parser.add_argument("--source", choices=["calgary", "sample", "webcam"], default="sample")
    parser.add_argument("--hub", default="http://127.0.0.1:8798")
    parser.add_argument("--camera-index", type=int, default=0)
    parser.add_argument("--profile", choices=["detected", "empty", "vehicle_only", "high_conflict"], default="detected")
    parser.add_argument("--space-id", default="demo_campus_gate_stop")
    parser.add_argument("--site-name", default="校门口候车点")
    parser.add_argument("--scene-type", default="campus_gate_or_transit_stop")
    args = parser.parse_args()

    print(
        "Starting micro-scene loop: source={source}, profile={profile}, space_id={space_id}, interval={interval}s, hub={hub}".format(
            source=args.source,
            profile=args.profile,
            space_id=args.space_id,
            interval=args.interval,
            hub=args.hub,
        )
    )
    try:
        while True:
            result = execute_once(
                source=args.source,
                hub_url=args.hub,
                camera_index=args.camera_index,
                profile=args.profile,
                space_id=args.space_id,
                site_name=args.site_name,
                scene_type=args.scene_type,
                print_summary=False,
            )
            payload = result["payload"]
            safety = payload.get("safety") or {}
            hub_response = result.get("hub_response") or {}
            print(
                "frame_id={frame_id} risk_level={risk_level} post_status={status}".format(
                    frame_id=payload.get("frame_id"),
                    risk_level=safety.get("risk_level"),
                    status=hub_response.get("status_code"),
                )
            )
            time.sleep(max(args.interval, 0.1))
    except KeyboardInterrupt:
        print("\nMicro-scene sensor loop stopped by Ctrl+C.")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
