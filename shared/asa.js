/* 朝の日課の記録と、売上金の回収（2026-12-06・竹本さんの指示）。
   朝の日課の画面（cash/index.html）と、店長の「売上金」の画面（cash/admin.html）が使う。

   置き場所は meta（SQL を足さずに済む。棚卸しと同じやり方）。店長用キーが要る。
     "asa:2026-12" … その月の朝の日課 {v:1, d:{"2026-12-06": 日の記録}}
     日の記録 {staff:{v:"ケイキ",at}, done:{light:{t:"08:12",at}, …},
               reg:{total,counts,at}, spare:{…}, uri:{total,counts,exp,at}}
       at はミリ秒。2台の iPad から送られても、項目ごとに新しいほうを採る。
       チェックを外したときは done[k]={t:"",at} を送る（外したことも伝わるように）。
     "kaishu" … 売上金の回収 {v:1, list:[{id, at, upto:"2026-12-05", took, left, exp, by, memo, del}]}
       upto … どの日の現金売上までを回収したか（ふつうは前の日まで。今日のぶんはレジの中にあるため）
       took … 持って帰った金額　left … お店に残した売上金（ふつうは 0）
       exp  … 記録したときに「あるはず」だった金額（あとで差を見るため）
       いちばんはじめは took:0, left:そのときお店にあった売上金 で「起点」を入れる。

   今お店にあるはずの売上金
     袋の中 ＝ 最後の回収の left ＋ (upto の翌日 〜 昨日) の現金売上
     レジの中 ＝ 今日の現金売上（レジ金の5万円とは別）
   現金売上は、打ち消していない会計のうち支払いが現金のもの（pay が無い古い会計も現金）。
   現金で払った経費は引いていない（お店のお金から払うかどうか決まっていないため）。 */
