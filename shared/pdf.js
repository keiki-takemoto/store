/* 絵（canvas）をA4のPDFにして、共有・保存する。月次報告と歴博報告で使う。
   給与明細（payslip.js）はスタッフ用アプリと同じ中身にそろえてあるので、別のまま。

   Pdf.pen(幅, 高さ, 地の色) … 絵を描く道具 {c, g, box, t, round}
   Pdf.blob([canvas,…])      … 1枚ずつA4に貼る。よこ長の絵は、よこ向きのA4になる
   Pdf.save([canvas,…], ファイル名) … iPadや携帯では「共有」、パソコンではダウンロード */
(function (root) {
  "use strict";
  var SC = 1.5, FN = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';

  function pen(w, h, bg) {
    var c = document.createElement("canvas"); c.width = Math.round(w * SC); c.height = Math.round(h * SC);
    var g = c.getContext("2d"); g.scale(SC, SC); g.fillStyle = bg || "#fff"; g.fillRect(0, 0, w, h); g.textBaseline = "middle";
    return on(g, c);
  }
  /* いまある絵の上に描くとき */
  function on(g, c) {
    return {c: c, g: g,
      box: function (x, y, w, h, fill, line, lw) { if (fill) { g.fillStyle = fill; g.fillRect(x, y, w, h) } if (line) { g.strokeStyle = line; g.lineWidth = lw || 1; g.strokeRect(x, y, w, h) } },
      round: function (x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath() },
      /* 幅に入らなければ字を小さくする */
      t: function (s, x, y, o) {
        o = o || {}; s = String(s); var z = o.z || 15;
        g.fillStyle = o.c || "#111"; g.textAlign = o.a || "left";
        do { g.font = (o.b || 500) + " " + z + "px " + FN; if (!o.w || g.measureText(s).width <= o.w) break; z -= .5 } while (z > (o.min || 7));
        if (o.w && g.measureText(s).width > o.w) { while (s.length > 1 && g.measureText(s + "…").width > o.w) s = s.slice(0, -1); s += "…" }
        g.fillText(s, x, y);
      }};
  }

  function bytes(s) { var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 255; return a }
  function blob(cs) {
    var parts = [], off = [], len = 0, n = cs.length;
    function push(x) { var u = typeof x === "string" ? bytes(x) : x; parts.push(u); len += u.length }
    function o(i, f) { off[i] = len; push(i + " 0 obj\n"); f(); push("\nendobj\n") }
    push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
    o(1, function () { push("<< /Type /Catalog /Pages 2 0 R >>") });
    o(2, function () { push("<< /Type /Pages /Kids [" + cs.map(function (_, i) { return (3 + i * 3) + " 0 R" }).join(" ") + "] /Count " + n + " >>") });
    cs.forEach(function (c, i) {
      var b = 3 + i * 3, land = c.width > c.height, PW = land ? 841.89 : 595.28, PH = land ? 595.28 : 841.89;
      var jpg = bytes(atob(c.toDataURL("image/jpeg", 0.92).split(",")[1])), ct = "q " + PW + " 0 0 " + PH + " 0 0 cm /Im0 Do Q\n";
      o(b, function () { push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + PW + " " + PH + "] /Resources << /XObject << /Im0 " + (b + 1) + " 0 R >> >> /Contents " + (b + 2) + " 0 R >>") });
      o(b + 1, function () { push("<< /Type /XObject /Subtype /Image /Width " + c.width + " /Height " + c.height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpg.length + " >>\nstream\n"); push(jpg); push("\nendstream") });
      o(b + 2, function () { push("<< /Length " + ct.length + " >>\nstream\n" + ct + "endstream") });
    });
    var xr = len, tot = 3 + n * 3, x = "xref\n0 " + tot + "\n0000000000 65535 f \n";
    for (var i = 1; i < tot; i++) x += ("000000000" + off[i]).slice(-10) + " 00000 n \n";
    push(x + "trailer\n<< /Size " + tot + " /Root 1 0 R >>\nstartxref\n" + xr + "\n%%EOF\n");
    return new Blob(parts, {type: "application/pdf"});
  }
  function download(b, name) {
    var u = URL.createObjectURL(b), a = document.createElement("a");
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u) }, 60000);
  }
  function save(cs, name) {
    var b = blob(cs), file = null;
    try { file = new File([b], name, {type: "application/pdf"}) } catch (e) {}
    var mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (mobile && file && navigator.canShare && navigator.canShare({files: [file]})) {
      navigator.share({files: [file], title: name}).catch(function (e) { if (!e || e.name !== "AbortError") download(b, name) });
      return;
    }
    download(b, name);
  }
  root.Pdf = {pen: pen, on: on, blob: blob, save: save};
})(window);
