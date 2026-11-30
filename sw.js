/* =========================================================
   우리집 실내온도 — 서비스 워커 (2026-11-29)
   목적: 홈 화면에 단독 앱(PWA)으로 설치해 주소창 없이 실행
   원칙 1: 캐시를 만들지 않는 패스스루 — 항상 네트워크의 최신 파일을 쓴다.
   원칙 2: 새 워커는 화면을 가로채지 않고 대기(waiting)한다.
           화면의 [🆕 새 버전 · 지금 업데이트] → SKIP_WAITING 일 때만 넘겨받는다.
   ========================================================= */
const VERSION = "20261130b";   /* index.html 의 HT_APP_VERSION · version.json 과 같은 값 */

self.addEventListener("install", function () { /* skipWaiting 하지 않는다 */ });

self.addEventListener("message", function (event) {
  var data = event.data || {};
  if (data.type === "SKIP_WAITING") { self.skipWaiting(); return; }
  if (data.type === "GET_VERSION" && event.source && event.source.postMessage) {
    event.source.postMessage({ type: "VERSION", version: VERSION });
  }
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;                  /* Firebase 쓰기는 건드리지 않는다 */
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;   /* Firebase·CDN 은 브라우저에 맡긴다 */
  event.respondWith(fetch(req, { cache: "no-store" }));
});
