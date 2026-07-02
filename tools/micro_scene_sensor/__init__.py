"""Micro-scene sensor adapters for the Zhichang Campus / Street loop."""

from pathlib import Path


PACKAGE_DIR = Path(__file__).resolve().parent
CACHE_DIR = PACKAGE_DIR / "cache"
LATEST_IMAGE = CACHE_DIR / "latest.jpg"
SAMPLE_IMAGE = CACHE_DIR / "sample.jpg"

