#!/usr/bin/env node
/* 우리집 실내온도 — pwa.js 순수 함수 검사 (QuickJS · Node 겸용)
   실행: python3 test/run_quickjs.py   또는   node test/pwa.test.js */
"use strict";
(function () {
  var P = globalThis.__pwaTest;
  if (!P && typeof require === "function") {
    var path = require("path");
    global.document = { getElementById: function () { return null; } };
    require(path.join(__dirname, "..", "pwa.js"));
    P = globalThis.__pwaTest;
  }
  if (!P) { console.log("  ✗ __pwaTest 없음"); globalThis.__HOME_TEMP_TEST_FAIL = 1; return; }

  var pass = 0, fail = 0;
  function ok(name, cond, extra) {
    if (cond) { pass++; console.log("  ✓ " + name); }
    else { fail++; console.log("  ✗ " + name + (extra !== undefined ? "  → " + extra : "")); }
  }
  function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), "기대 " + JSON.stringify(b) + " / 실제 " + JSON.stringify(a)); }
  function has(s, sub) { return String(s).indexOf(sub) >= 0; }

  console.log("\n[P1] 버전 표기");
  {
    eq("20261129a → v2026.11.29a", P.versionLabel("20261129a"), "v2026.11.29a");
    eq("빈 값", P.versionLabel(""), "");
    eq("개행 제거", P.versionLabel(" 20261129a "), "v2026.11.29a");
    eq("형식이 다르면 v 붙임", P.versionLabel("1.2.3"), "v1.2.3");
    eq("다른 버전", P.isDifferent("20261129b", "20261129a"), true);
    eq("같은 버전", P.isDifferent("20261129a", "20261129a"), false);
    eq("한쪽이 비면 다르지 않음", P.isDifferent("", "20261129a"), false);
    eq("기본 버전", P.FALLBACK_VERSION, "20261204a");
  }

  console.log("\n[P2] 설치 환경 판별");
  {
    eq("안드로이드 크롬", P.platformOf("Mozilla/5.0 (Linux; Android 14; SM-S918N) Chrome/131"), "android");
    eq("아이폰 사파리", P.platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)"), "ios");
    eq("카톡 인앱", P.platformOf("Mozilla/5.0 (Linux; Android 14; wv) KAKAOTALK/10.4"), "inapp");
    eq("네이버 인앱", P.platformOf("Mozilla/5.0 NAVER(inapp; search; 1000"), "inapp");
    eq("데스크톱", P.platformOf("Mozilla/5.0 (Windows NT 10.0) Chrome/131"), "other");
    eq("설치됨", P.installMode({ standalone: true }), "installed");
    eq("버튼 한 번", P.installMode({ canPrompt: true }), "ready");
    eq("안내만", P.installMode({}), "guide");
    ok("아이폰 안내", has(P.installGuide("ios"), "홈 화면에 추가"));
    ok("안드로이드 안내", has(P.installGuide("android"), "앱 설치"));
    ok("인앱 안내", has(P.installGuide("inapp"), "다른 브라우저로 열기"));
    ok("설치됨 안내", has(P.installGuide("android", true), "앱으로 실행 중"));
  }

  console.log("\n[P3] 업데이트 배너");
  {
    var up = P.bannerHTML("update", { version: "20261129b" });
    ok("새 버전 문구", has(up, "새 버전이 준비됐습니다"));
    ok("새 버전 번호", has(up, "v2026.11.29b"));
    ok("[지금 업데이트] 버튼", has(up, "지금 업데이트") && has(up, 'data-pwa="update"'));
    ok("닫기 버튼", has(up, 'data-pwa="dismiss"'));
    var ins = P.bannerHTML("install", {});
    ok("[📲 앱 설치] 버튼", has(ins, "📲 앱 설치") && has(ins, 'data-pwa="install"'));
    ok("설치 배너 설명", has(ins, "주소창 없이"));
    eq("모드가 없으면 배너 없음", P.bannerHTML("", {}), "");
    ok("배너에 개인 이름 없음", up.indexOf("카일") < 0 && ins.indexOf("카일") < 0);
  }

  console.log("\n" + (fail ? "✗ 실패 " + fail + "건" : "✓ 전부 통과") + " (" + pass + "개 확인)\n");
  globalThis.__HOME_TEMP_TEST_FAIL = (globalThis.__HOME_TEMP_TEST_FAIL || 0) + fail;
})();
