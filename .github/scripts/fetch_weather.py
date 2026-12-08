#!/usr/bin/env python3
"""生成 viewer/data/weather.json：按地点所在区县抓天气，供静态页面直接读取。

用法：
    AMAP_KEY=xxx python3 .github/scripts/fetch_weather.py
    # 本地没有环境变量时，会读 viewer 上一级目录的 config.json

只写 forecasts 没变时不会改动文件，避免每 3 小时产生一次空提交。
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data" / "weather.json"


def load_key() -> str:
    key = os.environ.get("AMAP_KEY", "").strip()
    if key:
        return key
    parent = ROOT.parent / "config.json"
    try:
        return str(json.loads(parent.read_text(encoding="utf-8")).get("amap_key", "")).strip()
    except (OSError, ValueError):
        return ""


def collect_cities() -> set[str]:
    cities: set[str] = set()
    for path in sorted((ROOT / "data" / "maps").glob("*.json")):
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for group in doc.get("groups", []):
            for entry in group.get("entries", []):
                if entry.get("lat") and entry.get("lng") and entry.get("adname"):
                    cities.add(str(entry["adname"]).strip())
    return cities


def fetch_city(key: str, city: str) -> dict | None:
    query = urllib.parse.urlencode({"key": key, "city": city, "extensions": "all"})
    url = "https://restapi.amap.com/v3/weather/weatherInfo?" + query
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            if str(data.get("status")) != "1" or not data.get("forecasts"):
                raise RuntimeError(data.get("info") or "no forecast")
            cast = data["forecasts"][0]
            return {
                "city": cast.get("city"),
                "adcode": cast.get("adcode"),
                "report": cast.get("reporttime"),
                "casts": [
                    {
                        "date": c.get("date"),
                        "week": c.get("week"),
                        "day": c.get("dayweather"),
                        "night": c.get("nightweather"),
                        "high": c.get("daytemp"),
                        "low": c.get("nighttemp"),
                    }
                    for c in cast.get("casts", [])
                ],
            }
        except Exception:
            if attempt == 2:
                return None
            time.sleep(0.4 * (attempt + 1))
    return None


def same_forecast(old: dict, new: dict) -> bool:
    def slim(data: dict) -> dict:
        return {k: (v.get("casts") if isinstance(v, dict) else v) for k, v in data.items()}

    return slim(old.get("cities", {})) == slim(new.get("cities", {}))


def main() -> int:
    key = load_key()
    if not key:
        print("缺少高德 key：设置 AMAP_KEY 或 viewer 上一级的 config.json", file=sys.stderr)
        return 1

    cities = sorted(collect_cities())
    if not cities:
        print("没有找到带 adname 的地点", file=sys.stderr)
        return 1

    result: dict[str, dict] = {}
    failed: list[str] = []
    started = time.time()
    for city in cities:
        item = fetch_city(key, city)
        if item:
            result[city] = item
        else:
            failed.append(city)

    payload = {
        "generated": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "provider": "amap",
        "cities": result,
    }

    # key 失效或大面积限流时不要覆盖已有数据
    if not result:
        print("全部区县查询失败，保留原文件", file=sys.stderr)
        return 1
    if len(result) * 2 < len(cities):
        print(f"只成功 {len(result)}/{len(cities)}，失败过多，不回写", file=sys.stderr)
        return 1

    old = None
    if OUT.exists():
        try:
            old = json.loads(OUT.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            old = None

    if old and same_forecast(old, payload):
        print(f"{len(result)}/{len(cities)} 个区县，预报未变，不写入（{time.time() - started:.1f}s）")
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    size = OUT.stat().st_size / 1024
    print(f"{len(result)}/{len(cities)} 个区县，失败 {len(failed)}，"
          f"{size:.1f} KB，{time.time() - started:.1f}s")
    if failed:
        print("失败：" + "、".join(failed), file=sys.stderr)
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
