/* =====================================================================
   app.js — 우리집 실내온도 (2026-12-12 · v2026.12.12a)
   ---------------------------------------------------------------------
   Firebase RTDB(`/board/home_temp/`)에 10분마다 쌓이는 온도·습도·미세먼지를 읽어
     ① 첫 화면 — 현재 온도 2개 · 거실 미세먼지 · 기간 선택 · 온도/습도/미세먼지 그래프
     ② 통계 화면 — 선택 기간 최저·최고·평균 · 월별 측정 기록 리스트
        (한 달을 누르면 그 달의 일자·시간별 전체 기록을 건수 제한 없이)
   로 보여 준다. 그래프는 외부 라이브러리 없이 SVG 로 직접 그린다.
   아래쪽 "순수 함수"는 DOM 없이도 돌아가 test/*.test.js 가 검사한다.
   ===================================================================== */
(function () {
  "use strict";

  var W = (typeof window !== "undefined") ? window : globalThis;

  var FB = "https://grandfirst-board-default-rtdb.asia-southeast1.firebasedatabase.app/board/home_temp";
  var KST_OFFSET = 9 * 60 * 60 * 1000;
  var HOUR = 3600 * 1000;
  var DAY = 24 * HOUR;
  var GAP_MS = 6 * HOUR;             /* 오늘·24시간 — 이보다 벌어지면 선을 끊는다 */
  var STALE_MS = 25 * 60 * 1000;     /* 25분 넘으면 '지연' */

  /* ----------------------------------------------------------------
     순수 함수
     ---------------------------------------------------------------- */

  function kstParts(ms) {
    var d = new Date(Number(ms) + KST_OFFSET);
    return {
      y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(),
      hh: d.getUTCHours(), mm: d.getUTCMinutes()
    };
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function dayKey(ms) {
    var p = kstParts(ms);
    return p.y + "-" + pad2(p.m) + "-" + pad2(p.d);
  }

  function dayStart(day) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ""));
    if (!m) return NaN;
    return Date.UTC(+m[1], +m[2] - 1, +m[3]) - KST_OFFSET;
  }

  function shiftDay(day, n) {
    var start = dayStart(day);
    if (isNaN(start)) return day;
    return dayKey(start + n * DAY + HOUR);
  }

  function daysBetween(fromDay, toDay) {
    var out = [];
    var cur = fromDay;
    var guard = 0;
    while (dayStart(cur) <= dayStart(toDay) && guard++ < 400) {
      out.push(cur);
      cur = shiftDay(cur, 1);
    }
    return out;
  }

  function keyToTs(day, hhmm) {
    var m = /^(\d{2})(\d{2})$/.exec(String(hhmm || ""));
    if (!m) return NaN;
    var start = dayStart(day);
    if (isNaN(start)) return NaN;
    return start + (+m[1]) * HOUR + (+m[2]) * 60 * 1000;
  }

  function numOrNull(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  /* Firebase 의 하루치({HHMM: rec}) → 시간순 점 배열 */
  function parseDay(day, obj) {
    if (!obj || typeof obj !== "object") return [];
    var out = [];
    Object.keys(obj).forEach(function (k) {
      var rec = obj[k];
      if (!rec || typeof rec !== "object") return;
      if (/^\d{4}$/.test(k)) {
        var ts = numOrNull(rec.ts);
        if (ts === null) ts = keyToTs(day, k);
        if (!isFinite(ts)) return;
        out.push({
          ts: ts,
          kst: rec.kst || (day + " " + k.slice(0, 2) + ":" + k.slice(2)),
          stand: numOrNull(rec.stand && rec.stand.temp),
          hum: numOrNull(rec.stand && rec.stand.humidity),
          wall: numOrNull(rec.wall && rec.wall.temp),
          pm10: numOrNull(rec.stand && rec.stand.pm10),
          pm25: numOrNull(rec.stand && rec.stand.pm25),
          pm1: numOrNull(rec.stand && rec.stand.pm1),
          lvl: (rec.stand && typeof rec.stand.air_level === "string") ? rec.stand.air_level : null
        });
      }
    });
    out.sort(function (a, b) { return a.ts - b.ts; });
    return out;
  }

  function mergeDays(listOfArrays) {
    var all = [];
    (listOfArrays || []).forEach(function (arr) {
      (arr || []).forEach(function (p) { all.push(p); });
    });
    all.sort(function (a, b) { return a.ts - b.ts; });
    var out = [];
    var seen = {};
    all.forEach(function (p) {
      var k = String(p.ts);
      if (seen[k]) {
        var prev = out[seen[k] - 1];
        if (prev) {
          if (prev.stand === null && p.stand !== null) prev.stand = p.stand;
          if (prev.wall === null && p.wall !== null) prev.wall = p.wall;
          if (prev.hum === null && p.hum !== null) prev.hum = p.hum;
          if (prev.pm10 === null && p.pm10 !== null) prev.pm10 = p.pm10;
          if (prev.pm25 === null && p.pm25 !== null) prev.pm25 = p.pm25;
          if (prev.pm1 === null && p.pm1 !== null) prev.pm1 = p.pm1;
          if (prev.lvl === null && p.lvl !== null) prev.lvl = p.lvl;
        }
        return;
      }
      seen[k] = out.length + 1;
      out.push({ ts: p.ts, kst: p.kst, stand: p.stand, hum: p.hum, wall: p.wall,
        pm10: p.pm10 === undefined ? null : p.pm10,
        pm25: p.pm25 === undefined ? null : p.pm25,
        pm1: p.pm1 === undefined ? null : p.pm1,
        lvl: p.lvl === undefined ? null : p.lvl });
    });
    return out;
  }

  /* 기간 정의 — anchor(YYYY-MM-DD) 기준 [start, end) */
  function periodWindow(period, anchor, now) {
    var today = dayKey(now);
    var isToday = anchor === today;
    var dayEnd = dayStart(anchor) + DAY;
    var end = isToday ? Math.min(now, dayEnd) : dayEnd;
    var start;
    if (period === "today") start = dayStart(anchor);
    else if (period === "24h") start = end - DAY;
    else if (period === "15d") start = dayStart(shiftDay(anchor, -14));  /* 15일 = anchor 포함 15일 */
    else if (period === "30d") start = dayStart(shiftDay(anchor, -29));  /* 30일 = anchor 포함 30일 */
    else start = dayStart(shiftDay(anchor, -6));   /* 7일 = anchor 포함 7일 */
    return { start: start, end: end, today: isToday };
  }

  function inWindow(points, win) {
    return (points || []).filter(function (p) {
      return p.ts >= win.start && p.ts <= win.end;
    });
  }

  /* 점 배열 → 한 계열 [{ts, v}] (값 없는 시각은 뺀다). room: stand | wall | hum */
  function series(points, room) {
    var out = [];
    (points || []).forEach(function (p) {
      var v = p[room];
      if (v === null || v === undefined) return;
      out.push({ ts: p.ts, v: Number(v) });
    });
    return out;
  }

  /* 선을 끊는 기준 — 수집은 10분 간격이지만 GitHub cron 이 밤에는 50여 분씩 밀리고
     때로는 몇 시간씩 비기도 한다. 그런 지연은 한 선으로 이어 주고, 창의 상당 부분이
     통째로 빈 경우에만 끊는다. (오늘·24시간 6시간, 7일·15일·30일 12시간) */
  function gapLimitFor(period) {
    return (period === "7d" || period === "15d" || period === "30d") ? 12 * HOUR : GAP_MS;
  }

  function segments(ser, gapMs) {
    var gap = gapMs || GAP_MS;
    var out = [];
    var cur = [];
    (ser || []).forEach(function (pt) {
      if (cur.length && pt.ts - cur[cur.length - 1].ts > gap) {
        out.push(cur);
        cur = [];
      }
      cur.push(pt);
    });
    if (cur.length) out.push(cur);
    return out;
  }

  /* 세로축 범위 — 0.5/1/2/5° 눈금에 맞춰 딱 떨어지게, 눈금은 4개 안팎 */
  function scaleFor(values, minSpan) {
    var vals = (values || []).filter(function (v) { return typeof v === "number" && isFinite(v); });
    if (!vals.length) return { min: 20, max: 26, step: 2, empty: true };
    var lo = Math.min.apply(null, vals);
    var hi = Math.max.apply(null, vals);
    var span = Math.max(hi - lo, minSpan || 2);
    var steps = [0.5, 1, 2, 5, 10, 20];
    var step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) {
      if (span / steps[i] <= 3) { step = steps[i]; break; }
    }
    var pad = Math.max(0.5, (hi - lo) * 0.1);
    var a = Math.floor((lo - pad) / step) * step;
    var b = Math.ceil((hi + pad) / step) * step;
    if (b - a < step * 2) b = a + step * 2;
    a = Math.round(a * 100) / 100;
    b = Math.round(b * 100) / 100;
    return { min: a, max: b, step: step, empty: false };
  }

  function ticks(min, max, step) {
    var s = step || 1;
    var out = [];
    var guard = 0;
    for (var v = min; v <= max + 1e-9 && guard++ < 40; v = Math.round((v + s) * 100) / 100) out.push(v);
    return out;
  }

  function stats(ser) {
    var vals = (ser || []).map(function (p) { return p.v; })
      .filter(function (v) { return typeof v === "number" && isFinite(v); });
    if (!vals.length) return null;
    var sum = 0;
    vals.forEach(function (v) { sum += v; });
    return {
      min: Math.min.apply(null, vals),
      max: Math.max.apply(null, vals),
      avg: sum / vals.length,
      count: vals.length
    };
  }

  /* 월별 측정 기록 — 저장된 날짜(YYYY-MM-DD)를 달로 묶는다.
     한 달은 10분 간격이어도 4,400건 남짓이라 건수 상한을 두지 않고 그 달 전체를 그린다. */
  function monthOf(day) { return String(day || "").slice(0, 7); }

  function monthLabel(key) {
    var m = /^(\d{4})-(\d{2})$/.exec(String(key || ""));
    if (!m) return String(key || "");
    return (+m[1]) + "년 " + (+m[2]) + "월";
  }

  var WD_KO = ["일", "월", "화", "수", "목", "금", "토"];

  /* 날짜(YYYY-MM-DD) → 요일 한 글자. dayStart 는 KST 자정이라 UTC 로 되돌려 읽는다. */
  function weekdayKo(day) {
    var s = dayStart(day);
    if (!isFinite(s)) return "";
    return WD_KO[new Date(s + KST_OFFSET).getUTCDay()];
  }

  function comma(n) {
    var s = String(Math.round(Number(n) || 0));
    var out = "";
    for (var i = 0; i < s.length; i++) {
      if (i > 0 && (s.length - i) % 3 === 0) out += ",";
      out += s.charAt(i);
    }
    return out;
  }

  /* 날짜 키 배열 + 날짜별 점 → 달별 요약 [{key, label, days, count, min, max, avg, last}] 최신 달이 앞.
     최저·최고·평균은 거실 온도 기준. */
  function monthIndex(days, loaded) {
    var map = {};
    var order = [];
    (days || []).forEach(function (day) {
      var key = monthOf(day);
      if (!/^\d{4}-\d{2}$/.test(key)) return;
      var m = map[key];
      if (!m) {
        m = map[key] = { key: key, label: monthLabel(key), days: 0, count: 0,
          n: 0, sum: 0, min: null, max: null, last: "" };
        order.push(key);
      }
      m.days++;
      if (day > m.last) m.last = day;
      (loaded && loaded[day] ? loaded[day] : []).forEach(function (p) {
        m.count++;
        var v = p.stand;
        if (typeof v === "number" && isFinite(v)) {
          m.n++;
          m.sum += v;
          if (m.min === null || v < m.min) m.min = v;
          if (m.max === null || v > m.max) m.max = v;
        }
      });
    });
    order.sort().reverse();
    return order.map(function (k) {
      var m = map[k];
      return {
        key: m.key, label: m.label, days: m.days, count: m.count, last: m.last,
        min: m.min, max: m.max, avg: m.n ? m.sum / m.n : null
      };
    });
  }

  /* 한 달에 속한 날짜만 골라 점 배열로 (오름차순) */
  function monthDays(days, key) {
    return (days || []).filter(function (d) { return monthOf(d) === key; });
  }

  /* 점 배열 → 표에 그릴 행(최신이 맨 위). 건수 상한 없음. */
  function tableRows(points) {
    var all = (points || []).slice().sort(function (a, b) { return b.ts - a.ts; });
    return { list: all, total: all.length, shown: all.length, truncated: false };
  }

  /* 점 배열 → 날짜별 묶음(최신 날짜가 앞, 각 묶음 안도 최신이 앞) */
  function groupByDay(points) {
    var out = [];
    var cur = null;
    tableRows(points).list.forEach(function (p) {
      var day = dayKey(p.ts);
      if (!cur || cur.day !== day) { cur = { day: day, list: [] }; out.push(cur); }
      cur.list.push(p);
    });
    return out;
  }

  /* 스크롤 영역 아래쪽에 아직 더 있을 때만 '더 있음' 안내를 켠다 */
  function moreBelow(scrollTop, clientHeight, scrollHeight) {
    var t = Number(scrollTop), c = Number(clientHeight), h = Number(scrollHeight);
    if (scrollTop === null || scrollTop === undefined) return false;
    if (!isFinite(t) || !isFinite(c) || !isFinite(h)) return false;
    return (h - c - t) > 2;
  }

  function fmt1(v) {
    if (v === null || v === undefined || !isFinite(v)) return "--";
    return (Math.round(v * 10) / 10).toFixed(1);
  }

  function nearestIndex(points, x, xFor) {
    if (!points || !points.length) return -1;
    var best = -1, bestD = Infinity;
    for (var i = 0; i < points.length; i++) {
      var d = Math.abs(xFor(points[i].ts) - x);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function relTime(ts, now) {
    if (!isFinite(ts)) return "";
    var d = now - ts;
    if (d < 0) d = 0;
    if (d < 60 * 1000) return "방금";
    if (d < HOUR) return Math.floor(d / 60000) + "분 전";
    if (d < DAY) return Math.floor(d / HOUR) + "시간 전";
    return Math.floor(d / DAY) + "일 전";
  }

  function liveState(latestTs, now) {
    if (!isFinite(latestTs) || latestTs <= 0) return "none";
    return (now - latestTs) <= STALE_MS ? "live" : "stale";
  }

  function dayLabel(anchor, now) {
    var today = dayKey(now);
    var p = kstParts(dayStart(anchor));
    var base = pad2(p.m) + "." + pad2(p.d);
    if (anchor === today) return base + " 오늘";
    if (anchor === shiftDay(today, -1)) return base + " 어제";
    return base;
  }

  function stepFor(period) {
    if (period === "7d") return 7;
    if (period === "15d") return 15;
    if (period === "30d") return 30;
    return 1;
  }

  /* 툴팁 — 온도(두 방) */
  function tipHTML(pt) {
    var p = kstParts(pt.ts);
    var t = p.y + "." + pad2(p.m) + "." + pad2(p.d) + " " + pad2(p.hh) + ":" + pad2(p.mm);
    var lines = ['<div class="t">' + t + "</div>"];
    lines.push('<div><b style="color:#0e86c9">거실</b> ' +
      (pt.stand === null || pt.stand === undefined ? "--" : fmt1(pt.stand) + "°") + "</div>");
    lines.push('<div><b style="color:#ef7d1a">정호 방</b> ' +
      (pt.wall === null || pt.wall === undefined ? "--" : fmt1(pt.wall) + "°") + "</div>");
    return lines.join("");
  }

  /* 툴팁 — 습도(거실) */
  function tipHumHTML(pt) {
    var p = kstParts(pt.ts);
    var t = p.y + "." + pad2(p.m) + "." + pad2(p.d) + " " + pad2(p.hh) + ":" + pad2(p.mm);
    var v = (pt.hum === null || pt.hum === undefined) ? "--" : Math.round(pt.hum) + "%";
    return '<div class="t">' + t + "</div>" +
      '<div><b style="color:#10a394">거실 습도</b> ' + v + "</div>";
  }

  /* 청정도 — ThinQ totalPollutionLevel 을 한국어로. 모르는 값·INVALID 는 빈 문자열. */
  var AIR_LABELS = {
    GOOD: "좋음", NORMAL: "보통", MODERATE: "보통",
    BAD: "나쁨", VERY_BAD: "매우 나쁨", VERYBAD: "매우 나쁨",
    "1": "좋음", "2": "보통", "3": "나쁨", "4": "매우 나쁨"
  };

  function airLabel(level) {
    if (level === null || level === undefined) return "";
    var raw = String(level).trim();
    if (!raw || raw.toUpperCase() === "INVALID") return "";
    return AIR_LABELS[raw.toUpperCase()] || raw;
  }

  /* 미세먼지 — 청정도 문구와 수치를 나눠 준다. "미세먼지 좋음" / "PM10 8 · PM2.5 8 · PM1 8" */
  function pmParts(pt) {
    if (!pt) return { level: "", values: "" };
    var vals = [];
    if (pt.pm10 !== null && pt.pm10 !== undefined) vals.push("PM10 " + Math.round(pt.pm10));
    if (pt.pm25 !== null && pt.pm25 !== undefined) vals.push("PM2.5 " + Math.round(pt.pm25));
    if (pt.pm1 !== null && pt.pm1 !== undefined) vals.push("PM1 " + Math.round(pt.pm1));
    return { level: airLabel(pt.lvl), values: vals.join(" · ") };
  }

  /* 미세먼지 한 줄 — "미세먼지 좋음 · PM10 8 · PM2.5 8 · PM1 8" (없는 값은 생략) */
  function pmText(pt) {
    var p = pmParts(pt);
    var out = [];
    if (p.level) out.push("미세먼지 " + p.level);
    if (p.values) out.push(p.values);
    return out.join(" · ");
  }

  /* 툴팁 — 거실 미세먼지 3종 + 청정도 */
  function tipPMHTML(pt) {
    var p = kstParts(pt.ts);
    var t = p.y + "." + pad2(p.m) + "." + pad2(p.d) + " " + pad2(p.hh) + ":" + pad2(p.mm);
    var lines = ['<div class="t">' + t + "</div>"];
    var lvl = airLabel(pt.lvl);
    if (lvl) lines.push('<div><b style="color:#12b886">청정도</b> ' + lvl + "</div>");
    [["PM10", pt.pm10, "#6f7bd6"], ["PM2.5", pt.pm25, "#d5578f"], ["PM1.0", pt.pm1, "#c98a13"]]
      .forEach(function (row) {
        if (row[1] === null || row[1] === undefined) return;
        lines.push('<div><b style="color:' + row[2] + '">' + row[0] + "</b> " +
          Math.round(row[1]) + "</div>");
      });
    if (lines.length === 1) lines.push('<div style="color:#8aa4b1">미세먼지 측정값 없음</div>');
    return lines.join("");
  }

  /* 그래프 툴팁은 한 손가락일 때만 — 두 손가락 이상(핀치 줌)은 브라우저에 그대로 맡긴다.
     터치 이벤트는 touches 개수로, 포인터 이벤트는 isPrimary 로 판단한다. */
  function tipGestureAllowed(ev) {
    if (!ev) return false;
    if (ev.touches) return ev.touches.length === 1;
    if (ev.isPrimary === false) return false;
    return true;
  }

  function linePath(pts, xFor, yFor) {
    if (!pts || !pts.length) return "";
    var d = "M" + xFor(pts[0].ts).toFixed(1) + " " + yFor(pts[0].v).toFixed(1);
    for (var i = 1; i < pts.length; i++) {
      d += "L" + xFor(pts[i].ts).toFixed(1) + " " + yFor(pts[i].v).toFixed(1);
    }
    return d;
  }

  function xTicks(win, period) {
    var out = [];
    if (period === "7d" || period === "15d" || period === "30d") {
      var totalDays = period === "30d" ? 30 : period === "15d" ? 15 : 7;
      var stepDays = period === "30d" ? 6 : period === "15d" ? 3 : 1;
      var day = dayKey(win.start);
      for (var i = 0; i < totalDays; i++) {
        if (i % stepDays === 0) {
          var d0 = dayStart(day);
          var p = kstParts(d0);
          out.push({ ts: d0, label: pad2(p.m) + "." + pad2(p.d) });
        }
        day = shiftDay(day, 1);
      }
      return out;
    }
    var stepH = 6;
    var first = kstParts(win.start);
    var startH = Math.ceil(first.hh / stepH) * stepH;
    var t = dayStart(dayKey(win.start)) + startH * HOUR;
    if (period === "24h") t = win.start;
    var guard = 0;
    while (t <= win.end && guard++ < 12) {
      var q = kstParts(t);
      out.push({ ts: t, label: pad2(q.hh) + ":" + pad2(q.mm) });
      t += stepH * HOUR;
    }
    return out;
  }

  /* ================================================================
     전력·가스비 — 순수 함수 (2026-12-20 추가)
     util = { elec: emis_power/latest, gas_monthly: kyle_gas/monthly_history,
              gas_readings: kyle_gas/readings }  (api/utility 응답 또는 Firebase 원본)
     · 일별 전력비 = 월 전력비(실제 고지서 우선, 없으면 복지할인 반영 계산)를 일 사용량 비례로 배분
     · 일별 가스비 = 자가검침·중간점검 차이(㎥)에 주기 청구액(확정 청구 우선, 진행 중이면
       같은 달 실적을 보간한 추정)을 배분
     ================================================================ */
  var COST_COLORS = { sum: "#0d2e52", elec: "#0e86c9", gas: "#ef7d1a",
    "2026": "#0d9488", "2025": "#f59e0b", "2024": "#6366f1" };
  var GAS_READ_DAY = 11;

  function dnum(ds) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ds || ""));
    if (!m) return NaN;
    return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
  }
  function dsFromN(n) {
    var d = new Date(n * 86400000);
    return d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
  }
  function addDays(ds, k) { return dsFromN(dnum(ds) + k); }
  function prevYm(ym) {
    var y = +String(ym || "").slice(0, 4), m = +String(ym || "").slice(5, 7) - 1;
    if (m < 1) { m = 12; y -= 1; }
    return y + "-" + pad2(m);
  }
  function hourMs(ts) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(ts || ""));
    if (!m) return NaN;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - KST_OFFSET;
  }
  function fmtCheon(v) {
    if (v === null || v === undefined || !isFinite(v)) return "-";
    return (Number(v) / 1000).toFixed(1);
  }
  function gasKindLabel(k) {
    return k === 2 ? "자가검침" : k === 1 ? "중간점검" : "추정";
  }

  /* ---------- 전력 (EMIS · board/emis_power) ---------- */
  /* 월별 전력비 { "YYYY-MM": {kwh, won, actual, forecast} }
     monthly_trend 의 복지할인 반영 금액(실제 고지서 우선)을 쓰고,
     이번 달은 진행 중 부분값 대신 forecast_month 의 월 예상값으로 덮는다. */
  function elecMonthly(elec) {
    var out = {};
    var mt = (elec && elec.monthly_trend) || {};
    var years = mt.years || [];
    (years || []).forEach(function (y) {
      var items = (mt.data && mt.data[y] && mt.data[y].items) || [];
      items.forEach(function (it) {
        if (!it || it.kwh == null || it.welfare_bill == null) return;
        out[y + "-" + pad2(it.m)] = { kwh: Number(it.kwh), won: Number(it.welfare_bill),
          actual: !!it.welfare_is_actual, forecast: false };
      });
    });
    var fm = (elec && elec.forecast_month) || {};
    var cur = (elec && elec.month) ? out[elec.month] : null;
    /* 이번 달은 확정 고지서(actual)가 있으면 그대로 두고, 없을 때만 당월 예상으로 채운다. */
    if (elec && elec.month && fm.est_total_welfare_bill != null && fm.est_total_kwh != null && !(cur && cur.actual)) {
      out[elec.month] = { kwh: Number(fm.est_total_kwh), won: Number(fm.est_total_welfare_bill),
        actual: false, forecast: true };
    }
    return out;
  }

  /* 이번 달 예정 일별 사용량 합계(예상 포함) — 배분 분모로 쓴다. */
  function elecForecastDayTotal(elec) {
    var days = ((elec && elec.forecast_month) || {}).days || [];
    var tot = 0;
    days.forEach(function (x) {
      if (x && x.kwh != null && isFinite(Number(x.kwh))) tot += Number(x.kwh);
    });
    return tot;
  }

  /* 월 키 → 원/kWh 단가 (월 전력비 ÷ 월 사용량). 이번 달은 예정 일별 사용량 합계 기준. */
  function elecRates(elec) {
    var mm = elecMonthly(elec);
    var rates = {};
    Object.keys(mm).forEach(function (ym) {
      if (mm[ym].kwh > 0) rates[ym] = mm[ym].won / mm[ym].kwh;
    });
    var tot = elecForecastDayTotal(elec);
    if (elec && elec.month && tot > 0 && mm[elec.month]) rates[elec.month] = mm[elec.month].won / tot;
    return rates;
  }

  /* 날짜별 전력비 { "YYYY-MM-DD": {kwh, won, rate, month, forecast, actual} }
     - 지난 달: daily_compare.prev 의 일 사용량을 그 달 월 전력비에 비례 배분(누진 점프 없음)
     - 이번 달: forecast_month.days 중 실측 일자(!is_forecast)만 월 예상 전력비에 비례 배분
     - 자료가 없는 날은 아예 넣지 않는다(0으로 지어내지 않음). */
  function elecDaily(elec) {
    var out = {};
    if (!elec) return out;
    var mm = elecMonthly(elec);
    var dc = elec.daily_compare || {};
    var pm = elec.month ? prevYm(elec.month) : "";
    function addMonth(ym, rows) {
      var info = mm[ym];
      if (!info || !(info.won > 0)) return;
      var list = [], tot = 0;
      (rows || []).forEach(function (r) {
        if (!r || r.use == null) return;
        var u = Number(r.use);
        if (!isFinite(u) || u < 0) return;
        list.push([Number(r.d), u]);
        tot += u;
      });
      if (!(tot > 0)) return;
      list.forEach(function (r) {
        if (!(r[0] >= 1 && r[0] <= 31)) return;
        out[ym + "-" + pad2(r[0])] = { kwh: r[1], won: info.won * r[1] / tot, rate: info.won / tot,
          month: ym, forecast: !!info.forecast, actual: !!info.actual };
      });
    }
    addMonth(pm, dc.prev);
    var fm = elec.forecast_month || {};
    var info = mm[elec.month];
    var tot = elecForecastDayTotal(elec);
    if (info && info.won > 0 && tot > 0) {
      (fm.days || []).forEach(function (x) {
        if (!x || x.is_forecast || x.kwh == null) return;
        var u = Number(x.kwh);
        if (!isFinite(u)) return;
        out[elec.month + "-" + pad2(x.d)] = { kwh: u, won: info.won * u / tot, rate: info.won / tot,
          month: elec.month, forecast: true, actual: false };
      });
    }
    return out;
  }

  /* ---------- 가스 (kyle_gas · board/kyle_gas) ---------- */
  function gasIsBill(note) { return /자가검침/.test(String(note || "")); }

  function gasModel(gasMonthly, gasReadings) {
    var entries = [];
    Object.keys(gasReadings || {}).forEach(function (k) {
      var v = gasReadings[k] || {};
      var r = Number(v.reading);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !isFinite(r)) return;
      entries.push({ date: k, n: dnum(k), reading: r, note: String(v.note || ""), self: gasIsBill(v.note) });
    });
    entries.sort(function (a, b) { return a.n - b.n || a.date.localeCompare(b.date); });
    var months = (gasMonthly && gasMonthly.months) || gasMonthly || {};
    var monthly = {};
    Object.keys(months).forEach(function (ym) {
      var row = months[ym] || {};
      var u = Number(row.usage), b = Number(row.bill);
      if (isFinite(u) && isFinite(b)) monthly[ym] = { usage: u, bill: b };
    });
    return { entries: entries, monthly: monthly };
  }

  /* 같은 달 실적을 보간해 사용량 u 의 청구액을 추정 — kyle-gas 앱과 같은 식. */
  function gasAllPoints(monthly, excludeYm) {
    var out = [];
    Object.keys(monthly || {}).forEach(function (ym) {
      if (ym === excludeYm) return;
      var r = monthly[ym];
      if (!r) return;
      var u = Number(r.usage), b = Number(r.bill);
      if (!isFinite(u) || !isFinite(b) || u <= 0) return;
      out.push({ y: +ym.slice(0, 4), ym: ym, u: u, b: b });
    });
    out.sort(function (a, b) { return a.u - b.u; });
    return out;
  }
  function gasHistPoints(monthly, month, excludeYm) {
    return gasAllPoints(monthly, excludeYm).filter(function (p) { return +p.ym.slice(5, 7) === month; });
  }
  function gasBracket(pts, u) {
    if (!pts.length) return null;
    if (pts.length === 1) return [pts[0], pts[0]];
    if (u >= pts[pts.length - 1].u) return [pts[pts.length - 2], pts[pts.length - 1]];
    if (u <= pts[0].u) return [pts[0], pts[1]];
    for (var i = 0; i < pts.length - 1; i++) {
      if (u >= pts[i].u && u <= pts[i + 1].u) return [pts[i], pts[i + 1]];
    }
    return [pts[0], pts[1]];
  }
  function gasInterpBill(pts, u) {
    var br = gasBracket(pts, u);
    if (!br) return null;
    var lo = br[0], hi = br[1];
    if (hi.u === lo.u) return Math.round(lo.b);
    var slope = (hi.b - lo.b) / (hi.u - lo.u);
    if (!isFinite(slope) || slope <= 0) slope = lo.b / lo.u;
    slope = Math.max(300, Math.min(1600, slope));
    return Math.max(0, Math.round(lo.b + (u - lo.u) * slope));
  }
  function gasBillForUsage(monthly, u, month, excludeYm) {
    if (u == null || !isFinite(u)) return null;
    var pts = gasHistPoints(monthly, month, excludeYm);
    if (!pts.length) return null;
    if (pts.length === 1) return Math.round(u * (pts[0].b / pts[0].u));
    if (u >= pts[0].u && u <= pts[pts.length - 1].u) return gasInterpBill(pts, u);
    var g = gasInterpBill(gasAllPoints(monthly, excludeYm), u);
    return g != null ? g : gasInterpBill(pts, u);
  }
  function gasAssumedEnd(ds) {
    var y = +ds.slice(0, 4), m = +ds.slice(5, 7) + 1;
    if (m > 12) { m = 1; y += 1; }
    return y + "-" + pad2(m) + "-" + pad2(GAS_READ_DAY);
  }

  /* 검침 기록 → 날짜별 가스 사용량(㎥)과 청구액 배분(원)
     반환: { days: { "YYYY-MM-DD": {u, w, kind} }, cycles: [...] }
       kind: 2=자가검침, 1=중간점검, 0=추정(검침 없는 날 보간)
     청구 주기: 직전 자가검침일 다음 날 ~ 자가검침일(월 마감). 마지막 자가검침 뒤는
     다음 달 11일까지의 진행 중 주기로 보고, 남은 날은 마지막 구간 기울기로 추정한다. */
  function gasDaily(model, todayDay) {
    var out = {};
    var cycles = [];
    var entries = (model && model.entries) || [];
    var monthly = (model && model.monthly) || {};
    if (!entries.length) return { days: out, cycles: cycles };
    var todayN = dnum(todayDay);
    if (!isFinite(todayN)) return { days: out, cycles: cycles };
    var selfs = entries.filter(function (e) { return e.self; });
    if (!selfs.length) return { days: out, cycles: cycles };
    var byDate = {};
    entries.forEach(function (e) { if (e.n <= todayN) byDate[e.date] = e; });

    function cumAt(ks, x) {
      if (!ks.length) return null;
      if (x <= ks[0].rel) {
        if (ks.length < 2) return ks[0].rel === x ? ks[0].reading : null;
        var s0 = Math.max(0, (ks[1].reading - ks[0].reading) / (ks[1].rel - ks[0].rel));
        return ks[0].reading + (x - ks[0].rel) * s0;
      }
      for (var i = 0; i < ks.length - 1; i++) {
        if (x <= ks[i + 1].rel) {
          var s1 = Math.max(0, (ks[i + 1].reading - ks[i].reading) / (ks[i + 1].rel - ks[i].rel));
          return ks[i].reading + (x - ks[i].rel) * s1;
        }
      }
      if (ks.length < 2) return x === ks[0].rel ? ks[0].reading : null;
      var a = ks[ks.length - 2], b = ks[ks.length - 1];
      var s2 = Math.max(0, (b.reading - a.reading) / (b.rel - a.rel));
      return b.reading + (x - b.rel) * s2;
    }

    function addCycle(S, endDate, endN) {
      var ym = endDate.slice(0, 7);
      var len = endN - S.n;
      if (len <= 0 || todayN <= S.n) return;
      var ks = [{ rel: 0, reading: S.reading }];
      entries.forEach(function (e) {
        if (e.n > S.n && e.n <= Math.min(endN, todayN)) ks.push({ rel: e.n - S.n, reading: e.reading });
      });
      ks.sort(function (a, b) { return a.rel - b.rel; });
      var lim = Math.min(todayN, endN) - S.n;
      var daily = [], totUsed = 0;
      for (var rel = 1; rel <= lim; rel++) {
        var u = Math.max(0, (cumAt(ks, rel) || 0) - (cumAt(ks, rel - 1) || 0));
        daily.push({ date: dsFromN(S.n + rel), u: u });
        totUsed += u;
      }
      if (!daily.length) return;
      var totalU, bill, confirmed = false;
      if (monthly[ym] && todayN >= endN) {
        totalU = monthly[ym].usage; bill = monthly[ym].bill; confirmed = true;
      } else {
        totalU = Math.max(totUsed, (cumAt(ks, len) || 0) - (cumAt(ks, 0) || 0));
        var est = gasBillForUsage(monthly, totalU, +endDate.slice(5, 7), null);
        if (est == null) est = gasInterpBill(gasAllPoints(monthly, null), totalU);
        bill = est != null ? est : 0;
      }
      if (!(totalU > 0)) return;
      daily.forEach(function (x) {
        var rec = { u: Math.round(x.u * 1000) / 1000, w: bill * x.u / totalU };
        var e = byDate[x.date];
        rec.kind = e ? (e.self ? 2 : 1) : 0;
        out[x.date] = rec;
      });
      cycles.push({ ym: ym, start: dsFromN(S.n + 1), end: endDate,
        usage: Math.round(totalU * 1000) / 1000, bill: Math.round(bill), confirmed: confirmed });
    }

    for (var i = 1; i < selfs.length; i++) {
      if (selfs[i].n > todayN) break;
      addCycle(selfs[i - 1], selfs[i].date, selfs[i].n);
    }
    var last = selfs[selfs.length - 1];
    if (todayN > last.n) {
      var endDate = gasAssumedEnd(last.date);
      addCycle(last, endDate, dnum(endDate));
    }
    return { days: out, cycles: cycles };
  }

  /* ---------- 시간별 (전력 스냅샷) ---------- */
  /* snaps [{ts, cum_kwh}] → { hourStart(ms): kWh }
     직전 스냅샷과의 차이를 경과 시간으로 나눠 1시간씩 균등 배분한다.
     (수집이 몇 시간씩 비어도 한 시간 값이 뾰족하지 않게 — '우리집 전기'와 같은 시간당 평균) */
  function snapBuckets(snaps, winStart, winEnd) {
    var pts = [];
    (snaps || []).forEach(function (s) {
      var ts = typeof s.ts === "number" ? s.ts : hourMs(s && s.ts);
      var c = Number(s && (s.cum_kwh != null ? s.cum_kwh : s.c));
      if (isFinite(ts) && isFinite(c)) pts.push({ ts: ts, cum: c });
    });
    pts.sort(function (a, b) { return a.ts - b.ts; });
    var out = {};
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i];
      var dt = b.ts - a.ts;
      if (dt <= 0) continue;
      var dk = b.cum - a.cum;
      if (dk < 0) continue;
      var rate = dk / (dt / HOUR);
      var s = Math.max(a.ts, winStart), e = Math.min(b.ts, winEnd);
      if (s >= e) continue;
      for (var t = Math.floor(s / HOUR) * HOUR; t < e; t += HOUR) {
        var ov = Math.min(e, t + HOUR) - Math.max(s, t);
        if (ov > 0) out[t] = (out[t] || 0) + rate * (ov / HOUR);
      }
    }
    return out;
  }

  /* 창 안의 시간 버킷 → [{ts(버킷 중앙), hourStart, e, g, s, kwh}]
     가스는 일 단위 검침만 있어 그 날짜의 일 가스비를 24시간 균등 배분한 참고선. */
  function hourlyCostPoints(elec, gasDays, rates, winStart, winEnd) {
    var bk = snapBuckets((elec && elec.hourly_snaps) || [], winStart, winEnd);
    var out = [];
    for (var t = Math.floor(winStart / HOUR) * HOUR; t < winEnd; t += HOUR) {
      var has = Object.prototype.hasOwnProperty.call(bk, t);
      var kwh = has ? bk[t] : null;
      var eWon = null;
      if (kwh != null) {
        var q = kstParts(t);
        var ym = q.y + "-" + pad2(q.m);
        if (rates && rates[ym] != null) eWon = kwh * rates[ym];
      }
      var qm = kstParts(t + HOUR / 2);
      var dk = qm.y + "-" + pad2(qm.m) + "-" + pad2(qm.d);
      var gd = gasDays ? gasDays[dk] : null;
      var gWon = (gd && gd.w != null) ? gd.w / 24 : null;
      var sWon = (eWon != null && gWon != null) ? (eWon + gWon) : (eWon != null ? eWon : gWon);
      out.push({ ts: t + HOUR / 2, hourStart: t, e: eWon, g: gWon, s: sWon, kwh: kwh });
    }
    return out;
  }

  function costDayWindow(period, anchor) {
    if (period === "7d") return { from: shiftDay(anchor, -6), to: anchor };
    if (period === "15d") return { from: shiftDay(anchor, -14), to: anchor };
    if (period === "30d") return { from: shiftDay(anchor, -29), to: anchor };
    return { from: anchor, to: anchor };
  }

  function costHourTicks(wStart, wEnd, period) {
    var out = [];
    var step = (period === "today") ? 2 * HOUR : 4 * HOUR;
    for (var t = wStart; t < wEnd - 1; t += step) {
      var k = kstParts(t);
      var lbl = (k.hh === 0 && period === "24h") ? (pad2(k.m) + "." + pad2(k.d)) : (pad2(k.hh) + ":00");
      out.push({ ts: t, label: lbl });
    }
    return out;
  }

  function costDayTicks(from, to, period) {
    var days = daysBetween(from, to);
    var step = period === "30d" ? 6 : period === "15d" ? 3 : 1;
    var out = [];
    for (var i = 0; i < days.length; i++) {
      if (i % step !== 0 && i !== days.length - 1) continue;
      var q = kstParts(dayStart(days[i]));
      out.push({ ts: dayStart(days[i]) + DAY / 2, label: pad2(q.m) + "." + pad2(q.d) });
    }
    return out;
  }

  function buildDayRows(daysDesc, today, ed, gd) {
    return (daysDesc || []).map(function (day) {
      var e = (ed && ed[day]) ? ed[day].won : null;
      var g = (gd && gd[day]) ? gd[day].w : null;
      var s = (e == null && g == null) ? null : ((e == null ? 0 : e) + (g == null ? 0 : g));
      return { day: day, e: e, g: g, s: s,
        gKind: (gd && gd[day]) ? gd[day].kind : null,
        eStatus: (ed && ed[day]) ? (ed[day].actual ? "actual" : ed[day].forecast ? "forecast" : "est") : null };
    });
  }

  /* 일일 화면용 — 기간별 그래프 점·눈금·리스트 행 */
  function costDailyView(util, period, now) {
    var elec = (util && util.elec) || {};
    var today = elec.today || dayKey(now);
    var ed = elecDaily(elec);
    var gm = gasModel(util && util.gas_monthly, util && util.gas_readings);
    var gd = gasDaily(gm, today).days;
    var rates = elecRates(elec);
    var view = { period: period, today: today, hourMode: false, win: null,
      points: [], ticks: [], rows: [] };

    if (period === "today" || period === "24h") {
      view.hourMode = true;
      var snaps = elec.hourly_snaps || [];
      var lastTs = NaN;
      snaps.forEach(function (s) {
        var t = typeof s.ts === "number" ? s.ts : hourMs(s && s.ts);
        if (isFinite(t) && !(t <= lastTs)) lastTs = t;
      });
      var day0 = dayStart(today);
      if (!isFinite(lastTs)) {
        view.rows = buildDayRows([today], today, ed, gd);
        return view;
      }
      var wEnd = (period === "today") ? Math.min(lastTs, day0 + DAY) : lastTs;
      var wStart = (period === "today") ? day0 : (lastTs - 24 * HOUR);
      if (!(wEnd > wStart)) {
        view.rows = buildDayRows([today], today, ed, gd);
        return view;
      }
      view.win = { start: wStart, end: wEnd };
      view.points = hourlyCostPoints(elec, gd, rates, wStart, wEnd);
      view.ticks = costHourTicks(wStart, wEnd, period);
      var fromDay = dayKey(wStart), toDay = dayKey(wEnd - 1);
      view.rows = buildDayRows(daysBetween(fromDay, toDay).reverse(), today, ed, gd);
      return view;
    }

    var wd = costDayWindow(period, today);
    var days = daysBetween(wd.from, wd.to);
    view.win = { start: dayStart(wd.from), end: dayStart(wd.to) + DAY };
    view.points = days.map(function (day) {
      var e = ed[day] ? ed[day].won : null;
      var g = gd[day] ? gd[day].w : null;
      var s = (e == null && g == null) ? null : ((e == null ? 0 : e) + (g == null ? 0 : g));
      var kd = gd[day] ? gd[day].kind : null;
      return { ts: dayStart(day) + DAY / 2, day: day, e: e, g: g, s: s,
        kindLabel: gd[day] ? gasKindLabel(kd) : null, wd: weekdayKo(day) };
    });
    view.ticks = costDayTicks(wd.from, wd.to, period);
    view.rows = buildDayRows(days.slice().reverse(), today, ed, gd);
    return view;
  }

  /* 년월 화면용 — [{y:"2026", label:"26년", months:[{m, elec, gas, sum, elecFc, gasFc, sumFc}]}]
     최신 연도가 앞. 값은 원 단위.
     · 전력: 확정 고지서(welfare_is_actual) 우선, 없으면 복지할인 계산값. 당월은 확정 전이면
       forecast_month 의 당월 예상값(forecast:true).
     · 가스: monthly_history 확정 청구액 우선. 확정 전인 진행 중 청구월이면 현재 주기 예상 요금.
     · *Fc = true 이면 아직 확정 전인 예상치(그래프 점선·리스트 '예상' 표시). 확정 실적이 들어오면 자동으로 바뀐다. */
  function costYears(util) {
    var elec = (util && util.elec) || {};
    var em = elecMonthly(elec);
    var gmodel = gasModel(util && util.gas_monthly, util && util.gas_readings);
    var gm = gmodel.monthly;
    var today = elec.today || dayKey(Date.now());
    var openGas = {};
    (gasDaily(gmodel, today).cycles || []).forEach(function (c) {
      if (!c.confirmed) openGas[c.ym] = c;
    });
    var years = (elec.monthly_trend && elec.monthly_trend.years) || ["2024", "2025", "2026"];
    var out = [];
    years.slice().sort().reverse().forEach(function (y) {
      var row = [];
      for (var m = 1; m <= 12; m++) {
        var ym = y + "-" + pad2(m);
        var ec = em[ym] || null;
        var g = gm[ym] ? gm[ym].bill : null;
        var gasFc = false;
        if (g == null && openGas[ym]) { g = openGas[ym].bill; gasFc = true; }
        var e = ec ? ec.won : null;
        var elecFc = !!(ec && ec.forecast);
        var sum = (e == null && g == null) ? null : ((e == null ? 0 : e) + (g == null ? 0 : g));
        row.push({ m: m, elec: e, gas: g, sum: sum,
          elecFc: elecFc, gasFc: gasFc, sumFc: !!(elecFc || gasFc) });
      }
      out.push({ y: y, label: y.slice(2) + "년", months: row });
    });
    return out;
  }

  /* 금액 세로축 눈금 — 0 에서 시작, 값의 4배 안팎이 되는 깔끔한 간격 */
  function moneyScale(vals) {
    var vs = (vals || []).filter(function (v) { return typeof v === "number" && isFinite(v); });
    if (!vs.length) return { min: 0, max: 1000, step: 500, empty: true };
    var hi = Math.max.apply(null, vs);
    if (!(hi > 0)) hi = 1;
    var steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000];
    var step = steps[steps.length - 1];
    for (var i = 0; i < steps.length; i++) {
      if (hi / steps[i] <= 4) { step = steps[i]; break; }
    }
    var max = Math.ceil(hi / step) * step;
    if (max < step * 2) max = step * 2;
    return { min: 0, max: max, step: step, empty: false };
  }

  function tipCostDaily(p) {
    var html = "";
    if (p.hourStart != null) {
      var a = kstParts(p.hourStart), b = kstParts(p.hourStart + HOUR);
      html += '<div class="t">' + pad2(a.m) + "." + pad2(a.d) + " " +
        pad2(a.hh) + ":00~" + pad2(b.hh) + ":00</div>";
    } else {
      var q = kstParts(p.ts);
      html += '<div class="t">' + pad2(q.m) + "." + pad2(q.d) + " (" + (p.wd || "") + ")" +
        (p.kindLabel ? " · " + p.kindLabel : "") + "</div>";
    }
    html += '<div><b style="color:#0e86c9">전력비</b> ' +
      (p.e == null ? "--" : comma(Math.round(p.e)) + "원") + "</div>";
    html += '<div><b style="color:#ef7d1a">가스비</b> ' +
      (p.g == null ? "--" : comma(Math.round(p.g)) + "원") + "</div>";
    html += '<div><b>합계</b> ' +
      (p.s == null ? "--" : comma(Math.round(p.s)) + "원") + "</div>";
    return html;
  }

  function tipCostYear(p) {
    var lab = p.basis === "elec" ? "전력" : p.basis === "gas" ? "가스" : "합계";
    var html = '<div class="t">' + p.m + "월 · " + lab + " (천원)</div>";
    [["26년", "y2026", "#0d9488"], ["25년", "y2025", "#f59e0b"], ["24년", "y2024", "#6366f1"]]
      .forEach(function (r) {
        var v = p[r[1]];
        var isFc = !!p[r[1] + "f"];
        html += '<div><b style="color:' + r[2] + '">' + r[0] + "</b> " +
          (v == null ? "--" : fmt1(v) + "천원" + (isFc ? ' <span class="estx">예상</span>' : "")) + "</div>";
      });
    return html;
  }

  function actualRangeLabel(elec) {
    var mm = elecMonthly(elec);
    var list = Object.keys(mm).filter(function (k) { return mm[k].actual; }).sort();
    if (!list.length) return "";
    var f = list[0], l = list[list.length - 1];
    return (+f.slice(2, 4)) + "." + (+f.slice(5, 7)) + "~" +
      (+l.slice(2, 4)) + "." + (+l.slice(5, 7)) + " · " + list.length + "개월";
  }
  function gasRangeLabel(util) {
    var gm = gasModel(util && util.gas_monthly, util && util.gas_readings).monthly;
    var list = Object.keys(gm).sort();
    if (!list.length) return "";
    var f = list[0], l = list[list.length - 1];
    return (+f.slice(2, 4)) + "." + (+f.slice(5, 7)) + "~" +
      (+l.slice(2, 4)) + "." + (+l.slice(5, 7));
  }

  var API = {
    FB: FB, KST_OFFSET: KST_OFFSET, DAY: DAY, HOUR: HOUR, GAP_MS: GAP_MS, STALE_MS: STALE_MS,
    kstParts: kstParts, dayKey: dayKey, dayStart: dayStart, shiftDay: shiftDay,
    daysBetween: daysBetween, keyToTs: keyToTs, parseDay: parseDay, mergeDays: mergeDays,
    periodWindow: periodWindow, inWindow: inWindow, series: series, segments: segments,
    gapLimitFor: gapLimitFor,
    scaleFor: scaleFor, ticks: ticks, stats: stats, fmt1: fmt1, nearestIndex: nearestIndex,
    monthOf: monthOf, monthLabel: monthLabel, monthIndex: monthIndex, monthDays: monthDays,
    weekdayKo: weekdayKo, comma: comma, tableRows: tableRows, groupByDay: groupByDay,
    moreBelow: moreBelow,
    relTime: relTime, liveState: liveState, dayLabel: dayLabel, stepFor: stepFor,
    tipHTML: tipHTML, tipHumHTML: tipHumHTML, tipPMHTML: tipPMHTML, airLabel: airLabel,
    pmText: pmText, pmParts: pmParts, linePath: linePath, xTicks: xTicks,
    tipGestureAllowed: tipGestureAllowed,
    COST_COLORS: COST_COLORS, dnum: dnum, dsFromN: dsFromN, addDays: addDays,
    hourMs: hourMs, fmtCheon: fmtCheon, gasKindLabel: gasKindLabel,
    elecMonthly: elecMonthly, elecRates: elecRates, elecDaily: elecDaily,
    gasModel: gasModel, gasAllPoints: gasAllPoints, gasBillForUsage: gasBillForUsage,
    gasAssumedEnd: gasAssumedEnd, gasDaily: gasDaily, snapBuckets: snapBuckets,
    hourlyCostPoints: hourlyCostPoints, costDayWindow: costDayWindow,
    costDailyView: costDailyView, costYears: costYears, moneyScale: moneyScale,
    tipCostDaily: tipCostDaily, tipCostYear: tipCostYear,
    actualRangeLabel: actualRangeLabel, gasRangeLabel: gasRangeLabel
  };
  try { W.__homeTempTest = API; } catch (e) {}

  /* ----------------------------------------------------------------
     화면 (브라우저에서만)
     ---------------------------------------------------------------- */
  var doc = W.document;
  if (!doc || !doc.getElementById || !doc.createElement) return;

  var $ = function (id) { return doc.getElementById(id); };
  var NS = "http://www.w3.org/2000/svg";

  var COLORS = { stand: "#0e86c9", wall: "#ef7d1a", hum: "#10a394",
    pm10: "#6f7bd6", pm25: "#d5578f", pm1: "#c98a13" };

  var state = {
    period: "today",
    anchor: dayKey(Date.now()),
    points: [],
    win: null,
    latest: null,
    firstDay: "",
    daysLoaded: {},
    dayFetching: {},
    allDays: [],
    months: [],
    monthOpen: null,
    loading: false,
    loadingMonths: false,
    monthLoading: null,
    view: "home",
    charts: {},
    costTab: "daily",
    costPeriod: "today",
    costBasis: "sum",
    util: null,
    utilAt: 0,
    utilLoading: false,
    utilPromise: null
  };

  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }

  function fmtTempHTML(v) {
    if (v === null || v === undefined || !isFinite(v)) return '--<small>°</small>';
    return fmt1(v) + '<small>°</small>';
  }

  /* ---------------- Firebase 읽기 ---------------- */
  function getJSON(path) {
    return W.fetch(FB + "/" + path + ".json", { cache: "no-store" })
      .then(function (r) {
        if (!r || !r.ok) throw new Error("HTTP " + (r ? r.status : "?"));
        return r.json();
      });
  }

  function neededDays() {
    var win = periodWindow(state.period, state.anchor, Date.now());
    var lastDay = dayKey(Math.max(win.start, win.end - 1));
    return daysBetween(dayKey(win.start), lastDay);
  }

  /* 기간 창에 드는 날짜를 받아 그래프를 그린다.
     force 일 때도 오늘 날짜만 다시 받고, 이미 받아 둔 과거 날짜는 state.daysLoaded 캐시를 그대로 쓴다.
     기간을 바꾸거나 날짜를 넘길 때 받아 둔 날을 다시 받지 않아 화면이 바로 뜬다. */
  function load(force) {
    if (state.loading) return Promise.resolve();
    state.loading = true;
    var days = neededDays();
    var today = dayKey(Date.now());
    var forceSet = force ? [today] : [];
    var need = days.filter(function (d) { return forceSet.indexOf(d) >= 0 || !state.daysLoaded[d]; });
    var daysJob = need.length ? ensureDays(need, forceSet) : Promise.resolve();
    var latestJob = getJSON("latest").catch(function () { return null; });
    return Promise.all([daysJob, latestJob])
      .then(function (res) {
        var arrs = days.map(function (d) { return state.daysLoaded[d] || []; });
        state.points = mergeDays(arrs);
        state.loading = false;
        state.latest = res[1] || state.latest || null;
        renderAll();
      })
      .catch(function () {
        state.loading = false;
        renderAll(true);
      });
  }

  function pollLatest() {
    return getJSON("latest").then(function (latest) {
      if (!latest) return;
      var changed = !state.latest || Number(latest.ts) !== Number(state.latest.ts);
      state.latest = latest;
      if (changed) load(true).then(function () {
        if (state.view === "detail") return loadMonths();
      }); else renderNow();
    }).catch(function () {});
  }

  /* 가장 오래된 기록의 날짜 — ‹ 버튼을 언제까지 열어 둘지 정한다.
     저장된 날짜 목록은 월별 리스트의 바탕이기도 하다. */
  function fetchDayKeys() {
    return W.fetch(FB + "/logs.json?shallow=true", { cache: "no-store" })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (obj) {
        if (!obj || typeof obj !== "object") return state.allDays;
        var keys = Object.keys(obj).filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); }).sort();
        if (keys.length) { state.allDays = keys; state.firstDay = keys[0]; renderChrome(); }
        return state.allDays;
      })
      .catch(function () { return state.allDays; });
  }

  /* 아직 안 받은 날짜만 받는다 — 한 번 받은 날은 기억한다. 기간이 길면(30일) 한 번에
     여섯 날짜까지 동시에 받아 기다리는 시간을 줄인다(브라우저가 한 곳에 여는 연결 수가 6개).
     forceDays 에 든 날짜(보통 오늘)는 받아 둔 값이 있어도 다시 받는다. */
  function ensureDays(list, forceDays) {
    var forceMap = {};
    (forceDays || []).forEach(function (d) { forceMap[d] = true; });
    var need = [];
    var seen = {};
    (list || []).forEach(function (d) {
      if (!d || seen[d]) return;
      seen[d] = true;
      if ((forceMap[d] || !state.daysLoaded[d]) && !state.dayFetching[d]) need.push(d);
    });
    if (!need.length) return Promise.resolve();
    var i = 0;
    function next() {
      if (i >= need.length) return Promise.resolve();
      var day = need[i++];
      if (state.dayFetching[day]) return next();
      state.dayFetching[day] = true;
      var had = state.daysLoaded[day];
      return getJSON("logs/" + day).then(function (obj) {
        state.daysLoaded[day] = parseDay(day, obj);
      }).catch(function () {
        /* 다시 받기가 실패하면 받아 둔 값은 그대로 두고, 없던 날은 다음에 다시 시도한다 */
        if (had) state.daysLoaded[day] = had; else delete state.daysLoaded[day];
      }).then(function () {
        state.dayFetching[day] = false;
        return next();
      });
    }
    var workers = [];
    for (var k = 0; k < Math.min(6, need.length); k++) workers.push(next());
    return Promise.all(workers);
  }

  /* 저장된 날짜 전부 → 월별 요약 → 리스트 그리기. 이미 받은 날은 다시 받지 않는다. */
  function loadMonths() {
    if (state.monthLoading) return state.monthLoading;
    state.loadingMonths = true;
    state.monthLoading = fetchDayKeys()
      .then(function (keys) { return ensureDays(keys); })
      .then(function () {
        if (!state.allDays.length) state.allDays = Object.keys(state.daysLoaded).sort();
        state.loadingMonths = false;
        state.monthLoading = null;
        state.months = monthIndex(state.allDays, state.daysLoaded);
        renderMonths();
        if (state.monthOpen) renderMonthTable();
      })
      .catch(function () {
        state.loadingMonths = false;
        state.monthLoading = null;
        state.months = monthIndex(state.allDays, state.daysLoaded);
        renderMonths();
      });
    return state.monthLoading;
  }

  /* ---------------- 현재 카드 ---------------- */
  function latestPoint() {
    var fromLatest = null;
    var l = state.latest;
    if (l && isFinite(Number(l.ts))) {
      fromLatest = {
        ts: Number(l.ts), kst: l.kst || "",
        stand: numOrNull(l.stand && l.stand.temp),
        hum: numOrNull(l.stand && l.stand.humidity),
        wall: numOrNull(l.wall && l.wall.temp),
        pm10: numOrNull(l.stand && l.stand.pm10),
        pm25: numOrNull(l.stand && l.stand.pm25),
        pm1: numOrNull(l.stand && l.stand.pm1),
        lvl: (l.stand && typeof l.stand.air_level === "string") ? l.stand.air_level : null
      };
    }
    var pts = state.points;
    var fromPoints = pts.length ? pts[pts.length - 1] : null;
    if (fromLatest && fromPoints) return fromPoints.ts > fromLatest.ts ? fromPoints : fromLatest;
    return fromLatest || fromPoints;
  }

  function renderNow() {
    var now = Date.now();
    var p = latestPoint();
    var standEl = $("standTemp"), wallEl = $("wallTemp");

    if (p) {
      standEl.innerHTML = fmtTempHTML(p.stand);
      wallEl.innerHTML = fmtTempHTML(p.wall);
      standEl.className = "temp" + (p.stand === null ? " na" : "");
      wallEl.className = "temp" + (p.wall === null ? " na" : "");
      setText($("standHum"), p.hum === null || p.hum === undefined ? "습도 --%" : "습도 " + Math.round(p.hum) + "%");
      setText($("wallHum"), p.wall === null ? "측정값 없음" : "습도 센서 없음");

      /* 거실 미세먼지 — 값이 있는 항목만 한 줄로. 없으면 자리를 차지하지 않는다. */
      var airEl = $("standAir");
      if (airEl) {
        var air = pmParts(p);
        airEl.textContent = "";
        if (air.level) {
          var lv = doc.createElement("b");
          lv.textContent = "미세먼지 " + air.level;
          airEl.appendChild(lv);
        }
        if (air.values) {
          var vv = doc.createElement("span");
          vv.textContent = air.values;
          airEl.appendChild(vv);
        }
        airEl.hidden = !(air.level || air.values);
      }
      setText($("lastMeas"), p.kst || "");
      setText($("lastAgo"), " · " + relTime(p.ts, now));

      var st = liveState(p.ts, now);
      $("liveBadge").className = "badge" + (st === "live" ? "" : st === "stale" ? " stale" : " none");
      setText($("liveTxt"), st === "live" ? "실시간" : st === "stale" ? "지연" : "대기");
      setText($("subLine"), st === "live"
        ? "10분마다 자동 측정 · LG ThinQ"
        : "마지막 측정 " + relTime(p.ts, now) + " · 수집기 확인 필요");
    } else {
      standEl.innerHTML = fmtTempHTML(null);
      wallEl.innerHTML = fmtTempHTML(null);
      standEl.className = "temp na";
      wallEl.className = "temp na";
      setText($("standHum"), "습도 --%");
      setText($("wallHum"), "측정값 없음");
      var airNone = $("standAir");
      if (airNone) { airNone.textContent = ""; airNone.hidden = true; }
      setText($("lastMeas"), "--");
      setText($("lastAgo"), "");
      $("liveBadge").className = "badge none";
      setText($("liveTxt"), "대기");
    }
  }

  /* ---------------- 그래프 (공통) ---------------- */
  function el(name, attrs) {
    var e = doc.createElementNS(NS, name);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(attrs[k] === undefined ? "" : k, attrs[k]);
    return e;
  }

  function drawChart(name) {
    var cfg = {
      temp: {
        svg: $("svgTemp"), host: $("chartTemp"), tip: $("tipTemp"),
        empty: $("emptyTemp"), note: $("noteTemp"), rangeLbl: $("rangeTemp"),
        lines: [
          { room: "wall", color: COLORS.wall, grad: "gtw" },
          { room: "stand", color: COLORS.stand, grad: "gts" }
        ],
        minSpan: 2, unit: "°", tipFn: tipHTML, dec: 1
      },
      hum: {
        svg: $("svgHum"), host: $("chartHum"), tip: $("tipHum"),
        empty: $("emptyHum"), note: null, rangeLbl: $("rangeHum"),
        lines: [{ room: "hum", color: COLORS.hum, grad: "ghh" }],
        minSpan: 10, unit: "%", tipFn: tipHumHTML, dec: 0
      },
      pm: {
        svg: $("svgPM"), host: $("chartPM"), tip: $("tipPM"),
        empty: $("emptyPM"), note: null, rangeLbl: $("rangePM"),
        lines: [
          { room: "pm10", color: COLORS.pm10, grad: "gp10" },
          { room: "pm25", color: COLORS.pm25, grad: "gp25" },
          { room: "pm1", color: COLORS.pm1, grad: "gp1" }
        ],
        minSpan: 10, unit: "㎍/㎥", axisUnit: "㎍", tipFn: tipPMHTML, dec: 0
      }
    }[name];

    if (!cfg || !cfg.svg || !cfg.host) return;

    var svg = cfg.svg;
    var w = Math.max(280, Math.round(cfg.host.clientWidth || 360));
    var h = Math.round(cfg.host.clientHeight || (name === "hum" ? 96 : name === "pm" ? 100 : 140));
    var padL = 27, padR = 7, padT = 9, padB = 24;
    var iw = w - padL - padR, ih = h - padT - padB;

    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.setAttribute("preserveAspectRatio", "none");
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var win = state.win;
    var pts = inWindow(state.points, win);
    var allVals = [];
    var seriesMap = {};
    cfg.lines.forEach(function (ln) {
      var s = series(pts, ln.room);
      seriesMap[ln.room] = s;
      s.forEach(function (p) { allVals.push(p.v); });
    });

    function num2(v) { return cfg.dec ? fmt1(v) : String(Math.round(v)); }
    setText(cfg.rangeLbl, allVals.length
      ? num2(Math.min.apply(null, allVals)) + "~" + num2(Math.max.apply(null, allVals)) + cfg.unit
      : "");

    if (!allVals.length) {
      if (cfg.empty) cfg.empty.hidden = false;
      if (cfg.note) cfg.note.hidden = true;
      state.charts[name] = null;
      svg.onpointerdown = svg.onpointermove = svg.onpointerup = svg.onpointerleave = null;
      return;
    }
    if (cfg.empty) cfg.empty.hidden = true;

    /* 수집을 막 시작해 점이 오른쪽 끝에 몰려 있을 때 — 안내 한 줄 */
    if (cfg.note) {
      var tsList = pts.map(function (p) { return p.ts; });
      var dataSpan = tsList.length > 1 ? Math.max.apply(null, tsList) - Math.min.apply(null, tsList) : 0;
      var winSpan = Math.max(1, win.end - win.start);
      if (dataSpan < winSpan * 0.15) {
        var q0 = kstParts(Math.min.apply(null, tsList));
        cfg.note.innerHTML = "<b>" + pad2(q0.hh) + ":" + pad2(q0.mm) + "부터 수집 중</b> · 곧 선으로 이어집니다";
        cfg.note.hidden = false;
      } else {
        cfg.note.hidden = true;
      }
    }

    var span = Math.max(1, win.end - win.start);
    var xFor = function (ts) { return padL + (ts - win.start) / span * iw; };
    var sc = scaleFor(allVals, cfg.minSpan);
    var yFor = function (v) { return padT + (sc.max - v) / (sc.max - sc.min) * ih; };

    /* 눈금선 + 세로축 눈금 */
    ticks(sc.min, sc.max, sc.step).forEach(function (v) {
      var y = yFor(v);
      svg.appendChild(el("line", { x1: padL, x2: w - padR, y1: y, y2: y, "class": "grid" }));
      var t = el("text", { x: padL - 4, y: y + 3, "class": "axis", "text-anchor": "end" });
      t.textContent = (cfg.dec ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString()) +
        (cfg.axisUnit || cfg.unit);
      svg.appendChild(t);
    });

    /* 가로축 */
    xTicks(win, state.period).forEach(function (t) {
      if (t.ts < win.start - 1000 || t.ts > win.end + 1000) return;
      var e = el("text", { x: xFor(t.ts), y: h - 4, "class": "axis", "text-anchor": "middle" });
      e.textContent = t.label;
      svg.appendChild(e);
    });

    /* 영역 그라데이션 */
    var defs = el("defs", {});
    cfg.lines.forEach(function (ln) {
      var g = el("linearGradient", { id: ln.grad, x1: "0", y1: "0", x2: "0", y2: "1" });
      g.appendChild(el("stop", { offset: "0%", "stop-color": ln.color, "stop-opacity": ".22" }));
      g.appendChild(el("stop", { offset: "55%", "stop-color": ln.color, "stop-opacity": ".05" }));
      g.appendChild(el("stop", { offset: "100%", "stop-color": ln.color, "stop-opacity": "0" }));
      defs.appendChild(g);
    });
    svg.appendChild(defs);

    cfg.lines.forEach(function (ln) {
      var ser = seriesMap[ln.room];
      segments(ser, gapLimitFor(state.period)).forEach(function (seg) {
        var segSpan = seg.length > 1 ? xFor(seg[seg.length - 1].ts) - xFor(seg[0].ts) : 0;
        if (seg.length > 1 && segSpan >= 24) {
          var area = linePath(seg, xFor, yFor);
          area += "L" + xFor(seg[seg.length - 1].ts).toFixed(1) + " " + (padT + ih).toFixed(1);
          area += "L" + xFor(seg[0].ts).toFixed(1) + " " + (padT + ih).toFixed(1) + "Z";
          svg.appendChild(el("path", { d: area, fill: "url(#" + ln.grad + ")", stroke: "none" }));
        }
        svg.appendChild(el("path", {
          d: linePath(seg, xFor, yFor), fill: "none", stroke: ln.color, "stroke-width": "2.2",
          "stroke-linejoin": "round", "stroke-linecap": "round"
        }));
      });
      /* 점이 적을 때는 점을 찍어 준다 — 수집 첫날에도 값이 보이도록 */
      if (ser.length && ser.length <= 40) {
        ser.forEach(function (p) {
          svg.appendChild(el("circle", { cx: xFor(p.ts), cy: yFor(p.v), r: 2.1, fill: ln.color, "fill-opacity": ".9" }));
        });
      }
      if (ser.length) {
        var last = ser[ser.length - 1];
        svg.appendChild(el("circle", {
          cx: xFor(last.ts), cy: yFor(last.v), r: 3, fill: ln.color, stroke: "#fff", "stroke-width": 1.5
        }));
      }
    });

    /* 터치 레이어 */
    var layer = el("g", { opacity: "0" });
    var vline = el("line", { y1: padT, y2: padT + ih, stroke: "rgba(13,46,82,.28)",
      "stroke-width": "1", "stroke-dasharray": "3 3" });
    layer.appendChild(vline);
    var dots = {};
    cfg.lines.forEach(function (ln) {
      var c = el("circle", { r: 3.6, fill: ln.color, stroke: "#fff", "stroke-width": 1.5 });
      dots[ln.room] = c;
      layer.appendChild(c);
    });
    svg.appendChild(layer);

    svg.appendChild(el("rect", { x: padL, y: 0, width: iw, height: h, fill: "transparent", style: "cursor:crosshair" }));

    state.charts[name] = {
      cfg: cfg, geo: { w: w, h: h, padL: padL, ih: ih, padT: padT, xFor: xFor, yFor: yFor, win: win },
      layer: layer, vline: vline, dots: dots, points: pts
    };
    bindChart(name, svg);
    hideTip(name);
  }

  function bindChart(name, svg) {
    function at(ev) {
      var c = state.charts[name];
      if (!c) return 0;
      var rect = svg.getBoundingClientRect();
      var cx = (ev.clientX !== undefined ? ev.clientX : (ev.touches && ev.touches[0].clientX)) || 0;
      return (cx - rect.left) * (c.geo.w / rect.width);
    }
    function show(ev) { showTip(name, at(ev)); }

    /* 포인터 — 마우스·펜·첫 손가락만. 두 번째 손가락부터는 핀치 줌이므로 건드리지 않는다. */
    svg.onpointerdown = function (ev) {
      if (!tipGestureAllowed(ev)) { hideTip(name); return; }
      show(ev);
    };
    svg.onpointermove = function (ev) {
      if (!tipGestureAllowed(ev)) { hideTip(name); return; }
      if (ev.pointerType === "mouse" || ev.buttons) show(ev);
    };
    svg.onpointerup = function (ev) {
      if (tipGestureAllowed(ev)) show(ev);
    };
    svg.onpointercancel = function () { hideTip(name); };
    svg.onpointerleave = function () { hideTip(name); };

    /* 터치 — preventDefault 를 쓰지 않는다. 그래야 브라우저의 핀치 줌과 세로 스크롤이 살아 있다.
       한 손가락일 때만 툴팁을 보여 주고, 두 손가락이 닿으면 툴팁을 거둔다. */
    function touchShow(ev) {
      if (!ev.touches || ev.touches.length !== 1) { hideTip(name); return; }
      show(ev);
    }
    svg.addEventListener("touchstart", touchShow, { passive: true });
    svg.addEventListener("touchmove", touchShow, { passive: true });
    svg.addEventListener("touchend", function (ev) {
      if (!ev.touches || ev.touches.length === 0) hideTip(name);
    }, { passive: true });
  }

  function showTip(name, px) {
    var c = state.charts[name];
    if (!c || !c.points.length) return;
    var svg = c.cfg.svg;
    var idx = nearestIndex(c.points, px, c.geo.xFor);
    if (idx < 0) return;
    var p = c.points[idx];
    var x = c.geo.xFor(p.ts);
    var scaleX = svg.getBoundingClientRect().width / c.geo.w;

    c.vline.setAttribute("x1", x);
    c.vline.setAttribute("x2", x);
    c.cfg.lines.forEach(function (ln) {
      var dot = c.dots[ln.room];
      var v = p[ln.room];
      if (v === null || v === undefined) { dot.style.display = "none"; return; }
      dot.style.display = "";
      dot.setAttribute("cx", x);
      dot.setAttribute("cy", c.geo.yFor(v));
    });
    c.layer.setAttribute("opacity", "1");

    var tip = c.cfg.tip;
    if (!tip) return;
    tip.innerHTML = c.cfg.tipFn(p);
    tip.classList.add("on");
    var tw = tip.offsetWidth || 120;
    var left = x * scaleX - tw / 2;
    left = Math.max(2, Math.min(left, (c.geo.w * scaleX) - tw - 2));
    tip.style.left = left + "px";
    tip.style.top = "6px";
  }

  function hideTip(name) {
    var c = state.charts[name];
    if (c && c.layer) c.layer.setAttribute("opacity", "0");
    var tip = $({ temp: "tipTemp", hum: "tipHum", pm: "tipPM", costDaily: "tipCostDaily", costYear: "tipCostYear" }[name] || ("tip" + name));
    if (tip) tip.classList.remove("on");
  }

  /* ---------------- 전력·가스비 화면 ---------------- */
  function hhmm(s) { var m = /(\d{2}:\d{2})/.exec(String(s || "")); return m ? m[1] : ""; }

  /* 자료 읽기 — PWA 는 Firebase(board/emis_power · board/kyle_gas)를 직접 읽는다.
     (피클 미니앱의 app.js 는 이 함수만 백엔드 api/utility 를 부른다.) */
  function fetchUtility() {
    var base = FB.replace(/\/home_temp$/, "");
    return Promise.all([
      W.fetch(base + "/emis_power/latest.json", { cache: "no-store" }),
      W.fetch(base + "/kyle_gas/monthly_history.json", { cache: "no-store" }),
      W.fetch(base + "/kyle_gas/readings.json", { cache: "no-store" })
    ]).then(function (rs) {
      if (!rs[0] || !rs[0].ok || !rs[1] || !rs[1].ok || !rs[2] || !rs[2].ok) throw new Error("HTTP");
      return Promise.all([rs[0].json(), rs[1].json(), rs[2].json()]);
    }).then(function (a) {
      return { ok: true, elec: a[0] || {}, gas_monthly: a[1] || {}, gas_readings: a[2] || {} };
    });
  }

  function loadUtility(force) {
    if (state.utilLoading && state.utilPromise) return state.utilPromise;
    var now = Date.now();
    if (!force && state.util && now - state.utilAt < 60000) return Promise.resolve();
    state.utilLoading = true;
    if (state.view === "cost" && !state.util) setText($("costSub"), "불러오는 중…");
    state.utilPromise = fetchUtility().then(function (raw) {
      state.util = raw;
      state.utilAt = Date.now();
      state.utilLoading = false;
      state.utilPromise = null;
      renderCost();
    }).catch(function () {
      state.utilLoading = false;
      state.utilPromise = null;
      if (!state.util) setText($("costSub"), "불러오지 못했습니다 — 새로고침을 눌러 주세요");
      else renderCostChrome();
    });
    return state.utilPromise;
  }

  function renderCostChrome() {
    var tabs = doc.querySelectorAll("[data-costtab]");
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].setAttribute("aria-selected", tabs[i].getAttribute("data-costtab") === state.costTab ? "true" : "false");
    }
    var per = doc.querySelectorAll("[data-cperiod]");
    for (var j = 0; j < per.length; j++) {
      per[j].setAttribute("aria-selected", per[j].getAttribute("data-cperiod") === state.costPeriod ? "true" : "false");
    }
    var bas = doc.querySelectorAll("[data-cbasis]");
    for (var k = 0; k < bas.length; k++) {
      bas[k].setAttribute("aria-selected", bas[k].getAttribute("data-cbasis") === state.costBasis ? "true" : "false");
    }
    if ($("costDaily")) $("costDaily").hidden = state.costTab !== "daily";
    if ($("costMonthly")) $("costMonthly").hidden = state.costTab !== "monthly";
    var u = state.util;
    if (u) {
      var e = u.elec || {}, gm = u.gas_monthly || {};
      setText($("costSub"), "전기 " + (hhmm(e.updated) || "--") + " · 가스 " +
        (hhmm(gm.updated) || "--") + " 기준");
    }
  }

  /* 금액 꺾은선 그래프 공통 — showTip/hideTip/bindChart(state.charts[name])를 그대로 쓴다. */
  function drawMoneyChart(name, o) {
    var svg = o.svg, host = o.host;
    if (!svg || !host) return;
    var w = Math.max(280, Math.round(host.clientWidth || 360));
    var h = Math.round(host.clientHeight || 190);
    var padL = o.padL || 36, padR = 8, padT = 10, padB = 22;
    var iw = w - padL - padR, ih = h - padT - padB;
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.setAttribute("preserveAspectRatio", "none");
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var pts = o.points || [];
    var allVals = [];
    (o.lines || []).forEach(function (ln) {
      pts.forEach(function (p) {
        var v = p[ln.key];
        if (typeof v === "number" && isFinite(v)) allVals.push(v);
      });
    });
    if (!allVals.length) {
      if (o.empty) o.empty.hidden = false;
      setText(o.rangeLbl, "");
      state.charts[name] = null;
      return;
    }
    if (o.empty) o.empty.hidden = true;
    var sc = moneyScale(allVals);
    setText(o.rangeLbl, o.fmtRange ? o.fmtRange(Math.min.apply(null, allVals), Math.max.apply(null, allVals)) : "");
    var span = Math.max(1, o.win.end - o.win.start);
    var xFor = function (ts) { return padL + (ts - o.win.start) / span * iw; };
    var yFor = function (v) { return padT + (sc.max - v) / (sc.max - sc.min) * ih; };

    ticks(sc.min, sc.max, sc.step).forEach(function (v) {
      var y = yFor(v);
      svg.appendChild(el("line", { x1: padL, x2: w - padR, y1: y, y2: y, "class": "grid" }));
      var t = el("text", { x: padL - 4, y: y + 3, "class": "axis", "text-anchor": "end" });
      t.textContent = o.fmtY ? o.fmtY(v) : String(v);
      svg.appendChild(t);
    });

    (o.ticks || []).forEach(function (tk) {
      if (tk.ts < o.win.start - 1000 || tk.ts > o.win.end + 1000) return;
      var e = el("text", { x: xFor(tk.ts), y: h - 4, "class": "axis", "text-anchor": "middle" });
      e.textContent = tk.label;
      svg.appendChild(e);
    });

    (o.lines || []).forEach(function (ln) {
      var ser = [];
      pts.forEach(function (p) {
        var v = p[ln.key];
        if (typeof v === "number" && isFinite(v)) ser.push({ ts: p.ts, v: v, fc: !!(ln.fc && p[ln.fc]) });
      });
      /* 예상치 구간(ln.fc 가 true 인 점)은 직전 점에서 이어 점선으로 긋는다 */
      var cut = -1;
      for (var ci = 0; ci < ser.length; ci++) { if (ser[ci].fc) { cut = ci; break; } }
      var solid = ser, dashed = [];
      if (cut === 0) { solid = []; dashed = ser; }
      else if (cut > 0) { solid = ser.slice(0, cut); dashed = ser.slice(cut - 1); }
      segments(solid, o.gap).forEach(function (seg) {
        svg.appendChild(el("path", {
          d: linePath(seg, xFor, yFor), fill: "none", stroke: ln.color,
          "stroke-width": String(ln.width || 2), "stroke-linejoin": "round", "stroke-linecap": "round"
        }));
      });
      segments(dashed, o.gap).forEach(function (seg) {
        svg.appendChild(el("path", {
          d: linePath(seg, xFor, yFor), fill: "none", stroke: ln.color,
          "stroke-width": String(ln.width || 2), "stroke-linejoin": "round", "stroke-linecap": "round",
          "stroke-dasharray": "5 4"
        }));
      });
      if (o.markers && ser.length && ser.length <= 40) {
        ser.forEach(function (p) {
          if (p.fc) {
            svg.appendChild(el("circle", { cx: xFor(p.ts), cy: yFor(p.v), r: 2.4, fill: "#fff", stroke: ln.color, "stroke-width": 1.7 }));
          } else {
            svg.appendChild(el("circle", { cx: xFor(p.ts), cy: yFor(p.v), r: 1.9, fill: ln.color, "fill-opacity": ".85" }));
          }
        });
      }
      if (ser.length) {
        var last = ser[ser.length - 1];
        if (last.fc) {
          svg.appendChild(el("circle", { cx: xFor(last.ts), cy: yFor(last.v), r: 3.4, fill: "#fff", stroke: ln.color, "stroke-width": 2 }));
        } else {
          svg.appendChild(el("circle", { cx: xFor(last.ts), cy: yFor(last.v), r: 3, fill: ln.color, stroke: "#fff", "stroke-width": 1.5 }));
        }
      }
    });

    /* 터치 레이어 — 한 손가락 툴팁 / 두 손가락 핀치 줌은 bindPinchZoom 이 맡는다 */
    var layer = el("g", { opacity: "0" });
    var vline = el("line", { y1: padT, y2: padT + ih, stroke: "rgba(13,46,82,.28)", "stroke-width": "1", "stroke-dasharray": "3 3" });
    layer.appendChild(vline);
    var dots = {};
    (o.lines || []).forEach(function (ln) {
      var c = el("circle", { r: 3.6, fill: ln.color, stroke: "#fff", "stroke-width": 1.5 });
      dots[ln.key] = c;
      layer.appendChild(c);
    });
    svg.appendChild(layer);
    svg.appendChild(el("rect", { x: padL, y: 0, width: iw, height: h, fill: "transparent", style: "cursor:crosshair" }));

    state.charts[name] = {
      cfg: {
        svg: svg, tip: o.tip,
        lines: (o.lines || []).map(function (l) { return { room: l.key, color: l.color }; }),
        tipFn: o.tipFn
      },
      geo: { w: w, h: h, padL: padL, ih: ih, padT: padT, xFor: xFor, yFor: yFor, win: o.win },
      layer: layer, vline: vline, dots: dots, points: pts
    };
    if (!svg.__costBound) { bindChart(name, svg); svg.__costBound = true; }
    hideTip(name);
  }

  function drawCostDailyChart(v) {
    var lines = [
      { key: "s", color: COST_COLORS.sum, width: 2.4 },
      { key: "e", color: COST_COLORS.elec, width: 1.9 },
      { key: "g", color: COST_COLORS.gas, width: 1.9 }
    ];
    drawMoneyChart("costDaily", {
      svg: $("svgCostDaily"), host: $("chartCostDaily"), tip: $("tipCostDaily"),
      empty: $("emptyCostDaily"), rangeLbl: $("rangeCostDaily"),
      lines: lines, points: v.points, win: v.win || { start: 0, end: 1 },
      ticks: v.ticks, gap: v.hourMode ? 1.5 * HOUR : 1.5 * DAY, markers: true,
      fmtY: function (x) { return comma(Math.round(x)); },
      fmtRange: function (a, b) { return comma(Math.round(a)) + "~" + comma(Math.round(b)) + "원"; },
      tipFn: tipCostDaily
    });
  }

  function drawCostYearChart(years, basis) {
    var STEP = HOUR;
    var defs = [[2026, "y2026"], [2025, "y2025"], [2024, "y2024"]];
    var byYear = {};
    (years || []).forEach(function (yr) { byYear[yr.y] = yr; });
    var points = [];
    var fcKey = basis === "elec" ? "elecFc" : basis === "gas" ? "gasFc" : "sumFc";
    for (var m = 1; m <= 12; m++) {
      var p = { ts: (m - 1) * STEP, m: m, basis: basis };
      defs.forEach(function (d) {
        var yr = byYear[String(d[0])];
        var c = yr ? yr.months[m - 1] : null;
        var v = c ? c[basis] : null;
        p[d[1]] = (v == null) ? null : v / 1000;
        p[d[1] + "f"] = !!(c && c[fcKey]);
      });
      points.push(p);
    }
    var lines = defs.map(function (d) {
      return { key: d[1], fc: d[1] + "f", color: COST_COLORS[String(d[0])], width: d[0] === 2026 ? 2.4 : 1.9 };
    });
    var mticks = points.map(function (p) { return { ts: p.ts, label: p.m + "월" }; });
    drawMoneyChart("costYear", {
      svg: $("svgCostYear"), host: $("chartCostYear"), tip: $("tipCostYear"),
      empty: $("emptyCostYear"), rangeLbl: $("rangeCostYear"),
      lines: lines, points: points, win: { start: -0.5 * STEP, end: 11.5 * STEP },
      ticks: mticks, gap: 1.5 * STEP, markers: true, padL: 34,
      fmtY: function (x) { return String(Math.round(x)); },
      fmtRange: function (a, b) { return fmt1(a) + "~" + fmt1(b) + "천원"; },
      tipFn: tipCostYear
    });
  }

  function renderCostDailyTable(v) {
    var body = $("costDailyBody");
    if (!body) return;
    var rows = v.rows || [];
    setText($("costDailyCnt"), rows.length ? rows.length + "일 · 단위 원" : "단위 원");
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--dim)">' +
        (state.utilLoading ? "불러오는 중…" : "전력·가스비 자료가 없습니다.") + "</td></tr>";
      return;
    }
    body.innerHTML = rows.map(function (r) {
      var q = kstParts(dayStart(r.day));
      var isToday = r.day === v.today;
      var note = (r.g == null) ? "가스 없음" : gasKindLabel(r.gKind);
      if (isToday) note = "오늘 · " + note;
      return "<tr" + (isToday ? ' class="isToday"' : "") + ">" +
        "<td>" + pad2(q.m) + "." + pad2(q.d) + ' <span class="wd">(' + weekdayKo(r.day) + ")</span></td>" +
        '<td class="won">' + (r.e == null ? '<span class="miss">-</span>' : comma(Math.round(r.e))) + "</td>" +
        '<td class="won">' + (r.g == null ? '<span class="miss">-</span>' : comma(Math.round(r.g))) + "</td>" +
        '<td class="won sum">' + (r.s == null ? '<span class="miss">-</span>' : comma(Math.round(r.s))) + "</td>" +
        '<td class="note">' + note + "</td></tr>";
    }).join("");
  }

  function renderCostYearTable(years, forecastYm) {
    var body = $("costYearBody");
    if (!body) return;
    var html = "";
    (years || []).forEach(function (yr) {
      ["elec", "gas", "sum"].forEach(function (k, idx) {
        var cls = [];
        if (idx === 0) cls.push("grpstart");
        if (k === "sum") cls.push("totalrow");
        var fcKey = k === "elec" ? "elecFc" : k === "gas" ? "gasFc" : "sumFc";
        var total = 0, any = false, anyFc = false;
        var cells = yr.months.map(function (c) {
          var v = c[k];
          if (v == null) return '<td class="z">-</td>';
          any = true; total += v;
          if (c[fcKey]) { anyFc = true; return '<td class="est">' + fmtCheon(v) + '<span class="estk">예상</span></td>'; }
          return "<td>" + fmtCheon(v) + "</td>";
        }).join("");
        html += '<tr' + (cls.length ? ' class="' + cls.join(" ") + '"' : "") + ">" +
          (idx === 0 ? '<th class="stk0" rowspan="3">' + yr.y.slice(2) + "년</th>" : "") +
          '<th class="stk1">' + (k === "elec" ? "전력" : k === "gas" ? "가스" : "합계") + "</th>" +
          cells + '<td class="sumcol' + (anyFc ? " est" : "") + '">' +
          (any ? (total / 1000).toFixed(1) + (anyFc ? '<span class="estk">예상</span>' : "") : "-") + "</td></tr>";
      });
    });
    body.innerHTML = html;
  }

  function costDailyNote(v) {
    if (v && v.hourMode) {
      return "<b>시간별</b> 전력비는 EMIS 시간별 스냅샷 기준이에요. 오래 비어 있던 구간은 경과시간으로 균등 배분했어요. <b>가스비</b>는 일 단위 검침값을 24시간 균등 배분한 참고선이에요.";
    }
    return "<b>전력비</b>는 월 전력비(실제 고지서 우선, 없으면 복지할인 반영 계산)를 사용량 비례로 나눈 날짜별 금액. <b>가스비</b>는 자가검침·중간점검 차이(㎥)에 주기 청구액(확정 청구 우선, 진행 중이면 같은 달 실적 보간)을 배분했어요.";
  }
  function costDailyListNote(u) {
    var e = (u && u.elec) || {};
    var fm = e.forecast_month || {};
    var extra = "";
    if (e.month && fm.est_total_welfare_bill != null && e.current_kwh != null && fm.elapsed_days != null) {
      extra = " " + (+e.month.slice(5, 7)) + "월 전력은 " + fm.elapsed_days + "일까지 " +
        comma(Math.round(e.current_kwh)) + "kWh 사용, 당월 예상 " +
        comma(Math.round(fm.est_total_welfare_bill)) + "원 기준 배분이에요.";
    }
    return "비고 · 자가검침(월 마감 검침) · 중간점검(사진 검침) · 추정(검침 없는 날 보간). 전력은 날짜별 배분이라 모두 추정입니다." + extra;
  }
  function costYearNote(u, basis) {
    var e = (u && u.elec) || {};
    var fm = e.forecast_month || {};
    var ar = actualRangeLabel(e);
    var gr = gasRangeLabel(u);
    var elecTxt = ar ? "아파트아이 실제 고지서(" + ar + ") 우선, 그 밖은 복지할인 반영 계산값" : "복지할인 반영 계산값";
    var gasTxt = gr ? "서울도시가스 확정 청구(" + gr + ")" : "서울도시가스 청구액";
    var base = basis === "elec" ? "<b>전력비</b>: " + elecTxt + "."
      : basis === "gas" ? "<b>가스비</b>: " + gasTxt + "."
      : "<b>합계</b> = 전력비(" + elecTxt + ") + 가스(" + gasTxt + ").";
    var mm = elecMonthly(e);
    var cur = e.month ? mm[e.month] : null;
    var elecFc = !!(cur && cur.forecast);
    var gmodel = gasModel(u && u.gas_monthly, u && u.gas_readings);
    var gm = gmodel.monthly;
    var today = e.today || dayKey(Date.now());
    var years = (e.monthly_trend && e.monthly_trend.years) || [];
    var openGas = null;
    (gasDaily(gmodel, today).cycles || []).forEach(function (c) {
      if (!c.confirmed && !gm[c.ym] && years.indexOf(c.ym.slice(0, 4)) >= 0) openGas = c;
    });
    var gasFc = !!openGas;
    var parts = [];
    if (elecFc && (basis === "elec" || basis === "sum") && fm.elapsed_days != null && e.current_kwh != null) {
      parts.push((+e.month.slice(2, 4)) + "년 " + (+e.month.slice(5, 7)) + "월 전력 = " + fm.elapsed_days +
        "일까지 " + comma(Math.round(e.current_kwh)) + "kWh · 당월 예상 " +
        comma(Math.round(fm.est_total_welfare_bill)) + "원 기준");
    }
    if (gasFc && (basis === "gas" || basis === "sum")) {
      parts.push((+openGas.ym.slice(2, 4)) + "년 " + (+openGas.ym.slice(5, 7)) + "월 가스 = 진행 중 주기(" +
        (+openGas.start.slice(5, 7)) + "." + (+openGas.start.slice(8, 10)) + "~" +
        (+openGas.end.slice(5, 7)) + "." + (+openGas.end.slice(8, 10)) + ") 예상 " +
        comma(Math.round(openGas.bill)) + "원 기준");
    }
    if (parts.length) {
      base += " <b>점선·예상 표기</b> = 당월 예상: " + parts.join(" · ") + ". 확정 실적이 들어오면 그 값으로 바뀝니다.";
    }
    return base;
  }
  function costYearListNote(u) {
    return "<b>예상</b> = 아직 확정 전인 예상치(그래프에서는 점선). 확정 실적(전력 실제 고지서·가스 확정 청구)이 들어오면 그 값으로 자동으로 바뀝니다. " +
      "전력은 아파트아이 실제 고지서를 우선하고 그 밖은 EMIS 표준요금에 장애인 복지할인을 반영해 계산한 값. 가스는 서울도시가스 청구액이며 월은 검침 주기 기준(예: 12월분 = 11.12~12.11)이에요.";
  }

  function syncCostHint() {
    var wrap = $("costDailyWrap"), sc = $("costDailyScroll");
    if (wrap && sc) wrap.setAttribute("data-more", moreBelow(sc.scrollTop, sc.clientHeight, sc.scrollHeight) ? "1" : "0");
  }

  function renderCost() {
    renderCostChrome();
    var u = state.util;
    if (!u) return;
    if (state.costTab === "daily") {
      var v = costDailyView(u, state.costPeriod, Date.now());
      drawCostDailyChart(v);
      renderCostDailyTable(v);
      if ($("noteCostDaily")) $("noteCostDaily").innerHTML = costDailyNote(v);
      if ($("noteCostList")) $("noteCostList").innerHTML = costDailyListNote(u);
      syncCostHint();
    } else {
      var years = costYears(u);
      drawCostYearChart(years, state.costBasis);
      renderCostYearTable(years, (u.elec || {}).month || "");
      if ($("noteCostYear")) $("noteCostYear").innerHTML = costYearNote(u, state.costBasis);
      if ($("noteCostYearList")) $("noteCostYearList").innerHTML = costYearListNote(u);
      setText($("costYearCnt"), "단위: 천원");
      var anyFc = false;
      (years || []).forEach(function (yr) {
        yr.months.forEach(function (c) {
          if (state.costBasis === "sum" ? c.sumFc : state.costBasis === "elec" ? c.elecFc : c.gasFc) anyFc = true;
        });
      });
      if ($("legendCostFc")) $("legendCostFc").hidden = !anyFc;
    }
  }

  /* ---------------- 요약 · 표 (통계 화면) ---------------- */
  function renderSummary() {
    var pts = inWindow(state.points, state.win);
    [["sumStand", "stand", 1], ["sumWall", "wall", 1], ["sumHum", "hum", 0], ["sumPM", "pm25", 0]]
      .forEach(function (pair) {
      var row = $(pair[0]);
      if (!row) return;
      var st = stats(series(pts, pair[1]));
      var cells = row.querySelectorAll(".v");
      var f = function (v) { return pair[2] ? fmt1(v) : String(Math.round(v)); };
      var vals = st ? [f(st.min), f(st.max), f(st.avg)] : ["--", "--", "--"];
      for (var i = 0; i < cells.length; i++) cells[i].textContent = vals[i];
    });
  }

  /* 스크롤 영역 아래에 더 있으면 그라데이션 안내를 켜고, 바닥까지 내려가면 끈다 */
  function syncHint(wrapId, scrollId) {
    var wrap = $(wrapId), sc = $(scrollId);
    if (!wrap || !sc) return;
    wrap.setAttribute("data-more", moreBelow(sc.scrollTop, sc.clientHeight, sc.scrollHeight) ? "1" : "0");
  }

  function syncTableHint() {
    syncHint("monthWrap", "monthScroll");
    syncHint("tableWrap", "tableScroll");
  }

  /* 월별 리스트 — 저장된 달을 최신순으로. 누르면 그 달 전체 기록이 열린다. */
  function renderMonths() {
    var ul = $("monthList");
    if (!ul) return;
    var ms = state.months || [];
    var total = 0;
    ms.forEach(function (m) { total += m.count; });
    setText($("monthCnt"), ms.length ? ms.length + "개월 · " + comma(total) + "건" : "");
    if (!ms.length) {
      ul.innerHTML = '<li class="mempty">' +
        (state.loadingMonths ? "불러오는 중…" : "아직 저장된 측정 기록이 없습니다.") + "</li>";
      syncTableHint();
      return;
    }
    ul.innerHTML = ms.map(function (m) {
      var rng = (m.min === null)
        ? "온도 기록 없음"
        : "최저 <b>" + fmt1(m.min) + "°</b> · 최고 <b>" + fmt1(m.max) + "°</b> · 평균 <b>" + fmt1(m.avg) + "°</b>";
      return '<li class="mrow" data-month="' + m.key + '" role="button" tabindex="0">' +
        '<div class="mtop"><span class="ym">' + m.label + '</span>' +
        '<span class="cnt">' + comma(m.count) + '건</span>' +
        '<span class="ch">›</span></div>' +
        '<div class="rng2">' + rng + ' · ' + m.days + '일</div></li>';
    }).join("");
    syncTableHint();
  }

  /* 한 달 전체 기록 — 일자별로 묶고 각 날 안은 최신 시각이 위. 건수 제한 없음. */
  function renderMonthTable() {
    var key = state.monthOpen;
    var body = $("tbody");
    if (!key || !body) return;
    var days = monthDays(state.allDays, key);
    var pending = days.some(function (d) { return !state.daysLoaded[d]; });
    var pts = mergeDays(days.map(function (d) { return state.daysLoaded[d] || []; }));
    var st = stats(series(pts, "stand"));
    var today = dayKey(Date.now());

    setText($("monthTitle"), monthLabel(key));
    setText($("monthSub"), pts.length
      ? comma(pts.length) + "건 · " + days.length + "일" +
        (st ? " · " + fmt1(st.min) + "°~" + fmt1(st.max) + "° · 평균 " + fmt1(st.avg) + "°" : "")
      : (pending ? "불러오는 중…" : "이 달에는 측정값이 없습니다."));

    if (!pts.length) {
      body.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--dim)">' +
        (pending ? "불러오는 중…" : "이 달에는 측정값이 없습니다.") + "</td></tr>";
      syncTableHint();
      return;
    }

    body.innerHTML = groupByDay(pts).map(function (g) {
      var q = kstParts(dayStart(g.day));
      var sep = '<tr class="daysep"><td colspan="6">' + pad2(q.m) + "." + pad2(q.d) +
        " (" + weekdayKo(g.day) + ")" + (g.day === today ? " · 오늘" : "") +
        '<span class="c">' + comma(g.list.length) + "건</span></td></tr>";
      return sep + g.list.map(function (p) {
        var t = kstParts(p.ts);
        var s = p.stand === null ? '<span class="miss">--</span>' : fmt1(p.stand);
        var wv = p.wall === null ? '<span class="miss">--</span>' : fmt1(p.wall);
        var hu = p.hum === null || p.hum === undefined ? '<span class="miss">--</span>' : String(Math.round(p.hum));
        var p10 = p.pm10 === null || p.pm10 === undefined ? '<span class="miss">--</span>' : String(Math.round(p.pm10));
        var p25 = p.pm25 === null || p.pm25 === undefined ? '<span class="miss">--</span>' : String(Math.round(p.pm25));
        return "<tr><td>" + pad2(t.hh) + ":" + pad2(t.mm) + "</td><td>" + s + "</td><td>" + wv +
          "</td><td>" + hu + "</td><td>" + p10 + "</td><td>" + p25 + "</td></tr>";
      }).join("");
    }).join("");
    syncTableHint();
  }

  /* 달 열기/닫기 — 주소(#/stats/2026-11)로 기억해 뒤로가기와 맞물린다. */
  function setMonth(key) {
    state.monthOpen = key || null;
    var list = $("cardMonths"), one = $("cardMonth");
    if (list && one) { list.hidden = !!state.monthOpen; one.hidden = !state.monthOpen; }
    if (state.monthOpen) {
      renderMonthTable();
      var sc = $("tableScroll");
      if (sc) sc.scrollTop = 0;
    } else {
      renderMonths();
    }
    syncTableHint();
  }

  function openMonth(key) {
    if (!key) return;
    var want = "#/stats/" + key;
    if (String(W.location.hash || "") === want) { setMonth(key); return; }
    W.location.hash = want;
  }

  function closeMonth() {
    if (state.monthOpen && String(W.location.hash || "").indexOf("#/stats/") === 0) {
      W.location.hash = "#/stats";
      return;
    }
    setMonth(null);
  }

  /* ---------------- 기간 칩 · 날짜 ---------------- */
  function renderChrome() {
    var now = Date.now();
    var today = dayKey(now);
    var chips = doc.querySelectorAll("[data-period]");
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute("aria-selected", chips[i].getAttribute("data-period") === state.period ? "true" : "false");
    }
    var labels = doc.querySelectorAll("[data-datelbl]");
    for (var j = 0; j < labels.length; j++) labels[j].textContent = dayLabel(state.anchor, now);
    var navs = doc.querySelectorAll("[data-nav]");
    for (var k = 0; k < navs.length; k++) {
      var dir = Number(navs[k].getAttribute("data-nav"));
      navs[k].disabled = dir > 0 ? state.anchor >= today : (!state.firstDay || state.anchor <= state.firstDay);
    }
    var sub = $("detailSub");
    if (sub) {
      var pts = inWindow(state.points, state.win || periodWindow(state.period, state.anchor, now));
      sub.textContent = dayLabel(state.anchor, now) + " · " + pts.length + "건 측정";
    }
  }

  /* ---------------- 화면 전환 ---------------- */
  function setView(view) {
    state.view = view;
    $("viewHome").hidden = view !== "home";
    $("viewDetail").hidden = view !== "detail";
    if ($("viewCost")) $("viewCost").hidden = view !== "cost";
    try { W.scrollTo(0, 0); } catch (e) {}
    if (view === "detail") {
      renderSummary(); renderChrome();
      setMonth(state.monthOpen);
      /* 월별 기록은 통계 화면에 들어올 때 처음 받는다 — 첫 화면을 여는 값을 줄인다 */
      if (!state.months.length && !state.loadingMonths) loadMonths();
    } else if (view === "cost") {
      renderCost();
      loadUtility();
    } else {
      /* 숨겨진 동안(높이 0)에 그렸을 수 있으니 다시 그린다 — 그래프가 남는 높이를 채운다.
         아직 기간 창이 없으면(첫 진입) renderAll 이 그린다. */
      if (state.win) { drawChart("temp"); drawChart("hum"); drawChart("pm"); }
    }
  }

  function routeFromHash() {
    var h = String(W.location.hash || "");
    if (h.indexOf("#/stats") === 0) {
      var m = /^#\/stats\/(\d{4}-\d{2})$/.exec(h);
      state.monthOpen = m ? m[1] : null;
      setView("detail");
      if (!state.months.length && !state.loadingMonths) loadMonths();
    } else if (h.indexOf("#/cost") === 0) {
      state.monthOpen = null;
      setView("cost");
    } else {
      state.monthOpen = null;
      setView("home");
    }
  }

  function goDetail() {
    if (W.location.hash === "#/stats") { setView("detail"); return; }
    W.location.hash = "#/stats";
  }

  function goCost() {
    if (W.location.hash === "#/cost") { setView("cost"); return; }
    W.location.hash = "#/cost";
  }

  /* 실내온도 화면으로 — 해시를 지우고 바로 첫 화면(뒤로가기 기록은 쌓지 않는다) */
  function goHome() {
    state.monthOpen = null;
    var h = String(W.location.hash || "");
    if (h) {
      try { W.history.replaceState(null, "", W.location.pathname + W.location.search); }
      catch (e) { try { W.location.hash = ""; } catch (e2) {} }
    }
    setView("home");
  }

  /* 달 상세에서 ← — 월 목록으로, 목록에서는 첫 화면으로 */
  function goBack() {
    if (state.view === "cost") { goHome(); return; }
    if (state.monthOpen) { closeMonth(); return; }
    goHome();
  }

  /* ---------------- 전체 그리기 ---------------- */
  function renderAll(isError) {
    state.win = periodWindow(state.period, state.anchor, Date.now());
    renderChrome();
    renderNow();
    drawChart("temp");
    drawChart("hum");
    drawChart("pm");
    renderSummary();
    if (state.monthOpen) renderMonthTable(); else renderMonths();
    if (isError) setText($("subLine"), "불러오지 못했습니다 — 🔄 새로고침을 눌러 주세요.");
  }

  /* ---------------- 이벤트 ---------------- */
  function reloadAll(force) {
    hideTip("temp");
    hideTip("hum");
    hideTip("pm");
    return load(!!force).then(function () {
      if (state.view === "detail") return loadMonths();
    });
  }

  function bind() {
    doc.addEventListener("click", function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;

      var chip = t.closest("[data-period]");
      if (chip) {
        state.period = chip.getAttribute("data-period");
        reloadAll();
        return;
      }
      var nav = t.closest("[data-nav]");
      if (nav) {
        var dir = Number(nav.getAttribute("data-nav"));
        var step = stepFor(state.period);
        var today = dayKey(Date.now());
        var next = shiftDay(state.anchor, dir * step);
        if (dir > 0 && next > today) next = today;
        if (next === state.anchor) return;
        state.anchor = next;
        reloadAll();
        return;
      }
      var go = t.closest("[data-go]");
      if (go) {
        var gv = go.getAttribute("data-go");
        if (gv === "detail") goDetail();
        else if (gv === "cost") goCost();
        else goHome();
        return;
      }
      var ctab = t.closest("[data-costtab]");
      if (ctab) { state.costTab = ctab.getAttribute("data-costtab"); renderCost(); return; }
      var cper = t.closest("[data-cperiod]");
      if (cper) { state.costPeriod = cper.getAttribute("data-cperiod"); renderCost(); return; }
      var cbas = t.closest("[data-cbasis]");
      if (cbas) { state.costBasis = cbas.getAttribute("data-cbasis"); renderCost(); return; }
      var month = t.closest("[data-month]");
      if (month) { openMonth(month.getAttribute("data-month")); return; }
      if (t.closest("#btnMonthList")) { closeMonth(); return; }
      if (t.closest("#btnBack")) { goBack(); return; }
      if (t.closest("#btnCostBack")) { goBack(); return; }
      if (t.closest("#btnHome")) { goHome(); return; }
    });

    $("btnRefresh").addEventListener("click", function () {
      var b = $("btnRefresh");
      b.classList.add("on");
      b.textContent = "⏳";
      reloadAll(true).then(function () {
        b.classList.remove("on");
        b.textContent = "🔄 새로고침";
      });
    });

    if ($("btnCostRefresh")) {
      $("btnCostRefresh").addEventListener("click", function () {
        var b = $("btnCostRefresh");
        b.classList.add("on");
        b.textContent = "⏳";
        loadUtility(true).then(function () {
          b.classList.remove("on");
          b.textContent = "🔄 새로고침";
        });
      });
    }

    $("btnInstall").addEventListener("click", function (ev) {
      ev.preventDefault();
      if (typeof W.__pwaCanPrompt === "function" && W.__pwaCanPrompt() && typeof W.__pwaInstall === "function") {
        W.__pwaInstall();
        return;
      }
      if (typeof W.__pwaGuide === "function") { W.__pwaGuide(); return; }
      $("installSheet").classList.add("on");
    });
    $("installClose").addEventListener("click", function () {
      $("installSheet").classList.remove("on");
    });

    W.addEventListener("hashchange", routeFromHash);
    doc.addEventListener("visibilitychange", function () {
      if (doc.visibilityState === "visible") {
        pollLatest(); drawChart("temp"); drawChart("hum"); drawChart("pm");
        if (state.view === "cost") { if (state.util) renderCost(); loadUtility(); }
      }
    });
    var tscroll = $("tableScroll");
    if (tscroll) tscroll.addEventListener("scroll", syncTableHint, { passive: true });
    var mscroll = $("monthScroll");
    if (mscroll) mscroll.addEventListener("scroll", syncTableHint, { passive: true });
    var cscroll = $("costDailyScroll");
    if (cscroll) cscroll.addEventListener("scroll", syncCostHint, { passive: true });

    W.addEventListener("resize", function () {
      drawChart("temp"); drawChart("hum"); drawChart("pm"); syncTableHint();
      if (state.view === "cost") renderCost();
    });
    W.addEventListener("orientationchange", function () {
      setTimeout(function () {
        drawChart("temp"); drawChart("hum"); drawChart("pm");
        if (state.view === "cost") renderCost();
      }, 250);
    });

    W.setInterval(pollLatest, 60 * 1000);
    W.setInterval(function () {
      if (doc.visibilityState === "visible") { reloadAll(); if (state.view === "cost") loadUtility(); }
    }, 5 * 60 * 1000);
  }

  function init() {
    bind();
    routeFromHash();
    /* ‹ 이전 날짜 버튼을 언제까지 열어 둘지 정하려면 저장된 날짜 목록만 알면 된다.
       목록은 작은 요청 하나(shallow)이고, 그 날들의 데이터는 통계 화면에 들어갈 때 받는다. */
    fetchDayKeys();
    /* 첫 화면은 캐시가 비어 있으니 지금 보이는 기간의 날짜만 받는다. */
    load(false);
    loadUtility();
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();
