/* 店内の図面（2026-12-31 竹本さんの指示：図面の棚をタップすると、そこの在庫が見える）。
   在庫管理の「図面」タブで使う。

   できること
     ・棚をタップ → そこの商品。商品を棚に入れる・移す・外す（だれでも）
     ・棚ごとに数える（棚卸し）。同じ商品の棚をぜんぶ数えると、足した数が在庫になる
     ・図面を直す（店長。暗証番号がかかっていれば聞く）

   置き場所の中身は server/supabase.sql の「店内の図面と、商品の棚」に書いてある。
   送れていないものはこの端末に残しておいて、つながったときに送る。 */
(function (root) {
  "use strict";
  var W = 1000, H = 800;
  /* はじめの図面。12/12 の手書きの棚場所リストから。
     赤い番号＝売り場、緑の番号（S・T・CS）＝ストック。小さい緑の数字は「その下のストック」の位置 */
  var DEF = (function () {
    var a = [];
    function o(k, x, y, w, h, c) { a.push({ i: "o" + a.length, k: k, c: c || "", t: "o", x: x, y: y, w: w, h: h }) }
    function p(t, k, x, y, w, h, c, tri) { var r = { i: k, k: k, c: c || "", t: t, x: x, y: y, w: w, h: h }; if (tri) r.tri = 1; a.push(r) }
    o("倉庫", 820, 310, 165, 400); o("レジ", 500, 630, 54, 40); o("台", 790, 40, 120, 60); o("", 486, 740, 24, 44);
    p("u", "6R", 262, 14, 90, 36, "傘"); p("u", "17", 268, 56, 64, 40); p("s", "17S", 268, 96, 64, 36); p("u", "16", 268, 138, 64, 40); p("s", "16S", 268, 178, 64, 36); p("u", "15", 268, 220, 50, 36);
    p("u", "12", 20, 262, 62, 40); p("s", "12S", 20, 302, 62, 36); p("u", "13", 90, 262, 110, 40); p("s", "13S", 90, 302, 110, 36); p("u", "14", 208, 262, 44, 76); p("u", "5R", 260, 262, 84, 76, "書籍");
    p("u", "11", 20, 352, 62, 104); p("s", "11S", 82, 352, 62, 52); p("s", "10S", 82, 404, 62, 52);
    p("u", "9", 20, 468, 62, 104); p("s", "9S", 82, 468, 62, 52); p("s", "8S", 82, 520, 62, 52);
    for (var n = 0; n < 4; n++) p("s", (18 + n) + "S", 190 + n * 118, 352, 118, 46);
    p("u", "18", 190, 398, 472, 128, "中央の台");
    for (n = 0; n < 4; n++) p("s", (22 + n) + "S", 190 + n * 118, 526, 118, 46);
    p("u", "SKF", 20, 590, 230, 40, "ショーケース"); p("u", "SKW", 20, 630, 230, 40, "ショーケース壁面"); p("u", "SHF", 262, 590, 230, 40, "ショーケース"); p("u", "SHW", 262, 630, 230, 40, "ショーケース壁面");
    p("s", "CS", 554, 630, 108, 40, "レジ下");
    p("u", "4R", 20, 678, 110, 40); p("u", "3R", 140, 678, 110, 40);
    p("s", "4T", 20, 740, 170, 46); p("u", "刀剣", 214, 740, 70, 46); p("u", "K", 290, 740, 34, 46, "傘"); p("s", "3T", 330, 740, 66, 46); p("s", "2T", 410, 740, 62, 46); p("u", "M", 514, 740, 40, 46, "MAP"); p("s", "1T", 560, 740, 150, 46);
    p("u", "B", 600, 16, 90, 38, "ボード"); p("u", "8R", 560, 88, 104, 92, "", 1); p("u", "7R", 560, 220, 104, 92, "", 1);
    p("u", "9R", 700, 92, 80, 48, "羽織"); p("u", "D", 924, 88, 60, 56, "ドリンク"); p("u", "1R", 742, 178, 64, 48, "ラック"); p("u", "2R", 742, 238, 64, 48, "ラック");
    [[1, 310], [3, 414], [5, 518]].forEach(function (r) { p("u", "" + r[0], 752, r[1], 58, 100); p("s", r[0] + "S", 690, r[1], 62, 50); p("s", (r[0] + 1) + "S", 690, r[1] + 50, 62, 50) });
    p("u", "7", 740, 626, 70, 44); p("s", "7S", 740, 670, 70, 40);
    p("s", "SOL", 830, 350, 70, 196, "左"); p("s", "SOR", 906, 350, 70, 196, "右"); p("s", "SOO", 830, 552, 146, 90, "奥");
    return a;
  })();

  var CSS = '.sm-top{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;margin:0 2px 8px;font-size:12.5px;color:var(--ink-2)}' +
    '.sm-top .sw{display:inline-block;width:14px;height:14px;border-radius:4px;border:1.5px solid;vertical-align:-2px;margin-right:4px}' +
    '.sm-top .sp{margin-left:auto}' +
    '.sm-map{background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);overflow-x:auto;-webkit-overflow-scrolling:touch;padding:6px}' +
    '.sm-map svg{display:block;width:100%;min-width:720px;font-family:var(--ui)}' +
    '.sm-map .b{cursor:pointer}.sm-map .b:focus-visible{outline:none}.sm-map .b:focus-visible .bx{stroke-width:4}' +
    '.sm-map.ed svg{touch-action:pan-x pan-y}.sm-map.ed .b{touch-action:none;cursor:move}' +
    '.sm-say{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:var(--accent-2);border-radius:11px;padding:10px 13px;margin-bottom:9px;font-size:14px;line-height:1.6}' +
    '.sm-say.am{background:var(--am-bg)}.sm-say .btn{margin-left:auto}' +
    '.sm-res{margin:-4px 0 10px}' +
    '.sm-p{position:fixed;z-index:60;top:0;bottom:0;width:410px;background:var(--surface);border:1px solid var(--line-2);box-shadow:0 0 40px rgba(0,0,0,.22);display:flex;flex-direction:column;' +
    'padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}' +
    '.sm-p.R{right:0}.sm-p.L{left:0}' +
    '@media(max-width:759px){.sm-p.L,.sm-p.R{left:0;right:0;top:auto;width:auto;height:76%;border-radius:16px 16px 0 0;padding-top:0}.sm-p.cnt{height:92%}}' +
    '.sm-h{display:flex;align-items:center;gap:9px;padding:11px 14px;border-bottom:1px solid var(--line)}' +
    '.sm-h b{font-size:21px}.sm-h small{font-size:12.5px;color:var(--ink-2)}' +
    '.sm-h .x{margin-left:auto;border:none;background:var(--surface-2);border-radius:999px;width:40px;height:40px;font-size:17px;color:var(--ink-2)}' +
    '.sm-tag{font-size:12px;font-weight:700;border-radius:999px;padding:2px 10px;border:1.5px solid}' +
    '.sm-u{background:#FFF1E0;border-color:#D9862F;color:#7A4410}.sm-s{background:#E1F3E8;border-color:#2BA55F;color:#14603A}' +
    '.sm-c{padding:10px 14px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}' +
    '.sm-c input[type=search],.sm-c select{width:100%;font-size:16px;padding:10px 11px;border:1px solid var(--line-2);border-radius:10px;background:var(--surface)}' +
    '.sm-c label{display:flex;align-items:center;gap:8px;font-size:13.5px}.sm-c label input{width:20px;height:20px}' +
    '.sm-l{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;min-height:0}' +
    '.sm-r{display:flex;align-items:center;gap:10px;width:100%;border:none;border-bottom:1px solid var(--line);background:transparent;padding:10px 14px;text-align:left;font:inherit;color:var(--ink);min-height:54px}' +
    'button.sm-r{cursor:pointer}.sm-r .no{font-family:var(--mono);font-size:12px;color:var(--ink-2);min-width:2.6em}' +
    '.sm-r .nm{flex:1;min-width:0;font-size:14.5px;font-weight:600;line-height:1.4}.sm-r .nm small{display:block;font-size:12px;font-weight:500;color:var(--ink-2)}' +
    '.sm-r .st{font-size:12px;color:var(--ink-2);text-align:right;white-space:nowrap}.sm-r .st b{display:block;font-size:17px;color:var(--ink);font-family:var(--mono)}' +
    '.sm-r .ck{width:24px;height:24px;flex:0 0 24px;border:2px solid var(--line-2);border-radius:7px;font-size:15px;line-height:20px;text-align:center;color:transparent}' +
    '.sm-r[aria-pressed=true]{background:var(--accent-2)}.sm-r[aria-pressed=true] .ck{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}' +
    '.sm-r .ct{width:62px;flex:0 0 62px;height:42px;border:1.5px solid var(--line-2);border-radius:9px;font-family:var(--mono);font-size:20px;font-weight:700;display:flex;align-items:center;justify-content:center}' +
    '.sm-r.dn .ct{background:var(--ok-bg);border-color:var(--ok)}.sm-r.sel{background:var(--accent-2)}.sm-r.sel .ct{border-color:var(--accent);background:var(--surface)}' +
    '.sm-r .ok{color:var(--ok);font-weight:700}.sm-r .am{color:var(--am);font-weight:700}' +
    '.sm-f{border-top:1px solid var(--line);padding:10px 14px;display:flex;gap:8px;flex-wrap:wrap}.sm-f .btn{flex:1 1 100px;padding:13px 6px;font-size:15px;white-space:nowrap}' +
    '.sm-e{padding:26px 18px;font-size:14px;color:var(--ink-2);line-height:1.9;text-align:center}' +
    '.sm-pad{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;padding:10px 12px;border-top:1px solid var(--line);background:var(--surface-2)}' +
    '.sm-pad button{min-height:50px;border:1px solid var(--line-2);background:var(--surface);border-radius:10px;font-size:23px;font-weight:700;color:var(--ink);touch-action:manipulation}' +
    '.sm-pad .fn{font-size:14px}.sm-pad .go{grid-row:span 2;background:var(--accent);border-color:var(--accent);color:var(--accent-ink);font-size:16px}' +
    '.sm-ed{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:9px}' +
    '.sm-ed label{font-size:12px;color:var(--ink-2);display:flex;flex-direction:column;gap:3px}.sm-ed input,.sm-ed select{font-size:16px;padding:8px 9px;border:1px solid var(--line-2);border-radius:9px;background:var(--surface);width:112px}' +
    '.sm-ed .full{flex-basis:100%;font-size:13px;color:var(--ink-2);line-height:1.7}.sm-ed .ng{color:var(--ng);font-weight:700}' +
    '@media(min-width:760px) and (max-height:620px){.sm-pad button{min-height:42px}}';

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function norm(t) { return String(t || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "") }
  function hit(it, q) { var no = norm(it.no); return !q || no.indexOf(q) === 0 || norm(it.name).indexOf(q) >= 0 }
  function obj(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : {} }
  function rd(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v } catch (e) { return d } }
  function wr(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) {} }

  var O = null, el = null, ready = false, prob = "";
  var map = DEF, mapAt = 0, loc = {}, byP = {}, items = [], byId = {};
  var ym = "", doc = { c: {}, s: {}, re: {} };
  var Q = rd("shopmap.q", null); if (!Q || !Array.isArray(Q.l) || !Array.isArray(Q.n)) Q = { l: [], n: [] };
  var sel = null, pane = "list", side = "R", picks = {}, moving = null, hl = null, prog = false, q = "", note = null;
  var addQ = "", addCat = "", addNew = true, cur = null, buf = null, tm = null, ed = null, sending = false, lastErr = "";

  function P(id) { return byP[id] }
  function nm(id) { return P(id) ? (P(id).k || P(id).c || "名前なし") : "" }
  function shelves(id) { return (loc[id] || []).filter(function (l) { return P(l) && P(l).t !== "o" }) }
  function label(id) { return ready ? shelves(id).map(nm).join("・") : "" }
  function inShelf(l) { return items.filter(function (it) { return (loc[it.id] || []).indexOf(l) >= 0 }) }
  function setMap(p) { map = p; byP = {}; map.forEach(function (x) { byP[x.i] = x }) }
  setMap(DEF);

  /* ---------- 受け取る・送る ---------- */
  function applyLoc(rows) {
    rows.forEach(function (r) { var a = (loc[r.id] || []).filter(function (x) { return x !== r.l }); if (r.on) a.push(r.l); if (a.length) loc[r.id] = a; else delete loc[r.id] });
  }
  function applyCnt(rows) {
    rows.forEach(function (r) { if (r.ym !== ym) return; var e = doc.s[r.id] = obj(doc.s[r.id]); if (!e[r.l] || (e[r.l].at || 0) < r.at) e[r.l] = { n: r.n, by: r.by, at: r.at, u: r.u } });
  }
  function takeDoc(v) { v = obj(v); doc = { c: obj(v.c), s: obj(v.s), re: obj(v.re) }; applyCnt(Q.n) }
  function takeMap(r) {
    var m = obj(r.map); loc = Object.assign({}, obj(obj(r.loc).m));
    if (!ed) { setMap(Array.isArray(m.p) && m.p.length ? m.p : DEF); mapAt = m.at || 0 }
    applyLoc(Q.l);
  }
  async function pickYm() {
    var n = Tana.ym(); if (new Date().getDate() > 7) return n;      /* 月のはじめは、前の月の続き（count.html と同じ） */
    var p = Tana.shiftYm(n, -1), r = await Sync.tanaGet(p), v = obj(r.v);
    return Object.keys(obj(v.c)).length || Object.keys(obj(v.s)).length ? p : n;
  }
  var busy = null;
  function refresh() {
    if (busy) return busy;
    busy = (async function () {
      try {
        if (!ym) ym = await pickYm();
        await flush();
        var r = await Promise.all([Sync.mapGet(), Sync.tanaGet(ym)]);
        takeMap(r[0]); takeDoc(r[1].v);
        ready = true; prob = "";
      } catch (e) {
        prob = e && e.code === "no_function" ? "sql" : "net";
      }
      busy = null; if (el && !ed) draw(); return ready;
    })();
    return busy;
  }
  function saveQ() { wr("shopmap.q", Q) }
  async function flush() {
    if (sending || (!Q.l.length && !Q.n.length)) return;
    sending = true;
    try {
      while (Q.l.length) { var a = Q.l.slice(0, 1000), r = await Sync.locPut(a); Q.l.splice(0, a.length); saveQ(); loc = Object.assign({}, obj(obj(r.loc).m)); applyLoc(Q.l) }
      while (Q.n.length) {
        var m = Q.n[0].ym, b = Q.n.filter(function (x) { return x.ym === m }).slice(0, 500), r2 = await Sync.tanaShelf(m, b);
        Q.n = Q.n.filter(function (x) { return b.indexOf(x) < 0 }); saveQ();
        if (m === ym) takeDoc(r2.v);
        Object.keys(obj(r2.st)).forEach(function (id) { if (byId[id]) byId[id].stock = r2.st[id] });
        if (Object.keys(obj(r2.st)).length && O.onStock) O.onStock();
      }
      lastErr = "";
    } catch (e) { lastErr = "まだ送れていません（つながったら自動で送ります）"; sending = false; throw e }
    sending = false;
  }
  function push() { saveQ(); flush().catch(function () {}).then(function () { if (!ed) draw() }) }
  function place(rows) { applyLoc(rows); Q.l = Q.l.concat(rows); push(); if (O.onLoc) O.onLoc() }

  /* ---------- 棚卸しの進み ---------- */
  function minAt(id) { var c = doc.c[id], r = doc.re[id]; return Math.max(c && !c.sh && typeof c.n === "number" ? c.at || 0 : 0, r && r.on ? r.at || 0 : 0) }
  function cnt(id, l) { var e = obj(doc.s[id])[l]; return e && typeof e.n === "number" && (e.at || 0) >= minAt(id) ? e : null }
  function whole(id) { var c = doc.c[id], r = doc.re[id]; return !!(c && typeof c.n === "number" && !(r && r.on && (c.at || 0) < (r.at || 0))) }
  function done(id, l) { return !!cnt(id, l) || whole(id) && !doc.c[id].sh }

  /* ---------- 図面 ---------- */
  var FU = ["#FFF1E0", "#D9862F"], FS = ["#E1F3E8", "#2BA55F"], FO = ["#F1EEE7", "#CFC8B8"];
  var top = [];                       /* 数のしるし。となりの棚に隠れないように、最後にまとめて描く */
  function box(b) {
    var f = b.t === "u" ? FU : b.t === "s" ? FS : FO, n = 0, d = 0, L = b.t === "o" ? [] : inShelf(b.i), fill = f[0], sw = 1.6, cls = b.t === "o" && !ed ? "" : "b", dim = 1, badge = "";
    n = L.length;
    if (prog && !ed && b.t !== "o") { L.forEach(function (it) { if (done(it.id, b.i)) d++ }); fill = !n ? "#fff" : d === n ? "#BFE6CD" : d ? "#FCE7B6" : "#fff"; badge = !n ? "" : d === n ? "✓" : d + "/" + n }
    else if (n && !ed) badge = String(n);
    if (hl && !ed && b.t !== "o") { if (shelves(hl).indexOf(b.i) >= 0) { sw = 5; fill = "#FFE08A" } else dim = .4 }
    if ((ed ? ed.sel : sel) === b.i) sw = 4.5;
    var st = 'fill="' + fill + '" stroke="' + f[1] + '" stroke-width="' + sw + '"' + (b.t === "o" ? ' stroke-dasharray="5 4"' : ''), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    var s = '<g class="' + cls + '" data-i="' + esc(b.i) + '" opacity="' + dim + '"' + (cls ? ' role="button" tabindex="0" aria-label="' + esc((b.k || "名前なし") + " " + (b.c || "") + (b.t === "u" ? " 売り場 " : b.t === "s" ? " ストック " : " ") + (n ? n + "種類" : "")) + '"' : '') + '>';
    s += b.tri ? '<polygon class="bx" ' + st + ' stroke-linejoin="round" points="' + cx + ',' + b.y + ' ' + (b.x + b.w) + ',' + (b.y + b.h) + ' ' + b.x + ',' + (b.y + b.h) + '"/>'
      : '<rect class="bx" ' + st + ' x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" rx="6"/>';
    var big = b.i.charAt(0) === "o" && b.h > 200, two = b.c && b.h >= 46 && b.w >= 54 && !b.tri, wide = b.c && !two && b.w >= 84;
    function len(t) { var z = 0; Array.from(String(t)).forEach(function (ch) { z += ch.charCodeAt(0) < 256 ? .62 : 1 }); return z || 1 }
    var t1 = wide ? b.k + " " + b.c : b.k, z = Math.min(b.tri ? 22 : 20, (b.w - 8) / len(t1), b.h * .62), ty = big ? b.y + 22 : b.tri ? b.y + b.h * .68 : two ? cy - 8 : cy;
    if (wide) z = Math.min(16.5, z);
    s += '<text x="' + cx + '" y="' + ty + '" font-size="' + z.toFixed(1) + '" font-weight="700" fill="#1B1A17" text-anchor="middle" dominant-baseline="central">' + esc(t1) + '</text>';
    if (two) s += '<text x="' + cx + '" y="' + (cy + 13) + '" font-size="' + Math.min(13, (b.w - 6) / len(b.c)).toFixed(1) + '" fill="#57534A" text-anchor="middle" dominant-baseline="central">' + esc(b.c) + '</text>';
    if (badge) { var bw = 10 + badge.length * 8, bx = Math.min(b.x + b.w - bw + 7, W - bw - 1), by = b.tri ? b.y + b.h - 13 : b.y - 8; top.push('<g pointer-events="none" opacity="' + dim + '"><rect x="' + bx + '" y="' + by + '" width="' + bw + '" height="19" rx="9.5" fill="' + (badge === "✓" ? "#1E7D47" : "#1B2B4B") + '"/><text x="' + (bx + bw / 2) + '" y="' + (by + 10) + '" font-size="13" font-weight="700" fill="#fff" text-anchor="middle" dominant-baseline="central">' + badge + '</text></g>') }
    if (ed && ed.sel === b.i) s += '<rect data-h="1" x="' + (b.x + b.w - 13) + '" y="' + (b.y + b.h - 13) + '" width="26" height="26" rx="13" fill="#27496D" stroke="#fff" stroke-width="3" style="cursor:nwse-resize"/>';
    return s + '</g>';
  }
  function svg() {
    var a = (ed ? ed.p : map).slice().sort(function (x, y) { return (x.t === "o" ? 0 : 1) - (y.t === "o" ? 0 : 1) || y.w * y.h - x.w * x.h });
    if (ed && ed.sel) a.sort(function (x, y) { return (x.i === ed.sel ? 1 : 0) - (y.i === ed.sel ? 1 : 0) });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="group" aria-label="店内の図面">' + (top = [], a.map(box).join("")) + top.join("") + '</svg>';
  }

  /* ---------- 画面 ---------- */
  function draw() {
    if (!el) return;
    var g = el.querySelector(".sm-map"), sx = g ? g.scrollLeft : null, h = "";
    if (!ready) {
      el.innerHTML = '<div class="card"><div class="sm-e">' + (prob === "sql" ? '<b>図面の準備がまだです。</b><br>店長が <a href="../shift/setup.html">SQLのページ</a> で「コピー」して、Supabaseで1回流すと使えます。<br>それまでは「在庫」のタブを使ってください。' :
        prob === "net" ? '図面を受け取れませんでした。電波のよい所で、もう一度開いてください。' : '受け取っています…') + '</div></div>';
      panel(); return;
    }
    if (ed) { drawEd(sx); return }
    var set = 0; items.forEach(function (it) { if (shelves(it.id).length) set++ });
    h += '<div class="srch"><span aria-hidden="true">🔍</span><input type="search" id="smq" placeholder="商品の番号か名前で、棚をさがす" autocomplete="off" enterkeyhint="search" value="' + esc(q) + '"></div><div id="smres"></div>';
    if (moving) h += '<div class="sm-say am"><span><b>' + moving.ids.length + '点</b>を' + (moving.from ? "移します" : "棚に入れます") + '。<b>' + (moving.from ? "移す先" : "入れる") + 'の棚をタップ</b>してください。</span><button class="btn" data-a="mvx">やめる</button></div>';
    else if (hl && byId[hl]) { var S = shelves(hl), it = byId[hl]; h += '<div class="sm-say"><span><b>' + esc(it.name) + '</b>　' + (S.length ? '棚：<b>' + esc(S.map(nm).join("・")) + '</b>' : 'まだ棚が決まっていません') + (typeof it.stock === "number" ? '　お店ぜんぶで ' + it.stock + '個' : '') + '</span>' + (S.length ? '' : '<button class="btn" data-a="hlput">棚に入れる</button>') + '<button class="btn"' + (S.length ? '' : ' style="margin-left:0"') + ' data-a="hlx">とじる</button></div>' }
    else if (note) h += '<div class="sm-say"><span>' + esc(note.t) + '</span>' + (note.undo ? '<button class="btn" data-a="undo">元に戻す</button>' : '') + '</div>';
    if (lastErr || Q.l.length + Q.n.length > 0 && !sending) h += '<div class="sm-say am">' + esc(lastErr || "送っています…") + '</div>';
    h += '<div class="sm-top"><span><i class="sw sm-u"></i>売り場</span><span><i class="sw sm-s"></i>ストック</span><span>' + (prog ? "✓は数えおわった棚" : "数字は商品の種類の数") + '</span>' +
      '<button class="chip sp" data-a="prog" aria-pressed="' + prog + '">🔢 棚卸しの進み</button><button class="chip" data-a="edit">🔒 図面を直す</button></div>' +
      '<div class="sm-map">' + svg() + '</div>' +
      '<p class="note">棚をタップすると、そこの商品が出ます。棚が決まった商品：<b>' + set + '</b> / ' + items.length + '点' +
      (prog ? '<br>' + esc(Tana.label(ym)) + 'の棚卸しです。棚をタップ →「ここを数える」で打ちます。' : '') + '</p>';
    var f = document.activeElement && document.activeElement.id === "smq", pos = f ? document.activeElement.selectionStart : 0;
    el.innerHTML = h; if (sx !== null) el.querySelector(".sm-map").scrollLeft = sx;
    if (f) { var i = el.querySelector("#smq"); i.focus(); try { i.setSelectionRange(pos, pos) } catch (e) {} }
    results(); panel();
  }
  function results() {
    var r = el.querySelector("#smres"); if (!r) return; var k = norm(q); if (!k) { r.innerHTML = ""; return }
    var a = items.filter(function (it) { return hit(it, k) });
    r.innerHTML = '<div class="hits sm-res">' + (a.length ? a.slice(0, 8).map(function (it) {
      return '<button class="hit" data-hl="' + esc(it.id) + '"><span class="no">' + esc(it.no) + '</span><span class="nm">' + esc(it.name) + '</span><span class="st">' + esc(label(it.id) || "棚なし") + '</span></button>' }).join("") +
      (a.length > 8 ? '<div class="more">ほかに ' + (a.length - 8) + '点。もう少し打ってください</div>' : '') : '<div class="more">見つかりませんでした</div>') + '</div>';
  }

  /* ---------- 棚の中身 ---------- */
  var pn = null;
  function panel() {
    var b = sel && ready && !ed ? P(sel) : null;
    if (!b) { if (pn) { pn.remove(); pn = null } return }
    var ls = pn && pn.querySelector(".sm-l"), st = ls && pn.dataset.v === sel + pane ? ls.scrollTop : 0, fq = document.activeElement && document.activeElement.id === "smaq", fp = fq ? document.activeElement.selectionStart : 0;
    if (!pn) { pn = document.createElement("div"); pn.setAttribute("role", "dialog"); document.body.appendChild(pn); pn.addEventListener("click", onPanel); pn.addEventListener("input", onPanelIn) }
    pn.className = "sm-p " + side + (pane === "count" ? " cnt" : ""); pn.dataset.v = sel + pane; pn.setAttribute("aria-label", nm(sel) + "の中身");
    var L = inShelf(sel), np = Object.keys(picks).length, h = '<div class="sm-h">' + (pane !== "list" ? '<button class="btn sm" data-a="back">←</button>' : '') + '<b>' + esc(b.k) + '</b><span class="sm-tag ' + (b.t === "u" ? "sm-u" : "sm-s") + '">' + (b.t === "u" ? "売り場" : "ストック") + '</span><small>' + esc(b.c || "") + '</small><button class="x" data-a="x" aria-label="とじる">✕</button></div>';
    if (pane === "add") {
      var k = norm(addQ), cats = {}; items.forEach(function (it) { cats[it.cat || ""] = 1 });
      var A = items.filter(function (it) { return (loc[it.id] || []).indexOf(sel) < 0 && (!addNew || !shelves(it.id).length || picks[it.id]) && (!addCat || it.cat === addCat) && hit(it, k) });
      h += '<div class="sm-c"><input type="search" id="smaq" placeholder="番号か名前でさがす" autocomplete="off" value="' + esc(addQ) + '"><select id="smac"><option value="">カテゴリー：ぜんぶ</option>' + (O.cats() || []).filter(function (c) { return cats[c] }).concat(Object.keys(cats).filter(function (c) { return c && (O.cats() || []).indexOf(c) < 0 })).map(function (c) { return '<option' + (c === addCat ? " selected" : "") + '>' + esc(c) + '</option>' }).join("") + '</select>' +
        '<label><input type="checkbox" id="sman"' + (addNew ? " checked" : "") + '> まだ棚が決まっていない商品だけ</label></div><div class="sm-l">' +
        (A.length ? A.slice(0, 150).map(function (it) { return pickRow(it) }).join("") + (A.length > 150 ? '<div class="sm-e">ほかに ' + (A.length - 150) + '点。上でしぼってください</div>' : '') : '<div class="sm-e">出す商品がありません。' + (addNew ? '<br>チェックを外すと、ほかの棚にある商品も出ます。' : '') + '</div>') +
        '</div><div class="sm-f"><button class="btn primary" data-a="put"' + (np ? '' : ' disabled') + '>' + (np ? np + '点を ' : '商品をえらんで ') + esc(b.k) + ' に入れる</button></div>';
    } else if (pane === "pick") {
      h += '<div class="sm-l">' + L.map(pickRow).join("") + '</div><div class="sm-f"><button class="btn" data-a="all">' + (np === L.length ? "ぜんぶ外す" : "ぜんぶ選ぶ") + '</button><button class="btn primary" data-a="mv"' + (np ? '' : ' disabled') + '>ほかの棚へ移す</button><button class="btn danger" data-a="off"' + (np ? '' : ' disabled') + '>この棚から外す</button></div>';
    } else if (pane === "count") {
      var who = O.who();
      if (!who) h += '<div class="sm-c"><b>数える人をえらんでください</b><div class="who">' + O.staff().map(function (n) { return '<button type="button" data-who="' + esc(n) + '">' + esc(n) + '</button>' }).join("") + '</div></div><div class="sm-l"></div>';
      else {
        var dn = L.filter(function (it) { return done(it.id, sel) }).length;
        h += '<div class="sm-c" style="flex-direction:row;align-items:center;font-size:13.5px"><span>' + esc(Tana.label(ym)) + '　<b>' + dn + ' / ' + L.length + '</b>点</span><button class="btn sm" style="margin-left:auto" data-a="who">数える人：' + esc(who) + '</button></div><div class="sm-l">' + L.map(cntRow).join("") + '</div>' +
          '<div class="sm-pad">' + ["7", "8", "9", "b", "4", "5", "6", "c", "1", "2", "3", "go", "00", "0"].map(function (x) { return x === "b" ? '<button class="fn" data-k="b">← 1字</button>' : x === "c" ? '<button class="fn" data-k="c">消す</button>' : x === "go" ? '<button class="go" data-k="go">次へ ↓</button>' : '<button data-k="' + x + '"' + (x === "0" ? ' style="grid-column:span 2"' : '') + '>' + x + '</button>' }).join("") + '</div>';
      }
    } else {
      h += '<div class="sm-l">' + (L.length ? L.map(function (it) {
        var ot = shelves(it.id).filter(function (l) { return l !== sel }).map(nm).join("・");
        return '<button class="sm-r" data-hl="' + esc(it.id) + '"><span class="no">' + esc(it.no) + '</span><span class="nm">' + esc(it.name) + (ot ? '<small>ほかの棚：' + esc(ot) + '</small>' : '') + '</span><span class="st">お店ぜんぶで<b>' + (typeof it.stock === "number" ? it.stock : "—") + '</b></span></button>' }).join("") :
        '<div class="sm-e">この棚には、まだ商品が入っていません。<br>下の「商品を入れる」からえらんでください。</div>') +
        '</div><div class="sm-f"><button class="btn' + (L.length ? '' : ' primary') + '" data-a="add">＋ 商品を入れる</button>' + (L.length ? '<button class="btn" data-a="pick">移す・外す</button><button class="btn primary" data-a="count">🔢 ここを数える</button>' : '') + '</div>';
    }
    pn.innerHTML = h;
    var nl = pn.querySelector(".sm-l"); if (nl && st) nl.scrollTop = st;
    if (fq) { var i = pn.querySelector("#smaq"); if (i) { i.focus(); try { i.setSelectionRange(fp, fp) } catch (e) {} } }
  }
  function pickRow(it) { var ot = shelves(it.id).filter(function (l) { return l !== sel }).map(nm).join("・"); return '<button class="sm-r" data-p="' + esc(it.id) + '" aria-pressed="' + !!picks[it.id] + '"><span class="ck">✓</span><span class="no">' + esc(it.no) + '</span><span class="nm">' + esc(it.name) + (ot ? '<small>いまの棚：' + esc(ot) + '</small>' : it.cat ? '<small>' + esc(it.cat) + '</small>' : '') + '</span></button>' }
  /* 帳簿の数は出さない（見えると、その数に引っぱられるため。count.html と同じ） */
  function cntRow(it) {
    var e = cnt(it.id, sel), v = cur === it.id && buf !== null ? buf : e ? String(e.n) : "", left = shelves(it.id).filter(function (l) { return l !== sel && !cnt(it.id, l) }), m = "";
    var re = doc.re[it.id] && doc.re[it.id].on && !whole(it.id) ? '<span class="am">数え直し　</span>' : '';
    if (e) m = left.length ? '<span class="am">あと ' + esc(left.map(nm).join("・")) + ' を数えると在庫に入ります</span>' : '<span class="ok">在庫に入りました' + (shelves(it.id).length > 1 && doc.c[it.id] ? '（合わせて ' + doc.c[it.id].n + '個）' : '') + '</span>';
    else if (whole(it.id) && !doc.c[it.id].sh) m = '<span class="ok">合計で数えてあります（' + doc.c[it.id].n + '個）</span>';
    else if (shelves(it.id).length > 1) m = 'ほかの棚：' + esc(shelves(it.id).filter(function (l) { return l !== sel }).map(function (l) { return nm(l) + (cnt(it.id, l) ? "✓" : "") }).join("・"));
    return '<button class="sm-r' + (done(it.id, sel) ? " dn" : "") + (cur === it.id ? " sel" : "") + '" data-c="' + esc(it.id) + '"><span class="no">' + esc(it.no) + '</span><span class="nm">' + esc(it.name) + '<small>' + re + m + '</small></span><span class="ct">' + esc(v || "—") + '</span></button>';
  }
  function commit() {
    clearTimeout(tm); if (cur === null || buf === null || !sel) return;
    var e = cnt(cur, sel), n = buf === "" ? null : +buf, b = P(sel); buf = null;
    if ((e ? e.n : null) === n) return;
    var r = { ym: ym, id: cur, l: sel, n: n, by: O.who(), at: Date.now(), u: b.t === "u" };
    applyCnt([r]); Q.n = Q.n.filter(function (x) { return !(x.id === r.id && x.l === r.l && x.ym === r.ym) || sending }).concat([r]); push();
  }
  function close() { commit(); sel = null; pane = "list"; picks = {}; cur = null }
  function openShelf(id) { commit(); if (!P(id) || P(id).t === "o") return; sel = id; picks = {}; cur = null; hl = null; if (pane === "pick" || pane === "add") pane = "list"; side = P(id).x + P(id).w / 2 > W / 2 ? "L" : "R"; if (!prog && pane === "count") pane = "list" }

  function onPanel(e) {
    var t = e.target, b, k;
    if ((b = t.closest("[data-k]"))) {
      k = b.dataset.k; var L = inShelf(sel);
      if (cur === null) { cur = L[0] ? L[0].id : null; buf = null }
      if (cur === null) return;
      if (k === "go") { commit(); var i = L.findIndex(function (x) { return x.id === cur }); if (i < L.length - 1) cur = L[i + 1].id; else { cur = null; O.toast("この棚はここまでです") } }
      else {
        if (k === "c") buf = ""; else if (k === "b") { var ce = cnt(cur, sel); buf = (buf === null ? (ce ? String(ce.n) : "") : buf).slice(0, -1) }
        else { var s = (buf === null ? "" : buf) + k; if (s.length > 5) return; buf = String(+s) }
        clearTimeout(tm); tm = setTimeout(function () { commit(); panel() }, 2500);
      }
      panel(); b = pn.querySelector(".sm-r.sel"); if (b) b.scrollIntoView({ block: "nearest" }); return;
    }
    if ((b = t.closest("[data-c]"))) { commit(); cur = b.dataset.c; buf = null; panel(); return }
    if ((b = t.closest("[data-p]"))) { k = b.dataset.p; if (picks[k]) delete picks[k]; else picks[k] = 1; panel(); return }
    if ((b = t.closest("[data-hl]"))) { hl = b.dataset.hl; close(); note = null; draw(); return }
    if ((b = t.closest("[data-who]"))) { O.setWho(b.dataset.who); panel(); return }
    b = t.closest("[data-a]"); if (!b) return; k = b.dataset.a;
    var ids = Object.keys(picks), at = sel;
    if (k === "x") { close(); draw() }
    else if (k === "back") { commit(); pane = "list"; picks = {}; cur = null; draw() }
    else if (k === "add") { pane = "add"; picks = {}; addQ = ""; panel() }
    else if (k === "pick") { pane = "pick"; picks = {}; panel() }
    else if (k === "count") { pane = "count"; prog = true; cur = null; draw() }
    else if (k === "who") { commit(); O.setWho(""); panel() }
    else if (k === "all") { var A = inShelf(sel); if (ids.length === A.length) picks = {}; else A.forEach(function (it) { picks[it.id] = 1 }); panel() }
    else if (k === "put") { pane = "list"; picks = {}; act(ids.map(function (i) { return { id: i, l: at, on: true } }), ids.length + "点を " + nm(at) + " に入れました") }
    else if (k === "off") { pane = "list"; picks = {}; act(ids.map(function (i) { return { id: i, l: at, on: false } }), ids.length + "点を " + nm(at) + " から外しました（在庫の数は変わりません）") }
    else if (k === "mv") { moving = { ids: ids, from: at }; close(); note = null; draw(); root.scrollTo(0, 0) }
  }
  function onPanelIn(e) {
    if (e.target.id === "smaq") addQ = e.target.value; else if (e.target.id === "smac") addCat = e.target.value; else if (e.target.id === "sman") addNew = e.target.checked; else return;
    if (e.isComposing) return; panel();
  }
  /* 棚を変えて、元に戻せるようにする */
  function act(rows, msg) {
    var back = []; rows.forEach(function (r) { var was = (loc[r.id] || []).indexOf(r.l) >= 0; if (was !== r.on) back.push({ id: r.id, l: r.l, on: was }) });
    note = { t: msg, undo: back }; place(rows); draw(); O.toast(msg);
  }

  function tap(id) {
    var b = P(id); if (!b || b.t === "o") return;
    if (moving) {
      var m = moving; if (id === m.from) { O.toast("いまの棚です。別の棚をタップしてください"); return }
      moving = null; var rows = []; m.ids.forEach(function (i) { if (m.from) rows.push({ id: i, l: m.from, on: false }); rows.push({ id: i, l: id, on: true }) });
      act(rows, m.ids.length + "点を " + (m.from ? nm(m.from) + " から " + nm(id) + " に移しました" : nm(id) + " に入れました")); return;
    }
    note = null; openShelf(id); draw();
  }

  /* ---------- 図面を直す（店長） ---------- */
  function snap() { ed.un.push(JSON.stringify(ed.p)); if (ed.un.length > 60) ed.un.shift(); ed.dirty = true }
  function eb() { return ed.p.filter(function (x) { return x.i === ed.sel })[0] }
  function drawEd(sx) {
    var b = eb(), f = document.activeElement, fi = f && el.contains(f) ? f.id : "", fp = fi ? f.selectionStart : 0;
    el.innerHTML = '<div class="sm-ed"><div class="full"><b>図面を直しています。</b>棚を指で動かします。右下の丸を引くと大きさが変わります。直しおわったら「保存」を押してください。</div>' +
      (b ? '<label>番号<input id="edk" maxlength="10" value="' + esc(b.k) + '"></label><label>ひとこと<input id="edc" maxlength="12" value="' + esc(b.c) + '"></label><label>種類<select id="edt">' + [["u", "売り場"], ["s", "ストック"], ["o", "図だけ"]].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === b.t ? " selected" : "") + '>' + o[1] + '</option>' }).join("") + '</select></label><button class="btn danger" data-e="del">この棚を消す</button>' : '<div class="full">直したい棚をタップするか、「棚を足す」を押してください。</div>') +
      '<div class="full ng" id="ederr">' + esc(ed.err || "") + '</div><button class="btn" data-e="new">＋ 棚を足す</button><button class="btn" data-e="undo"' + (ed.un.length ? '' : ' disabled') + '>1つ戻す</button><button class="btn" style="margin-left:auto" data-e="x">やめる</button><button class="btn primary" data-e="save"' + (ed.busy ? " disabled" : "") + '>' + (ed.busy ? "保存しています…" : "保存") + '</button></div><div class="sm-map ed">' + svg() + '</div>';
    if (sx) el.querySelector(".sm-map").scrollLeft = sx;
    if (fi) { var i = el.querySelector("#" + fi); if (i) { i.focus(); try { i.setSelectionRange(fp, fp) } catch (e) {} } }
    panel();
  }
  async function startEd() {
    if (root.Lock && Lock.has() && !Lock.open()) { var ok = await Lock.ask({ note: "図面を直すのは店長だけです。暗証番号を入れてください。" }); if (!ok) return }
    close(); moving = null; hl = null; note = null; await refresh(); if (!ready || prob) { O.toast("つながらないので、いまは直せません"); return }
    ed = { p: JSON.parse(JSON.stringify(map)), un: [], sel: null, err: "", dirty: false, at: mapAt }; draw();
  }
  async function edAct(k) {
    ed.err = "";
    if (k === "new") { snap(); var id = "p" + Date.now().toString(36), n = 1, g = el.querySelector(".sm-map"), z = W / g.querySelector("svg").clientWidth; while (ed.p.some(function (x) { return x.k === "新" + n })) n++;
      ed.p.push({ i: id, k: "新" + n, c: "", t: "u", x: Math.min(W - 90, Math.round((g.scrollLeft + g.clientWidth / 2) * z / 5) * 5 - 40), y: 340, w: 80, h: 50 }); ed.sel = id }
    else if (k === "undo") { ed.p = JSON.parse(ed.un.pop()); if (!eb()) ed.sel = null }
    else if (k === "del") {
      var b = eb(), c = inShelf(b.i).length;
      if (c) ed.err = b.k + " には商品が " + c + "点入っています。「やめる」か「保存」で戻って、先にほかの棚へ移してください。";
      else { snap(); ed.p = ed.p.filter(function (x) { return x.i !== b.i }); ed.sel = null }
    }
    else if (k === "x") { if (ed.dirty && !confirm("直したところを保存しないで、やめますか？")) return; ed = null }
    else if (k === "save") {
      var seen = {}, er = ""; ed.p.forEach(function (x) { if (x.t === "o") return; var t = norm(x.k); if (!t) { er = "番号が空の棚があります"; ed.sel = x.i } else if (seen[t]) { er = "「" + x.k + "」が2つあります。番号を変えてください"; ed.sel = x.i } seen[t] = 1 });
      if (!er) ed.p.some(function (x) { if (x.t === "o" && inShelf(x.i).length) { er = "「" + (x.k || x.c) + "」には商品が入っているので「図だけ」にできません"; ed.sel = x.i; return true } });
      if (er) { ed.err = er; draw(); return }
      ed.busy = true; draw();
      try {
        var r = await Sync.mapGet(), srv = obj(r.map);
        if ((srv.at || 0) !== ed.at) { ed.busy = false; ed.err = "ほかの端末で図面が直されています。「やめる」を押してから、もう一度直してください。"; draw(); return }
        var gone = {}; ed.p.forEach(function (x) { gone[x.i] = 1 });
        var lm = obj(obj(r.loc).m), left = Object.keys(lm).some(function (i) { return byId[i] && lm[i].some(function (l) { return P(l) && !gone[l] }) });
        if (left) { ed.busy = false; ed.err = "消そうとした棚に、ほかの端末で商品が入りました。「やめる」を押して確かめてください。"; draw(); return }
        var v = { v: 1, at: Date.now(), p: ed.p }; await Sync.metaPut("map", v);
        ed = null; setMap(v.p); mapAt = v.at; note = { t: "図面を保存しました。ほかの端末にも出ます。" };
      } catch (e2) { ed.busy = false; ed.err = "保存できませんでした。もう一度押してください。" }
    }
    draw();
  }
  function drag(e) {
    var g = e.target.closest(".b"); if (!ed || !g || ed.busy) return;
    var id = g.dataset.i, h = !!e.target.dataset.h, s = el.querySelector("svg"), z = W / s.getBoundingClientRect().width, x0 = e.clientX, y0 = e.clientY, moved = false;
    if (ed.sel !== id) { ed.sel = id; ed.err = "" }
    var b = eb(), o = { x: b.x, y: b.y, w: b.w, h: b.h }; e.preventDefault(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); draw();
    function r5(n) { return Math.round(n / 5) * 5 } function lim(n, a, c) { return Math.max(a, Math.min(c, n)) }
    function mv(ev) {
      var dx = (ev.clientX - x0) * z, dy = (ev.clientY - y0) * z; if (!moved && Math.abs(dx) + Math.abs(dy) < 6) return; if (!moved) { moved = true; snap() }
      if (h) { b.w = lim(r5(o.w + dx), 20, W - b.x); b.h = lim(r5(o.h + dy), 20, H - b.y) } else { b.x = lim(r5(o.x + dx), 0, W - b.w); b.y = lim(r5(o.y + dy), 0, H - b.h) }
      el.querySelector("svg").innerHTML = svg().replace(/^<svg[^>]*>|<\/svg>$/g, "");
    }
    function up() { root.removeEventListener("pointermove", mv); root.removeEventListener("pointerup", up); root.removeEventListener("pointercancel", up); if (ed) draw() }
    root.addEventListener("pointermove", mv); root.addEventListener("pointerup", up); root.addEventListener("pointercancel", up);
  }

  /* ---------- はじめる ---------- */
  function mount(o) {
    O = o; el = o.el; var st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    el.addEventListener("click", function (e) {
      var b; if ((b = e.target.closest("[data-e]"))) { edAct(b.dataset.e); return }
      if ((b = e.target.closest("[data-hl]"))) { hl = b.dataset.hl; q = ""; note = null; close(); draw(); return }
      if ((b = e.target.closest("[data-a]"))) {
        var k = b.dataset.a;
        if (k === "mvx") moving = null; else if (k === "hlx") hl = null; else if (k === "hlput") { moving = { ids: [hl], from: null }; hl = null }
        else if (k === "prog") { prog = !prog; if (!prog && pane === "count") { commit(); pane = "list" } } else if (k === "edit") { startEd(); return }
        else if (k === "undo") { var u = note.undo; note = { t: "元に戻しました" }; place(u) }
        draw(); return;
      }
      if (!ed && (b = e.target.closest("g.b"))) tap(b.dataset.i);
    });
    el.addEventListener("keydown", function (e) { var b = e.target.closest && e.target.closest("g.b"); if (b && !ed && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); tap(b.dataset.i) } });
    el.addEventListener("pointerdown", drag);
    el.addEventListener("input", function (e) {
      var t = e.target; if (t.id === "smq") { q = t.value; results(); return }
      if (!ed || !eb()) return;
      if (t.id === "edk" || t.id === "edc" || t.id === "edt") { if (ed.last !== t.id + ed.sel) { snap(); ed.last = t.id + ed.sel } eb()[t.id === "edk" ? "k" : t.id === "edc" ? "c" : "t"] = t.value; ed.dirty = true; el.querySelector("svg").innerHTML = svg().replace(/^<svg[^>]*>|<\/svg>$/g, "") }
    });
    root.addEventListener("beforeunload", function (e) { commit(); if (ed && ed.dirty) { e.preventDefault(); e.returnValue = "" } });
    document.addEventListener("visibilitychange", function () { if (document.hidden) commit() });
    setInterval(function () { if (!document.hidden && !el.hidden && !ed && buf === null) { var a = document.activeElement; if (a && a.id === "smaq") return; refresh() } }, 15000);
    draw();
  }
  function setItems(a) { items = a; byId = {}; a.forEach(function (it) { byId[it.id] = it }); if (el && !ed) draw() }
  function leave() { if (sel) { close(); draw() } }
  root.ShopMap = { mount: mount, setItems: setItems, refresh: refresh, label: label, leave: leave, startCount: function () { prog = true; draw() }, editing: function () { return !!(ed && ed.dirty) }, state: function () { return prob || (ready ? "ok" : "") } };
})(typeof window !== "undefined" ? window : globalThis);
