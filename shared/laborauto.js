/* シフトから人件費を自動で入れる（2026-12-03）。経費と収支表の画面が使う。
   ・その日の朝 9:00 を過ぎてから画面を開くと、その日に出ているシフトの人を
     「働いた時間」に入れる。開いたままでも 9:00 になれば入る
   ・時間帯：AM＝9:10〜13:00、PM＝13:00〜17:00、終日（AMとPM）＝9:10〜17:00、
     「13:00-17:00」のような時刻のシフトはその時刻
   ・時給と交通費（1日）は 設定 → スタッフ の人ごとの金額。交通費は1日1回分
   ・入れたあとは、人件費のタブでふつうに直せる。消したものは二度と入れない
     （その日の分を入れ終えた印 lauto_日付 を残すので）
   ・どの端末で開いても、同じ人・同じ日は1件になる（id を 日付＋人 で決めている）
   ・もとにするのは、シフト管理で「スタッフの画面に出した」シフト。
     つないでいない端末では、その端末のシフト表を使う */
(function (root) {
  "use strict";
  var START = "2026-12-03";            /* この日より前は自動で入れない（それまでの分は手で入れてある） */
  var HOUR = 9;                        /* この時刻を過ぎたら、その日の分を入れる */
  var SLOT = { AM: ["09:10", "13:00"], PM: ["13:00", "17:00"] };
  var BACK = 31;                       /* 開いていなかった日も、さかのぼってこの日数までは入れる */

  function pad(n) { return ("0" + n).slice(-2) }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) }
  function norm(s) { return String(s || "").replace(/[\s　]/g, "") }
  function lb(x) {
    x = String(x || "").trim();
    if (x === "午前" || /^am$/i.test(x)) return "AM";
    if (x === "午後" || /^pm$/i.test(x)) return "PM";
    if (!x || x === "終日") return "終日";
    return x;
  }
  /* シフトの印 → [始まり, 終わり] */
  function span(label) {
    var L = lb(label);
    if (L === "AM") return SLOT.AM.slice();
    if (L === "PM") return SLOT.PM.slice();
    if (L === "終日") return [SLOT.AM[0], SLOT.PM[1]];
    var m = /^(\d{1,2}):?(\d{2})?\s*[-〜~]\s*(\d{1,2}):?(\d{2})?$/.exec(L);
    return m ? [pad(+m[1]) + ":" + (m[2] || "00"), pad(+m[3]) + ":" + (m[4] || "00")] : null;
  }
  /* 同じ人の AM と PM は1件にまとめる（早いほうの始まり〜遅いほうの終わり） */
  function merge(a, b) {
    if (!a) return b;
    var t = Books.toMin;
    return [t(b[0]) < t(a[0]) ? b[0] : a[0], t(b[1]) > t(a[1]) ? b[1] : a[1]];
  }

  /* 入れる候補の日（まだ印が無く、9:00 を過ぎた日） */
  function dueDays() {
    var now = new Date(), done = {}, out = [];
    Books.rows("laborauto").forEach(function (r) { done[r.day] = 1 });
    var last = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() >= HOUR ? 0 : 1));
    for (var i = BACK; i >= 0; i--) {
      var d = ymd(new Date(last.getFullYear(), last.getMonth(), last.getDate() - i));
      if (d >= START && !done[d]) out.push(d);
    }
    return out;
  }

  /* 月ごとのシフト： { "3": [{sid, label}], ... }。まだ出していない月は null */
  function shiftOfMonth(ym, staff) {
    if (Books.syncOn()) {
      return Sync.getShift(ym).then(function (r) {
        var days = r && r.days;
        if (!days || typeof days !== "object") return null;
        var byName = {}; staff.forEach(function (s) { byName[norm(s.name)] = s });
        var out = {};
        Object.keys(days).forEach(function (k) {
          if (!/^\d+$/.test(k) || !Array.isArray(days[k])) return;
          out[k] = days[k].map(function (a) {
            var s = byName[norm(a && a.name)];
            return s ? { sid: s.id, label: a.label } : null;
          }).filter(Boolean);
        });
        return out;
      });
    }
    var m = Books.shiftMonths()[ym];
    if (!m || !m.assign) return Promise.resolve(null);
    var out = {};
    Object.keys(m.assign).forEach(function (k) {
      out[k] = (m.assign[k] || []).map(function (a) { return { sid: a.s, label: a.label } });
    });
    return Promise.resolve(out);
  }

  /* 時給と交通費：まず置き場所の名簿（いちばん新しい）、無ければこの端末の名簿。
     交通費は w.fare[人] に入れて返す */
  function wages(staff) {
    var w = {}; w.fare = {};
    staff.forEach(function (s) {
      if (typeof s.wage === "number") w[s.id] = s.wage;
      if (typeof s.fare === "number") w.fare[s.id] = s.fare;
    });
    if (!Books.syncOn()) return Promise.resolve(w);
    return Sync.metaGet("staff").then(function (r) {
      var rows = (r && Array.isArray(r.v)) ? r.v : [];
      var byName = {}; staff.forEach(function (s) { byName[norm(s.name)] = s });
      rows.forEach(function (row) {
        var s = byName[norm(row && row.name)];
        if (s && typeof row.wage === "number") w[s.id] = row.wage;
        if (s) { if (typeof row.fare === "number") w.fare[s.id] = row.fare; else delete w.fare[s.id] }
      });
      return w;
    }).catch(function () { return w });
  }

  var running = false;
  /* 入れた件数を返す。ほかの端末と合わせられなかったときは何もしない
     （消した記録を、別の端末の古い控えで入れ直さないため） */
  function run() {
    if (running || !root.Books) return Promise.resolve(0);
    var due = dueDays();
    if (!due.length) return Promise.resolve(0);
    running = true;
    var staff = Books.staff(), n = 0;
    var first = Books.syncOn() ? Books.syncNow(true) : Promise.resolve();
    return first.then(function () {
      if (Books.syncOn() && (Books.busy() || Books.lastErr())) return 0;
      due = dueDays();                                  /* ほかの端末が入れ終えていれば外れる */
      if (!due.length) return 0;
      var months = {};
      due.forEach(function (d) { months[d.slice(0, 7)] = 1 });
      var yms = Object.keys(months), sh = {};
      return Promise.all(yms.map(function (ym) {
        return shiftOfMonth(ym, staff).then(function (x) { sh[ym] = x });
      })).then(function () { return wages(staff) }).then(function (w) {
        due.forEach(function (day) {
          var m = sh[day.slice(0, 7)];
          if (!m) return;                               /* その月のシフトがまだ出ていない → あとで入れる */
          var have = {};
          Books.rows("labor").forEach(function (r) { if (r.day === day) have[r.sid] = 1 });
          var per = {}, order = [];
          (m[String(+day.slice(8))] || []).forEach(function (a) {
            var t = span(a.label); if (!t) return;
            if (!per[a.sid]) order.push(a.sid);
            per[a.sid] = merge(per[a.sid], t);
          });
          order.forEach(function (sid) {
            if (have[sid]) return;                      /* もう手で入れてある人はそのまま */
            var s = staff.filter(function (x) { return x.id === sid })[0];
            var r = { id: "la_" + day + "_" + sid, kind: "labor", day: day, sid: sid, name: s ? s.name : "",
                      start: per[sid][0], end: per[sid][1], fare: w.fare[sid] || 0, auto: 1 };
            if (typeof w[sid] === "number") r.wage = w[sid];
            Books.put(r); n++;
          });
          Books.put({ id: "lauto_" + day, kind: "laborauto", day: day });
        });
        /* 時給が後から入った人：自動で入れた分にだけ時給を足す */
        Books.rows("labor").forEach(function (r) {
          if (r.auto && typeof r.wage !== "number" && typeof w[r.sid] === "number") {
            var c = Object.assign({}, r); delete c.d; c.wage = w[r.sid]; Books.put(c);
          }
        });
        /* ほかの端末が同じ日を入れ直さないよう、すぐ送る */
        if (Books.syncOn()) return Books.syncNow(true).then(function () { return n });
        return n;
      });
    }).then(function (x) { running = false; return x },
            function (e) { running = false; throw e });
  }

  /* 開いているあいだ、1分ごとに「9:00 を過ぎたか」を見る */
  function watch(cb) {
    function go() {
      if (document.visibilityState !== "visible") return;
      run().then(function (k) { if (k && cb) cb(k) }, function () {});
    }
    setTimeout(go, 1500);
    setInterval(go, 60000);
    document.addEventListener("visibilitychange", go);
  }

  root.LaborAuto = { run: run, watch: watch, span: span, SLOT: SLOT, START: START, HOUR: HOUR };
})(typeof window !== "undefined" ? window : globalThis);
