/* 月次の棚卸し（2026-12-05・竹本さんの指示「スタッフが入力できるように」）。
   数えた数は、置き場所の store_meta に月ごと1つ（k = "tana:2026-12"）で置き、全iPadで共有する。
   SQLは足していない（meta_get / meta_put をそのまま使う。月次の報告 rep と同じ逃がし方）。

   中身 { v:1,
          c:  { 商品id: {n:数 または null(消した), by:"数えた人", at:ミリ秒, bk:そのときの帳簿の数} },
          re: { 商品id: {on:true/false, at:ミリ秒} }        … 店長の「数え直して」
          ap: { at, by, n, dq, dy, val } }                   … 店長が在庫に反映した記録（最後の1回）
   1つの値をみんなで書くので、書く前にかならず受け取って混ぜる（同じ商品は at が新しいほうが勝つ）。
   すれ違って消えても、書いた端末の手元に残っているので、次に送るときに戻る。 */
(function (root) {
  "use strict";
  function pad2(n) { return ("0" + n).slice(-2) }
  function ym(d) { d = d || new Date(); return d.getFullYear() + "-" + pad2(d.getMonth() + 1) }
  function shiftYm(s, k) {
    var y = +s.slice(0, 4), m = +s.slice(5, 7) - 1 + k;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + "-" + pad2(m + 1);
  }
  function label(s) { return (+s.slice(0, 4)) + "年" + (+s.slice(5, 7)) + "月" }
  function norm(d) {
    if (!d || typeof d !== "object") d = {};
    if (!d.c || typeof d.c !== "object") d.c = {};
    if (!d.re || typeof d.re !== "object") d.re = {};
    if (!d.ap || typeof d.ap !== "object") d.ap = null;
    d.v = 1; return d;
  }
  function merge(a, b) {
    a = norm(JSON.parse(JSON.stringify(a || {}))); b = norm(b);
    ["c", "re"].forEach(function (f) {
      Object.keys(b[f]).forEach(function (id) {
        var x = b[f][id], y = a[f][id];
        if (x && (!y || (x.at || 0) > (y.at || 0))) a[f][id] = x;
      });
    });
    if (b.ap && (!a.ap || (b.ap.at || 0) > (a.ap.at || 0))) a.ap = b.ap;
    return a;
  }
  function sig(d) {
    d = norm(d);
    var s = ["c", "re"].map(function (f) {
      return Object.keys(d[f]).sort().map(function (k) { return k + ":" + d[f][k].at }).join(",");
    }).join("|");
    return s + "|" + (d.ap ? d.ap.at : "");
  }
  var LK = "storetana.r.";
  function readLocal(m) { var v = null; try { v = JSON.parse(localStorage.getItem(LK + m)) } catch (e) {} return norm(v) }
  function writeLocal(m, d) { try { localStorage.setItem(LK + m, JSON.stringify(d)); return true } catch (e) { return false } }
  /* 古い月の手元の写しは、3か月より前のものを捨てる */
  function sweep() {
    try {
      var keep = shiftYm(ym(), -3);
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && k.indexOf(LK) === 0 && k.slice(LK.length) < keep) localStorage.removeItem(k);
      }
    } catch (e) {}
  }

  var cur = { m: null, doc: norm(null) }, dirty = false, busy = null, online = false;
  function on() { var c = root.Sync && Sync.config && Sync.config(); return !!(c && c.url && c.anon && c.key) }
  function open(m) { cur.m = m; cur.doc = readLocal(m); dirty = false; return cur.doc }
  function doc() { return cur.doc }
  function edit(fn) {
    fn(cur.doc);
    var ok = writeLocal(cur.m, cur.doc);
    dirty = true; return ok;
  }
  /* 置き場所と合わせる。結果は { doc, online } */
  function sync() {
    if (busy) return busy.then(function () { return dirty ? sync() : { doc: cur.doc, online: online } });
    if (!on()) { online = false; return Promise.resolve({ doc: cur.doc, online: false }) }
    var m = cur.m;
    busy = Sync.metaGet("tana:" + m).then(function (r) {
      var S = norm(r && r.v), M = merge(S, cur.doc);
      var need = sig(M) !== sig(S);
      return (need ? Sync.metaPut("tana:" + m, M) : Promise.resolve()).then(function () {
        if (cur.m !== m) return;
        cur.doc = merge(M, cur.doc);           /* 送っているあいだに打った数を消さない */
        writeLocal(m, cur.doc);
        dirty = sig(cur.doc) !== sig(M);
        online = true;
      });
    }).then(function () { busy = null; return { doc: cur.doc, online: true } },
      function (e) { busy = null; online = false; throw e });
    return busy;
  }
  /* よその月を見るだけ（書かない） */
  function peek(m) {
    if (!on()) return Promise.resolve(readLocal(m));
    return Sync.metaGet("tana:" + m).then(function (r) { return merge(norm(r && r.v), readLocal(m)) });
  }
  function isDirty() { return dirty }

  sweep();
  root.Tana = { ym: ym, shiftYm: shiftYm, label: label, open: open, doc: doc, edit: edit,
    sync: sync, peek: peek, isDirty: isDirty, merge: merge, _sig: sig };
})(typeof window !== "undefined" ? window : globalThis);
