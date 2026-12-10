/* 給与明細の見た目と PDF（2026-12-10）。
   店舗管理アプリ（pay/ 店長が作る）とスタッフ用アプリ（給与明細の画面）の両方が使う。
   ★ store-app と shift-app の shared/payslip.js は同じ中身にしておくこと。

   明細の中身 data（store_payslips.data）
     {v:1, shop:"ZIPANG", month:"2026-12", name:"竹本",
      payday:"2026-12-25",              支給日（空なら出さない）
      days:12, min:2880,                出勤日数・働いた分（分）
      pay:[{nm:"基本給", amt:52800, ds:"1,100円 × 48:00"}, {nm:"交通費", amt:3600, free:1}],
                                        支給。free:1 は所得税のかからないもの（交通費）
      ded:[{nm:"所得税", amt:0}, …],    控除
      memo:"" }

   PDF は文字を絵（canvas）に描いて、その絵を1枚の A4 に貼って作る。
   日本語の書体を PDF に入れると数MBになるため。端末の書体で描くので、どの端末でも崩れない。 */
(function (root) {
  "use strict";

  function n(v) { return Math.round(Number(v) || 0) }
  function yen(v) { return n(v).toLocaleString("ja-JP") }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function hm(min) { min = n(min); return Math.floor(min / 60) + ":" + ("0" + (min % 60)).slice(-2) }
  function ymLabel(ym) { var p = String(ym || "").split("-"); return p.length === 2 ? (+p[0]) + "年" + (+p[1]) + "月分" : "" }
  function dLabel(d) { var p = String(d || "").split("-"); return p.length === 3 ? (+p[0]) + "年" + (+p[1]) + "月" + (+p[2]) + "日" : "" }

  /* 合計 */
  function totals(d) {
    d = d || {};
    var pay = 0, free = 0, ded = 0;
    (d.pay || []).forEach(function (x) { pay += n(x.amt); if (x.free) free += n(x.amt) });
    (d.ded || []).forEach(function (x) { ded += n(x.amt) });
    return { pay: pay, free: free, taxable: pay - free, ded: ded, net: pay - ded };
  }
  /* 0円の控除は並べない（所得税だけはいつも出す） */
  function dedShown(d) {
    return (d.ded || []).filter(function (x) { return n(x.amt) !== 0 || x.nm === "所得税" });
  }

  /* ---- 画面に出す ---- */
  var CSS =
    ".ps{background:var(--surface,#fff);color:var(--ink,#1b1a17);border:1px solid var(--line-2,#cfc8b8);border-radius:12px;padding:16px 16px 14px;font-feature-settings:'tnum'}" +
    ".ps-h{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:10px}" +
    ".ps-t{font-size:18px;font-weight:800;letter-spacing:.08em}" +
    ".ps-m{font-size:13px;color:var(--ink-2,#57534a);margin-top:2px}" +
    ".ps-nm{font-size:16px;font-weight:700;text-align:right}.ps-nm small{font-size:12px;font-weight:500;margin-left:2px}" +
    ".ps-shop{font-size:12px;color:var(--ink-2,#57534a);text-align:right;margin-top:2px}" +
    ".ps-kv{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;color:var(--ink-2,#57534a);padding:8px 0;border-top:1px solid var(--line,#e4dfd4);border-bottom:1px solid var(--line,#e4dfd4)}" +
    ".ps-kv b{color:var(--ink,#1b1a17);font-weight:700;margin-left:4px}" +
    ".ps-sec{margin-top:12px}.ps-sec h4{margin:0 0 4px;font-size:12px;color:var(--ink-3,#8b857a);font-weight:700;letter-spacing:.1em}" +
    ".ps-r{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:5px 0;font-size:14px;border-bottom:1px dashed var(--line,#e4dfd4)}" +
    ".ps-r .ds{display:block;font-size:11px;color:var(--ink-3,#8b857a)}" +
    ".ps-r .a{white-space:nowrap}" +
    ".ps-r.sum{border-bottom:0;font-weight:800}" +
    ".ps-net{margin-top:12px;display:flex;flex-wrap:wrap;gap:2px 10px;justify-content:space-between;align-items:baseline;background:var(--surface-2,#f3f0e9);border-radius:10px;padding:12px 14px}" +
    ".ps-net span{font-size:13px;font-weight:700}.ps-net b{font-size:24px;font-weight:800;margin-left:auto;white-space:nowrap}" +
    ".ps-memo{margin-top:10px;font-size:13px;white-space:pre-wrap;color:var(--ink-2,#57534a)}";
  function style() {
    if (!root.document || document.getElementById("psCss")) return;
    var s = document.createElement("style"); s.id = "psCss"; s.textContent = CSS;
    document.head.appendChild(s);
  }
  function rowsHtml(list) {
    return list.map(function (x) {
      return '<div class="ps-r"><span>' + esc(x.nm) + (x.ds ? '<span class="ds">' + esc(x.ds) + '</span>' : '') +
        '</span><span class="a">' + yen(x.amt) + ' 円</span></div>';
    }).join("");
  }
  function html(d) {
    style(); d = d || {};
    var t = totals(d), dd = dedShown(d);
    return '<div class="ps">' +
      '<div class="ps-h"><div><div class="ps-t">給与明細書</div><div class="ps-m">' + esc(ymLabel(d.month)) + '</div></div>' +
      '<div><div class="ps-nm">' + esc(d.name) + '<small>様</small></div><div class="ps-shop">' + esc(d.shop || "") + '</div></div></div>' +
      '<div class="ps-kv">' +
        (d.payday ? '<span>支給日<b>' + esc(dLabel(d.payday)) + '</b></span>' : '') +
        '<span>出勤日数<b>' + n(d.days) + ' 日</b></span>' +
        '<span>働いた時間<b>' + hm(d.min) + '</b></span></div>' +
      '<div class="ps-sec"><h4>支給</h4>' + rowsHtml(d.pay || []) +
        '<div class="ps-r sum"><span>支給合計</span><span class="a">' + yen(t.pay) + ' 円</span></div></div>' +
      '<div class="ps-sec"><h4>控除</h4>' + (dd.length ? rowsHtml(dd) : '<div class="ps-r"><span>なし</span><span></span></div>') +
        '<div class="ps-r sum"><span>控除合計</span><span class="a">' + yen(t.ded) + ' 円</span></div></div>' +
      '<div class="ps-net"><span>差引支給額（手取り）</span><b>' + yen(t.net) + ' 円</b></div>' +
      (d.memo ? '<div class="ps-memo">' + esc(d.memo) + '</div>' : '') +
      '</div>';
  }

  /* ---- 絵に描く（A4・150dpi） ---- */
  var W = 1240, H = 1754;
  var FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  function draw(d, o) {
    d = d || {}; o = o || {};
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var g = c.getContext("2d"), t = totals(d), dd = dedShown(d);
    var L = 110, R = W - 110;
    function f(sz, wt) { g.font = (wt || 400) + " " + sz + "px " + FONT }
    function text(s, x, y, al) { g.textAlign = al || "left"; g.fillText(String(s), x, y) }
    function line(y, w, col) { g.strokeStyle = col || "#222"; g.lineWidth = w || 2; g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke() }
    /* 長い文字は縮めて入れる */
    function fit(s, x, y, max, al) { s = String(s); g.textAlign = al || "left"; var w = g.measureText(s).width; if (w > max) { g.save(); g.translate(x, y); g.scale(max / w, 1); g.fillText(s, 0, 0); g.restore() } else g.fillText(s, x, y) }

    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#111"; g.textBaseline = "alphabetic";

    f(56, 800); text("給 与 明 細 書", W / 2, 190, "center");
    f(30, 500); text(ymLabel(d.month), W / 2, 245, "center");

    f(40, 700); fit(d.name + " 様", L, 340, 620);
    g.strokeStyle = "#111"; g.lineWidth = 2; g.beginPath(); g.moveTo(L, 356); g.lineTo(L + 620, 356); g.stroke();
    f(28, 600); fit(d.shop || "", R, 330, 420, "right");
    f(22, 400); if (d.payday) text("支給日　" + dLabel(d.payday), R, 368, "right");

    /* 勤怠 */
    var y = 450;
    f(24, 700); g.fillStyle = "#555"; text("勤 怠", L, y); g.fillStyle = "#111";
    line(y + 16, 2);
    f(28, 400);
    text("出勤日数", L + 10, y + 66); text(n(d.days) + " 日", L + 430, y + 66, "right");
    text("働いた時間", L + 540, y + 66); text(hm(d.min), R - 10, y + 66, "right");
    line(y + 92, 1, "#bbb");

    function block(title, list, sumNm, sumAmt, y0) {
      f(24, 700); g.fillStyle = "#555"; text(title, L, y0); g.fillStyle = "#111";
      line(y0 + 16, 2);
      var yy = y0 + 16;
      list.forEach(function (x) {
        var h = x.ds ? 84 : 60;
        f(28, 400); fit(x.nm, L + 10, yy + 42, 620);
        if (x.ds) { f(21, 400); g.fillStyle = "#666"; fit(x.ds, L + 10, yy + 72, 620); g.fillStyle = "#111" }
        f(28, 500); text(yen(x.amt) + " 円", R - 10, yy + 42, "right");
        yy += h; line(yy, 1, "#ccc");
      });
      if (!list.length) { f(26, 400); g.fillStyle = "#666"; text("なし", L + 10, yy + 42); g.fillStyle = "#111"; yy += 60; line(yy, 1, "#ccc") }
      f(30, 800); text(sumNm, L + 10, yy + 48); text(yen(sumAmt) + " 円", R - 10, yy + 48, "right");
      yy += 68; line(yy, 2);
      return yy;
    }
    y = block("支 給", d.pay || [], "支給合計", t.pay, y + 170);
    y = block("控 除", dd, "控除合計", t.ded, y + 80);

    /* 差引 */
    y += 60;
    g.lineWidth = 4; g.strokeStyle = "#111"; g.strokeRect(L, y, R - L, 120);
    f(30, 700); text("差引支給額", L + 30, y + 74);
    f(52, 800); text(yen(t.net) + " 円", R - 30, y + 80, "right");
    y += 120;

    if (d.memo) {
      y += 60; f(24, 700); g.fillStyle = "#555"; text("お知らせ", L, y); g.fillStyle = "#111";
      f(26, 400);
      var words = String(d.memo).split(/\n/), lines = [];
      words.forEach(function (para) {
        var cur = "";
        Array.from(para).forEach(function (ch) {
          if (g.measureText(cur + ch).width > R - L - 20) { lines.push(cur); cur = ch } else cur += ch;
        });
        lines.push(cur);
      });
      lines.slice(0, 8).forEach(function (s, i) { text(s, L + 10, y + 46 + i * 40) });
    }

    if (!o.paper) {   /* 紙で渡すために店長が印刷するときは出さない */
      f(20, 400); g.fillStyle = "#777";
      text("この明細はアプリでお渡ししています。紙が必要なときは店長に伝えてください。", W / 2, H - 90, "center");
    }
    return c;
  }

  /* ---- 絵を1枚の A4 の PDF にする ---- */
  function b64bytes(b64) {
    var s = atob(b64), a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }
  function pdfBlob(canvas) {
    var jpg = b64bytes(canvas.toDataURL("image/jpeg", 0.9).split(",")[1]);
    var enc = function (s) { var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a };
    var PW = 595.28, PH = 841.89;
    var content = "q " + PW + " 0 0 " + PH + " 0 0 cm /Im0 Do Q\n";
    var parts = [], off = [], len = 0;
    function push(x) { var u = typeof x === "string" ? enc(x) : x; parts.push(u); len += u.length }
    function obj(i, body) { off[i] = len; push(i + " 0 obj\n"); body(); push("\nendobj\n") }
    push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    obj(1, function () { push("<< /Type /Catalog /Pages 2 0 R >>") });
    obj(2, function () { push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>") });
    obj(3, function () { push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + PW + " " + PH + "] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>") });
    obj(4, function () {
      push("<< /Type /XObject /Subtype /Image /Width " + canvas.width + " /Height " + canvas.height +
        " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpg.length + " >>\nstream\n");
      push(jpg); push("\nendstream");
    });
    obj(5, function () { push("<< /Length " + content.length + " >>\nstream\n" + content + "endstream") });
    var xref = len;
    var x = "xref\n0 6\n0000000000 65535 f \n";
    for (var i = 1; i <= 5; i++) x += ("000000000" + off[i]).slice(-10) + " 00000 n \n";
    push(x + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
    return new Blob(parts, { type: "application/pdf" });
  }
  function fileName(d) {
    return "給与明細_" + (d.month || "") + "_" + String(d.name || "").replace(/[\\/:*?"<>|\s]/g, "") + ".pdf";
  }
  function pdf(d, o) { return pdfBlob(draw(d, o)) }

  /* 保存する。スマホは「共有」から「ファイルに保存」、パソコンはダウンロード */
  function save(d, o) {
    var blob = pdf(d, o), name = fileName(d);
    var file = null;
    try { file = new File([blob], name, { type: "application/pdf" }) } catch (e) {}
    var mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (mobile && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: name }).then(function () { return "shared" }, function (e) {
        if (e && e.name === "AbortError") return "cancel";
        download(blob, name); return "download";
      });
    }
    download(blob, name);
    return Promise.resolve("download");
  }
  function download(blob, name) {
    var u = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u) }, 60000);
  }

  root.Payslip = {
    totals: totals, html: html, draw: draw, pdf: pdf, save: save, fileName: fileName,
    yen: yen, hm: hm, ymLabel: ymLabel, dLabel: dLabel
  };
})(typeof window !== "undefined" ? window : globalThis);
