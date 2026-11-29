#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""우리집 실내온도 10분 수집기 (2026-11-29)

LG ThinQ Connect API 로 집 에어컨 2대의 실내온도를 읽어
Firebase RTDB(`/board/home_temp/`)에 저장한다.

  logs/{YYYY-MM-DD}/{HHMM}  ← { ts, kst, stand: {temp, humidity}, wall: {temp} }
  latest                    ← 마지막 측정값 (같은 형식)

환경변수
  THINQ_PAT   LG ThinQ 개인 액세스 토큰 (GitHub Actions Secret 으로만 넣는다)
  FB_PUT      기본 허용. `--dry-run` 이면 Firebase 쓰기를 하지 않는다.

사용
  THINQ_PAT=... python3 scripts/collect.py            # 수집 + 저장
  THINQ_PAT=... python3 scripts/collect.py --dry-run  # 수집만 (출력만)
  python3 scripts/collect.py --selftest               # 네트워크 없이 로직 검사

토큰은 코드·커밋·로그에 남기지 않는다. 오류 메시지에도 값을 넣지 않는다.
"""

import argparse
import json
import os
import random
import string
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = "https://api-kic.lgthinq.com"
FB = "https://grandfirst-board-default-rtdb.asia-southeast1.firebasedatabase.app"
FB_ROOT = "board/home_temp"          # /board/ 하위만 쓰기 권한이 열려 있다

HEADERS_FIXED = {
    "x-country": "KR",
    "x-client-id": "kyle-smart-home-temp-001",
    "x-api-key": "v6GFvkweNo7DK7yD3ylIZ9w52aKBU0eJ7wLXkSR3",
}

KST = timezone(timedelta(hours=9))

DEVICES = {
    "stand": {
        "id": "9025bfe7818fb44eab621aafc446a50a89c571234b5d27b23b1b6c04e7881a67",
        "name": "LG스탠드 에어컨",
    },
    "wall": {
        "id": "99e7e31f4e97196d18d7c44319d087eb272f554a1369fd14baebff90b8868327",
        "name": "벽걸이 에어컨. 정호",
    },
}


# ---------------------------------------------------------------- 유틸
def message_id():
    """ThinQ 가 요구하는 22자 영숫자 메시지 ID."""
    alphabet = string.ascii_letters + string.digits
    return "".join(random.choice(alphabet) for _ in range(22))


def http_json(url, method="GET", body=None, headers=None, timeout=25):
    data = None
    hdrs = dict(headers or {})
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return resp.status, (json.loads(raw) if raw.strip() else None)


def num(value):
    """숫자만 남긴다. 값이 없거나 이상하면 None."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return round(float(value), 1)
    try:
        return round(float(str(value).strip()), 1)
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------- 수집
def fetch_state(kind, pat, retries=3):
    """기기 1대의 상태를 읽는다. 실패하면 마지막 오류 메시지를 담아 None."""
    dev = DEVICES[kind]
    url = f"{BASE}/devices/{dev['id']}/state"
    last = ""
    for attempt in range(retries):
        headers = dict(HEADERS_FIXED)
        headers["Authorization"] = "Bearer " + pat
        headers["x-message-id"] = message_id()
        try:
            status, payload = http_json(url, headers=headers)
            if status == 200 and isinstance(payload, dict):
                return payload.get("response") or {}
            last = f"HTTP {status}"
        except urllib.error.HTTPError as exc:
            last = f"HTTP {exc.code}"
            if exc.code in (401, 403, 404):
                break            # 토큰·권한 문제는 재시도해도 같다
        except Exception as exc:  # noqa: BLE001 — 네트워크 오류는 재시도
            last = type(exc).__name__
        time.sleep(1.5 * (attempt + 1))
    print(f"[warn] {kind} ({dev['name']}): {last}", file=sys.stderr)
    return None


def parse_state(kind, state):
    """ThinQ 응답 → { temp, humidity } (해당 없는 값은 빠진다)."""
    if not isinstance(state, dict):
        return None
    temp = num(((state.get("temperature") or {}).get("currentTemperature")))
    out = {}
    if temp is not None:
        out["temp"] = temp
    if kind == "stand":
        humidity = num((state.get("airQualitySensor") or {}).get("humidity"))
        if humidity is not None:
            out["humidity"] = humidity
    return out or None


def build_record(now, stand, wall):
    kst = now.astimezone(KST)
    rec = {
        "ts": int(now.timestamp() * 1000),
        "kst": kst.strftime("%Y-%m-%d %H:%M"),
    }
    if stand:
        rec["stand"] = stand
    if wall:
        rec["wall"] = wall
    return rec


