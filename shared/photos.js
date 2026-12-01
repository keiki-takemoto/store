/* 経費のレシート写真（2026-12-02）。経費の画面が使う。
   ・撮った写真は、この端末で小さくしてから送る（長い辺 1600px・JPEG、1枚 約150KB）
   ・送れなかったら端末にためておき、つながったときに送り直す（storephotos.pending）
   ・置き場所は Supabase の store_photos（店長用キーだけ）。id は経費の id と同じ
   ・まとめて保存は ZIP にする（写真はもう縮めてあるので、圧縮はしない「無圧縮ZIP」）
   つなぎ先は Books と同じ（shiftadmin.v1 の sync）。 */
(function (root) {
  "use strict";
  var K_PEND = "storephotos.pending";
  var MAXB64 = 340000;          /* base64 でこれ以下（写真で 約250KB） */
  var cache = {};               /* 見た写真は、開いているあいだ覚えておく */

  function on() { return !!(root.Books && Books.syncOn()) }
  function pend() {
    var v = null;
    try { v = JSON.parse(localStorage.getItem(K_PEND)) } catch (e) {}
    return (v && typeof v === "object") ? v : {};
  }
  function savePend(p) {
    try { localStorage.setItem(K_PEND, JSON.stringify(p)); return true } catch (e) { return false }
  }

  /* ---- 小さくする ---- */
  function shrink(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) { rej(new Error("写真を読めませんでした")); return }
        var out = null;
        for (var round = 0; round < 4 && !out; round++) {
          var sc = Math.min(1, max / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
          var c = document.createElement("canvas"); c.width = cw; c.height = ch;
          var g = c.getContext("2d");
          g.fillStyle = "#fff"; g.fillRect(0, 0, cw, ch);      /* 透明なところは白にする */
          g.drawImage(img, 0, 0, cw, ch);
          for (var q = 0.72; q >= 0.4; q -= 0.08) {
            var d = c.toDataURL("image/jpeg", q).split(",")[1] || "";
            if (d.length <= MAXB64) { out = d; break }
          }
          max = Math.round(max * 0.8);                         /* まだ大きければ、もう一回り小さく */
        }
        if (!out) { rej(new Error("写真が大きすぎました")); return }
        res(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("写真を読めませんでした")) };
      img.src = url;
    });
  }

  /* ---- 送る ---- */
  function add(id, day, b64) {
    var p = pend(); p[id] = { day: day || "", data: b64 }; cache[id] = b64;
    var stored = savePend(p);
    if (!on()) return Promise.resolve({ sent: false, stored: stored });
    return Sync.photoPut(id, day, b64).then(function () {
      var q = pend(); delete q[id]; savePend(q);
      return { sent: true, stored: true };
    }).catch(function (e) { return { sent: false, stored: stored, err: e } });
  }
  var flushing = false;
  function flush() {
    if (flushing || !on()) return Promise.resolve(0);
    var p = pend(), ids = Object.keys(p);
    if (!ids.length) return Promise.resolve(0);
    flushing = true;
    var n = 0, chain = Promise.resolve();
    ids.forEach(function (id) {
      chain = chain.then(function () {
        var it = pend()[id]; if (!it) return;
        return Sync.photoPut(id, it.day, it.data).then(function () {
          var q = pend(); delete q[id]; savePend(q); n++;
        });
      });
    });
    return chain.then(function () { flushing = false; return n },
      function (e) { flushing = false; throw e });
  }
  function pendingIds() { return Object.keys(pend()) }

  /* ---- 見る・消す ---- */
  function get(id) {
    if (cache[id]) return Promise.resolve(cache[id]);
    var p = pend()[id]; if (p) return Promise.resolve(p.data);
    if (!on()) return Promise.reject(new Error("置き場所につないでいません"));
    return Sync.photoGet(id).then(function (r) {
      if (!r || !r.data) return null;
      cache[id] = r.data; return r.data;
    });
  }
  function remove(id) {
    var p = pend(); if (p[id]) { delete p[id]; savePend(p) }
    delete cache[id];
    if (!on()) return Promise.resolve();
    return Sync.photoDel(id).catch(function () {});   /* 消せなくても、保存期間がきたらまとめて消える */
  }

  /* ---- ZIP（無圧縮） ---- */
  var CRC = null;
  function crc32(u8) {
    if (!CRC) {
      CRC = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); CRC[n] = c >>> 0 }
    }
    var x = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) x = CRC[(x ^ u8[i]) & 0xFF] ^ (x >>> 8);
    return (x ^ 0xFFFFFFFF) >>> 0;
  }
  function b64ToU8(b64) {
    var s = atob(b64), u = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u;
  }
  function Zip() {
    var parts = [], central = [], offset = 0, count = 0;
    var enc = new TextEncoder();
    var d = new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    var dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    function hdr(size) { var b = new ArrayBuffer(size); return { b: b, v: new DataView(b) } }
    this.add = function (name, data) {
      var nm = enc.encode(name), crc = crc32(data), sz = data.length;
      var L = hdr(30), v = L.v;
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true);
      v.setUint16(8, 0, true); v.setUint16(10, dosTime, true); v.setUint16(12, dosDate, true);
      v.setUint32(14, crc, true); v.setUint32(18, sz, true); v.setUint32(22, sz, true);
      v.setUint16(26, nm.length, true); v.setUint16(28, 0, true);
      parts.push(L.b, nm, data);
      var C = hdr(46), w = C.v;
      w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true);
      w.setUint16(8, 0x0800, true); w.setUint16(10, 0, true); w.setUint16(12, dosTime, true);
      w.setUint16(14, dosDate, true); w.setUint32(16, crc, true); w.setUint32(20, sz, true);
      w.setUint32(24, sz, true); w.setUint16(28, nm.length, true); w.setUint16(30, 0, true);
      w.setUint16(32, 0, true); w.setUint16(34, 0, true); w.setUint16(36, 0, true);
      w.setUint32(38, 0, true); w.setUint32(42, offset, true);
      central.push(C.b, nm);
      offset += 30 + nm.length + sz; count++;
    };
    this.blob = function () {
      var cdSize = 0; central.forEach(function (x) { cdSize += x.byteLength });
      var E = hdr(22), v = E.v;
      v.setUint32(0, 0x06054b50, true); v.setUint16(8, count, true); v.setUint16(10, count, true);
      v.setUint32(12, cdSize, true); v.setUint32(16, offset, true);
      return new Blob(parts.concat(central, [E.b]), { type: "application/zip" });
    };
    this.count = function () { return count };
  }
  /* 期間の写真を全部受け取って ZIP にする。nameOf(id, day) でファイル名を決める */
  function zipRange(from, to, nameOf, progress) {
    var z = new Zip(), after = "", used = {};
    function step() {
      return Sync.photoPage(from, to, after).then(function (r) {
        var items = (r && r.items) || [];
        items.forEach(function (it) {
          var nm = (nameOf && nameOf(it.id, it.day)) || (it.day + "_" + it.id);
          nm = nm.replace(/[\\\/:*?"<>|]/g, "_");
          var base = nm, k = 2; while (used[nm]) nm = base + "_" + (k++);
          used[nm] = 1;
          z.add(nm + ".jpg", b64ToU8(it.data));
          after = it.id;
        });
        if (progress) progress(z.count());
        return items.length === 20 ? step() : null;
      });
    }
    return step().then(function () { return { blob: z.blob(), n: z.count() } });
  }

  root.Photos = {
    shrink: shrink, add: add, flush: flush, pendingIds: pendingIds,
    get: get, remove: remove, zipRange: zipRange,
    _crc32: crc32
  };
})(typeof window !== "undefined" ? window : globalThis);
