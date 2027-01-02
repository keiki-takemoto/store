/* 売上の受け口。収支表はここだけから売上を受け取る。
   中身はレジ（./reg/）が置き場所に書いた会計。

   Sales.get(from, to) … from / to は "2026-10-01" の形（両端を含む）
     返すもの（Promise）
       つながっていないとき: {connected:false}
       つながったとき      : {connected:true, total:売上の合計(円), byDay:{"2026-10-01":円, …},
                              consign:歴博委託商品ぶん(円), consignByDay:{…},
                              paypay:PayPayで受け取ったぶん(円), paypayByDay:{…}}
       歴博委託商品は 設定 → 商品 で種類を「歴博委託商品」にした商品。
       値引きのある会計は、明細の金額の割合で分ける（分析の splitAmt と同じ）。
     売上は税込で揃えること（経費も税込で入れているため）。

   Sales.rows(from, to) … 会計そのものが要るとき（レジの控え・集計用）
     {connected:false} か {connected:true, rows:[…]}
     打ち消した会計（voided）も入っているので、数えるときは外すこと。

   つないでいないときは {connected:false, local:true, rows:[…]} を返す。
   その端末のレジが打ったぶんだけ。使うかどうかは呼んだ側が決める
   （何も知らずに使うと「お店ぜんぶの売上」に見えてしまうため、
    connected は false のままにしてある）。 */
(function (root) {
  "use strict";

  /* つなぎ先は シフト管理 → ④設定 で入れたものを、そのまま借りている */
  var K_SHIFT = "shiftadmin.v1";
  function cfg() {
    try { var v = JSON.parse(localStorage.getItem(K_SHIFT)); return (v && v.sync) || null }
    catch (e) { return null }
  }
  function on() {
    var c = cfg();
    return !!(root.Sync && c && c.url && c.anon && c.key);
  }

  /* ---- つないでいないときの、この端末のぶん ---- */

  var K_REG = "storereg.v1";

  /* レジ（./reg/）が localStorage に残している会計。
     つないだあとは「送りおわったものは3日で捨てる」ので、ここが全部になるのは
     まだつないでいない端末だけ。つないである端末では使わないこと。 */
  function localRows(from, to) {
    var v = null;
    try { v = JSON.parse(localStorage.getItem(K_REG)) } catch (e) {}
    var list = (v && Array.isArray(v.sales)) ? v.sales : [];
    return list.filter(function (s) {
      var d = String((s && s.day) || "");
      return d && d >= from && d <= to;
    }).slice().sort(function (a, b) {
      return String(a.at || "") < String(b.at || "") ? -1 : 1;
    });
  }

  /* ---- 歴博委託商品（2026-12-03。家賃を売上の割合で払うときに、ここだけ除くため） ---- */
  var CONSIGN = "歴博委託商品";
  var catMap = null, catP = null;
  function localCats() {
    var m = {};
    try {
      var v = JSON.parse(localStorage.getItem("storeitems.v1"));
      ((v && v.items) || []).forEach(function (it) { if (!it.del) m[it.id] = String(it.cat || "") });
    } catch (e) {}
    return m;
  }
  /* 商品の種類は置き場所の商品台帳から（この端末の台帳が古くても合うように） */
  function cats() {
    if (catMap) return Promise.resolve(catMap);
    if (!on()) return Promise.resolve(localCats());
    if (!catP) catP = root.Sync.itemsGet(null).then(function (r) {
      var m = {}, n = 0;
      /* 消した商品の種類も覚えておく（消す前に売れたぶんを数え落とさないため。分析と同じ） */
      ((r && r.items) || []).forEach(function (sr) { m[sr.id] = String(sr.cat || ""); if (!sr.deleted) n++ });
      catMap = n ? m : localCats();
      return catMap;
    }, function () { catP = null; return localCats() });
    return catP;
  }
  function consignOf(s, m) {
    var tot = Number(s.total) || 0, sum = 0, con = 0;
    (s.lines || []).forEach(function (l) {
      var a = (Number(l.price) || 0) * (Number(l.qty) || 0);
      sum += a;
      if (m[l.id] === CONSIGN) con += a;
    });
    return (sum && con) ? tot * con / sum : 0;
  }

  function rows(from, to) {
    if (!on()) return Promise.resolve({ connected: false, local: true,
                                        rows: localRows(from, to) });
    root.Sync.configure(cfg());
    return root.Sync.salesGet(from, to).then(function (r) {
      return { connected: true, rows: (r && r.items) || [] };
    });
  }

  function get(from, to) {
    return rows(from, to).then(function (r) {
      if (!r.connected) return { connected: false };
      return cats().then(function (m) {
        var total = 0, byDay = {}, consign = 0, conByDay = {}, paypay = 0, ppByDay = {};
        r.rows.forEach(function (s) {
          if (s.voided) return;                     /* 打ち消した会計は数えない */
          var a = Number(s.total) || 0, c = consignOf(s, m);
          total += a; consign += c;
          byDay[s.day] = (byDay[s.day] || 0) + a;
          if (c) conByDay[s.day] = (conByDay[s.day] || 0) + c;
          if (s.pay === "paypay") { paypay += a; ppByDay[s.day] = (ppByDay[s.day] || 0) + a }
        });
        return { connected: true, total: total, byDay: byDay, consign: consign, consignByDay: conByDay,
                 paypay: paypay, paypayByDay: ppByDay };
      });
    });
  }

  root.Sales = { get: get, rows: rows, on: on, localRows: localRows, CONSIGN: CONSIGN,
                 cats: cats, consignOf: consignOf };   /* 会計を自分で足す画面（歴博報告）が、同じ分け方を使うため */
})(typeof window !== "undefined" ? window : globalThis);
