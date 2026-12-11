/* 月次の棚卸し（2026-12-05／2026-12-11 作り直し）。
   ★ store-app と shift-app の shared/tana.js は同じ中身にしておくこと。

   数えた数は、置き場所の store_meta に月ごと1つ（k = "tana:2026-12"）。
   店のiPad（店長用キー）からも、スタッフの携帯（個人用リンクの合言葉）からも打てる。

   2026-12-11 に変えたところ（竹本さんの指示：3人同時・営業中・すぐ在庫へ）
     ・読み書きは meta_get/meta_put をやめて tana_get / tana_count にした。
       混ぜるのは置き場所の中（行を取り置いてから）。3台から同時に送っても消えない。
     ・打った数は tana_count の中で、そのまま在庫に書き込まれる。
     ・同じ数を送り直しても在庫は二度動かない（at が新しいものだけ効く）。

   中身 { v:1,
          c:  { 商品id: {n:数 または null(消した), by:"数えた人", at:ミリ秒,
                         bk:書きかえる前の在庫, d:帳簿とのズレの合計, ap:在庫に入れた印} },
          re: { 商品id: {on:true/false, at:ミリ秒} }   … 店長の「数え直して」
          ap: { … } }                                  … 2026-12-10 以前の「反映」の記録（もう使わない）

   送れていない数は、その端末に残しておいて、つながったときに送る。 */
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
  /* 同じ商品は at が新しいほうが勝つ */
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

  var LK = "storetana.r.", PK = "storetana.p.";
  function readJ(k, def) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? def : v } catch (e) { return def } }
  function writeJ(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch (e) { return false } }
  /* 古い月の手元の写しは、3か月より前のものを捨てる */
  function sweep() {
    try {
      var keep = shiftYm(ym(), -3);
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (!k) continue;
        if (k.indexOf(LK) === 0 && k.slice(LK.length) < keep) localStorage.removeItem(k);
        if (k.indexOf(PK) === 0 && k.slice(PK.length) < keep) localStorage.removeItem(k);
      }
    } catch (e) {}
  }

  /* cur.pend = まだ置き場所に届いていない商品id（その端末で打ったぶん） */
  var cur = { m: null, doc: norm(null), pend: {} }, busy = null, online = false;
  function on() {
    var c = root.Sync && root.Sync.config && root.Sync.config();
    return !!(c && c.url && c.anon && (c.key || c.code));
  }
  function open(m) {
    cur.m = m;
    cur.doc = norm(readJ(LK + m, null));
    cur.pend = readJ(PK + m, {}) || {};
    return cur.doc;
  }
  function doc() { return cur.doc }
  function save() { writeJ(PK + cur.m, cur.pend); return writeJ(LK + cur.m, cur.doc) }

  /* 1つ打つ。n が null なら「打った数を消す」 */
  function set(id, n, by) {
    if (!id) return false;
    cur.doc.c[id] = {
      n: (n === null || n === undefined || isNaN(n)) ? null : Math.max(0, Math.min(99999, Math.floor(n))),
      by: String(by || ""), at: Date.now()
    };
    cur.pend[id] = 1;
    return save();
  }
  function pendCount() { return Object.keys(cur.pend).length }
  function isDirty() { return pendCount() > 0 }

  /* 置き場所と合わせる。打ったぶんを送り、みんなの数を受け取る。結果は { doc, online } */
  function sync() {
    if (busy) return busy;
    if (!on()) { online = false; return Promise.resolve({ doc: cur.doc, online: false }) }
    var m = cur.m;
    var ids = Object.keys(cur.pend);
    var rows = ids.map(function (id) {
      var c = cur.doc.c[id]; if (!c) return null;
      return { id: id, n: (typeof c.n === "number" ? c.n : null), by: c.by || "", at: c.at || 0 };
    }).filter(Boolean);
    var sent = {}; rows.forEach(function (r) { sent[r.id] = r.at });

    var p = rows.length ? root.Sync.tanaCount(m, rows) : root.Sync.tanaGet(m);
    busy = p.then(function (r) {
      if (cur.m !== m) return { doc: cur.doc, online: true };
      var S = norm(r && r.v);
      /* 送っているあいだに打った数は残す */
      cur.doc = merge(S, cur.doc);
      /* 届いたものだけ「送った」にする（そのあと打ち直したものは残す） */
      Object.keys(sent).forEach(function (id) {
        var mine = cur.doc.c[id];
        if (mine && (mine.at || 0) > sent[id]) return;
        delete cur.pend[id];
      });
      save(); online = true;
      return { doc: cur.doc, online: true };
    }).catch(function (e) {
      online = false; throw e;
    }).finally(function () { busy = null });
    return busy;
  }

  /* よその月を見るだけ（書かない） */
  function peek(m) {
    if (!on()) return Promise.resolve(norm(readJ(LK + m, null)));
    return root.Sync.tanaGet(m).then(function (r) { return merge(norm(r && r.v), norm(readJ(LK + m, null))) });
  }
  /* 店長だけ：数え直しを頼む・取り消す */
  function recount(ids, flag) {
    return root.Sync.tanaRecount(cur.m, ids, flag).then(function (r) {
      cur.doc = merge(norm(r && r.v), cur.doc); save();
      return cur.doc;
    });
  }

  sweep();
  root.Tana = {
    ym: ym, shiftYm: shiftYm, label: label, open: open, doc: doc, set: set,
    sync: sync, peek: peek, recount: recount,
    isDirty: isDirty, pendCount: pendCount, merge: merge, online: function () { return online }
  };
})(typeof window !== "undefined" ? window : globalThis);
