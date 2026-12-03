# 🏠 우리집 실내온도 (home-temp)

집 에어컨 2대(LG ThinQ)의 실내온도·습도와 거실 미세먼지를 **10분마다 자동으로 수집**해 Firebase에 쌓고,
**오늘 · 24시간 · 7일** 기간별 꺾은선 그래프로 보여 주는 앱입니다.

- 앱 주소: <https://kchkim7554-debug.github.io/home-temp/>
- 수집: GitHub Actions (`*/10 * * * *`) → `scripts/collect.py` → LG ThinQ Connect API
- 저장: Firebase Realtime Database `…firebasedatabase.app/board/home_temp/`

## 측정 대상

| 방 | 기기 | 값 |
|---|---|---|
| 거실 | LG스탠드 에어컨 | `temperature.currentTemperature`, `airQualitySensor.humidity`, `airQualitySensor.PM10·PM2·PM1`, `airQualitySensor.totalPollutionLevel` |
| 정호 방 | 벽걸이 에어컨. 정호 | `temperature.currentTemperature` (+ 꺼져 있지 않아 미세먼지가 측정될 때만 PM10·PM2·PM1·totalPollutionLevel) |

정호 방 벽걸이는 전원이 꺼져 있으면 `totalPollutionLevel: "INVALID"` 와 고정 더미값 `8` 을 보내므로,
그때는 미세먼지를 저장하지 않고 온도만 남깁니다.

## 저장 구조

```
board/home_temp/
  logs/{YYYY-MM-DD}/{HHMM}   { ts, kst,
                               "stand": {temp, humidity, pm10, pm25, pm1, air_level},
                               "wall":  {temp, pm10, pm25, pm1, air_level} }   (KST)
  latest                     마지막 측정값 (같은 형식)
```

- `ts` — epoch 밀리초, `kst` — `YYYY-MM-DD HH:MM`
- `pm10`·`pm25`·`pm1` — ㎍/㎥, `air_level` — ThinQ `totalPollutionLevel` (GOOD·NORMAL·BAD …)
- 한쪽 기기만 응답하면 그 기기 값만 넣고, 둘 다 실패하면 저장하지 않고 종료 코드 1

## 비밀값

ThinQ 개인 액세스 토큰은 **저장소 Secret `THINQ_PAT`** 에만 있습니다.
코드·커밋·워크플로 파일에는 절대 넣지 않습니다.

```sh
gh secret set THINQ_PAT -R kchkim7554-debug/home-temp
```

## 검사

```sh
python3 test/run_quickjs.py          # JS 순수 함수 + 껍데기 정적 검사 (DB·네트워크 사용 안 함)
python3 scripts/collect.py --selftest
THINQ_PAT=... python3 scripts/collect.py --dry-run   # 실제 읽기만, 저장 안 함
```

## 운영 확인 (수집이 도는지)

```sh
# 최근 실행 이력 (event=scheduled 이면 10분 자동 수집)
gh run list -R kchkim7554-debug/home-temp -L 5

# 마지막 측정값 · 오늘 기록 수
curl -s https://grandfirst-board-default-rtdb.asia-southeast1.firebasedatabase.app/board/home_temp/latest.json
```

마지막 측정이 25분을 넘으면 앱 상단 배지가 `실시간` → `지연` 으로 바뀝니다.

## 파일

| 파일 | 역할 |
|---|---|
| `index.html` | 화면(390×844 한 화면) · 스타일 |
| `app.js` | Firebase 읽기 · 그래프(SVG 직접) · 요약 · 표 |
| `pwa.js` | 앱 설치 · 새 버전 감지([지금 업데이트]) |
| `sw.js` | 서비스 워커(캐시 없음, 대기 후 교체) |
| `manifest.json` · `version.json` · `icons/` | PWA 설치 정보 |
| `scripts/collect.py` | ThinQ 수집 → Firebase 저장 |
| `.github/workflows/collect.yml` | 10분마다 수집 |
| `test/` | QuickJS 검사 |
