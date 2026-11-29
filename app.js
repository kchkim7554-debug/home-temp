/* =====================================================================
   app.js — 우리집 실내온도 (2026-11-29 · v2026.11.29a)
   ---------------------------------------------------------------------
   Firebase RTDB(`/board/home_temp/`)에 10분마다 쌓이는 측정값을 읽어
   현재 온도 2개 · 기간별 꺾은선 그래프 · 요약 · 최근 표로 보여 준다.
   그래프는 외부 라이브러리 없이 SVG 로 직접 그린다(터치·클릭 툴팁 포함).
   아래쪽 "순수 함수"는 DOM 없이도 돌아가 test/*.test.js 가 검사한다.
   ===================================================================== */
(function () {
  "use strict";

  var W = (typeof window !== "undefined") ? window : globalThis;

  var FB = "https://grandfirst-board-default-rtdb.asia-southeast1.firebasedatabase.app/board/home_temp";
  var KST_OFFSET = 9 * 60 * 60 * 1000;
  var HOUR = 3600 * 1000;
  var DAY = 24 * HOUR;
  var GAP_MS = 45 * 60 * 1000;       /* 이보다 벌어지면 선을 끊는다 */
  var STALE_MS = 25 * 60 * 1000;     /* 25분 넘으면 '지연' */

  /* ----------------------------------------------------------------
     순수 함수
     ---------------------------------------------------------------- */

  /* KST 기준 연·월·일·시·분 */
  function kstParts(ms) {
    var d = new Date(Number(ms) + KST_OFFSET);
    return {
      y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(),
      hh: d.getUTCHours(), mm: d.getUTCMinutes()
    };
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  /* ms → "YYYY-MM-DD" (KST) */
  function dayKey(ms) {
    var p = kstParts(ms);
    return p.y + "-" + pad2(p.m) + "-" + pad2(p.d);
  }

  /* "YYYY-MM-DD" → 그 날 KST 00:00 의 epoch ms */
  function dayStart(day) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ""));
    if (!m) return NaN;
    return Date.UTC(+m[1], +m[2] - 1, +m[3]) - KST_OFFSET;
  }

  /* "YYYY-MM-DD" 에 일수를 더한 날짜 키 */
  function shiftDay(day, n) {
    var start = dayStart(day);
    if (isNaN(start)) return day;
    return dayKey(start + n * DAY + HOUR);   /* +1시간: 서머타임/반올림 여유 */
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

  /* "YYYY-MM-DD" + "HHMM" → epoch ms */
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
          wall: numOrNull(rec.wall && rec.wall.temp)
        });
      }
    });
    out.sort(function (a, b) { return a.ts - b.ts; });
    return out;
  }

  /* 여러 날 점 배열을 합치고 ts 중복을 정리 */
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
        /* 같은 시각이 두 번 오면 값이 있는 쪽을 남긴다 */
        var prev = out[seen[k] - 1];
        if (prev) {
          if (prev.stand === null && p.stand !== null) prev.stand = p.stand;
          if (prev.wall === null && p.wall !== null) prev.wall = p.wall;
          if (prev.hum === null && p.hum !== null) prev.hum = p.hum;
        }
        return;
      }
      seen[k] = out.length + 1;
      out.push({ ts: p.ts, kst: p.kst, stand: p.stand, hum: p.hum, wall: p.wall });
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
    else start = dayStart(shiftDay(anchor, -6));   /* 7일 = anchor 포함 7일 */
    return { start: start, end: end, today: isToday };
  }

  function inWindow(points, win) {
    return (points || []).filter(function (p) {
      return p.ts >= win.start && p.ts <= win.end;
    });
  }

  /* 점 배열 → 한 방의 [{ts, v}] (값 없는 시각은 뺀다) */
  function series(points, room) {
    var out = [];
    (points || []).forEach(function (p) {
      var v = p[room];
      if (v === null || v === undefined) return;
      out.push({ ts: p.ts, v: Number(v) });
    });
    return out;
  }

  /* 값이 끊긴 곳에서 선을 나눈다 — [ [점...], [점...] ] */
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

  /* 축 눈금 값 목록 */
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

  function fmt1(v) {
    if (v === null || v === undefined || !isFinite(v)) return "--";
    return (Math.round(v * 10) / 10).toFixed(1);
  }

  /* 가장 가까운 시각의 점 인덱스 */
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

  /* 실시간 배지 상태: live / stale / none */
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

  function stepFor(period) { return period === "7d" ? 7 : 1; }

  /* 툴팁 문구 */
  function tipHTML(pt, tie) {
    var p = kstParts(pt.ts);
    var t = p.y + "." + pad2(p.m) + "." + pad2(p.d) + " " + pad2(p.hh) + ":" + pad2(p.mm);
    var lines = ['<div class="t">' + t + "</div>"];
    lines.push('<div><b style="color:#38bdf8">거실</b> ' +
      (pt.stand === null ? "--" : fmt1(pt.stand) + "°") +
      (pt.hum === null || pt.hum === undefined ? "" : ' <span style="color:#8fb3a8">💧' + Math.round(pt.hum) + "%</span>") + "</div>");
    lines.push('<div><b style="color:#fb923c">정호 방</b> ' +
      (pt.wall === null ? "--" : fmt1(pt.wall) + "°") + "</div>");
    return lines.join("");
  }

  /* 선 하나의 path — points 는 [{ts,v}] */
  function linePath(pts, xFor, yFor) {
    if (!pts || !pts.length) return "";
    var d = "M" + xFor(pts[0].ts).toFixed(1) + " " + yFor(pts[0].v).toFixed(1);
    for (var i = 1; i < pts.length; i++) {
      d += "L" + xFor(pts[i].ts).toFixed(1) + " " + yFor(pts[i].v).toFixed(1);
    }
    return d;
  }

  /* 가로축 눈금 — 기간 길이에 따라 개수·표기를 바꾼다 */
  function xTicks(win, period) {
    var out = [];
    var span = win.end - win.start;
    if (period === "7d") {
      var day = dayKey(win.start);
      for (var i = 0; i < 7; i++) {
        var d0 = dayStart(day);
        var p = kstParts(d0);
        out.push({ ts: d0, label: pad2(p.m) + "." + pad2(p.d) });
        day = shiftDay(day, 1);
      }
      return out;
    }
    var stepH = period === "today" ? 6 : 6;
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

  var API = {
    FB: FB, KST_OFFSET: KST_OFFSET, DAY: DAY, HOUR: HOUR, GAP_MS: GAP_MS, STALE_MS: STALE_MS,
    kstParts: kstParts, dayKey: dayKey, dayStart: dayStart, shiftDay: shiftDay,
    daysBetween: daysBetween, keyToTs: keyToTs, parseDay: parseDay, mergeDays: mergeDays,
    periodWindow: periodWindow, inWindow: inWindow, series: series, segments: segments,
    scaleFor: scaleFor, ticks: ticks, stats: stats, fmt1: fmt1, nearestIndex: nearestIndex,
    relTime: relTime, liveState: liveState, dayLabel: dayLabel, stepFor: stepFor,
    tipHTML: tipHTML, linePath: linePath, xTicks: xTicks
  };
  try { W.__homeTempTest = API; } catch (e) {}

  /* ----------------------------------------------------------------
     화면 (브라우저에서만)
     ---------------------------------------------------------------- */
  var doc = W.document;
  if (!doc || !doc.getElementById || !doc.createElement) return;

  var $ = function (id) { return doc.getElementById(id); };
  var state = {
    period: "today",
    anchor: dayKey(Date.now()),
    points: [],
    win: null,
    loading: false,
    latest: null,
    daysLoaded: {},
    firstDay: "",
    activeIdx: -1,
    geo: null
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

  function load(force) {
    if (state.loading) return Promise.resolve();
    state.loading = true;
    var days = neededDays();
    var jobs = days.map(function (day) {
      if (!force && state.daysLoaded[day]) return Promise.resolve(state.daysLoaded[day]);
      return getJSON("logs/" + day).then(function (obj) {
        var parsed = parseDay(day, obj);
        state.daysLoaded[day] = parsed;
        return parsed;
      }).catch(function () { state.daysLoaded[day] = []; return []; });
    });
    /* 오늘 데이터는 매번 새로 받는다 */
    return Promise.all(jobs)
      .then(function (arrs) {
        state.points = mergeDays(arrs);
        state.loading = false;
        return getJSON("latest").catch(function () { return null; });
      })
      .then(function (latest) {
        state.latest = latest || null;
        renderAll();
      })
      .catch(function () {
        state.loading = false;
        renderAll(true);
      });
  }

  /* 최신 값만 가볍게 확인 — 1분마다 */
  function pollLatest() {
    return getJSON("latest").then(function (latest) {
      if (!latest) return;
      var changed = !state.latest || Number(latest.ts) !== Number(state.latest.ts);
      state.latest = latest;
      if (changed) load(true); else renderNow();
    }).catch(function () {});
  }

  /* 가장 오래된 기록의 날짜 — ‹ 버튼을 언제까지 열어 둘지 정한다 */
  function loadFirstDay() {
    return W.fetch(FB + "/logs.json?shallow=true", { cache: "no-store" })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (obj) {
        if (!obj || typeof obj !== "object") return;
        var keys = Object.keys(obj).filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); }).sort();
        if (keys.length) state.firstDay = keys[0];
      })
      .catch(function () {});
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
        wall: numOrNull(l.wall && l.wall.temp)
      };
    }
    var pts = state.points;
    var fromPoints = pts.length ? pts[pts.length - 1] : null;
    /* 둘 중 더 최근 것을 쓴다 — latest 저장이 한 박자 늦어도 화면은 최신으로 */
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
      setText($("lastMeas"), p.kst || "");
      setText($("lastAgo"), " · " + relTime(p.ts, now));

      var st = liveState(p.ts, now);
      var badge = $("liveBadge");
      badge.className = "badge" + (st === "live" ? "" : st === "stale" ? " stale" : " none");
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
      setText($("lastMeas"), "--");
      setText($("lastAgo"), "");
      $("liveBadge").className = "badge none";
      setText($("liveTxt"), "대기");
    }
  }

  /* ---------------- 그래프 ---------------- */
  function renderChart() {
    var svg = $("svg");
    var box = $("chart");
    var w = Math.max(280, Math.round(box.clientWidth || 360));
    var h = Math.round(box.clientHeight || 168);
    var padL = 27, padR = 7, padT = 9, padB = 16;
    var iw = w - padL - padR, ih = h - padT - padB;

    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.setAttribute("preserveAspectRatio", "none");
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var win = state.win;
    var pts = inWindow(state.points, win);
    var sStand = series(pts, "stand");
    var sWall = series(pts, "wall");
    var allVals = sStand.map(function (p) { return p.v; }).concat(sWall.map(function (p) { return p.v; }));

    setText($("rangeLbl"), sStand.length || sWall.length
      ? fmt1(Math.min.apply(null, allVals)) + "~" + fmt1(Math.max.apply(null, allVals)) + "°"
      : "");

    var empty = $("emptyChart");
    var note = $("chartNote");
    if (!allVals.length) {
      empty.hidden = false;
      if (note) note.hidden = true;
      state.geo = null;
      return;
    }
    empty.hidden = true;

    /* 수집을 막 시작해 점이 오른쪽 끝에 몰려 있을 때 — 안내 한 줄 */
    if (note) {
      var tsList = pts.map(function (p) { return p.ts; });
      var dataSpan = tsList.length > 1 ? Math.max.apply(null, tsList) - Math.min.apply(null, tsList) : 0;
      var winSpan = Math.max(1, win.end - win.start);
      if (tsList.length >= 1 && dataSpan < winSpan * 0.15) {
        var q0 = kstParts(Math.min.apply(null, tsList));
        note.innerHTML = "<b>" + pad2(q0.hh) + ":" + pad2(q0.mm) + "부터 수집 중</b>" +
          "<br>10분마다 쌓이는 값이 선으로 이어집니다";
        note.hidden = false;
      } else {
        note.hidden = true;
      }
    }

    var span = Math.max(1, win.end - win.start);
    var xFor = function (ts) { return padL + (ts - win.start) / span * iw; };
    var sc = scaleFor(allVals, 2);
    var yFor = function (v) { return padT + (sc.max - v) / (sc.max - sc.min) * ih; };
    state.geo = { padL: padL, iw: iw, padT: padT, ih: ih, xFor: xFor, w: w, h: h, win: win };

    var NS = "http://www.w3.org/2000/svg";
    function el(name, attrs) {
      var e = doc.createElementNS(NS, name);
      for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
      return e;
    }

    /* 가로 눈금선 + 온도 눈금 */
    ticks(sc.min, sc.max, sc.step).forEach(function (v) {
      var y = yFor(v);
      svg.appendChild(el("line", { x1: padL, x2: w - padR, y1: y, y2: y, "class": "grid" }));
      var t = el("text", { x: padL - 4, y: y + 3, "class": "axis", "text-anchor": "end" });
      t.textContent = (Math.round(v * 10) / 10).toString() + "°";
      svg.appendChild(t);
    });

    /* 세로 날짜/시각 눈금 */
    xTicks(win, state.period).forEach(function (t) {
      if (t.ts < win.start - 1000 || t.ts > win.end + 1000) return;
      var x = xFor(t.ts);
      var e = el("text", { x: x, y: h - 4, "class": "axis", "text-anchor": "middle" });
      e.textContent = t.label;
      svg.appendChild(e);
    });

    /* 영역 그라데이션 */
    var defs = el("defs", {});
    [["gs", "#38bdf8"], ["gw", "#fb923c"]].forEach(function (pair) {
      var g = el("linearGradient", { id: pair[0], x1: "0", y1: "0", x2: "0", y2: "1" });
      g.appendChild(el("stop", { offset: "0%", "stop-color": pair[1], "stop-opacity": ".24" }));
      g.appendChild(el("stop", { offset: "55%", "stop-color": pair[1], "stop-opacity": ".05" }));
      g.appendChild(el("stop", { offset: "100%", "stop-color": pair[1], "stop-opacity": "0" }));
      defs.appendChild(g);
    });
    svg.appendChild(defs);

    function drawSeries(ser, color, gradId) {
      segments(ser, GAP_MS).forEach(function (seg) {
        var span = seg.length > 1 ? xFor(seg[seg.length - 1].ts) - xFor(seg[0].ts) : 0;
        /* 점이 한 곳에 몰려 있을 때는 아래를 채우지 않는다(세로 띠처럼 보임) */
        if (seg.length > 1 && span >= 24) {
          var area = linePath(seg, xFor, yFor);
          area += "L" + xFor(seg[seg.length - 1].ts).toFixed(1) + " " + (padT + ih).toFixed(1);
          area += "L" + xFor(seg[0].ts).toFixed(1) + " " + (padT + ih).toFixed(1) + "Z";
          svg.appendChild(el("path", { d: area, fill: "url(#" + gradId + ")", stroke: "none" }));
        }
        svg.appendChild(el("path", {
          d: linePath(seg, xFor, yFor), fill: "none", stroke: color, "stroke-width": "2.2",
          "stroke-linejoin": "round", "stroke-linecap": "round"
        }));
      });
      /* 점이 적을 때는 점을 찍어 준다 — 수집 첫날에도 값이 보이도록 */
      if (ser.length && ser.length <= 40) {
        ser.forEach(function (p) {
          svg.appendChild(el("circle", {
            cx: xFor(p.ts), cy: yFor(p.v), r: 2.1, fill: color, "fill-opacity": ".9"
          }));
        });
      }
    }
    drawSeries(sWall, "#fb923c", "gw");
    drawSeries(sStand, "#38bdf8", "gs");

    /* 마지막 점 강조 */
    [["stand", "#38bdf8"], ["wall", "#fb923c"]].forEach(function (pair) {
      var ser = pair[0] === "stand" ? sStand : sWall;
      if (!ser.length) return;
      var last = ser[ser.length - 1];
      svg.appendChild(el("circle", {
        cx: xFor(last.ts), cy: yFor(last.v), r: 3, fill: pair[1],
        stroke: "#071a17", "stroke-width": 1.5
      }));
    });

    /* 터치 레이어 — 세로선 + 두 점 */
    var layer = el("g", { id: "hoverLayer", opacity: "0" });
    var vline = el("line", { y1: padT, y2: padT + ih, stroke: "rgba(232,248,242,.35)",
      "stroke-width": "1", "stroke-dasharray": "3 3" });
    var dotS = el("circle", { r: 3.6, fill: "#38bdf8", stroke: "#071a17", "stroke-width": 1.5 });
    var dotW = el("circle", { r: 3.6, fill: "#fb923c", stroke: "#071a17", "stroke-width": 1.5 });
    layer.appendChild(vline); layer.appendChild(dotS); layer.appendChild(dotW);
    svg.appendChild(layer);

    var hit = el("rect", { x: padL, y: 0, width: iw, height: h, fill: "transparent",
      style: "cursor:crosshair" });
    svg.appendChild(hit);

    state.hover = { vline: vline, dotS: dotS, dotW: dotW, layer: layer, xFor: xFor, yFor: yFor };
    bindPointer(hit, padL);
  }

  function showTip(px) {
    var hov = state.hover, geo = state.geo;
    if (!hov || !geo) return;
    var win = geo.win;
    var pts = inWindow(state.points, win);
    if (!pts.length) return;
    var idx = nearestIndex(pts, px, hov.xFor);
    if (idx < 0) return;
    var p = pts[idx];
    var x = hov.xFor(p.ts);
    var svg = $("svg");
    var scaleX = svg.getBoundingClientRect().width / geo.w;

    hov.vline.setAttribute("x1", x);
    hov.vline.setAttribute("x2", x);
    if (p.stand !== null) {
      hov.dotS.setAttribute("cx", x);
      hov.dotS.setAttribute("cy", hov.yFor(p.stand));
      hov.dotS.style.display = "";
    } else hov.dotS.style.display = "none";
    if (p.wall !== null) {
      hov.dotW.setAttribute("cx", x);
      hov.dotW.setAttribute("cy", hov.yFor(p.wall));
      hov.dotW.style.display = "";
    } else hov.dotW.style.display = "none";
    hov.layer.setAttribute("opacity", "1");

    var tip = $("tip");
    tip.innerHTML = tipHTML(p, null);
    tip.classList.add("on");
    var tw = tip.offsetWidth || 120;
    var left = x * scaleX - tw / 2;
    left = Math.max(2, Math.min(left, (geo.w * scaleX) - tw - 2));
    tip.style.left = left + "px";
    tip.style.top = "6px";
    state.activeIdx = idx;
  }

  function hideTip() {
    if (state.hover) state.hover.layer.setAttribute("opacity", "0");
    $("tip").classList.remove("on");
    state.activeIdx = -1;
  }

  function bindPointer(hit, padL) {
    var svg = $("svg");
    function at(ev) {
      var rect = svg.getBoundingClientRect();
      var cx = (ev.clientX !== undefined ? ev.clientX : (ev.touches && ev.touches[0].clientX)) || 0;
      var px = (cx - rect.left) * (state.geo.w / rect.width);
      return px;
    }
    svg.addEventListener("pointerdown", function (ev) { showTip(at(ev)); });
    svg.addEventListener("pointermove", function (ev) {
      if (ev.pointerType === "mouse" || ev.buttons || ev.pressure > 0) showTip(at(ev));
    });
    svg.addEventListener("pointerup", function (ev) { showTip(at(ev)); });
    svg.addEventListener("pointerleave", function () { hideTip(); });
    svg.addEventListener("touchstart", function (ev) { if (ev.cancelable) ev.preventDefault(); showTip(at(ev)); }, { passive: false });
    svg.addEventListener("touchmove", function (ev) { showTip(at(ev)); }, { passive: true });
  }

  /* ---------------- 요약 · 표 ---------------- */
  function renderSummary() {
    var pts = inWindow(state.points, state.win);
    [["sumStand", "stand"], ["sumWall", "wall"]].forEach(function (pair) {
      var row = $(pair[0]);
      var st = stats(series(pts, pair[1]));
      var cells = row.querySelectorAll(".v");
      var vals = st ? [fmt1(st.min), fmt1(st.max), fmt1(st.avg)] : ["--", "--", "--"];
      for (var i = 0; i < cells.length; i++) {
        cells[i].innerHTML = (st ? "<span>" + vals[i] + "</span>" : "--");
      }
    });
    setText($("rowCnt"), pts.length ? pts.length + "건" : "");
  }

  function renderTable() {
    var body = $("tbody");
    var pts = inWindow(state.points, state.win);
    var recent = pts.slice(-6).reverse();
    if (!recent.length) {
      body.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--dim)">' +
        "이 기간에는 측정값이 없습니다.</td></tr>";
      return;
    }
    var showDate = state.period !== "today";
    var html = recent.map(function (p) {
      var q = kstParts(p.ts);
      var t = showDate
        ? pad2(q.m) + "." + pad2(q.d) + " " + pad2(q.hh) + ":" + pad2(q.mm)
        : pad2(q.hh) + ":" + pad2(q.mm);
      var s = p.stand === null ? '<span class="miss">--</span>' : fmt1(p.stand);
      var wv = p.wall === null ? '<span class="miss">--</span>' : fmt1(p.wall);
      return "<tr><td>" + t + "</td><td>" + s + "</td><td>" + wv + "</td></tr>";
    }).join("");
    body.innerHTML = html;
  }

  function renderChrome() {
    var chips = $("chips").querySelectorAll(".chip");
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute("aria-selected", chips[i].getAttribute("data-period") === state.period ? "true" : "false");
    }
    var now = Date.now();
    setText($("dateLbl"), dayLabel(state.anchor, now));
    $("nextDay").disabled = state.anchor >= dayKey(now);
    $("prevDay").disabled = !state.firstDay || state.anchor <= state.firstDay;
  }

  function renderAll(isError) {
    state.win = periodWindow(state.period, state.anchor, Date.now());
    renderChrome();
    renderNow();
    renderChart();
    renderSummary();
    renderTable();
    if (isError) setText($("subLine"), "불러오지 못했습니다 — 🔄 새로고침을 눌러 주세요.");
  }

  /* ---------------- 이벤트 ---------------- */
  function bind() {
    $("chips").addEventListener("click", function (ev) {
      var b = ev.target.closest ? ev.target.closest(".chip") : null;
      if (!b) return;
      state.period = b.getAttribute("data-period");
      state.daysLoaded = {};
      hideTip();
      load(true);
    });
    $("prevDay").addEventListener("click", function () {
      state.anchor = shiftDay(state.anchor, -stepFor(state.period));
      state.daysLoaded = {};
      hideTip();
      load(true);
    });
    $("nextDay").addEventListener("click", function () {
      var today = dayKey(Date.now());
      var next = shiftDay(state.anchor, stepFor(state.period));
      if (next > today) next = today;
      if (next === state.anchor) return;
      state.anchor = next;
      state.daysLoaded = {};
      hideTip();
      load(true);
    });
    $("btnRefresh").addEventListener("click", function () {
      var b = $("btnRefresh");
      b.classList.add("on");
      b.textContent = "⏳";
      hideTip();
      state.daysLoaded = {};
      loadFirstDay();
      load(true).then(function () {
        b.classList.remove("on");
        b.textContent = "🔄 새로고침";
      });
    });

    /* 설치 — 설치 창을 띄울 수 있으면 바로, 아니면 안내 시트 */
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

    doc.addEventListener("visibilitychange", function () {
      if (doc.visibilityState === "visible") pollLatest();
    });
    W.addEventListener("resize", function () { renderChart(); });
    W.addEventListener("orientationchange", function () {
      setTimeout(function () { renderChart(); }, 250);
    });

    W.setInterval(pollLatest, 60 * 1000);
    W.setInterval(function () {
      if (doc.visibilityState === "visible") { state.daysLoaded = {}; load(true); }
    }, 5 * 60 * 1000);
  }

  function init() {
    bind();
    loadFirstDay();
    load(true);
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();
