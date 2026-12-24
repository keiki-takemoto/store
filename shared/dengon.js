/* 伝言板（2026-12-21 竹本さんの指示：出勤した人が、次に入る人たちへ伝言を残せるように）。
 *
 *   Dengon.board(el,opt)  … 書くところと一覧（店の iPad の「伝言板」と、携帯の伝言板の画面）
 *   Dengon.strip(el,opt)  … まだ読んでいないものだけ（朝の日課と、携帯のホームのいちばん上）
 *   Dengon.load(name)     … 読み込む。{items,staff,me}
 *   opt.pad  … 店の iPad なら true。みんなで使うので、名前を画面で選んでもらう
 *   opt.name … いま使っている人の名前を返す関数（携帯・朝の日課）
 *   opt.open … 「伝言板を開く」を押したとき
 *   opt.changed(items) … 読み込んだあとに呼ぶ（件数を出すところ用）
 *
 * 置き場所は store_dengon（SQL の den_list / den_put / den_seen / den_del）。
 * 7日で消える・「大事」は残る・だれに名前を見せるか、は SQL のほうで決めている。
 *
 * 2026-12-24 追加（竹本さんの指示）
 *   ・写真を4枚まで付けられる。この端末で小さくしてから、1枚ずつ送る（den_photo_put）。
 *     そのあとで伝言を出す。写真は開いたときに1枚ずつ受け取る（den_photo）
 *   ・「読みました」を押したら、その人の一覧からは消える。下の「読んだ伝言」にたたむ。
 *     店の iPad では「読む人」を選ぶと、その人がまだ読んでいないものだけになる
 * このファイルは store-app と shift-app で同じもの。直したら両方に置くこと。
 */
