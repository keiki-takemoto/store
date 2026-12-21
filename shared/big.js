/* 「文字を大きく」の切り替え（2026-12-21 竹本さんの指示：レジと棚卸しの字を大きくできるように）。
 *
 * どの字をどれだけ大きくするかは、それぞれの画面の html.bigtx … に書いてある。
 * ここがやるのは、印（html.bigtx）を付け外しすることと、端末ごとに覚えておくことだけ。
 * 画面ごと拡大（zoom）しないのは、レジが「iPadの横画面1枚に収める」作りで、
 * まるごと広げると お会計 のボタンが下にはみ出すため。
 *
 * 使いかた：<button type="button" data-big data-off="文字 大きく" data-on="文字 もどす"></button>
 * このファイルは shift-app/shared/big.js と同じもの。直したら両方に置くこと。
 */
(function () {
  "use strict";
  var K = "zipang.big";
  var on = false;
  try { on = localStorage.getItem(K) === "1" } catch (e) {}

  function draw() {
    document.documentElement.classList.toggle("bigtx", on);
    [].forEach.call(document.querySelectorAll("[data-big]"), function (b) {
      b.setAttribute("aria-pressed", String(on));
      b.textContent = b.getAttribute(on ? "data-on" : "data-off");
    });
  }
  draw();                                   /* 字が出る前に付けて、ちらつかせない */
  document.addEventListener("DOMContentLoaded", draw);
  document.addEventListener("click", function (e) {
    if (!e.target.closest || !e.target.closest("[data-big]")) return;
    on = !on;
    try { localStorage.setItem(K, on ? "1" : "0") } catch (x) {}
    draw();
    window.dispatchEvent(new Event("resize"));   /* テンキーや下の帯の高さを測り直してもらう */
  });
})();