def record_paths(now):
    kst = now.astimezone(KST)
    day = kst.strftime("%Y-%m-%d")
    hhmm = kst.strftime("%H%M")
    return f"logs/{day}/{hhmm}", "latest"


# ---------------------------------------------------------------- 저장
def fb_put(path, payload):
    url = f"{FB}/{FB_ROOT}/{path}.json"
    status, _ = http_json(url, method="PUT", body=payload)
    if status != 200:
        raise RuntimeError(f"Firebase PUT {path} → HTTP {status}")
    return status


def save(record, now):
    key, latest = record_paths(now)
    fb_put(key, record)
    fb_put(latest, record)
    return key


# ---------------------------------------------------------------- 검사
def selftest():
    """네트워크 없이 도는 자체 검사 — GitHub Actions 에서도 매번 돌린다."""
    fails = []

    def ok(name, cond, extra=""):
        if cond:
            print("  ✓ " + name)
        else:
            fails.append(name)
            print("  ✗ " + name + (("  → " + str(extra)) if extra else ""))

    now = datetime(2026, 11, 29, 6, 40, tzinfo=timezone.utc)   # KST 15:40
    rec = build_record(now, {"temp": 22.0, "humidity": 52.0}, {"temp": 23.5})
    ok("kst 표기", rec["kst"] == "2026-11-29 15:40", rec["kst"])
    ok("ts 는 epoch ms", rec["ts"] == int(now.timestamp() * 1000))
    ok("방 2개 구조", rec["stand"]["temp"] == 22.0 and rec["wall"]["temp"] == 23.5)
    ok("습도는 거실만", "humidity" in rec["stand"] and "humidity" not in rec["wall"])

    key, latest = record_paths(now)
    ok("로그 경로 KST 날짜", key == "logs/2026-11-29/1540", key)
    ok("latest 경로", latest == "latest")
    # 자정 직전 UTC → KST 다음 날
    key2, _ = record_paths(datetime(2026, 11, 29, 15, 5, tzinfo=timezone.utc))
    ok("KST 자정 넘김", key2 == "logs/2026-11-30/0005", key2)

    ok("숫자 변환", num("22.5") == 22.5 and num(23.55) == 23.6)
    ok("숫자 아님→None", num(None) is None and num("--") is None and num(True) is None)

    st = parse_state("stand", {"temperature": {"currentTemperature": 21},
                               "airQualitySensor": {"humidity": 48}})
    ok("거실 온·습도 파싱", st == {"temp": 21.0, "humidity": 48.0}, st)
    wl = parse_state("wall", {"temperature": {"currentTemperature": 24},
                              "airQualitySensor": {"humidity": 50}})
    ok("정호 방은 온도만", wl == {"temp": 24.0}, wl)
    ok("빈 상태→None", parse_state("wall", {}) is None)
    ok("이상 상태→None", parse_state("wall", "nope") is None)

    mid = message_id()
    ok("x-message-id 22자", len(mid) == 22 and mid.isalnum(), mid)

    if fails:
        print(f"\n실패 {len(fails)}건: " + ", ".join(fails))
        return 1
    print("\n모두 통과")
    return 0


# ---------------------------------------------------------------- main
def main(argv=None):
    ap = argparse.ArgumentParser(description="우리집 실내온도 수집기")
    ap.add_argument("--dry-run", action="store_true", help="Firebase 에 쓰지 않고 출력만")
    ap.add_argument("--selftest", action="store_true", help="네트워크 없이 로직 검사")
    args = ap.parse_args(argv)

    if args.selftest:
        return selftest()

    pat = (os.environ.get("THINQ_PAT") or "").strip()
    if not pat:
        print("[error] THINQ_PAT 환경변수가 없습니다.", file=sys.stderr)
        return 2

    now = datetime.now(timezone.utc)
    states = {kind: fetch_state(kind, pat) for kind in ("stand", "wall")}
    parsed = {kind: parse_state(kind, states.get(kind)) for kind in ("stand", "wall")}

    if not parsed["stand"] and not parsed["wall"]:
        print("[error] 두 기기 모두 상태를 읽지 못했습니다 — 저장하지 않습니다.", file=sys.stderr)
        return 1

    record = build_record(now, parsed["stand"], parsed["wall"])
    print(json.dumps(record, ensure_ascii=False))

    if args.dry_run:
        print("[dry-run] Firebase 저장 생략")
        return 0

    try:
        key = save(record, now)
        print(f"[ok] 저장: {FB_ROOT}/{key} · latest")
    except Exception as exc:  # noqa: BLE001
        print(f"[error] 저장 실패: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