(function () {
  "use strict";
  var K_DRAFT = "zipang.den.draft";
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }
  function p2(n) { return ("0" + n).slice(-2) }
  function newId() { return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) }
  function when(ms) {
    var d = new Date(Number(ms) || 0), n = new Date();
    var a = new Date(d.getFullYear(), d.getMonth(), d.getDate()), b = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    var g = Math.round((b - a) / 86400000), t = d.getHours() + ":" + p2(d.getMinutes());
    return (g === 0 ? "きょう " : g === 1 ? "きのう " : (d.getMonth() + 1) + "/" + d.getDate() + "(" + "日月火水木金土"[d.getDay()] + ") ") + t;
  }
  function draft() { try { return JSON.parse(localStorage.getItem(K_DRAFT)) || {} } catch (e) { return {} } }
  function setDraft(o) { try { o ? localStorage.setItem(K_DRAFT, JSON.stringify(o)) : localStorage.removeItem(K_DRAFT) } catch (e) {} }

  /* ---- 写真 ---- */
  var MAXPH = 4, MAXB64 = 420000, phCache = {};
  /* 長い辺 1280px の JPEG にする（1枚 約200KB）。経費の写真（shared/photos.js）と同じやり方 */
  function shrink(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var max = 1280, w = img.naturalWidth, h = img.naturalHeight, out = null;
        if (!w || !h) { rej(new Error("写真を読めませんでした")); return }
        for (var round = 0; round < 4 && !out; round++) {
          var sc = Math.min(1, max / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
          var c = document.createElement("canvas"); c.width = cw; c.height = ch;
          var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cw, ch); g.drawImage(img, 0, 0, cw, ch);
          for (var q = 0.75; q >= 0.4; q -= 0.08) {
            var d = c.toDataURL("image/jpeg", q).split(",")[1] || "";
            if (d.length <= MAXB64) { out = d; break }
          }
          max = Math.round(max * 0.8);
        }
        if (!out) { rej(new Error("写真が大きすぎました")); return }
        res(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("写真を読めませんでした")) };
      img.src = url;
    });
  }
  function photo(id, i) {
    var k = id + ":" + i;
    if (!phCache[k]) phCache[k] = window.Sync.denPhoto(id, i).then(function (r) { return r.data },
      function (e) { delete phCache[k]; throw e });
    return phCache[k];
  }
  function phHtml(it) {
    var n = Math.min(MAXPH, Number(it.ph) || 0), h = "";
    for (var i = 0; i < n; i++) h += '<button type="button" class="dn-im1" data-ph="' + esc(it.id) + ':' + i + '" aria-label="写真' + (i + 1) + 'を大きく見る"></button>';
    return n ? '<div class="dn-ps">' + h + '</div>' : "";
  }
  /* 画面に出た写真の枠に、写真を入れる */
  function fillPhotos(root) {
    root.querySelectorAll(".dn-im1[data-ph]:not([data-ok])").forEach(function (b) {
      b.setAttribute("data-ok", "1");
      var a = b.dataset.ph.split(":");
      photo(a[0], +a[1]).then(function (d) { b.style.backgroundImage = 'url("data:image/jpeg;base64,' + d + '")' },
        function () { b.removeAttribute("data-ok"); b.textContent = "読めませんでした" });
    });
  }
  function bigPhoto(src) {
    var o = document.createElement("div"); o.className = "dn-big";
    o.innerHTML = '<img alt="伝言の写真"><button type="button">閉じる</button>';
    o.querySelector("img").src = src;
    o.addEventListener("click", function () { o.remove() });
    document.body.appendChild(o);
  }
  function onPhotoTap(e) {
    var b = e.target.closest(".dn-im1[data-ph]"); if (!b) return false;
    var a = b.dataset.ph.split(":");
    photo(a[0], +a[1]).then(function (d) { bigPhoto("data:image/jpeg;base64," + d) }, function () {});
    return true;
  }

  var CSS =
    '.dn{font-family:var(--ui)}' +
    '.dn-c{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px 15px;margin-bottom:11px}' +
    '.dn-c.ug{border:2px solid #D1452B;background:#FFF6F4}' +
    '.dn-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;color:var(--ink-2)}' +
    '.dn-h b{font-size:15px;color:var(--ink)}.dn-h .t{margin-left:auto;white-space:nowrap}' +
    '.dn-ug{background:#D1452B;color:#fff;border-radius:7px;font-size:12px;font-weight:800;padding:2px 9px}' +
    '.dn-b{font-size:17px;line-height:1.7;margin:7px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink)}' +
    '.dn-f{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:11px}' +
    '.dn-n{font-size:13px;color:var(--ink-2);line-height:1.7}' +
    '.dn-n.w{margin-top:7px}.dn-n b{color:var(--ink)}' +
    '.dn button{font-family:inherit;cursor:pointer}' +
    '.dn-ok{border:none;background:var(--accent);color:var(--accent-ink);border-radius:11px;font-size:16px;font-weight:700;padding:11px 20px;min-height:46px}' +
    '.dn-ok.on{background:var(--ok-bg);color:var(--ok)}' +
    '.dn-x{border:none;background:none;color:var(--ink-2);font-size:14px;text-decoration:underline;margin-left:auto;padding:10px 4px;min-height:44px}' +
    '.dn button:disabled{opacity:.45}' +
    '.dn-w textarea{width:100%;font-size:17px;line-height:1.7;min-height:96px;padding:11px 13px;border:1px solid var(--line-2);' +
      'border-radius:11px;background:var(--surface);color:var(--ink);font-family:inherit;resize:vertical;display:block}' +
    '.dn-l{font-size:15px;font-weight:700;margin:0 0 7px}.dn-l+.dn-ch{margin-bottom:13px}' +
    '.dn-ch{display:flex;flex-wrap:wrap;gap:8px}' +
    '.dn-ch button,.dn-im{border:1px solid var(--line-2);background:var(--surface);color:var(--ink);border-radius:999px;' +
      'font-size:15px;font-weight:700;padding:9px 16px;min-height:44px}' +
    '.dn-ch button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}' +
    '.dn-im[aria-pressed=true]{background:#D1452B;border-color:#D1452B;color:#fff}' +
    '.dn-go{margin-left:auto;font-size:17px}' +
    '.dn-pk{margin-top:11px;padding-top:11px;border-top:1px dashed var(--line-2)}' +
    '.dn-e{color:var(--ink-3);font-size:15px;text-align:center;line-height:1.9;padding:26px 10px}' +
    '.dn-er{color:var(--ng);font-size:14px;font-weight:700;line-height:1.7;margin:9px 0}' +
    '.dn-t{display:flex;align-items:center;gap:9px;margin:0 2px 9px;font-size:16px;font-weight:800;color:var(--ink)}' +
    '.dn-t i{font-style:normal;background:#D1452B;color:#fff;border-radius:999px;font-size:13px;min-width:25px;text-align:center;padding:1px 8px}' +
    '.dn-t button{margin-left:auto;border:none;background:none;color:var(--accent);font-size:14px;font-weight:700;padding:9px 2px;min-height:44px;white-space:nowrap}' +
    '.dn-ps{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}' +
    '.dn-im1{width:132px;height:132px;border:1px solid var(--line-2);border-radius:11px;background:var(--surface-2) center/cover no-repeat;' +
      'position:relative;padding:0;font-size:12px;color:var(--ink-3)}' +
    '.dn-im1 .rm{position:absolute;top:-8px;right:-8px;width:30px;height:30px;border-radius:50%;border:2px solid #fff;' +
      'background:#333;color:#fff;font-size:16px;line-height:24px;padding:0}' +
    '.dn-big{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;' +
      'padding:calc(env(safe-area-inset-top,0px) + 56px) 10px calc(env(safe-area-inset-bottom,0px) + 14px)}' +
    '.dn-big img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px}' +
    '.dn-big button{position:absolute;top:calc(env(safe-area-inset-top,0px) + 10px);right:12px;border:none;border-radius:999px;' +
      'background:#fff;color:#111;font-size:16px;font-weight:700;padding:10px 20px}' +
    '.dn-pa{border:1px dashed var(--line-2);background:var(--surface);color:var(--ink);border-radius:11px;font-size:15px;font-weight:700;padding:10px 16px;min-height:44px}' +
    '.dn-rd{margin-top:6px}.dn-rd>summary{cursor:pointer;font-size:15px;font-weight:700;color:var(--ink-2);padding:12px 4px;list-style:none}' +
    '.dn-rd>summary::-webkit-details-marker{display:none}.dn-rd .dn-c{opacity:.8}' +
    '.dn-rb{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px}.dn-rb .dn-l{margin:0 4px 0 0}' +
    '.dn-s{margin-bottom:16px}.dn-s .dn-t.no{font-size:14px;font-weight:600;color:var(--ink-2);margin-bottom:0}';
  function style() {
    if (document.getElementById("dnCss")) return;
    var st = document.createElement("style"); st.id = "dnCss"; st.textContent = CSS;
    document.head.appendChild(st);
  }

  function load(name) { return window.Sync.denList(name || "") }
  function errText(e, pad) {
    if (e && e.code === "no_function") return pad
      ? "伝言板の準備がまだです。シフト管理 → 設定 → はじめの設定 の SQL を、もう一度流してください。"
      : "伝言板は、いま店長が準備しています。";
    return (e && e.message) || "うまくいきませんでした";
  }

  function head(it) {
    return '<div class="dn-h">' + (it.urgent ? '<span class="dn-ug">大事</span>' : "") + '<b>' + esc(it.by) + '</b>' +
      '<span class="t">' + esc(when(it.at)) + '</span></div>' + (it.body ? '<div class="dn-b">' + esc(it.body) + '</div>' : "") + phHtml(it);
  }

  /* ---------- 書くところと一覧 ---------- */
  function board(el, opt) {
    style(); opt = opt || {};
    var pad = !!opt.pad, D = null, err = "", busy = false, openId = "", d = draft(), reader = "", pics = [], shrinking = 0;
    var o = { id: d.id || newId(), by: "", body: d.body || "", urgent: !!d.urgent };
    el.classList.add("dn");
    el.innerHTML = '<div class="dn-c dn-w">' +
      (pad ? '<div class="dn-l">書く人</div><div class="dn-ch" data-by></div>' : "") +
      '<div class="dn-l">みんなへの伝言</div>' +
      '<textarea maxlength="500" placeholder="例）レジ横の袋が残り少ないです。明日の朝、出してください。"></textarea>' +
      '<div class="dn-ps" data-pics></div>' +
      '<input type="file" accept="image/*" multiple hidden data-file>' +
      '<div class="dn-f"><button type="button" class="dn-pa" data-add>📷 写真を付ける</button>' +
      '<button type="button" class="dn-im" data-im>大事にする</button>' +
      '<button type="button" class="dn-ok dn-go" data-go>伝言をのせる</button></div>' +
      '<div class="dn-er" data-er hidden></div>' +
      '<div class="dn-n w">スタッフ全員が読みます。7日たつと消えます。<b>「大事」は、消すまでいちばん上に残ります。</b><br>' +
      '急ぎの用件は、LINEか電話で伝えてください（音の通知は出ません）。</div></div><div data-ls></div>';
    function q(s) { return el.querySelector(s) }
    var ta = q("textarea"); ta.value = o.body;

    function drawForm() {
      if (pad) {
        var ns = ((D && D.staff) || []).concat(["店長"]);
        q("[data-by]").innerHTML = ns.map(function (n) {
          return '<button type="button" data-n="' + esc(n) + '" aria-pressed="' + (o.by === n) + '">' + esc(n) + '</button>' }).join("");
      }
      q("[data-im]").setAttribute("aria-pressed", String(o.urgent));
      q("[data-im]").textContent = o.urgent ? "✓ 大事" : "大事にする";
      q("[data-go]").disabled = busy || shrinking > 0;
      q("[data-pics]").innerHTML = pics.map(function (b, i) {
        return '<div class="dn-im1" style="background-image:url(&quot;data:image/jpeg;base64,' + b + '&quot;)">' +
          '<button type="button" class="rm" data-rm="' + i + '" aria-label="この写真を外す">×</button></div>' }).join("") +
        (shrinking ? '<div class="dn-im1" style="display:flex;align-items:center;justify-content:center">小さくしています…</div>' : "");
      q("[data-add]").hidden = pics.length + shrinking >= MAXPH;
    }
    function sayErr(t) { var x = q("[data-er]"); x.hidden = !t; x.textContent = t || "" }

    function drawList() {
      var ls = q("[data-ls]");
      if (!D) { ls.innerHTML = '<div class="dn-e">' + (err ? esc(err) : "読み込んでいます…") + '</div>'; return }
      /* だれの目で見るか。携帯は本人、iPad は「読む人」で選んだ人（選ばなければ全部） */
      var who = pad ? reader : "me";
      function done(it) {
        if (!who) return false;
        if (who === "me") return !!it.seen && !it.mine;
        return (it.names || []).indexOf(who) >= 0;
      }
      function mineOf(it) { return who === "me" ? it.mine : (who && it.by === who) }
      var todo = D.items.filter(function (x) { return !done(x) }), rd = D.items.filter(done);
      var bar = (pad && D.staff.length) ? '<div class="dn-rb"><span class="dn-l">読む人</span><div class="dn-ch">' +
        ['<button type="button" data-rdr="" aria-pressed="' + (!reader) + '">全部を見る</button>'].concat(D.staff.map(function (n) {
          return '<button type="button" data-rdr="' + esc(n) + '" aria-pressed="' + (reader === n) + '">' + esc(n) + '</button>' })).join("") +
        '</div></div>' : "";
      ls.innerHTML = bar + (err ? '<div class="dn-er">' + esc(err) + '（前に読み込んだものを出しています）</div>' : "") +
        (todo.length ? todo.map(function (x) { return card(x, mineOf(x)) }).join("")
          : '<div class="dn-e">' + (who && D.items.length ? (who === "me" ? "" : esc(who) + "さんが") + "まだ読んでいない伝言はありません。" : "いま出ている伝言はありません。") + '</div>') +
        (rd.length ? '<details class="dn-rd"><summary>▸ 読んだ伝言（' + rd.length + '件）</summary>' +
          rd.map(function (x) { return card(x, mineOf(x), true) }).join("") + '</details>' : "");
      fillPhotos(ls);
    }
    function card(it, mine, read) {
      var h = '<div class="dn-c' + (it.urgent ? " ug" : "") + '" data-id="' + esc(it.id) + '">' + head(it);
      if (it.names) {
        h += '<div class="dn-n w">読んだ人：<b>' + (it.names.length ? esc(it.names.join("、")) : "まだいません") + '</b>' +
          ((it.yet || []).length ? '<br>まだの人：' + esc(it.yet.join("、")) : it.names.length ? "　（全員が読みました）" : "") + '</div>';
      }
      h += '<div class="dn-f">';
      if (pad && reader) { if (!mine) h += '<button type="button" class="dn-ok' + (read ? " on" : "") + '" data-rd="' + esc(reader) + '">' + (read ? "✓ 読みました（もどす）" : "読みました") + '</button>' }
      else if (pad) h += '<button type="button" class="dn-ok" data-pk>読みました</button>';
      else if (!it.mine) h += '<button type="button" class="dn-ok' + (it.seen ? " on" : "") + '" data-me>' + (it.seen ? "✓ 読みました（もどす）" : "読みました") + '</button>';
      if (!it.names) h += '<span class="dn-n">' + (it.n ? it.n + "人が読みました" : "") + '</span>';
      if (pad || it.mine) h += '<button type="button" class="dn-x" data-del>消す</button>';
      h += '</div>';
      if (pad && !reader && openId === it.id) {
        h += '<div class="dn-pk"><div class="dn-l">読んだ人の名前を押してください</div><div class="dn-ch">' +
          (it.names || []).concat(it.yet || []).map(function (n) {
            return '<button type="button" data-rd="' + esc(n) + '" aria-pressed="' + ((it.names || []).indexOf(n) >= 0) + '">' + esc(n) + '</button>' }).join("") +
          '</div></div>';
      }
      return h + '</div>';
    }

    function refresh() {
      return load(opt.name ? opt.name() : "").then(function (r) {
        D = { items: r.items || [], staff: r.staff || [] }; err = "";
        if (opt.changed) opt.changed(D.items);
      }).catch(function (e) { err = errText(e, pad) }).then(function () { drawForm(); drawList() });
    }
    function keep() { setDraft(o.body.trim() ? { id: o.id, body: o.body, urgent: o.urgent } : null) }

    ta.addEventListener("input", function () { o.body = ta.value; keep(); sayErr("") });
    q("[data-file]").addEventListener("change", function () {
      var fs = [].slice.call(this.files || []).slice(0, MAXPH - pics.length - shrinking); this.value = "";
      fs.forEach(function (f) {
        shrinking++; drawForm();
        shrink(f).then(function (b) { pics.push(b); o.id = newId() }, function (x) { sayErr(x.message) })
          .then(function () { shrinking--; drawForm() });
      });
    });
    el.addEventListener("click", function (e) {
      var t = e.target, b;
      if ((b = t.closest("[data-n]"))) { o.by = b.dataset.n; sayErr(""); drawForm(); return }
      if (t.closest("[data-im]")) { o.urgent = !o.urgent; keep(); drawForm(); return }
      if (t.closest("[data-add]")) { q("[data-file]").click(); return }
      if ((b = t.closest("[data-rm]"))) {
        /* 送りかけの写真が置き場所に残っていることがあるので、写真を変えたら新しい伝言として出し直す */
        pics.splice(+b.dataset.rm, 1); o.id = newId(); keep(); drawForm(); return }
      if ((b = t.closest("[data-rdr]"))) { reader = b.dataset.rdr; openId = ""; drawList(); return }
      if (onPhotoTap(e)) return;
      if (t.closest("[data-go]")) {
        if (busy) return;
        var by = pad ? o.by : (opt.name ? opt.name() : "");
        if (pad && !by) { sayErr("「書く人」を選んでください。"); return }
        if (!o.body.trim() && !pics.length) { sayErr("伝言を書くか、写真を付けてください。"); ta.focus(); return }
        busy = true; sayErr(""); drawForm();
        var send = Promise.resolve(), id = o.id;
        pics.forEach(function (b, i) { send = send.then(function () { return window.Sync.denPhotoPut(id, i, by, b) }) });
        send.then(function () { return window.Sync.denPut(id, by, o.body, o.urgent) }).then(function () {
          o = { id: newId(), by: "", body: "", urgent: false }; ta.value = ""; setDraft(null); ta.blur(); pics = [];
          if (opt.toast) opt.toast("伝言をのせました");
          return refresh();
        }).catch(function (x) { sayErr(errText(x, pad) + "。書いた文は残してあります。") })
        .then(function () { busy = false; drawForm() });
        return;
      }
      var c = t.closest("[data-id]"); if (!c) return;
      var it = ((D && D.items) || []).filter(function (x) { return x.id === c.dataset.id })[0]; if (!it) return;
      if (t.closest("[data-pk]")) { openId = openId === it.id ? "" : it.id; drawList(); return }
      if ((b = t.closest("[data-rd]"))) { act(b, window.Sync.denSeen(it.id, b.dataset.rd, (it.names || []).indexOf(b.dataset.rd) < 0)); return }
      if ((b = t.closest("[data-me]"))) { act(b, window.Sync.denSeen(it.id, opt.name ? opt.name() : "", !it.seen)); return }
      if ((b = t.closest("[data-del]"))) {
        if (!confirm(pad ? "消せるのは、書いた本人（" + it.by + "）と店長だけです。\nこの伝言を消しますか？" : "この伝言を消しますか？みんなの画面から消えます。")) return;
        act(b, window.Sync.denDel(it.id));
      }
    });
    function act(b, p) {
      b.disabled = true;
      p.then(refresh).catch(function (x) { b.disabled = false; if (opt.toast) opt.toast(errText(x, pad)) });
    }
    drawForm(); drawList();
    return { refresh: refresh };
  }

  /* ---------- まだ読んでいないものだけ ---------- */
  /* 読めないとき・SQLがまだのときは何も出さない（ほかの用事のじゃまをしないため） */
  function strip(el, opt) {
    style(); opt = opt || {};
    var items = null, seq = 0;
    el.classList.add("dn", "dn-s");
    function draw() {
      if (!items) { el.hidden = true; return }
      var a = items.filter(function (x) { return !x.seen && !x.mine });
      el.hidden = !a.length && !opt.always;
      el.innerHTML = '<div class="dn-t' + (a.length ? "" : " no") + '">' +
        (a.length ? 'まだ読んでいない伝言<i>' + a.length + '</i>' : "📌 新しい伝言はありません") +
        '<button type="button" data-op>伝言板を開く ›</button></div>' +
        a.slice(0, 3).map(function (it) {
          return '<div class="dn-c' + (it.urgent ? " ug" : "") + '" data-id="' + esc(it.id) + '">' + head(it) +
            '<div class="dn-f"><button type="button" class="dn-ok" data-ok>読みました</button></div></div>' }).join("") +
        (a.length > 3 ? '<div class="dn-n">ほかに ' + (a.length - 3) + '件あります。読んだものを押すと、次が出ます。</div>' : "");
      fillPhotos(el);
    }
    function refresh() {
      var nm = opt.name ? opt.name() : "", my = ++seq;
      return load(nm).then(function (r) {
        if (my !== seq) return;                       /* 人を変えたあとに、前の人のぶんが届いても使わない */
        items = r.items || []; if (opt.changed) opt.changed(items); draw();
      }).catch(function () { if (my === seq) draw() });
    }
    el.addEventListener("click", function (e) {
      if (e.target.closest("[data-op]")) { if (opt.open) opt.open(); return }
      if (onPhotoTap(e)) return;
      var b = e.target.closest("[data-ok]"); if (!b) return;
      var id = b.closest("[data-id]").dataset.id;
      b.disabled = true;
      window.Sync.denSeen(id, opt.name ? opt.name() : "", true).then(function () {
        items.forEach(function (x) { if (x.id === id) x.seen = true });
        if (opt.changed) opt.changed(items); draw();
      }).catch(function (x) { b.disabled = false; if (opt.toast) opt.toast(errText(x, opt.pad)) });
    });
    el.hidden = true;
    return { refresh: refresh, clear: function () { seq++; items = null; draw() } };
  }

  /* ホームに出す件数：大事なもの＋この24時間に書かれたもの */
  function fresh(items) {
    var lim = Date.now() - 86400000;
    return (items || []).filter(function (x) { return x.urgent || Number(x.at) > lim }).length;
  }
  window.Dengon = { load: load, board: board, strip: strip, fresh: fresh };
})();
