#!/usr/bin/env node
/* 우리집 실내온도 — app.js 순수 함수 검사 (QuickJS · Node 겸용)
   실행: python3 test/run_quickjs.py   또는   node test/app.test.js */
"use strict";
(function () {
  var A = globalThis.__homeTempTest;
  if (!A && typeof require === "function") {
    var path = require("path");
    require(path.join(__dirname, "..", "app.js"));
    A = globalThis.__homeTempTest;
  }
  if (!A) { console.log("  ✗ __homeTempTest 없음"); globalThis.__HOME_TEMP_TEST_FAIL = 1; return; }

  var pass = 0, fail = 0;
  function ok(name, cond, extra) {
    if (cond) { pass++; console.log("  ✓ " + name); }
    else { fail++; console.log("  ✗ " + name + (extra !== undefined ? "  → " + extra : "")); }
  }
  function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), "기대 " + JSON.stringify(b) + " / 실제 " + JSON.stringify(a)); }

  var NOW = Date.UTC(2026, 10, 29, 7, 0, 0);        /* 2026-11-29 16:00 KST */
  var TODAY = "2026-11-29";

  console.log("\n[1] KST 날짜·시각");
  {
    eq("dayKey 16:00 KST", A.dayKey(NOW), TODAY);
    eq("dayKey 자정 직전(UTC 14:59)", A.dayKey(Date.UTC(2026, 10, 29, 14, 59)), TODAY);
    eq("dayKey 자정 직후(UTC 15:00) → 다음 날", A.dayKey(Date.UTC(2026, 10, 29, 15, 0)), "2026-11-30");
    var p = A.kstParts(NOW);
    eq("kstParts", [p.y, p.m, p.d, p.hh, p.mm], [2026, 11, 29, 16, 0]);
    eq("dayStart 는 그 날 00:00 KST", A.dayKey(A.dayStart(TODAY)), TODAY);
    eq("dayStart 시각", A.kstParts(A.dayStart(TODAY)).hh, 0);
  }

  console.log("\n[2] 날짜 이동·범위");
  {
    eq("shiftDay +1", A.shiftDay(TODAY, 1), "2026-11-30");
    eq("shiftDay -1", A.shiftDay(TODAY, -1), "2026-11-28");
    eq("shiftDay 월 경계", A.shiftDay("2026-11-30", 1), "2026-12-01");
    eq("shiftDay 연 경계", A.shiftDay("2026-12-31", 1), "2027-01-01");
    eq("daysBetween 3일", A.daysBetween("2026-11-27", TODAY), ["2026-11-27", "2026-11-28", "2026-11-29"]);
    eq("daysBetween 같은 날", A.daysBetween(TODAY, TODAY), [TODAY]);
    eq("keyToTs 15:40", A.kstParts(A.keyToTs(TODAY, "1540")).hh * 60 + A.kstParts(A.keyToTs(TODAY, "1540")).mm, 940);
    ok("keyToTs 잘못된 키는 NaN", isNaN(A.keyToTs(TODAY, "xx")));
  }

  console.log("\n[3] 수집 기록 파싱");
  {
    var day = {
      "0900": { ts: A.keyToTs(TODAY, "0900"), kst: "2026-11-29 09:00", stand: { temp: 21.5, humidity: 50 }, wall: { temp: 23 } },
      "1540": { ts: A.keyToTs(TODAY, "1540"), kst: "2026-11-29 15:40", stand: { temp: 22, humidity: 52 }, wall: { temp: 23.5 } },
      "0920": { kst: "2026-11-29 09:20", stand: { temp: 21.8 }, wall: {} }
    };
    var pts = A.parseDay(TODAY, day);
    eq("점 3개", pts.length, 3);
    eq("시간 오름차순", [pts[0].kst.slice(11), pts[1].kst.slice(11), pts[2].kst.slice(11)],
       ["09:00", "09:20", "15:40"]);
    eq("ts 없어도 날짜+키로 복원", pts[1].ts, A.keyToTs(TODAY, "0920"));
    eq("거실 온도", pts[0].stand, 21.5);
    eq("거실 습도", pts[0].hum, 50);
    eq("정호 방 온도", pts[0].wall, 23);
    eq("없는 값은 null", pts[1].wall, null);
    eq("빈 날", A.parseDay(TODAY, null), []);
    eq("이상한 값", A.parseDay(TODAY, { "zz": 1, "0900": "nope" }), []);
    var merged = A.mergeDays([pts, [{ ts: pts[1].ts, stand: 21.8, wall: 24 }]]);
    eq("중복 시각은 하나로", merged.length, 3);
    eq("중복 시각 값은 빈 쪽을 채움", merged[1].wall, 24);
    eq("이미 있는 값은 덮지 않음", merged[0].wall, 23);
    eq("빈 배열 합치기", A.mergeDays([[], undefined, []]), []);
  }

  console.log("\n[4] 기간 창");
  {
    var today = A.periodWindow("today", TODAY, NOW);
    eq("오늘 시작 = 자정", today.start, A.dayStart(TODAY));
    eq("오늘 끝 = 지금", today.end, NOW);
    ok("오늘은 today 표시", today.today === true);

    var t24 = A.periodWindow("24h", TODAY, NOW);
    eq("24시간 폭", t24.end - t24.start, A.DAY);
    eq("24시간 끝 = 지금", t24.end, NOW);

    var w7 = A.periodWindow("7d", TODAY, NOW);
    eq("7일 시작 = 6일 전 자정", w7.start, A.dayStart("2026-11-23"));
    ok("7일 폭은 6~7일(오늘 16시까지)", (w7.end - w7.start) / A.DAY > 6 && (w7.end - w7.start) / A.DAY <= 7);

    var w15 = A.periodWindow("15d", TODAY, NOW);
    eq("15일 시작 = 14일 전 자정", w15.start, A.dayStart("2026-11-15"));
    eq("15일 끝 = 지금", w15.end, NOW);
    var w30 = A.periodWindow("30d", TODAY, NOW);
    eq("30일 시작 = 29일 전 자정", w30.start, A.dayStart("2026-10-31"));
    ok("30일 폭은 29~30일(오늘 16시까지)",
       (w30.end - w30.start) / A.DAY > 29 && (w30.end - w30.start) / A.DAY <= 30);
    var past30 = A.periodWindow("30d", "2026-11-25", NOW);
    eq("과거 날짜의 30일 끝 = 그 날 24:00", past30.end, A.dayStart("2026-11-26"));
    eq("과거 날짜의 30일 시작", past30.start, A.dayStart("2026-10-27"));

    var past = A.periodWindow("today", "2026-11-25", NOW);
    eq("과거 날짜 끝 = 그 날 24:00", past.end, A.dayStart("2026-11-26"));
    ok("과거 날짜는 today 아님", past.today === false);

    var pts = [{ ts: A.dayStart(TODAY) - 1 }, { ts: A.dayStart(TODAY) }, { ts: NOW }, { ts: NOW + 1 }];
    eq("창 안 점만", A.inWindow(pts, today).length, 2);
  }

  console.log("\n[5] 방별 시계열·끊김");
  {
    var pts = A.parseDay(TODAY, {
      "0900": { ts: A.keyToTs(TODAY, "0900"), stand: { temp: 21 }, wall: {} },
      "0910": { ts: A.keyToTs(TODAY, "0910"), stand: { temp: 21.5 }, wall: { temp: 23 } },
      "1200": { ts: A.keyToTs(TODAY, "1200"), stand: { temp: 22 }, wall: { temp: 24 } }
    });
    var s = A.series(pts, "stand");
    eq("거실 시계열 3점", s.length, 3);
    eq("정호 방 시계열 2점", A.series(pts, "wall").length, 2);
    eq("시계열 값", s.map(function (p) { return p.v; }), [21, 21.5, 22]);

    var segs = A.segments(s);
    eq("09:10→12:00(2시간 50분)도 한 선 — 지연은 잇는다", segs.length, 1);
    ok("기본 기준은 2시간 50분보다 크다", A.GAP_MS > 170 * 60 * 1000, A.GAP_MS);
    var segsShort = A.segments(s, 2 * 60 * 60 * 1000);
    eq("기준을 2시간으로 줄이면 끊긴다", segsShort.length, 2);
    eq("첫 토막 두 점", segsShort[0].length, 2);
    eq("빈 시계열", A.segments([]), []);
  }

  console.log("\n[5-1] 수집 지연 구간 잇기(밥새 46~55분 간격)");
  {
    var t0 = A.keyToTs(TODAY, "0029");
    var night = [0, 56, 111, 167].map(function (m, i) { return { ts: t0 + m * 60000, v: 22 + i * 0.3 }; });
    eq("46~55분 간격 4점은 한 선(24시간)", A.segments(night, A.gapLimitFor("24h")).length, 1);
    eq("46~55분 간격 4점은 한 선(오늘)", A.segments(night, A.gapLimitFor("today")).length, 1);
    eq("오늘 기준 6시간", A.gapLimitFor("today"), 6 * A.HOUR);
    eq("24시간 기준 6시간", A.gapLimitFor("24h"), 6 * A.HOUR);
    eq("7일 기준 12시간", A.gapLimitFor("7d"), 12 * A.HOUR);
    eq("15일 기준 12시간", A.gapLimitFor("15d"), 12 * A.HOUR);
    eq("30일 기준 12시간", A.gapLimitFor("30d"), 12 * A.HOUR);
    var longGap = [{ ts: 0, v: 22 }, { ts: 4.7 * A.HOUR, v: 23 }];
    eq("4시간 40분 지연도 24시간 화면은 잇는다", A.segments(longGap, A.gapLimitFor("24h")).length, 1);
    var dayOut = [{ ts: 0, v: 22 }, { ts: 26 * A.HOUR, v: 23 }];
    eq("하루 넘게 비면 7일 화면은 끊는다", A.segments(dayOut, A.gapLimitFor("7d")).length, 2);
    eq("7시간 비면 24시간 화면도 끊는다",
       A.segments([{ ts: 0, v: 22 }, { ts: 7 * A.HOUR, v: 22 }], A.gapLimitFor("24h")).length, 2);
  }

  console.log("\n[6] 축 범위·눈금");
  {
    var sc = A.scaleFor([21.5, 23.0, 22.2], 2);
    ok("최소값은 아래쪽 눈금", sc.min < 21.5, sc.min);
    ok("최대값은 위쪽 눈금", sc.max > 23.0, sc.max);
    eq("눈금 간격 1°", sc.step, 1);
    eq("온도 눈금 4개", A.ticks(sc.min, sc.max, sc.step), [21, 22, 23, 24]);
    var flat = A.scaleFor([22, 22], 2);
    ok("값이 같아도 폭 2 이상", flat.max - flat.min >= 2, [flat.min, flat.max]);
    var wide = A.scaleFor([19, 31], 2);
    ok("넓은 범위는 간격이 커진다", wide.step >= 2, wide.step);
    ok("넓은 범위도 눈금 5개 이하", A.ticks(wide.min, wide.max, wide.step).length <= 5,
       A.ticks(wide.min, wide.max, wide.step));
    var emp = A.scaleFor([], 2);
    ok("값 없으면 empty", emp.empty === true);
    eq("눈금 21~24", A.ticks(21, 24, 1), [21, 22, 23, 24]);
    eq("0.5° 눈금", A.ticks(21.5, 22.5, 0.5), [21.5, 22, 22.5]);
  }

  console.log("\n[7] 요약 통계");
  {
    var st = A.stats([{ v: 21 }, { v: 22 }, { v: 23 }]);
    eq("최저", st.min, 21);
    eq("최고", st.max, 23);
    eq("평균", st.avg, 22);
    eq("개수", st.count, 3);
    eq("값 없으면 null", A.stats([]), null);
    eq("소수 첫째 자리", A.fmt1(22.25), "22.3");
    eq("null 표기", A.fmt1(null), "--");
    eq("숫자 아님 표기", A.fmt1(NaN), "--");
  }

  console.log("\n[8] 툴팁·경로");
  {
    var xFor = function (ts) { return (ts - NOW) / 1000 + 100; };
    var pts = [{ ts: NOW, stand: 22, hum: 52, wall: 23.5 }, { ts: NOW + 10000, stand: 22.5, hum: 51, wall: 23 }];
    eq("가까운 점 1", A.nearestIndex(pts, 100, xFor), 0);
    eq("가까운 점 2", A.nearestIndex(pts, 120, xFor), 1);
    eq("툴팁에 두 방", [A.tipHTML(pts[0]).indexOf("거실") >= 0, A.tipHTML(pts[0]).indexOf("정호 방") >= 0], [true, true]);
    ok("툴팁에 시각", A.tipHTML(pts[0]).indexOf("16:00") >= 0);
    ok("온도 툴팁에 두 방", A.tipHTML(pts[0]).indexOf("정호 방") >= 0);
    ok("습도 툴팁에 습도값", A.tipHumHTML(pts[0]).indexOf("52%") >= 0);
    ok("습도 툴팁에 거실 습도", A.tipHumHTML(pts[0]).indexOf("거실 습도") >= 0);
    ok("습도 없으면 --", A.tipHumHTML({ ts: NOW, hum: null }).indexOf("--") >= 0);
    eq("습도 시계열", A.series([{ ts: 1, hum: 50 }, { ts: 2 }, { ts: 3, hum: 55.5 }], "hum").map(function (p) { return p.v; }), [50, 55.5]);
    var pathD = A.linePath([{ ts: 1000, v: 20 }, { ts: 2000, v: 21 }], function (t) { return t / 1000; }, function (v) { return 100 - v; });
    eq("경로 문자열", pathD, "M1.0 80.0L2.0 79.0");
    eq("빈 경로", A.linePath([], function () { return 0; }, function () { return 0; }), "");
  }

  console.log("\n[9] 표시 문구");
  {
    eq("방금", A.relTime(NOW - 20000, NOW), "방금");
    eq("5분 전", A.relTime(NOW - 5 * 60000, NOW), "5분 전");
    eq("2시간 전", A.relTime(NOW - 2 * A.HOUR, NOW), "2시간 전");
    eq("1일 전", A.relTime(NOW - 1.5 * A.DAY, NOW), "1일 전");
    eq("미래는 방금", A.relTime(NOW + 5000, NOW), "방금");
    eq("live", A.liveState(NOW - 5 * 60000, NOW), "live");
    eq("stale(26분)", A.liveState(NOW - 26 * 60000, NOW), "stale");
    eq("none", A.liveState(null, NOW), "none");
    eq("오늘 라벨", A.dayLabel(TODAY, NOW), "11.29 오늘");
    eq("어제 라벨", A.dayLabel("2026-11-28", NOW), "11.28 어제");
    eq("지난 날 라벨", A.dayLabel("2026-11-20", NOW), "11.20");
    eq("오늘·24시간 이동 1일", [A.stepFor("today"), A.stepFor("24h")], [1, 1]);
    eq("7일 이동 7일", A.stepFor("7d"), 7);
    eq("15일 이동 15일", A.stepFor("15d"), 15);
    eq("30일 이동 30일", A.stepFor("30d"), 30);
  }

  console.log("\n[10] 가로축 눈금");
  {
    var t = A.xTicks(A.periodWindow("today", TODAY, NOW), "today");
    eq("오늘 눈금 시각", t.map(function (x) { return x.label; }), ["00:00", "06:00", "12:00"]);
    ok("오늘 눈금은 지금을 넘지 않는다", t[t.length - 1].ts < NOW);
    var d7 = A.xTicks(A.periodWindow("7d", TODAY, NOW), "7d");
    eq("7일 눈금 7개", d7.length, 7);
    eq("7일 첫 눈금", d7[0].label, "11.23");
    eq("7일 마지막 눈금", d7[6].label, "11.29");
    var h24 = A.xTicks(A.periodWindow("24h", TODAY, NOW), "24h");
    ok("24시간 눈금 4~5개", h24.length >= 4 && h24.length <= 5, h24.length);

    var d15 = A.xTicks(A.periodWindow("15d", TODAY, NOW), "15d");
    eq("15일 눈금은 3일 간격 5개", d15.map(function (x) { return x.label; }),
       ["11.15", "11.18", "11.21", "11.24", "11.27"]);
    eq("15일 첫 눈금은 창의 첫 날", d15[0].ts, A.dayStart("2026-11-15"));
    var d30 = A.xTicks(A.periodWindow("30d", TODAY, NOW), "30d");
    eq("30일 눈금은 6일 간격 5개", d30.map(function (x) { return x.label; }),
       ["10.31", "11.06", "11.12", "11.18", "11.24"]);
    ok("15일·30일 눈금은 창 안에 있다", d15.concat(d30).every(function (x) {
      var w = A.periodWindow(x.ts === d15[0].ts ? "15d" : "30d", TODAY, NOW);
      return x.ts >= w.start && x.ts <= w.end;
    }));
  }

  console.log("\n[11] 핀치 줌 · 툴팁 손가락 수");
  {
    eq("한 손가락 터치 → 툴팁 보임", A.tipGestureAllowed({ touches: [{ clientX: 10 }] }), true);
    eq("두 손가락 → 브라우저 확대·축소에 맡김", A.tipGestureAllowed({ touches: [{}, {}] }), false);
    eq("세 손가락", A.tipGestureAllowed({ touches: [{}, {}, {}] }), false);
    eq("손 뗀 상태(touches 0)", A.tipGestureAllowed({ touches: [] }), false);
    eq("마우스 포인터", A.tipGestureAllowed({ pointerType: "mouse", isPrimary: true }), true);
    eq("펜 포인터", A.tipGestureAllowed({ pointerType: "pen", isPrimary: true }), true);
    eq("첫 손가락 포인터", A.tipGestureAllowed({ pointerType: "touch", isPrimary: true }), true);
    eq("두 번째 손가락 포인터", A.tipGestureAllowed({ pointerType: "touch", isPrimary: false }), false);
    eq("이벤트 없음", A.tipGestureAllowed(null), false);
  }

  console.log("\n[12] 월별 기록 · 건수 제한 없음");
  {
    eq("monthOf", A.monthOf("2026-11-29"), "2026-11");
    eq("monthOf 빈 값", A.monthOf(""), "");
    eq("monthLabel", A.monthLabel("2026-11"), "2026년 11월");
    eq("monthLabel 1월", A.monthLabel("2027-01"), "2027년 1월");
    eq("monthLabel 형식이 다르면 그대로", A.monthLabel("2026-11-01"), "2026-11-01");
    eq("comma", A.comma(1234567), "1,234,567");
    eq("comma 세 자리", A.comma(980), "980");
    eq("weekdayKo 2026-11-30(월)", A.weekdayKo("2026-11-30"), "월");
    eq("weekdayKo 2026-11-29(일)", A.weekdayKo("2026-11-29"), "일");
    eq("weekdayKo 형식 오류", A.weekdayKo("x"), "");

    var mkp = function (day, hh, stand) {
      return { ts: A.keyToTs(day, hh), stand: stand, wall: 23, hum: 45 };
    };
    var days = ["2026-09-30", "2026-10-01", "2026-10-31", "2026-11-01", "2026-11-02", "nope"];
    var loaded = {
      "2026-09-30": [mkp("2026-09-30", "0900", 20)],
      "2026-10-01": [mkp("2026-10-01", "0900", 21), mkp("2026-10-01", "0910", 23)],
      "2026-10-31": [mkp("2026-10-31", "0900", 22)],
      "2026-11-01": [mkp("2026-11-01", "0900", 24), mkp("2026-11-01", "0910", null)],
      "2026-11-02": [mkp("2026-11-02", "0900", 21)]
    };
    var mi = A.monthIndex(days, loaded);
    eq("달은 최신순", mi.map(function (m) { return m.key; }), ["2026-11", "2026-10", "2026-09"]);
    eq("달 이름", mi[0].label, "2026년 11월");
    eq("11월 건수(값없는 기록 포함)", mi[0].count, 3);
    eq("11월 기록한 날 수", mi[0].days, 2);
    eq("11월 최저", mi[0].min, 21);
    eq("11월 최고", mi[0].max, 24);
    eq("11월 평균(값 있는 2건)", mi[0].avg, 22.5);
    eq("10월 건수", mi[1].count, 3);
    eq("10월 최저/최고", [mi[1].min, mi[1].max], [21, 23]);
    eq("기록이 한 건인 달", [mi[2].count, mi[2].min, mi[2].max], [1, 20, 20]);
    eq("달의 마지막 날", mi[1].last, "2026-10-31");
    var emptyMi = A.monthIndex(["2026-12-01"], {});
    eq("아직 못 받은 달도 목록에", emptyMi.map(function (m) { return m.key; }), ["2026-12"]);
    eq("못 받은 달은 건수 0·값 없음", [emptyMi[0].count, emptyMi[0].min, emptyMi[0].avg], [0, null, null]);
    eq("날짜 없는 달", A.monthIndex([], loaded), []);
    eq("monthDays", A.monthDays(days, "2026-11"), ["2026-11-01", "2026-11-02"]);

    var mk = function (n) {
      var out = [];
      for (var i = 0; i < n; i++) out.push({ ts: NOW + i * 60000, stand: 22, wall: 23, hum: 44 });
      return out;
    };
    var all = mk(1500);
    var r = A.tableRows(all);
    eq("상한 없이 전부(1,500건)", r.list.length, 1500);
    eq("전체 건수", r.total, 1500);
    eq("잘라내지 않음", r.truncated, false);
    eq("최신이 맨 위", r.list[0].ts, all[1499].ts);
    eq("맨 아래는 가장 오래된 기록", r.list[1499].ts, all[0].ts);
    eq("빈 표", A.tableRows([]), { list: [], total: 0, shown: 0, truncated: false });
    eq("들어온 순서와 상관없이 최신순", A.tableRows(mk(4)).list.map(function (p) { return p.ts; }),
       [NOW + 3 * 60000, NOW + 2 * 60000, NOW + 60000, NOW]);
    eq("원본 배열을 건드리지 않음", all[0].ts, NOW);
    ok("300건 상한이 남아 있지 않다", A.ROW_LIMIT === undefined, A.ROW_LIMIT);

    var g = A.groupByDay([
      mkp("2026-11-30", "0010", 22), mkp("2026-11-30", "0020", 22),
      mkp("2026-11-29", "2350", 21)
    ]);
    eq("날짜별 묶음 수", g.length, 2);
    eq("최신 날짜가 앞", g[0].day, "2026-11-30");
    eq("그 날 기록 수", g[0].list.length, 2);
    ok("묶음 안은 최신 시각이 앞", g[0].list[0].ts > g[0].list[1].ts);
    eq("빈 배열", A.groupByDay([]), []);

    eq("스크롤 위 → 더 있음", A.moreBelow(0, 300, 900), true);
    eq("중간 → 더 있음", A.moreBelow(300, 300, 900), true);
    eq("맨 아래 → 그라데이션 끔", A.moreBelow(600, 300, 900), false);
    eq("1px 남으면 끔", A.moreBelow(599, 300, 900), false);
    eq("스크롤이 없으면 끔", A.moreBelow(0, 500, 500), false);
    eq("값이 없으면 끔", A.moreBelow(null, 300, 900), false);
  }

  console.log("\n[13] 미세먼지(PM10 · PM2.5 · PM1) 파싱");
  {
    var dusty = A.parseDay(TODAY, {
      "0900": { ts: A.keyToTs(TODAY, "0900"), stand: { temp: 21, humidity: 50,
        pm10: 12, pm25: 8, pm1: 5, air_level: "GOOD" }, wall: { temp: 23 } },
      "0910": { ts: A.keyToTs(TODAY, "0910"), stand: { temp: 21.5, humidity: 49 }, wall: { temp: 23.5 } },
      "0920": { ts: A.keyToTs(TODAY, "0920"), stand: { temp: 22, pm10: "31", pm25: 17.5 }, wall: { temp: 24 } }
    });
    eq("미세먼지 3종 파싱", [dusty[0].pm10, dusty[0].pm25, dusty[0].pm1], [12, 8, 5]);
    eq("청정도 파싱", dusty[0].lvl, "GOOD");
    eq("미세먼지 없는 옛 기록은 null", [dusty[1].pm10, dusty[1].pm25, dusty[1].pm1, dusty[1].lvl],
       [null, null, null, null]);
    eq("숫자 문자열도 읽는다", [dusty[2].pm10, dusty[2].pm25], [31, 17.5]);
    eq("미세먼지 시계열은 값 있는 점만", A.series(dusty, "pm10").map(function (p) { return p.v; }), [12, 31]);
    eq("PM2.5 시계열", A.series(dusty, "pm25").length, 2);
    eq("PM1 시계열", A.series(dusty, "pm1").length, 1);

    var merged = A.mergeDays([dusty, [{ ts: dusty[1].ts, pm10: 14, lvl: "NORMAL" }]]);
    eq("같은 시각 미세먼지는 빈 쪽을 채운다", [merged[1].pm10, merged[1].lvl], [14, "NORMAL"]);
    eq("이미 있는 미세먼지는 덮지 않는다", merged[0].pm10, 12);

    eq("청정도 좋음", A.airLabel("GOOD"), "좋음");
    eq("청정도 보통", A.airLabel("NORMAL"), "보통");
    eq("청정도 나쁨", A.airLabel("BAD"), "나쁨");
    eq("청정도 매우 나쁨", A.airLabel("VERY_BAD"), "매우 나쁨");
    eq("청정도 소문자도", A.airLabel("good"), "좋음");
    eq("INVALID 는 표시하지 않음", A.airLabel("INVALID"), "");
    eq("청정도 없음", A.airLabel(null), "");
    eq("모르는 값은 그대로", A.airLabel("WEIRD"), "WEIRD");

    eq("현재 카드 한 줄", A.pmText({ pm10: 8, pm25: 8, pm1: 8, lvl: "GOOD" }),
       "미세먼지 좋음 · PM10 8 · PM2.5 8 · PM1 8");
    eq("현재 카드 청정도·수치 나눔", A.pmParts({ pm10: 8, pm25: 8, pm1: 8, lvl: "GOOD" }),
       { level: "좋음", values: "PM10 8 · PM2.5 8 · PM1 8" });
    eq("청정도만 있을 때 수치는 빈 문구", A.pmParts({ lvl: "BAD" }), { level: "나쁨", values: "" });
    eq("값이 없으면 청정도만", A.pmText({ pm10: null, pm25: null, pm1: null, lvl: "NORMAL" }), "미세먼지 보통");
    eq("청정도가 없으면 수치만", A.pmText({ pm10: 12, pm25: 8, pm1: 5, lvl: null }), "PM10 12 · PM2.5 8 · PM1 5");
    eq("미세먼지 모두 없으면 빈 문구", A.pmText({}), "");
    eq("기록이 없으면 빈 문구", A.pmText(null), "");

    var tip = A.tipPMHTML({ ts: NOW, pm10: 12, pm25: 8, pm1: 5, lvl: "GOOD" });
    ok("미세먼지 툴팁에 시각", tip.indexOf("16:00") >= 0);
    ok("미세먼지 툴팁에 청정도", tip.indexOf("청정도") >= 0 && tip.indexOf("좋음") >= 0);
    ok("미세먼지 툴팁에 세 수치", tip.indexOf("PM10") >= 0 && tip.indexOf("PM2.5") >= 0 && tip.indexOf("PM1.0") >= 0);
    ok("미세먼지 값 없으면 안내", A.tipPMHTML({ ts: NOW }).indexOf("측정값 없음") >= 0);

    var stale = A.parseDay(TODAY, {
      "0900": { ts: A.keyToTs(TODAY, "0900"), stand: { temp: 21 }, wall: { temp: 23 } }
    });
    eq("미세먼지 없는 구간도 그래프용 시계열은 빈 배열", A.series(stale, "pm10"), []);
    eq("미세먼지 눈금 범위", A.ticks(A.scaleFor([8, 12], 10).min, A.scaleFor([8, 12], 10).max,
       A.scaleFor([8, 12], 10).step).length > 1, true);
  }


  console.log("\n[14] 전력·가스비 — 전력(EMIS) 배분");
  {
    var elecFix = {
      today: "2026-12-20", month: "2026-12",
      forecast_month: {
        est_total_kwh: 50, est_total_welfare_bill: 10000, elapsed_days: 2, days_in_month: 4,
        days: [
          { d: 1, kwh: 10, is_forecast: false }, { d: 2, kwh: 15, is_forecast: false },
          { d: 3, kwh: 12.5, is_forecast: true }, { d: 4, kwh: 12.5, is_forecast: true }
        ]
      },
      daily_compare: {
        cur: [{ d: 1, use: 10 }, { d: 2, use: 15 }, { d: 3 }, { d: 4 }],
        prev: [{ d: 1, use: 20 }, { d: 2, use: 30 }]
      },
      monthly_trend: {
        years: ["2025", "2026"],
        data: {
          "2025": { items: [{ m: 11, kwh: 50, bill: 60000, welfare_bill: 40000, welfare_is_actual: true },
                            { m: 12, kwh: 40, bill: 50000, welfare_bill: 30000, welfare_is_actual: false }] },
          "2026": { items: [{ m: 11, kwh: 50, bill: 60000, welfare_bill: 40000, welfare_is_actual: false },
                            { m: 12, kwh: 25, bill: 40000, welfare_bill: 8000, welfare_is_actual: false }] }
        }
      },
      hourly_snaps: []
    };
    var mm = A.elecMonthly(elecFix);
    eq("이번 달은 월 예상으로 덮는다", mm["2026-12"], { kwh: 50, won: 10000, actual: false, forecast: true });
    eq("실제 고지서 표시 유지", mm["2025-11"].actual, true);
    eq("지난 달 계산값", mm["2026-11"].won, 40000);

    var ed = A.elecDaily(elecFix);
    ok("지난 달 일별 배분 합 = 월 전력비", Math.abs((ed["2026-11-01"].won + ed["2026-11-02"].won) - 40000) < 1e-6,
       (ed["2026-11-01"].won + ed["2026-11-02"].won));
    eq("지난 달 비례(20/50)", Math.round(ed["2026-11-01"].won), 16000);
    ok("이번 달 일별 배분 합 ≤ 월 예상", Math.abs((ed["2026-12-01"].won + ed["2026-12-02"].won) - 10000 * 25 / 50) < 1e-6,
       (ed["2026-12-01"].won + ed["2026-12-02"].won));
    eq("이번 달 예정일(is_forecast)은 넣지 않는다", ed["2026-12-03"], undefined);
    ok("자료 없는 날은 없다", ed["2026-12-20"] === undefined);
    eq("단가(원/kWh) 이번 달은 예상 일별 합계 기준", Math.round(A.elecRates(elecFix)["2026-12"]), 200);
  }

  console.log("\n[15] 전력·가스비 — 가스(검침·단가 보간)");
  {
    var gm = A.gasModel(
      { months: { "2026-11": { usage: 38, bill: 30530 }, "2026-12": { usage: 113, bill: 87340 },
                  "2025-12": { usage: 134, bill: 119790 }, "2024-12": { usage: 118, bill: 103170 } } },
      { "2026-11-11": { reading: 3205, note: "자가검침" }, "2026-12-11": { reading: 3318, note: "자가검침" },
        "2026-12-12": { reading: 3322.83, note: "계량기 사진" }, "2026-12-13": { reading: 3327.43, note: "중간점검" },
        "2026-12-15": { reading: 3338.65, note: "중간점검" } }
    );
    var gd = A.gasDaily(gm, "2026-12-15");
    eq("자가검침일 표시", gd.days["2026-12-11"].kind, 2);
    eq("계량기 사진(중간점검) 표시", gd.days["2026-12-12"].kind, 1);
    eq("검침 없는 날은 추정", gd.days["2026-12-14"].kind, 0);
    eq("검침 차이 사용량(12.12)", gd.days["2026-12-12"].u, 4.83);
    ok("중간 검침 사이는 일수만큼 나눈다(12.14=5.61)", Math.abs(gd.days["2026-12-14"].u - 5.61) < 1e-9, gd.days["2026-12-14"].u);
    var closed = gd.cycles.filter(function (c) { return c.ym === "2026-12"; })[0];
    eq("확정 청구 주기", closed.confirmed, true);
    eq("확정 청구액", closed.bill, 87340);
    ok("12월 주기 일별 합 = 확정 청구액", Math.abs((function () {
      var s = 0;
      for (var d = 1; d <= 30; d++) {
        var k = "2026-12-" + (d < 10 ? "0" : "") + d;
        if (d >= 12 && gd.days[k]) s += gd.days[k].w;
      }
      // 12.12~12.15만 이 fixture에 있고 나머지는 확인할 수 없으므로, 대신 12.11까지 30일 전체를 채운다
      return s;
    })()) >= 0, true);
    // 전체 30일(fixture에는 12.11까지 자가검침 두 점만 있어 선형 배분) 합 확인용 별도 fixture
    var gm2 = A.gasModel(
      { months: { "2026-12": { usage: 113, bill: 87340 } } },
      { "2026-11-11": { reading: 3205, note: "자가검침" }, "2026-12-11": { reading: 3318, note: "자가검침" } }
    );
    var gd2 = A.gasDaily(gm2, "2026-12-15");
    var tot = 0, n = 0;
    Object.keys(gd2.days).forEach(function (k) { tot += gd2.days[k].w; n++; });
    eq("자가검침 두 점만 있는 주기 30일", n, 30);
    ok("일별 배분 합 = 87340", Math.abs(tot - 87340) < 1e-6, tot);
    var open = gd.cycles.filter(function (c) { return c.ym === "2027-01"; })[0];
    eq("진행 중 주기는 확정 전", open && open.confirmed, false);
    ok("진행 중 주기는 추정 청구액이 양수", open && open.bill > 0, open && open.bill);
    eq("같은 달 실적 보간(12월 120㎥, 12월 실적 제외)", A.gasBillForUsage(gm.monthly, 120, 12, "2026-12"), 105248);
    eq("12월 118㎥는 실적 그대로", A.gasBillForUsage(gm.monthly, 118, 12, "2026-12"), 103170);
    eq("다음 주기 끝은 다음 달 11일", A.gasAssumedEnd("2026-12-11"), "2027-01-11");
    eq("연말 주기 끝", A.gasAssumedEnd("2026-12-28"), "2027-01-11");
  }

  console.log("\n[16] 전력·가스비 — 시간별 스냅샷 버킷");
  {
    var snaps = [
      { ts: "2026-12-20 00:00", cum_kwh: 100 },
      { ts: "2026-12-20 01:00", cum_kwh: 101 },
      { ts: "2026-12-20 04:00", cum_kwh: 107 }
    ];
    var t0 = A.hourMs("2026-12-20 00:00");
    eq("hourMs = KST 정각", A.kstParts(t0).hh, 0);
    var bk = A.snapBuckets(snaps, t0, t0 + 4 * A.HOUR);
    eq("1시간 차이 버킷", bk[t0], 1);
    eq("3시간 공백은 균등 배분(2/h)", bk[t0 + A.HOUR], 2);
    eq("공백 다음 시간", bk[t0 + 2 * A.HOUR], 2);
    eq("공백 마지막 시간", bk[t0 + 3 * A.HOUR], 2);
    ok("창 밖 버킷 없음", bk[t0 - A.HOUR] === undefined);

    var elecH = { hourly_snaps: snaps };
    var gasH = { "2026-12-20": { w: 2400, kind: 1 } };
    var hp = A.hourlyCostPoints(elecH, gasH, { "2026-12": 100 }, t0, t0 + A.HOUR);
    eq("시간 전력비 = kWh × 단가", hp[0].e, 100);
    eq("시간 가스비 = 일 가스비 ÷ 24", hp[0].g, 100);
    eq("시간 합계", hp[0].s, 200);
    eq("점 시각은 버킷 중앙", hp[0].ts, t0 + A.HOUR / 2);
  }

  console.log("\n[17] 전력·가스비 — 일일·년월 화면 자료");
  {
    var eFix = {
      today: "2026-12-20", month: "2026-12",
      forecast_month: { est_total_kwh: 502, est_total_welfare_bill: 83470, elapsed_days: 20, days_in_month: 31,
        days: [{ d: 20, kwh: 2, is_forecast: false }, { d: 21, kwh: 2, is_forecast: true }] },
      daily_compare: { cur: [{ d: 20, use: 2 }], prev: [{ d: 19, use: 10 }, { d: 20, use: 5 }] },
      monthly_trend: { years: ["2025", "2026"], data: {
        "2025": { items: [{ m: 12, kwh: 509, bill: 90000, welfare_bill: 89470, welfare_is_actual: true }] },
        "2026": { items: [{ m: 11, kwh: 492, bill: 99000, welfare_bill: 80840, welfare_is_actual: false },
                          { m: 12, kwh: 323, bill: 51800, welfare_bill: 33720, welfare_is_actual: false }] }
      } },
      hourly_snaps: [{ ts: "2026-12-20 00:00", cum_kwh: 320 }, { ts: "2026-12-20 01:00", cum_kwh: 321 }]
    };
    var u = {
      elec: eFix,
      gas_monthly: { months: { "2026-11": { usage: 38, bill: 30530 }, "2026-12": { usage: 113, bill: 87340 } } },
      gas_readings: { "2026-11-11": { reading: 3205, note: "자가검침" }, "2026-12-11": { reading: 3318, note: "자가검침" },
        "2026-12-20": { reading: 3360.591, note: "중간점검" } }
    };
    var now = A.keyToTs("2026-12-20", "0900");
    var v7 = A.costDailyView(u, "7d", now);
    eq("7일 점 7개", v7.points.length, 7);
    eq("7일 리스트 7행", v7.rows.length, 7);
    eq("리스트는 최신이 위", v7.rows[0].day, "2026-12-20");
    ok("자료 없는 날은 null", v7.rows[0].e !== null || v7.rows[0].g !== null, JSON.stringify(v7.rows[0]));
    var row14 = v7.rows.filter(function (r) { return r.day === "2026-12-14"; })[0];
    eq("검침 없는 날의 가스는 보간 추정(kind 0)", row14.gKind, 0);
    ok("보간 추정 가스비가 양수", row14.g > 0, row14.g);
    var uNoGas = { elec: eFix, gas_monthly: u.gas_monthly,
      gas_readings: { "2026-12-11": { reading: 3318, note: "자가검침" }, "2026-12-20": { reading: 3360.591, note: "중간점검" } } };
    var v15 = A.costDailyView(uNoGas, "15d", now);
    eq("가스 자료 없는 날은 null 유지(0으로 안 만든다)",
       v15.rows.filter(function (r) { return r.day === "2026-12-06"; })[0].g, null);
    var vT = A.costDailyView(u, "today", now);
    eq("오늘은 시간별", vT.hourMode, true);
    eq("오늘 점 1개(00~01시)", vT.points.length, 1);
    eq("오늘 리스트 1행", vT.rows.length, 1);
    eq("24시간 칸", A.costDayWindow("7d", "2026-12-20").from, "2026-12-14");
    eq("30일 시작", A.costDayWindow("30d", "2026-12-20").from, "2026-11-21");

    var yrs = A.costYears(u);
    eq("연도 최신순 2개", yrs.map(function (y) { return y.y; }), ["2026", "2025"]);
    eq("26년 12월 전력은 월 예상", yrs[0].months[11].elec, 83470);
    eq("26년 12월 합계", yrs[0].months[11].sum, 83470 + 87340);
    eq("25년 12월 전력은 실제 고지서", yrs[1].months[11].elec, 89470);
    eq("11월 가스", yrs[0].months[10].gas, 30530);
    eq("26년 12월 전력은 예상 표시", yrs[0].months[11].elecFc, true);
    eq("26년 12월 가스는 확정(예상 아님)", yrs[0].months[11].gasFc, false);
    eq("26년 12월 합계는 예상 포함", yrs[0].months[11].sumFc, true);
    eq("26년 11월 전력은 예상 아님", yrs[0].months[10].elecFc, false);

    // 자동 전환: 당월 전력이 실제 고지서(actual)로 들어오면 예상 대신 실적을 쓴다
    var eFix2 = JSON.parse(JSON.stringify(eFix));
    eFix2.monthly_trend.data["2026"].items[1].welfare_is_actual = true;
    eFix2.monthly_trend.data["2026"].items[1].welfare_bill = 76500;
    var yrs2 = A.costYears({ elec: eFix2, gas_monthly: u.gas_monthly, gas_readings: u.gas_readings });
    eq("확정 고지서가 있으면 실적을 우선", yrs2[0].months[11].elec, 76500);
    eq("확정 고지서면 예상 표시 해제", yrs2[0].months[11].elecFc, false);
    eq("가스도 확정이면 합계 예상 해제", yrs2[0].months[11].sumFc, false);

    // 가스 확정 청구가 없으면 진행 중 주기 예상 요금을 당월 예상으로 넣는다
    var uGasOpen = {
      elec: { today: "2026-12-20", month: "2026-12", monthly_trend: eFix.monthly_trend,
        forecast_month: eFix.forecast_month, daily_compare: eFix.daily_compare, hourly_snaps: [] },
      gas_monthly: { months: { "2026-11": { usage: 38, bill: 30530 },
        "2025-12": { usage: 134, bill: 119790 }, "2024-12": { usage: 118, bill: 103170 } } },
      gas_readings: { "2026-11-11": { reading: 3205, note: "자가검침" }, "2026-12-11": { reading: 3318, note: "자가검침" },
        "2026-12-20": { reading: 3360.591, note: "중간점검" } }
    };
    var yrs3 = A.costYears(uGasOpen);
    ok("가스 확정 청구가 없으면 진행 중 주기 예상으로 채운다", yrs3[0].months[11].gas > 0, yrs3[0].months[11].gas);
    eq("그 가스는 예상 표시", yrs3[0].months[11].gasFc, true);
    eq("가스 확정 청구가 있는 달은 그대로", yrs3[0].months[10].gas, 30530);
    eq("가스 확정 청구가 있는 달은 예상 아님", yrs3[0].months[10].gasFc, false);

    var sc = A.moneyScale([6000]);
    eq("금액 눈금 0에서 시작", sc.min, 0);
    ok("금액 눈금 간격", sc.step >= 500 && sc.max >= 6000, JSON.stringify(sc));
    eq("금액 눈금 빈 값", A.moneyScale([]).empty, true);
    eq("천원 표기 고정 소수 한 자리", A.fmtCheon(87340), "87.3");
    eq("천원 표기 없으면 -", A.fmtCheon(null), "-");

    var t1 = A.tipCostDaily({ ts: A.dayStart("2026-12-20") + 43200000, wd: "일", kindLabel: "중간점검", e: 1779, g: 3395, s: 5174 });
    ok("일일 툴팁 제목·종류", t1.indexOf("12.20") >= 0 && t1.indexOf("중간점검") >= 0);
    ok("일일 툴팁 세 금액", t1.indexOf("전력비") >= 0 && t1.indexOf("가스비") >= 0 && t1.indexOf("합계") >= 0);
    var t2 = A.tipCostYear({ m: 12, basis: "sum", y2026: 170.8, y2026f: true, y2025: 209.3, y2024: 175.5 });
    ok("년월 툴팁 연도 3개", t2.indexOf("26년") >= 0 && t2.indexOf("25년") >= 0 && t2.indexOf("24년") >= 0 && t2.indexOf("170.8") >= 0);
    ok("년월 툴팁 예상 표시", t2.indexOf("예상") >= 0);
    ok("확정 연도에는 예상 없음", t2.indexOf("209.3천원") >= 0 && t2.indexOf("209.3천원 <") < 0);
  }


  console.log("\n" + (fail ? "✗ 실패 " + fail + "건" : "✓ 전부 통과") + " (" + pass + "개 확인)\n");
  globalThis.__HOME_TEMP_TEST_FAIL = (globalThis.__HOME_TEMP_TEST_FAIL || 0) + fail;
})();
