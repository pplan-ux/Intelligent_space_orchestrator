"""HTTP client for posting SceneSemanticFrame payloads to the Hub."""

from __future__ import annotations

from typing import Any, Dict

import requests


def post_scene_frame(payload: Dict[str, Any], hub_url: str = "http://127.0.0.1:8798", timeout: float = 60) -> Dict[str, Any]:
    """POST a SceneSemanticFrame to /api/scene/semantic/ingest."""

    url = hub_url.rstrip("/") + "/api/scene/semantic/ingest"
    session = requests.Session()
    session.trust_env = False
    try:
        response = session.post(url, json=payload, timeout=timeout)
        print(f"Hub POST status: {response.status_code}")
        try:
            body = response.json()
        except ValueError:
            body = {"raw": response.text}
        print(f"Hub response JSON: {body}")
        return {"status_code": response.status_code, "ok": response.ok, "json": body}
    except requests.Timeout as exc:
        space_id = payload.get("space_id") or (payload.get("scene") or {}).get("site_id")
        print("请求超时，但服务端可能仍在处理；请查询 world_state 确认。")
        result: Dict[str, Any] = {
            "status_code": None,
            "ok": False,
            "timeout": True,
            "error": str(exc),
            "message": "请求超时，但服务端可能仍在处理；请查询 world_state 确认。",
        }
        if space_id:
            confirm_url = hub_url.rstrip("/") + f"/api/agent/world-state/{space_id}"
            try:
                confirm_response = session.get(confirm_url, timeout=10)
                try:
                    confirm_body = confirm_response.json()
                except ValueError:
                    confirm_body = {"raw": confirm_response.text}
                result["world_state_confirm"] = {
                    "status_code": confirm_response.status_code,
                    "ok": confirm_response.ok,
                    "json": confirm_body,
                }
                print(f"World state confirm status: {confirm_response.status_code}")
                print(f"World state confirm JSON: {confirm_body}")
            except requests.RequestException as confirm_exc:
                result["world_state_confirm"] = {"ok": False, "error": str(confirm_exc)}
                print(f"World state confirm failed: {confirm_exc}")
        return result
    except requests.RequestException as exc:
        result = {"status_code": None, "ok": False, "error": str(exc)}
        print(f"Hub POST failed: {exc}")
        return result
