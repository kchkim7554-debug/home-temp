/* =====================================================================
   pwa.js — 원터치 앱 설치 + 버전·업데이트 알림 (카일 미완료 · 대기, 2026-11-29)
   ---------------------------------------------------------------------
   ① 앱 설치 — 크롬의 beforeinstallprompt 를 잡아 두었다가 [📲 설치] 한 번으로
      설치 창을 띄운다. 설치 창을 못 띄우는 환경(아이폰 사파리·카톡 인앱)에서는
      index.html 의 안내 시트로 방법을 알려 준다.
   ② 버전 관리 — window.PWA_APP_VERSION 이 이 화면의 버전. 새 배포를 감지하면
      (서비스 워커 waiting 또는 version.json 차이) 자동 새로고침하지 않고
      [🆕 새 버전 · 지금 업데이트] 배너를 띄운다. 누르면 SKIP_WAITING →
      controllerchange → reload 로 그때 최신 버전을 적용한다.
   ③ 감지 — 앱 실행 시 · 화면 복귀 시 · 5분마다.
   ---------------------------------------------------------------------
   아래 순수 함수는 globalThis.__pwaTest 로 노출되어 test/pwa.test.js 가 검사한다.
   ===================================================================== */
(function () {
  "use strict";

  var W = (typeof window !== "undefined") ? window : globalThis;
  var FALLBACK_VERSION = "20261211a";

  /* ---------------- 순수 함수 ---------------- */
  /* "20261129a" → "v2026.11.29a" */
  function versionLabel(v) {
    v = String(v == null ? "" : v).trim();
    if (!v) return "";
    var m = /^(\d{4})(\d{2})(\d{2})([a-z]*)$/i.exec(v);
    if (!m) return "v" + v;
    return "v" + m[1] + "." + m[2] + "." + m[3] + m[4];
  }

  function isDifferent(serverVersion, pageVersion) {
    var a = String(serverVersion == null ? "" : serverVersion).trim();
    var b = String(pageVersion == null ? "" : pageVersion).trim();
    return !!a && !!b && a !== b;
  }

  /* 설치 창을 띄울 수 있는 환경인지 — 안내 문구를 고르는 기준 */
  function platformOf(ua) {
    ua = String(ua || "");
    if (/KAKAOTALK|NAVER\(|DaumApps|Instagram|FBAN|FBAV|Line\/|; wv\)|Whale/i.test(ua)) return "inapp";
    if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
    if (/Android/i.test(ua)) return "android";
    return "other";
  }

  function installGuide(platform, standalone) {
    if (standalone) return "✅ 지금 앱으로 실행 중입니다 — 주소창 없는 전체화면.";
    if (platform === "ios") return "아이폰·아이패드는 Safari 하단의 공유 버튼 → ‘홈 화면에 추가’를 누르면 설치됩니다.";
    if (platform === "inapp") return "카톡·네이버 같은 앱 안에서는 설치가 안 됩니다. 오른쪽 위 ⋮ → ‘다른 브라우저로 열기’ 후 다시 [📲 설치]를 누르세요.";
    if (platform === "android") return "안드로이드는 크롬 오른쪽 위 ⋮ → ‘앱 설치’(또는 ‘홈 화면에 추가’)를 누르면 됩니다.";
    return "브라우저 메뉴에서 ‘홈 화면에 추가’를 고르면 앱처럼 설치됩니다.";
  }

  /* installed(이미 앱으로 실행 중) · ready(버튼 한 번) · guide(안내만) */
  function installMode(opt) {
    opt = opt || {};
    if (opt.standalone) return "installed";
    if (opt.canPrompt) return "ready";
    return "guide";
  }

  function bannerHTML(mode, opt) {
    opt = opt || {};
    if (mode === "update") {
      var ver = versionLabel(opt.version || "");
      return '<div class="pwap-txt"><b>🆕 새 버전이 준비됐습니다</b>' +
        "<span>" + (ver ? ver + " · " : "") + "눌러서 지금 적용</span></div>" +
        '<button class="pwap-btn" data-pwa="update">지금 업데이트</button>' +
        '<button class="pwap-x" data-pwa="dismiss" aria-label="닫기">✕</button>';
    }
    if (mode === "install") {
      return '<div class="pwap-txt"><b>📲 앱으로 설치</b>' +
        "<span>홈 화면에 두고 주소창 없이 전체화면으로</span></div>" +
        '<button class="pwap-btn" data-pwa="install">📲 앱 설치</button>' +
        '<button class="pwap-x" data-pwa="dismiss" aria-label="닫기">✕</button>';
    }
    return "";
  }

  var API = {
    FALLBACK_VERSION: FALLBACK_VERSION,
    versionLabel: versionLabel,
    isDifferent: isDifferent,
    platformOf: platformOf,
    installGuide: installGuide,
    installMode: installMode,
    bannerHTML: bannerHTML
  };
  try { W.__pwaTest = API; } catch (e) {}

  /* ---------------- 실제 화면 연결 ---------------- */
  var doc = W.document;
  if (!doc || !doc.addEventListener || !doc.getElementById) return;

  var VERSION = String(W.PWA_APP_VERSION || FALLBACK_VERSION);
  var LS_PREFIX = "pend.";
  var nav = W.navigator || {};

  var state = {
    standalone: false,
    platform: "other",
    canPrompt: false,
    deferred: null,
    waitingWorker: null,
    update: false,
    serverVersion: "",
    dismissed: false
  };
  var reg = null;
  var reloadArmed = false;
  var lastCheck = 0;
  var workerVersion = "";

  function isStandalone() {
    try {
      var mq = W.matchMedia;
      if (mq && (mq("(display-mode: standalone)").matches || mq("(display-mode: fullscreen)").matches)) return true;
    } catch (e) {}
    return nav.standalone === true;
  }
  function readFlag(k) { try { return W.localStorage.getItem(LS_PREFIX + k) === "1"; } catch (e) { return false; } }
  function writeFlag(k, on) {
    try { if (on) W.localStorage.setItem(LS_PREFIX + k, "1"); else W.localStorage.removeItem(LS_PREFIX + k); } catch (e) {}
  }

  function renderBanner() {
    var host = doc.getElementById("pwaPrompt");
    var html = "";
    if (!state.dismissed) {
      if (state.update) html = bannerHTML("update", { version: state.serverVersion || workerVersion || VERSION });
      else if (!state.standalone && state.canPrompt && !readFlag("installed")) html = bannerHTML("install", {});
    }
    if (!html) {
      if (doc.body && doc.body.classList) doc.body.classList.remove("pwa-bar");
      if (host && host.parentNode) host.parentNode.removeChild(host);
      return;
    }
    if (!host) {
      host = doc.createElement("div");
      host.id = "pwaPrompt";
      host.setAttribute("role", "status");
      host.setAttribute("aria-live", "polite");
      doc.body.appendChild(host);
    }
    host.className = "pwap" + (state.update ? " upd" : "");
    if (doc.body && doc.body.classList && !doc.body.classList.contains("pwa-bar")) doc.body.classList.add("pwa-bar");
    if (host.innerHTML !== html) host.innerHTML = html;
  }

  function installSheet() {
    var sheet = doc.getElementById("installSheet");
    var guide = doc.getElementById("installGuide");
    if (guide) guide.textContent = installGuide(state.platform, state.standalone);
    if (sheet) sheet.classList.add("on");
  }

  function doInstall() {
    var d = state.deferred;
    if (!d || typeof d.prompt !== "function") { installSheet(); return; }
    try { d.prompt(); } catch (e) { installSheet(); return; }
    state.deferred = null;
    state.canPrompt = false;
    var choice = d.userChoice || Promise.resolve({});
    choice.then(function (res) {
      if (res && res.outcome === "accepted") writeFlag("installed", true);
      renderBanner();
    }).catch(function () { renderBanner(); });
  }

  /* 화면 쪽에서 쓸 수 있게 노출 — [📲 설치] 버튼이 이것을 부른다 */
  W.__pwaInstall = doInstall;
  W.__pwaCanPrompt = function () { return !!state.deferred; };
  W.__pwaGuide = function () { installSheet(); };

  function fetchVersion() {
    if (typeof W.fetch !== "function") return Promise.resolve("");
    return W.fetch("version.json", { cache: "no-store" })
      .then(function (r) { return (r && r.ok) ? r.json() : null; })
      .then(function (j) {
        var v = (j && j.version) ? String(j.version).trim() : "";
        state.serverVersion = v;
        if (isDifferent(v, VERSION)) { state.update = true; state.dismissed = false; }
        renderBanner();
        return v;
      }).catch(function () { return ""; });
  }

  function markWaiting(worker) {
    state.waitingWorker = worker || null;
    workerVersion = "";
    state.update = true;
    state.dismissed = false;
    renderBanner();
    if (worker && typeof worker.postMessage === "function") {
      try { worker.postMessage({ type: "GET_VERSION" }); } catch (e) {}
    }
  }

  function doUpdate() {
    var w = state.waitingWorker || (reg && reg.waiting);
    reloadArmed = true;
    if (w && typeof w.postMessage === "function") {
      try { w.postMessage({ type: "SKIP_WAITING" }); } catch (e) {}
      setTimeout(function () { if (reloadArmed) { reloadArmed = false; W.location.reload(); } }, 3000);
    } else {
      try { W.location.reload(); } catch (e) {}
    }
  }

  function startSW() {
    if (!("serviceWorker" in nav) || !nav.serviceWorker) return;
    try {
      nav.serviceWorker.register("sw.js", { scope: "./", updateViaCache: "none" }).then(function (r) {
        reg = r;
        if (r.waiting) markWaiting(r.waiting);
        r.addEventListener("updatefound", function () {
          var nw = r.installing;
          if (!nw || !nw.addEventListener) return;
          nw.addEventListener("statechange", function () {
            if (nw.state === "installed" && nav.serviceWorker.controller) markWaiting(r.waiting || nw);
          });
        });
        try { r.update(); } catch (e) {}
        fetchVersion();
      }).catch(function () {});
    } catch (e) {}

    nav.serviceWorker.addEventListener("controllerchange", function () {
      if (!reloadArmed) return;
      reloadArmed = false;
      try { W.location.reload(); } catch (e) {}
    });
    if (nav.serviceWorker.addEventListener) {
      nav.serviceWorker.addEventListener("message", function (ev) {
        var d = (ev && ev.data) || {};
        if (d.type !== "VERSION") return;
        workerVersion = String(d.version || "");
        if (!isDifferent(workerVersion, VERSION) && !isDifferent(state.serverVersion, VERSION)) state.update = false;
        renderBanner();
      });
    }
  }

  function refresh(force) {
    if (doc.visibilityState && doc.visibilityState !== "visible") return;
    var now = Date.now();
    if (!force && now - lastCheck < 60000) return;
    lastCheck = now;
    if (reg) { try { reg.update(); } catch (e) {} }
    fetchVersion();
  }

  function bind() {
    W.addEventListener("beforeinstallprompt", function (e) {
      try { e.preventDefault(); } catch (err) {}
      state.deferred = e;
      state.canPrompt = true;
      state.dismissed = false;
      writeFlag("installed", false);
      renderBanner();
    });
    W.addEventListener("appinstalled", function () {
      state.canPrompt = false;
      state.deferred = null;
      writeFlag("installed", true);
      renderBanner();
    });
    doc.addEventListener("click", function (e) {
      var el = e.target && e.target.closest ? e.target.closest("[data-pwa]") : null;
      if (!el) return;
      var act = el.getAttribute("data-pwa");
      if (act === "install") { doInstall(); }
      else if (act === "update") { e.preventDefault(); doUpdate(); }
      else if (act === "dismiss") { e.preventDefault(); state.dismissed = true; renderBanner(); }
    });
    doc.addEventListener("visibilitychange", function () { refresh(false); });
    W.setInterval(function () { refresh(false); }, 5 * 60 * 1000);
    W.addEventListener("online", function () { refresh(true); });
  }

  function init() {
    state.standalone = isStandalone();
    state.platform = platformOf(nav.userAgent);
    if (doc.body && state.standalone) doc.body.classList.add("pwa-standalone");
    bind();
    startSW();
    renderBanner();
  }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();
