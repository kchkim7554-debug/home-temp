# apps — 바탕화면용 PWA 모음

`home-temp`(우리집 실내온도)와 같은 GitHub Pages에 함께 올려 둔, 폰 바탕화면에 아이콘으로 설치하는 앱들입니다.
각 폴더가 자기 `manifest.json`(id·scope·start_url)과 서비스 워커를 가져 **서로 다른 앱 2개로 설치**됩니다.

| 폴더 | 앱 | 주소 |
|---|---|---|
| `electric/` | ⚡ 우리집 전기 (EMIS 사용량·예상요금) | https://kchkim7554-debug.github.io/home-temp/apps/electric/ |
| `gas/` | 🔥 우리집 가스 (계량기 지침·월말 예상요금) | https://kchkim7554-debug.github.io/home-temp/apps/gas/ |
| `pending/` | ✅ 카일 미완료 · 대기 보드 | https://kchkim7554-debug.github.io/home-temp/apps/pending/ |

- 원본: 피클 앱 미니앱 `emis-power`, `kyle-pending`
- `pending/` 의 체크 상태는 Firebase `board/kyle_pending/done` 하나를 피클 미니앱과 함께 읽고 씁니다(실시간 공유).
- `gas/` 의 월별 청구 실적·검침 지침은 Firebase `board/kyle_gas/`(`monthly_history`, `readings`)를 피클 미니앱과 함께 읽고 씁니다(실시간 공유).
- `electric/data.json` 은 EMIS 조회 결과 스냅샷입니다. 갱신할 때 `data.json`, `version.json`, `sw.js`, `index.html` 의 버전을 함께 올립니다.
- 이 폴더는 루트의 실내온도 앱·수집기와 무관하게 동작합니다(서비스 워커 scope 분리).
- 공개 저장소이므로 계정·조회 코드 같은 개인 정보는 올리지 않습니다.
