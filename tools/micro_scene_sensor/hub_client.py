"""HTTP client for posting SceneSemanticFrame payloads to the Hub."""

from __future__ import annotations

from typing import Any, Dict

import requests


def post_scene_frame(payload: Dict[str, Any], hub_url: str = "http://127.0.0.1:8798") -> Dict[str, Any]:
    """POST a SceneSemanticFrame to /api/scene/semantic/ingest."""

    url = hub_url.rstrip("/") + "/api/scene/semantic/ingest"
    session = requests.Session()
    session.trust_env = False
    try:
        response = session.post(url, json=payload, timeout=20)
        print(f"Hub POST status: {response.status_code}")
        try:
            body = response.json()
        except ValueError:
            body = {"raw": response.text}
        print(f"Hub response JSON: {body}")
        return {"status_code": response.status_code, "ok": response.ok, "json": body}
    except requests.RequestException as exc:
        result = {"status_code": None, "ok": False, "error": str(exc)}
        print(f"Hub POST failed: {exc}")
        return result
