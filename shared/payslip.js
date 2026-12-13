/* 給与明細の見た目と PDF（2026-12-10）。
   店舗管理アプリ（pay/ 店長が作る）とスタッフ用アプリ（給与明細の画面）の両方が使う。
   ★ store-app と shift-app の shared/payslip.js は同じ中身にしておくこと。

   様式（2026-12-10 竹本さんの指示「正式なものを」）
     国が決めた様式は無い（源泉徴収票とちがう）。市販の用紙や給与ソフトと同じ
     「勤怠・支給・控除」の3段の表＋差引支給額の形にしてある。
     法律で載せることになっている項目（所得税法施行規則100条）：
       氏名・給与の金額・源泉徴収税額（所得税）。社会保険料の額も知らせる決まり（健康保険法など）。
     課税対象額 ＝ 総支給額 − 非課税（通勤手当）− 社会保険料。所得税はこの額で税額表を引く。

   明細の中身 data（store_payslips.data）
     {v:1, shop:"ZIPANG", addr:"住所・電話", month:"2026-12", name:"竹本",
      payday:"2026-12-25",              支給日（空なら出さない）
      days:12, min:2880, rest:540, wages:[1100],  出勤日数・実働の分・休憩の分・時給
     min は休憩を引いたあとの実働（2026-12-13）
      pay:[{nm:"基本給", amt:52800, ds:"1,100円 × 48:00"}, {nm:"通勤手当", amt:3600, free:1}],
                                        支給。free:1 は所得税のかからないもの（通勤手当）
      ded:[{nm:"健康保険", amt:0}, …],  控除（並びは店長の画面の DED のとおり）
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

  var SOCIAL = { "健康保険": 1, "介護保険": 1, "厚生年金": 1, "雇用保険": 1 };

  /* 合計 */
  function totals(d) {
    d = d || {};
    var pay = 0, free = 0, ded = 0, social = 0;
    (d.pay || []).forEach(function (x) { pay += n(x.amt); if (x.free) free += n(x.amt) });
    (d.ded || []).forEach(function (x) { ded += n(x.amt); if (SOCIAL[x.nm]) social += n(x.amt) });
    return { pay: pay, free: free, social: social, taxable: Math.max(0, pay - free - social), ded: ded, net: pay - ded };
  }

  /* 表の中身。[{t:"勤怠", cells:[[見出し, 値, 強調]]}] */
  function model(d) {
    d = d || {};
    var t = totals(d);
    var dedOf = {}; (d.ded || []).forEach(function (x) { dedOf[x.nm] = (dedOf[x.nm] || 0) + n(x.amt) });
    var known = { "健康保険": 1, "介護保険": 1, "厚生年金": 1, "雇用保険": 1, "所得税": 1, "住民税": 1, "その他": 1 };
    var ws = (d.wages && d.wages.length) ? d.wages : [];
    var kin = [["出勤日数", n(d.days) + " 日"], ["労働時間", hm(d.min)],
      ["休憩時間", n(d.rest) ? hm(d.rest) : "0:00"],
      ["時給", ws.length ? ws.map(function (w) { return yen(w) }).join(" / ") + " 円" : ""], ["", ""]];
    var shi = [];
    (d.pay || []).forEach(function (x) {
      if (x.free) return;
      shi.push([x.nm, yen(x.amt)]);
    });
    var fare = 0; (d.pay || []).forEach(function (x) { if (x.free) fare += n(x.amt) });
    shi.push(["通勤手当（非課税）", fare ? yen(fare) : "0"]);
    while ((shi.length + 1) % 5) shi.push(["", ""]);
    shi.push(["総支給額", yen(t.pay), 1]);
    var kou = [
      ["健康保険", yen(dedOf["健康保険"])], ["介護保険", yen(dedOf["介護保険"])], ["厚生年金", yen(dedOf["厚生年金"])],
      ["雇用保険", yen(dedOf["雇用保険"])], ["社会保険料計", yen(t.social), 1],
      ["課税対象額", yen(t.taxable)], ["所得税", yen(dedOf["所得税"])], ["住民税", yen(dedOf["住民税"])],
      ["その他", yen(dedOf["その他"])]
    ];
    /* 店長の画面にない名前の控除が来たときも落とさない */
    Object.keys(dedOf).forEach(function (k) { if (!known[k]) kou.splice(kou.length, 0, [k, yen(dedOf[k])]) });
    while ((kou.length + 1) % 5) kou.push(["", ""]);
    kou.push(["控除合計", yen(t.ded), 1]);
    return {
      t: t,
      secs: [{ t: "勤怠", cells: kin }, { t: "支給", cells: shi }, { t: "控除", cells: kou }],
      sum: [["総支給額", yen(t.pay)], ["控除合計", yen(t.ded)], ["差引支給額", yen(t.net), 1]]
    };
  }

  /* ---- 画面に出す ---- */
  var CSS =
    ".ps{background:#fff;color:#111;border:1px solid var(--line-2,#cfc8b8);border-radius:10px;padding:14px 12px 12px;font-feature-settings:'tnum'}" +
    ".ps-h{display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap}" +
    ".ps-t{font-size:19px;font-weight:800;letter-spacing:.2em}" +
    ".ps-m{font-size:13px;text-align:right;line-height:1.5}" +
    ".ps-who{display:flex;justify-content:space-between;align-items:flex-end;gap:10px;flex-wrap:wrap;margin:12px 0 10px}" +
    ".ps-nm{font-size:16px;font-weight:700;border-bottom:1.5px solid #111;padding:0 18px 2px 2px}.ps-nm small{font-size:12px;font-weight:500;margin-left:4px}" +
    ".ps-shop{font-size:12px;text-align:right;line-height:1.5}.ps-shop b{font-size:13.5px}" +
    ".ps-sec{display:flex;border:1.5px solid #111;margin-top:-1.5px}" +
    ".ps-sec:first-of-type{margin-top:0}" +
    ".ps-lb{writing-mode:vertical-rl;letter-spacing:.4em;font-size:12.5px;font-weight:700;background:#e9e9e9;border-right:1.5px solid #111;" +
      "display:flex;align-items:center;justify-content:center;width:24px;flex:none;padding:4px 0}" +
    ".ps-g{flex:1;display:grid;grid-template-columns:repeat(5,minmax(0,1fr))}" +
    ".ps-c{border-right:1px solid #999;border-bottom:1px solid #999;min-width:0;display:flex;flex-direction:column}" +
    ".ps-c:nth-child(5n){border-right:0}" +
    ".ps-c .l{flex:1;background:#f3f3f3;border-bottom:1px solid #bbb;font-size:10px;text-align:center;padding:3px 1px;min-height:19px;line-height:1.3;overflow-wrap:anywhere;" +
      "display:flex;align-items:center;justify-content:center}" +
    ".ps-c .v{font-size:12.5px;text-align:right;padding:6px 4px;min-height:30px;line-height:1.35;overflow:hidden}" +
    ".ps-c.em .l{background:#ddd;font-weight:700}.ps-c.em .v{font-weight:800}" +
    ".ps-g .ps-c:nth-last-child(-n+5){border-bottom:0}" +
    ".ps-sum{display:grid;grid-template-columns:1fr 1fr 1.3fr;border:1.5px solid #111;margin-top:10px}" +
    ".ps-sum .ps-c:nth-child(5n){border-right:1px solid #999}.ps-sum .ps-c:last-child{border-right:0}.ps-sum .ps-c{border-bottom:0}" +
    ".ps-sum .em .v{font-size:17px}" +
    ".ps-memo{border:1px solid #999;margin-top:10px;font-size:12.5px;white-space:pre-wrap;padding:6px 8px;min-height:20px}" +
    ".ps-memo b{display:block;font-size:10.5px;color:#555;margin-bottom:2px}" +
    "@media (max-width:420px){.ps-c .v{font-size:11.5px;padding:5px 3px}.ps-c .l{font-size:9.5px}}";
  function style() {
    if (!root.document || document.getElementById("psCss")) return;
    var s = document.createElement("style"); s.id = "psCss"; s.textContent = CSS;
    document.head.appendChild(s);
  }
  function cellHtml(c) {
    return '<div class="ps-c' + (c[2] ? " em" : "") + '"><div class="l">' + esc(c[0]) + '</div><div class="v">' + esc(c[1]) + '</div></div>';
  }
  function html(d) {
    style(); d = d || {};
    var M = model(d);
    return '<div class="ps">' +
      '<div class="ps-h"><div class="ps-t">給与明細書</div><div class="ps-m">' + esc(ymLabel(d.month)) +
        (d.payday ? '<br>支給日 ' + esc(dLabel(d.payday)) : '') + '</div></div>' +
      '<div class="ps-who"><div class="ps-nm">' + esc(d.name) + '<small>様</small></div>' +
        '<div class="ps-shop"><b>' + esc(d.shop || "") + '</b>' + (d.addr ? '<br>' + esc(d.addr).replace(/\n/g, "<br>") : '') + '</div></div>' +
      M.secs.map(function (s) {
        return '<div class="ps-sec"><div class="ps-lb">' + esc(s.t) + '</div><div class="ps-g">' + s.cells.map(cellHtml).join("") + '</div></div>';
      }).join("") +
      '<div class="ps-sum">' + M.sum.map(cellHtml).join("") + '</div>' +
      (d.memo ? '<div class="ps-memo"><b>備考</b>' + esc(d.memo) + '</div>' : '') +
      '</div>';
  }

  /* ---- 絵に描く（A4・150dpi） ---- */
  var W = 1240, H = 1754;
  var FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  function draw(d, o) {
    d = d || {}; o = o || {};
    var M = model(d);
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var g = c.getContext("2d");
    var L = 90, R = W - 90;
    function f(sz, wt) { g.font = (wt || 400) + " " + sz + "px " + FONT }
    function fit(s, x, y, max, al) {
      s = String(s); g.textAlign = al || "left";
      var w = g.measureText(s).width;
      if (w > max) {
        g.save(); g.translate(x, y); g.scale(max / w, 1);
        g.textAlign = al || "left"; g.fillText(s, 0, 0); g.restore();
      } else g.fillText(s, x, y);
    }
    function rect(x, y, w, h, fill, lw, col) {
      if (fill) { g.fillStyle = fill; g.fillRect(x, y, w, h) }
      if (lw) { g.lineWidth = lw; g.strokeStyle = col || "#111"; g.strokeRect(x, y, w, h) }
      g.fillStyle = "#111";
    }

    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#111"; g.textBaseline = "alphabetic";

    /* 見出し */
    f(52, 800); fit("給 与 明 細 書", L, 160, 600);
    f(30, 600); fit(ymLabel(d.month), R, 128, 400, "right");
    f(24, 400); if (d.payday) fit("支給日　" + dLabel(d.payday), R, 166, 400, "right");

    /* 氏名と事業所 */
    f(40, 700); fit(d.name || "", L + 6, 270, 480);
    var nw = Math.min(480, g.measureText(d.name || "").width);
    f(28, 500); g.textAlign = "left"; g.fillText("様", L + 6 + nw + 14, 270);
    g.lineWidth = 2.5; g.strokeStyle = "#111"; g.beginPath(); g.moveTo(L, 288); g.lineTo(L + 560, 288); g.stroke();
    f(30, 700); fit(d.shop || "", R, 236, 460, "right");
    f(20, 400);
    String(d.addr || "").split(/\n/).slice(0, 3).forEach(function (s, i) { fit(s, R, 270 + i * 28, 460, "right") });

    /* 表 */
    var LBW = 54, GX = L + LBW, GW = R - GX, CW = GW / 5, LH = 46, VH = 68;
    var y = 360;
    M.secs.forEach(function (s) {
      var rows = Math.ceil(s.cells.length / 5), h = rows * (LH + VH);
      rect(L, y, LBW, h, "#e6e6e6");
      /* 縦書きの見出し */
      f(26, 700); g.textAlign = "center";
      var ch = Array.from(s.t), step = 40, y0 = y + h / 2 - (ch.length - 1) * step / 2 + 9;
      ch.forEach(function (k, i) { g.fillText(k, L + LBW / 2, y0 + i * step) });
      s.cells.forEach(function (cl, i) {
        var cx = GX + (i % 5) * CW, cy = y + Math.floor(i / 5) * (LH + VH);
        rect(cx, cy, CW, LH, cl[2] ? "#d9d9d9" : "#f2f2f2");
        rect(cx, cy, CW, LH, null, 1, "#999");
        rect(cx, cy + LH, CW, VH, null, 1, "#999");
        f(20, cl[2] ? 700 : 400); fit(cl[0], cx + CW / 2, cy + 31, CW - 12, "center");
        f(28, cl[2] ? 800 : 400); fit(cl[1], cx + CW - 12, cy + LH + 45, CW - 20, "right");
      });
      rect(L, y, R - L, h, null, 3);
      g.lineWidth = 3; g.beginPath(); g.moveTo(GX, y); g.lineTo(GX, y + h); g.stroke();
      y += h;
    });

    /* 集計 */
    y += 30;
    var SW = [(R - L) * 0.3, (R - L) * 0.3, (R - L) * 0.4], sx = L;
    M.sum.forEach(function (cl, i) {
      rect(sx, y, SW[i], LH, cl[2] ? "#d9d9d9" : "#f2f2f2");
      rect(sx, y, SW[i], LH, null, 1, "#999");
      rect(sx, y + LH, SW[i], 90, null, 1, "#999");
      f(22, 700); fit(cl[0], sx + SW[i] / 2, y + 32, SW[i] - 16, "center");
      f(cl[2] ? 48 : 34, cl[2] ? 800 : 600); fit(cl[1] + " 円", sx + SW[i] - 18, y + LH + 62, SW[i] - 30, "right");
      sx += SW[i];
    });
    rect(L, y, R - L, LH + 90, null, 3);
    y += LH + 90;

    /* 備考 */
    y += 30;
    var memo = String(d.memo || ""), mh = 150;
    rect(L, y, R - L, mh, null, 1.5, "#666");
    f(20, 700); g.fillStyle = "#555"; g.textAlign = "left"; g.fillText("備考", L + 12, y + 30); g.fillStyle = "#111";
    if (memo) {
      f(24, 400);
      var lines = [];
      memo.split(/\n/).forEach(function (para) {
        var cur = "";
        Array.from(para).forEach(function (ch) {
          if (g.measureText(cur + ch).width > R - L - 30) { lines.push(cur); cur = ch } else cur += ch;
        });
        lines.push(cur);
      });
      lines.slice(0, 3).forEach(function (s, i) { g.textAlign = "left"; g.fillText(s, L + 14, y + 66 + i * 32) });
    }

    if (!o.paper) {   /* 紙で渡すために店長が印刷するときは出さない */
      f(20, 400); g.fillStyle = "#777"; g.textAlign = "center";
      g.fillText("この明細はアプリでお渡ししています。紙が必要なときは店長に伝えてください。", W / 2, H - 90);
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
    totals: totals, model: model, html: html, draw: draw, pdf: pdf, save: save, fileName: fileName,
    yen: yen, hm: hm, ymLabel: ymLabel, dLabel: dLabel
  };
})(typeof window !== "undefined" ? window : globalThis);
