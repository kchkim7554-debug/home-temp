#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""우리집 실내온도 — 전체 검사 (Node 없이 QuickJS)

실행: python3 test/run_quickjs.py      (저장소 루트에서)
  · test/*.test.js  — app.js · pwa.js 의 순수 함수 검사 (네트워크·DB 접속 없음)
  · index.html / manifest.json / version.json / sw.js / 워크플로 정적 검사
  · scripts/collect.py --selftest — 수집 스크립트 로직 검사

DB에는 아무것도 쓰지 않는다.
"""
import json
import os
import re
import subprocess
import sys

try:
    import quickjs
except ImportError:
    sys.exit("quickjs 모듈이 필요합니다: pip install quickjs")

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

PY_PASS = 0
PY_FAIL = 0
OUT = []


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def check(name, cond, extra=""):
    global PY_PASS, PY_FAIL
    if cond:
        PY_PASS += 1
        OUT.append("  ✓ " + name)
    else:
        PY_FAIL += 1
        OUT.append("  ✗ " + name + ("  → " + str(extra) if extra else ""))


def run_js_tests():
    ctx = quickjs.Context()
    ctx.eval("""
    globalThis.__LOG = [];
    globalThis.console = {
      log: function () {
        var a = [];
        for (var i = 0; i < arguments.length; i++) a.push(String(arguments[i]));
        globalThis.__LOG.push(a.join(" "));
      },
      warn: function () {}, error: function () {}
    };
    globalThis.__HOME_TEMP_TEST_FAIL = 0;
    """)
    ctx.eval(read("app.js"))     # DOM 없음 → 순수 함수만 노출
    ctx.eval(read("pwa.js"))
    for name in ("app.test.js", "pwa.test.js"):
        ctx.eval(read(os.path.join("test", name)))
        print(ctx.eval("globalThis.__LOG.join('\\n')"))
        ctx.eval("globalThis.__LOG = [];")
    return ctx.eval("globalThis.__HOME_TEMP_TEST_FAIL"), ctx


def check_shell():
    html = read("index.html")
    check("제목 🏠 우리집 실내온도", "우리집 실내온도" in html and "🏠" in html)
    check("실시간 배지", 'id="liveBadge"' in html and "실시간" in html)
    check("📲 설치 버튼", 'id="btnInstall"' in html and "📲 설치" in html)
    check("🔄 새로고침 버튼", 'id="btnRefresh"' in html and "새로고침" in html)
    check("현재 온도 카드 2개", 'id="standTemp"' in html and 'id="wallTemp"' in html)
    check("거실 · 스탠드 표시", "거실" in html and "스탠드" in html)
    check("정호 방 · 벽걸이 표시", "정호 방" in html and "벽걸이" in html)
    check("거실 습도 자리", 'id="standHum"' in html and "습도" in html)
    check("마지막 측정 시각", 'id="lastMeas"' in html)
    check("기간 칩 오늘·24시간·7일", all(('data-period="%s"' % p) in html for p in ("today", "24h", "7d")))
    check("기간 칩 15일·30일", all(('data-period="%s"' % p) in html for p in ("15d", "30d"))
          and "15일" in html and "30일" in html)
    check("15일·30일 칩은 첫 화면·통계 화면 둘 다",
          html.count('data-period="15d"') == 2 and html.count('data-period="30d"') == 2,
          (html.count('data-period="15d"'), html.count('data-period="30d"')))
    check("날짜 탐색 ‹ ›", 'data-nav="-1"' in html and 'data-nav="1"' in html and "‹" in html and "›" in html)
    check("온도 그래프", 'id="svgTemp"' in html and 'id="chartTemp"' in html)
    check("습도 그래프(거실)", 'id="svgHum"' in html and 'id="chartHum"' in html and "거실 습도" in html)
    check("습도 범례에 (스탠드)", "(스탠드)" in html)
    check("툴팁 요소 2개", 'id="tipTemp"' in html and 'id="tipHum"' in html)
    check("통계 화면 분리", 'id="viewDetail"' in html and 'id="viewHome"' in html and "hidden" in html)
    check("통계 이동 버튼", 'data-go="detail"' in html and "통계 · 측정 기록 보기" in html)
    check("뒤로가기 버튼", 'id="btnBack"' in html)
    check("습도 요약 행", 'id="sumHum"' in html)
    check("표 4열(습도 포함)", "<th>습도 %</th>" in html)
    check("거실 미세먼지 자리", 'id="standAir"' in html and "미세먼지" in html)
    check("미세먼지 그래프 카드", 'id="svgPM"' in html and 'id="chartPM"' in html
          and "PM2.5" in html and "PM1.0" in html)
    check("미세먼지 툴팁 요소", 'id="tipPM"' in html)
    check("PM2.5 요약 행", 'id="sumPM"' in html and "PM2.5 ㎍/㎥" in html)
    check("표에 PM10·PM2.5 열", "<th>PM10</th>" in html and "<th>PM2.5</th>" in html)
    check("미세먼지 그래프 높이 고정", bool(re.search(r"#chartPM\{[^}]*height:\s*\d+px", html)))
    check("민트 배경", "--bg:#e6faf5" in html and "--mintsoft" in html)
    check("요약(최저·최고·평균)", "최저" in html and "최고" in html and "평균" in html)
    check("최근 측정 표", 'id="tbody"' in html and "최근 측정" in html)
    check("월별 측정 기록 리스트", 'id="monthList"' in html and "측정 기록" in html and 'id="monthCnt"' in html)
    check("달을 누르면 열리는 한 달 기록 카드", 'id="cardMonth"' in html and 'id="monthTitle"' in html
          and 'id="cardMonth" hidden' in html)
    check("월 목록으로 돌아가는 버튼", 'id="btnMonthList"' in html and "월 목록" in html)
    check("달 항목은 누를 수 있는 리스트(data-month)", 'data-month="' in read("app.js"))
    check("일자 구분 줄 스타일", bool(re.search(r"tr\.daysep td\{[^}]*", html)))
    check("설치 안내 시트", 'id="installSheet"' in html and 'id="installGuide"' in html)
    check("manifest 연결", 'rel="manifest" href="manifest.json"' in html)
    check("app.js · pwa.js 연결", 'src="app.js"' in html and 'src="pwa.js"' in html)
    check("HT_APP_VERSION = 20261220a", 'HT_APP_VERSION = "20261220a"' in html)
    check("theme-color", 'name="theme-color"' in html)
    check("모바일 뷰포트", 'name="viewport"' in html and "width=device-width" in html)
    check("뷰포트가 확대·축소를 막지 않음",
          "maximum-scale" not in html and "user-scalable" not in html,
          "maximum-scale / user-scalable 가 있으면 핀치 줌이 막힙니다")
    check("그래프 touch-action 에 pinch-zoom 허용",
          bool(re.search(r"\.chart svg\{[^}]*touch-action:[^;}]*pinch-zoom", html)),
          re.search(r"\.chart svg\{[^}]*\}", html))
    check("html·body 에 touch-action 없음",
          not re.search(r"html,\s*body\{[^}]*touch-action", html))

    # ── 레이아웃: 첫 화면은 한 화면을 꽉 채우고, 통계 화면은 표 안쪽만 스크롤 ──
    def rule(sel):
        m = re.search(re.escape(sel) + r"\{([^}]*)\}", html)
        return m.group(1) if m else ""

    app_rule = rule(".app")
    bar_rule = rule(".bar")
    chip_rule = rule(".chip")
    check("기간 바가 좁은 화면에서 줄을 바꿔 다섯 칩이 잘리지 않는다",
          "flex-wrap:wrap" in bar_rule and "gap:5px 6px" in bar_rule, bar_rule)
    check("칩 글자는 줄바꿈 없이 11px",
          "font-size:11px" in chip_rule and "white-space:nowrap" in chip_rule
          and "padding:5px 7px" in chip_rule, chip_rule)
    check("앱이 화면 높이를 그대로 쓴다(100dvh)", "height:100dvh" in html and "min-height:100dvh" in html)
    check("앱·화면이 세로 flex 로 높이를 채운다",
          "display:flex" in app_rule and "flex-direction:column" in app_rule and
          "flex-direction:column" in rule(".view"), app_rule)
    check("첫 화면 그래프 카드가 줄어들지 않는다(눈금이 다음 카드를 침범하지 않게)",
          "flex:0 0 auto" in rule(".chartcard") and "flex:1 0 auto" in rule(".chartcard.grow"),
          rule(".chartcard"))
    chk_padb = re.search(r"padB = (\d+)", read("app.js"))
    check("그래프 아래 여백으로 세로 눈금과 시간 눈금을 떼어 놓는다",
          bool(chk_padb) and int(chk_padb.group(1)) >= 20, chk_padb.group(0) if chk_padb else "")
    temp_rule = rule("#chartTemp")
    check("온도 그래프가 남는 세로 공간을 차지(flex:1)", "flex:1 1 auto" in temp_rule, temp_rule)
    check("온도 그래프에 고정 height 없음",
          not re.search(r"(^|;|\s)height:\s*\d", temp_rule), temp_rule)
    hum_rule = rule("#chartHum")
    check("습도 그래프는 기존 고정 높이 유지",
          bool(re.search(r"(^|;|\s)height:\s*\d+px", hum_rule)), hum_rule)
    check("키우는 카드는 온도 그래프 하나뿐",
          'class="card chartcard grow"' in html and html.count("chartcard grow") == 1)
    check("버튼·문구가 두 그래프보다 아래",
          html.rfind('id="chartHum"') < html.rfind('id="btnDetail"') < html.rfind('class="s-foot"'))

    check("통계 표 스크롤 영역", 'id="tableScroll"' in html and 'id="tableWrap"' in html)
    sc_rule = rule(".tablescroll")
    check("표 본문만 세로 스크롤",
          "overflow-y:auto" in sc_rule and "-webkit-overflow-scrolling:touch" in sc_rule, sc_rule)
    check("표 머리글은 스크롤해도 위에 고정", bool(re.search(r"th\{[^}]*position:sticky", html)))
    check("표 머리글 배경이 행을 덮는다(border-collapse:separate)",
          bool(re.search(r"table\{[^}]*border-collapse:separate", html))
          or "border-collapse:collapse" not in html,
          "collapse 상태에서는 고정 머리글 뒤로 행이 비쳐 보입니다")
    check("통계 화면 하단 버튼 고정(sticky bottom)",
          'class="gobtn bottombar"' in html and "position:sticky" in rule(".bottombar"))
    check("외부 스크립트 없음(CDN 미사용)", not re.search(r'<script[^>]+src="https?://', html))

    # ── 전력·가스비 화면 (2026-12-20) ──
    appjs = read("app.js")
    check("전력·가스비 버튼", 'id="btnCost"' in html and 'data-go="cost"' in html and "전력 · 가스비" in html)
    check("전력·가스비 화면", 'id="viewCost"' in html and 'id="viewCost" hidden' in html)
    check("일일·년월 탭", 'data-costtab="daily"' in html and 'data-costtab="monthly"' in html
          and "일일" in html and "년월" in html)
    check("일일 기간 칩 5개", all(('data-cperiod="%s"' % p) in html for p in ("today", "24h", "7d", "15d", "30d")))
    check("일일 그래프·툴팁", 'id="svgCostDaily"' in html and 'id="chartCostDaily"' in html
          and 'id="tipCostDaily"' in html)
    check("일일 리스트 열(월일·전력·가스·계·비고)",
          all(k in html for k in ("<th>월일</th>", "<th>전력</th>", "<th>가스</th>", "<th>계</th>", "<th>비고</th>")))
    check("년월 기준 칩(합계·전력·가스)", all(('data-cbasis="%s"' % k) in html for k in ("sum", "elec", "gas")))
    check("년월 그래프·툴팁", 'id="svgCostYear"' in html and 'id="chartCostYear"' in html
          and 'id="tipCostYear"' in html)
    check("년월 표 1~12월 + 연도 행", all(("<th>%d월</th>" % m) in html for m in range(1, 13))
          and 'id="costYearBody"' in html)
    check("전력·가스비 그래프 높이 고정",
          bool(re.search(r"#chartCostDaily\{[^}]*height:\s*\d+px", html))
          and bool(re.search(r"#chartCostYear\{[^}]*height:\s*\d+px", html)))
    check("app — 전력·가스비 자료 읽기(fetchUtility)",
          "function fetchUtility" in appjs and "/emis_power/latest.json" in appjs
          and "/kyle_gas/monthly_history.json" in appjs and "/kyle_gas/readings.json" in appjs)
    check("app — 전력·가스비 순수 함수",
          all(k in appjs for k in ("function elecDaily", "function gasDaily", "function snapBuckets",
                                 "function costYears", "function moneyScale")))
    check("app — 전력·가스비 일별 배분·가스 보간",
          "info.won * r[1] / tot" in appjs and "function gasBillForUsage" in appjs)
    check("app — 전력·가스비 주소(#/cost)", '"#/cost"' in appjs and 'h.indexOf("#/cost") === 0' in appjs)
    check("app — 전력·가스비 그리기·다시 그리기",
          "function renderCost" in appjs and "function drawMoneyChart" in appjs and "renderCost()" in appjs)
    check("app — 전력·가스비 가스는 일 단위(시간별 균등 배분 안내)",
          "24시간 균등 배분" in appjs and "가스비" in html)

    man = json.loads(read("manifest.json"))
    check("manifest 이름", man.get("name") == "우리집 실내온도", man.get("name"))
    check("manifest scope/start_url 이 /home-temp/",
          man.get("scope") == "/home-temp/" and man.get("start_url") == "/home-temp/")
    check("manifest standalone", man.get("display") == "standalone")
    check("manifest 아이콘 192·512·maskable", len(man.get("icons", [])) == 3)

    ver = json.loads(read("version.json"))
    check("version.json = 20261220a", ver.get("version") == "20261220a", ver.get("version"))
    check("버전 네 곳 일치(html·sw·pwa.js·version.json)",
          'const VERSION = "20261220a"' in read("sw.js") and 'FALLBACK_VERSION = "20261220a"' in read("pwa.js"))

    sw = read("sw.js")
    check("sw — 캐시 없는 패스스루", 'fetch(req, { cache: "no-store" })' in sw)
    check("sw — SKIP_WAITING 만 넘겨받기", 'self.skipWaiting()' in sw and '"SKIP_WAITING"' in sw)
    check("sw — 설치 때 자동 교체하지 않음", 'self.addEventListener("install"' in sw and sw.count("skipWaiting()") == 1)
    check("sw — clients.claim", "self.clients.claim()" in sw)

    app = read("app.js")
    check("app — Firebase /board/home_temp 사용", "/board/home_temp" in app)
    check("app — logs/{날짜} 읽기", '"logs/" + day' in app)
    check("app — latest 읽기", 'getJSON("latest")' in app)
    check("app — 툴팁 두 방 온도", "tipHTML" in app and "정호 방" in app)
    check("app — 습도 툴팁", "tipHumHTML" in app and "거실 습도" in app)
    check("app — 미세먼지 파싱(pm10·pm25·pm1·air_level)",
          all(k in app for k in ("rec.stand.pm10", "rec.stand.pm25", "rec.stand.pm1", "air_level")))
    check("app — 미세먼지 3선 그래프",
          'room: "pm10"' in app and 'room: "pm25"' in app and 'room: "pm1"' in app)
    check("app — 청정도·미세먼지 표시 함수",
          "function airLabel" in app and "function pmText" in app and "function tipPMHTML" in app)
    check("app — 미세먼지 그래프도 다시 그린다",
          app.count("drawChart(\"pm\")") >= 3)
    check("app — 선 끊김 기준이 수집 지연을 잇도록 넓어짐(45분 기준 아님)",
          "45 * 60 * 1000" not in app and "function gapLimitFor" in app,
          "그리기가 gapLimitFor(기간) 기준을 쓰는지 확인")
    check("app — 그리기가 기간별 끊김 기준을 쓴다", "segments(ser, gapLimitFor(state.period))" in app)
    check("app — 표 건수 상한(300건) 없음",
          "ROW_LIMIT" not in app and "생략</td>" not in app and "이전 '" not in app,
          "남아 있으면 오래된 기록이 잘립니다")
    check("app — 한 달 전체를 제한 없이 그린다",
          "function tableRows" in app and "slice(0, shown)" not in app)
    check("app — 달별 묶음·요약(monthIndex)",
          "function monthIndex" in app and "function monthLabel" in app and "function groupByDay" in app)
    check("app — 저장된 날짜 전부를 받아 달을 센다",
          "function ensureDays" in app and "function loadMonths" in app and "shallow=true" in app)
    check("app — 달을 주소로 기억(#/stats/2026-11)",
          '"#/stats/" + key' in app and r"#\/stats\/(\d{4}-\d{2})$" in app)
    check("app — 월 목록 복귀·달 열기",
          "function openMonth" in app and "function closeMonth" in app and 'closest("[data-month]")' in app)
    check("app — 표 스크롤 안내(data-more)",
          "function moreBelow" in app and 'wrap.setAttribute("data-more"' in app)
    check("app — 화면을 오갈 때 그래프를 다시 그린다",
          app.count("drawChart(\"hum\")") >= 3)
    check("app — 15일·30일 기간을 안다",
          all(k in app for k in ('period === "15d"', 'period === "30d"')))
    check("app — 15일·30일 세로축 끊김 기준 12시간",
          'period === "7d" || period === "15d" || period === "30d"' in app)
    check("app — 15일·30일 날짜 이동 간격",
          'if (period === "15d") return 15;' in app and 'if (period === "30d") return 30;' in app)
    check("app — 15일·30일 눈금 간격(3일·6일)",
          'period === "30d" ? 30 : period === "15d" ? 15 : 7' in app
          and 'period === "30d" ? 6 : period === "15d" ? 3 : 1' in app)
    # ── 첫 화면 로딩 속도 — 월별 기록을 미리 받지 않고, 받은 날은 다시 받지 않는다 ──
    def block(fn):
        i = app.find("function " + fn + "(")
        if i < 0:
            return ""
        j = app.find("\n  }", i)
        return app[i:j] if j > i else ""

    init_src = block("init")
    setview_src = block("setView")
    check("app — 첫 화면에서 월별 기록(loadMonths)을 미리 받지 않는다",
          bool(init_src) and "loadMonths" not in init_src, init_src.strip())
    check("app — 첫 화면은 캐시가 비었으니 load(false)로 시작",
          "load(false)" in init_src, init_src.strip())
    check("app — 통계 화면(setView detail)에 들어올 때 loadMonths",
          "loadMonths()" in setview_src and 'view === "detail"' in setview_src,
          setview_src.strip()[:200])
    check("app — force 새로고침은 오늘만 재조회",
          'var forceSet = force ? [today] : [];' in app)
    check("app — 받은 날은 캐시를 재사용(daysLoaded)",
          "!state.daysLoaded[d]" in app and "function ensureDays" in app)
    check("app — reloadAll(force)가 힘을 받는다",
          "function reloadAll(force)" in app and "load(!!force)" in app)
    check("app — 🔄 새로고침은 강제 재조회", "reloadAll(true)" in app)
    check("app — 개인 이름 하드코딩 없음", "카일" not in app and "김기춘" not in app)
    check("index.html — 개인 이름 없음", "카일" not in html and "김기춘" not in html)

    # ── 핀치 줌(두 손가락 확대·축소) 보장 ──
    chart_bind = re.search(r"function bindChart\([^\n]*\n(?:.*?)\n  \}", app, re.S)
    body = chart_bind.group(0) if chart_bind else ""
    check("app — 그래프 터치 핸들러에 preventDefault 없음",
          bool(body) and ".preventDefault(" not in body,
          "그래프 터치에서 preventDefault 를 부르면 핀치 줌이 막힙니다")
    check("app — 터치 리스너가 passive", "{ passive: true }" in body)
    check("app — 한 손가락만 툴팁(tipGestureAllowed)",
          "tipGestureAllowed" in app and "ev.touches.length === 1" in app)
    check("app — 두 손가락이면 툴팁을 거둠",
          "ev.touches.length !== 1" in body and "hideTip(name); return;" in body)
    check("app — 두 번째 손가락 포인터는 무시", "isPrimary === false" in app)

    wf = read(".github/workflows/collect.yml")
    check("워크플로 cron */10", "cron: '*/10 * * * *'" in wf)
    check("워크플로 수동 실행", "workflow_dispatch" in wf)
    check("워크플로 THINQ_PAT secret", "secrets.THINQ_PAT" in wf)
    check("워크플로 collect.py 실행", "scripts/collect.py" in wf)
    check("워크플로 selftest", "--selftest" in wf)
    check("워크플로에 PAT 평문 없음", "thinqpat_" not in wf)
    collector = read("scripts/collect.py")
    check("수집기 — 미세먼지·청정도 파싱",
          "def parse_air" in collector and '"PM10"' in collector and '"PM2"' in collector
          and '"PM1"' in collector and "totalPollutionLevel" in collector)
    check("수집기 — INVALID·더미값 제외",
          '"INVALID"' in collector and "require_level" in collector)
    check("저장소 어디에도 PAT 평문 없음",
          not any("thinqpat_" in read(p) for p in ("app.js", "index.html", "pwa.js", "sw.js",
                                                   "scripts/collect.py", "README.md")))

    r = subprocess.run([sys.executable, "scripts/collect.py", "--selftest"],
                       cwd=ROOT, capture_output=True, text=True)
    lines = [ln for ln in r.stdout.splitlines() if ln.strip().startswith(("✓", "✗"))]
    check("collect.py 자체 검사 %d항목 통과" % len(lines), r.returncode == 0 and len(lines) >= 22,
          r.stdout[-300:] + r.stderr[-200:])


def main():
    js_fail, ctx = run_js_tests()
    check_shell()
    print("\n".join(OUT))
    print()
    total_pass = PY_PASS
    print("── 요약 ────────────────────────────")
    print("  JS 테스트 실패: %d" % js_fail)
    print("  정적 검사: %d 통과 / %d 실패" % (total_pass, PY_FAIL))
    bad = js_fail + PY_FAIL
    if bad:
        print("\n✗ 실패 %d건" % bad)
        return 1
    print("\n✓ 전부 통과")
    return 0


if __name__ == "__main__":
    sys.exit(main())