(function (root) {
  "use strict";
  var K_SHIFT = "shiftadmin.v1", K_Q = "storeasa.q", K_C = "storeasa.kaishu";

  function cfg() {
    try { var v = JSON.parse(localStorage.getItem(K_SHIFT)); return (v && v.sync) || null }
    catch (e) { return null }
  }
  function on() { var c = cfg(); return !!(root.Sync && c && c.url && c.anon && c.key) }
  function conf() { root.Sync.configure(cfg()) }
  function pad(n) { return ("0" + n).slice(-2) }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) }
  function addDays(key, n) { var p = key.split("-"); return ymd(new Date(+p[0], +p[1] - 1, +p[2] + n)) }
  function readJ(k, def) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? def : v } catch (e) { return def } }
  function writeJ(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch (e) { return false } }

  /* ---- まぜる ---- */
  function newer(a, b) {
    if (!a) return b || null; if (!b) return a;
    return (Number(b.at) || 0) > (Number(a.at) || 0) ? b : a;
  }
  function mergeDay(a, b) {
    a = a || {}; b = b || {};
    var o = { done: {} };
    var s = newer(a.staff, b.staff); if (s) o.staff = s;
    var ad = a.done || {}, bd = b.done || {};
    Object.keys(ad).concat(Object.keys(bd)).forEach(function (k) { o.done[k] = newer(ad[k], bd[k]) });
    ["reg", "spare", "uri"].forEach(function (k) { var x = newer(a[k], b[k]); if (x) o[k] = x });
    return o;
  }
  function mergeMonth(a, b) {
    var ad = (a && a.d) || {}, bd = (b && b.d) || {}, d = {};
    Object.keys(ad).concat(Object.keys(bd)).forEach(function (k) { d[k] = mergeDay(ad[k], bd[k]) });
    return { v: 1, d: d };
  }

  /* ---- 朝の日課を送る ---- */
  var busy = null;
  function report(day, rec) {
    var q = readJ(K_Q, {}); if (!q || typeof q !== "object") q = {};
    q[day] = mergeDay(q[day], rec);
    writeJ(K_Q, q);
    return flush();
  }
  function pendingDays() { return Object.keys(readJ(K_Q, {}) || {}) }
  function flush() {
    if (!on()) return Promise.resolve(false);
    if (busy) return busy.then(function () { return pendingDays().length ? flush() : true });
    var q = readJ(K_Q, {}) || {}, days = Object.keys(q);
    if (!days.length) return Promise.resolve(true);
    conf();
    var byM = {};
    days.forEach(function (d) { var m = d.slice(0, 7); (byM[m] = byM[m] || {})[d] = q[d] });
    var sent = JSON.stringify(q), chain = Promise.resolve();
    Object.keys(byM).forEach(function (m) {
      chain = chain.then(function () {
        return root.Sync.metaGet("asa:" + m).then(function (r) {
          var merged = mergeMonth(r && r.v, { d: byM[m] });
          return root.Sync.metaPut("asa:" + m, merged);
        });
      });
    });
    busy = chain.then(function () {
      /* 送っているあいだに足されたものは残す */
      var now = readJ(K_Q, {}) || {}, sq = JSON.parse(sent);
      Object.keys(sq).forEach(function (d) { if (JSON.stringify(now[d]) === JSON.stringify(sq[d])) delete now[d] });
      writeJ(K_Q, now); busy = null; return true;
    }, function (e) { busy = null; throw e });
    return busy;
  }
  function month(ym) {
    if (!on()) return Promise.reject(new Error("置き場所につないでいません"));
    conf();
    return root.Sync.metaGet("asa:" + ym).then(function (r) {
      var v = mergeMonth(r && r.v, null);
      /* この端末でまだ送れていない分も重ねて見せる */
      var q = readJ(K_Q, {}) || {}, mine = { d: {} };
      Object.keys(q).forEach(function (d) { if (d.indexOf(ym) === 0) mine.d[d] = q[d] });
      return mergeMonth(v, mine);
    });
  }

  /* ---- 回収 ---- */
  function mergeC(a, b) {
    var by = {};
    ((a && a.list) || []).concat((b && b.list) || []).forEach(function (x) {
      if (!x || !x.id) return;
      var cur = by[x.id];
      by[x.id] = (!cur || (Number(x.at2) || 0) > (Number(cur.at2) || 0)) ? x : cur;
    });
    return { v: 1, list: Object.keys(by).map(function (k) { return by[k] }) };
  }
  function cached() { return readJ(K_C, { v: 1, list: [] }) }
  function pullC() {
    if (!on()) return Promise.resolve(cached());
    conf();
    return root.Sync.metaGet("kaishu").then(function (r) {
      var v = mergeC(r && r.v, null); writeJ(K_C, v); return v;
    });
  }
  /* x を足す（直す・消すときも同じ id で at2 を新しくして送る） */
  function putC(x) {
    if (!on()) return Promise.reject(new Error("置き場所につないでいません"));
    conf();
    x.at2 = Date.now();
    return root.Sync.metaGet("kaishu").then(function (r) {
      var v = mergeC(r && r.v, { list: [x] });
      return root.Sync.metaPut("kaishu", v).then(function () { writeJ(K_C, v); return v });
    });
  }
  function live(v) {
    return ((v && v.list) || []).filter(function (x) { return !x.del })
      .sort(function (a, b) { return String(a.at).localeCompare(String(b.at)) });
  }

  /* 今お店にあるはずの売上金 */
  function cashOf(rows) {
    var by = {};
    rows.forEach(function (s) {
      if (s.voided) return;
      if ((s.pay || "cash") !== "cash") return;
      by[s.day] = (by[s.day] || 0) + (Number(s.total) || 0);
    });
    return by;
  }
  function expected() {
    if (!on() || !root.Sales) return Promise.resolve({ connected: false });
    var today = ymd(new Date());
    return pullC().then(function (v) {
      var L = live(v); var last = L[L.length - 1] || null;
      if (!last) return { connected: true, none: true, list: L };
      var from = addDays(last.upto, 1);
      if (from > today) return { connected: true, last: last, list: L, byDay: {}, bag: Number(last.left) || 0, reg: 0, total: Number(last.left) || 0, today: today };
      return root.Sales.rows(from, today).then(function (r) {
        if (!r.connected) return { connected: false };
        var by = cashOf(r.rows || []), bag = Number(last.left) || 0, reg = 0;
        Object.keys(by).forEach(function (d) { if (d < today) bag += by[d]; else if (d === today) reg += by[d] });
        return { connected: true, last: last, list: L, byDay: by, bag: bag, reg: reg, total: bag + reg, today: today };
      });
    });
  }

  /* 通帳のような日ごとの表（2026-12-19 竹本さんの指示：合計だけだと分かりにくい）。
     expected() の結果から、古い日から順に足した「袋の中の累計」を付けて、新しい日を上にして返す。
     今日の分はレジの中なので入れない。売上の無い日は省くが、きのうだけは 0円でも出す。
     いちばん上の行の cum は、かならず E.bag と同じになる。 */
  function ledger(E) {
    if (!E || !E.connected || E.none || !E.last) return [];
    var by = E.byDay || {}, yest = addDays(E.today, -1), cum = Number(E.last.left) || 0;
    var days = Object.keys(by).filter(function (d) { return d < E.today && by[d] });
    if (yest > E.last.upto && days.indexOf(yest) < 0) days.push(yest);
    return days.sort().map(function (d) {
      cum += by[d] || 0;
      return { day: d, amt: by[d] || 0, cum: cum, yest: d === yest };
    }).reverse();
  }
  /* 上の表の見た目。label は日付の書き方。max より古い行は「もっと前」にたたむ */
  function ledgerHtml(E, label, max) {
    var L = ledger(E); if (!E || !E.last) return "";
    var yen = function (n) { return (n < 0 ? "−¥" : "¥") + Math.abs(Number(n) || 0).toLocaleString() };
    var left = Number(E.last.left) || 0;
    var row = function (x) {
      return '<div class="lg-r' + (x.yest ? " y" : "") + '"><span class="d">' + label(x.day) +
        (x.yest ? '<small>きのう</small>' : '') + '</span><span class="a">' + (x.amt < 0 ? "" : "＋") + yen(x.amt) +
        '</span><b class="c">' + yen(x.cum) + '</b></div>';
    };
    var base = '<div class="lg-r base"><span class="d">' + label(E.last.upto) + '<small>までを店長が回収</small></span>' +
      '<span class="a">残した分</span><b class="c">' + yen(left) + '</b></div>';
    var a = L.slice(0, max), b = L.slice(max);
    return '<div class="lg"><div class="lg-r h"><span class="d">日にち</span><span class="a">その日の現金</span><span class="c">袋の中の累計</span></div>' +
      a.map(row).join("") +
      (b.length ? '<details><summary>もっと前の日を見る（' + b.length + '日）</summary>' + b.map(row).join("") + base + '</details>' : base) +
      '</div>';
  }

  root.Asa = {
    ledger: ledger, ledgerHtml: ledgerHtml,
    on: on, report: report, flush: flush, pendingDays: pendingDays, month: month,
    pullC: pullC, putC: putC, live: live, expected: expected,
    addDays: addDays, ymd: ymd, mergeDay: mergeDay, mergeMonth: mergeMonth, mergeC: mergeC
  };
})(typeof window !== "undefined" ? window : globalThis);
