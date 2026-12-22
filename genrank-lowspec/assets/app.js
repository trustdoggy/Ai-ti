/* 저사양 게임 검진소 — 홈 검진기 스크립트 (정적 데이터, 서버 호출 없음) */
(function () {
  "use strict";

  function byId(id) { return document.getElementById(id); }
  function showJsError(msg) {
    var n = byId("js-error");
    if (n) { n.textContent = msg; n.hidden = false; }
  }

  var dataEl = byId("clinic-data");
  if (!dataEl) return;
  var DATA;
  try { DATA = JSON.parse(dataEl.textContent); }
  catch (e) { showJsError("검진 데이터를 읽지 못했습니다. 페이지를 새로고침해 주세요."); return; }
  if (!DATA || !DATA.games) return;

  var GAMES = DATA.games;
  var DEFAULTS = DATA.default || { ram_gb: 8, storage_gb: 30, budget: "all", ko_only: false, coop_only: false, sort: "rank" };
  var VALID = { ram: [4, 8, 16], storage: [10, 30, 100], budget: ["all", "free", "5000", "10000"], sort: ["rank", "price", "ram"] };

  var state = {
    ram: DEFAULTS.ram_gb,
    storage: DEFAULTS.storage_gb,
    budget: DEFAULTS.budget,
    ko: !!DEFAULTS.ko_only,
    coop: !!DEFAULTS.coop_only,
    sort: DEFAULTS.sort,
    q: ""
  };

  // URL 쿼리에서 설정을 읽는다 (공유 링크용)
  try {
    var q = new URLSearchParams(window.location.search);
    if (VALID.ram.indexOf(Number(q.get("ram"))) >= 0) state.ram = Number(q.get("ram"));
    if (VALID.storage.indexOf(Number(q.get("storage"))) >= 0) state.storage = Number(q.get("storage"));
    if (q.get("budget") && VALID.budget.indexOf(q.get("budget")) >= 0) state.budget = q.get("budget");
    if (q.get("sort") && VALID.sort.indexOf(q.get("sort")) >= 0) state.sort = q.get("sort");
    if (q.get("ko") === "1") state.ko = true;
    if (q.get("coop") === "1") state.coop = true;
    if (q.get("q")) state.q = q.get("q").slice(0, 40);
  } catch (e) { /* 구형 브라우저: 기본값 유지 */ }

  var rows = {};
  Array.prototype.forEach.call(document.querySelectorAll(".game[data-slug]"), function (el) {
    rows[el.getAttribute("data-slug")] = el;
  });
  var list = byId("game-list");

  function verdict(g) {
    if (g.status !== "steam") {
      if (g.status === "other_platform") return { code: "na", cls: "na", label: "스팀 밖", detail: g.platform || "스팀 상점 밖 게임" };
      if (g.status === "series") return { code: "na", cls: "na", label: "시리즈", detail: "대표작 특정 불가" };
      return { code: "na", cls: "na", label: "확인 불가", detail: "스팀 정보 없음" };
    }
    var r = g.ram_mb, s = g.storage_mb;
    if (r == null && s == null) return { code: "unknown", cls: "unknown", label: "사양 미표기", detail: "스팀에 최소 사양이 적혀 있지 않음" };
    var ramOk = (r == null) || (r <= state.ram * 1024);
    var stOk = (s == null) || (s <= state.storage * 1024);
    if (ramOk && stOk) return { code: "pass", cls: "pass", label: "합격", detail: "최소 사양 충족 (메모리·저장 공간 기준)" };
    if (!ramOk && !stOk) return { code: "fail", cls: "fail", label: "부적합", detail: "메모리·저장 공간 모두 부족" };
    if (!ramOk) return { code: "fail", cls: "fail", label: "메모리 부족", detail: "최소 메모리 " + g.ram_text + " 필요" };
    return { code: "fail", cls: "fail", label: "저장 공간 부족", detail: "최소 저장 공간 " + g.storage_text + " 필요" };
  }

  function passFilter(g) {
    if (state.q) {
      var needle = state.q.toLowerCase();
      if (g.name.toLowerCase().indexOf(needle) < 0) return false;
    }
    if (state.budget === "free") {
      if (!(g.status === "steam" && g.price_known && g.price === 0)) return false;
    } else if (state.budget === "5000") {
      if (!(g.status === "steam" && g.price_known && g.price != null && g.price <= 5000)) return false;
    } else if (state.budget === "10000") {
      if (!(g.status === "steam" && g.price_known && g.price != null && g.price <= 10000)) return false;
    }
    if (state.ko && !(g.status === "steam" && g.ko)) return false;
    if (state.coop && !(g.status === "steam" && g.coop)) return false;
    return true;
  }

  function sortValue(g) {
    if (state.sort === "price") {
      if (!(g.status === "steam" && g.price_known && g.price != null)) return 1e15;
      return g.price;
    }
    if (state.sort === "ram") {
      if (g.status !== "steam" || g.ram_mb == null) return 1e15;
      return g.ram_mb;
    }
    return g.order;
  }

  function fmtWon(n) {
    if (n == null) return "가격 정보 없음";
    return "₩" + Number(n).toLocaleString("ko-KR");
  }

  function setPressed() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-ram]"), function (b) {
      b.setAttribute("aria-pressed", String(Number(b.getAttribute("data-ram")) === state.ram));
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-storage]"), function (b) {
      b.setAttribute("aria-pressed", String(Number(b.getAttribute("data-storage")) === state.storage));
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-budget]"), function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-budget") === state.budget));
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-toggle]"), function (b) {
      var k = b.getAttribute("data-toggle");
      b.setAttribute("aria-pressed", String(k === "ko" ? state.ko : state.coop));
    });
    var sel = byId("sort");
    if (sel) sel.value = state.sort;
    var qi = byId("q");
    if (qi && qi.value !== state.q) qi.value = state.q;
  }

  function syncUrl() {
    try {
      if (!window.history || !window.history.replaceState) return;
      var p = new URLSearchParams();
      if (state.ram !== DEFAULTS.ram_gb) p.set("ram", state.ram);
      if (state.storage !== DEFAULTS.storage_gb) p.set("storage", state.storage);
      if (state.budget !== DEFAULTS.budget) p.set("budget", state.budget);
      if (state.ko) p.set("ko", "1");
      if (state.coop) p.set("coop", "1");
      if (state.sort !== DEFAULTS.sort) p.set("sort", state.sort);
      if (state.q) p.set("q", state.q);
      var qs = p.toString();
      var url = window.location.pathname + (qs ? "?" + qs : "");
      window.history.replaceState(null, "", url);
    } catch (e) { /* 무시 */ }
  }

  function apply() {
    var shown = [];
    var counts = { pass: 0, fail: 0, na: 0, unknown: 0 };
    var dealCount = 0, dealSum = 0, passCount = 0;

    GAMES.forEach(function (g) {
      var el = rows[g.slug];
      if (!el) return;
      var v = verdict(g);
      var ok = passFilter(g);
      el.classList.toggle("is-hidden", !ok);
      var stamp = el.querySelector(".stamp");
      if (stamp) {
        stamp.className = "stamp " + v.cls;
        stamp.textContent = v.label;
      }
      var vd = el.querySelector(".vd");
      if (vd) vd.textContent = v.detail;
      if (ok) {
        shown.push(g);
        if (v.code === "pass") {
          counts.pass++; passCount++;
          if (g.status === "steam" && g.discount > 0 && g.price != null) { dealCount++; dealSum += g.price; }
        } else if (v.code === "fail") counts.fail++;
        else if (v.code === "unknown") counts.unknown++;
        else counts.na++;
      }
    });

    shown.sort(function (a, b) { return sortValue(a) - sortValue(b) || a.order - b.order; });
    if (list) {
      shown.forEach(function (g) { var el = rows[g.slug]; if (el) list.appendChild(el); });
    }

    // 상단 요약
    var kEl = byId("sum-h");
    if (kEl) kEl.textContent = "검진 결과 · " + state.ram + "GB · 저장 " + state.storage + "GB";
    var big = byId("sum-big");
    if (big) {
      big.textContent = "";
      var lead = document.createElement("span");
      lead.textContent = state.ram + "GB · 저장 " + state.storage + "GB 노트북에서 돌아가는 게임 ";
      var num = document.createElement("b");
      num.textContent = String(counts.pass) + "개";
      var tail = document.createElement("span");
      tail.className = "u";
      tail.textContent = " / 조건에 맞는 " + shown.length + "개 중";
      big.appendChild(lead); big.appendChild(num); big.appendChild(tail);
    }
    var sub = byId("sum-sub");
    if (sub) {
      sub.textContent = "";
      var parts = [];
      if (counts.fail > 0) parts.push("부적합 " + counts.fail + "개");
      if (counts.na > 0) parts.push("스팀 밖·확인 불가 " + counts.na + "개");
      if (counts.unknown > 0) parts.push("사양 미표기 " + counts.unknown + "개");
      parts.push("지금 할인 중인 통과 게임 " + dealCount + "개 (합계 " + fmtWon(dealSum) + ")");
      var s1 = document.createElement("span");
      s1.textContent = parts.slice(0, Math.max(0, parts.length - 1)).join(" · ") + (parts.length > 1 ? " · " : "");
      var s2 = document.createElement("b");
      s2.textContent = parts[parts.length - 1];
      sub.appendChild(s1); sub.appendChild(s2);
    }
    var bars = byId("sum-bars");
    if (bars) {
      var total = Math.max(1, shown.length);
      var defs = [["", counts.pass], ["f", counts.fail], ["n", counts.na], ["u", counts.unknown]];
      bars.textContent = "";
      defs.forEach(function (d) {
        if (!d[1]) return;
        var i = document.createElement("i");
        i.className = d[0];
        i.style.width = (d[1] / total * 100).toFixed(2) + "%";
        bars.appendChild(i);
      });
    }
    ["pass", "fail", "na", "unknown"].forEach(function (k) {
      var e = byId("lg-" + k);
      if (e) e.textContent = String(counts[k]);
    });
    var cnt = byId("shown-count");
    if (cnt) cnt.textContent = "전체 " + GAMES.length + "개 중 " + shown.length + "개 표시";

    var empty = byId("verdict-empty");
    if (empty) empty.hidden = shown.length !== 0;

    setPressed();
    syncUrl();
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-ram]"), function (b) {
      b.addEventListener("click", function () { state.ram = Number(b.getAttribute("data-ram")); apply(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-storage]"), function (b) {
      b.addEventListener("click", function () { state.storage = Number(b.getAttribute("data-storage")); apply(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-budget]"), function (b) {
      b.addEventListener("click", function () { state.budget = b.getAttribute("data-budget"); apply(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-toggle]"), function (b) {
      b.addEventListener("click", function () {
        if (b.getAttribute("data-toggle") === "ko") state.ko = !state.ko; else state.coop = !state.coop;
        apply();
      });
    });
    var sel = byId("sort");
    if (sel) sel.addEventListener("change", function () { state.sort = sel.value; apply(); });
    var qi = byId("q");
    if (qi) qi.addEventListener("input", function () { state.q = qi.value.trim(); apply(); });

    Array.prototype.forEach.call(document.querySelectorAll("[data-suggest]"), function (b) {
      b.addEventListener("click", function () {
        var s = b.getAttribute("data-suggest");
        if (s === "all") state.budget = "all";
        if (s === "big") { state.ram = 16; state.storage = 100; }
        if (s === "noko") state.ko = false;
        if (s === "nocoop") state.coop = false;
        if (s === "clearq") state.q = "";
        apply();
      });
    });
  }

  try { bind(); apply(); }
  catch (e) {
    if (window.console && console.error) console.error(e);
    showJsError("검진 결과를 계산하지 못했습니다. 새로고침하거나 잠시 후 다시 시도해 주세요.");
  }
})();
