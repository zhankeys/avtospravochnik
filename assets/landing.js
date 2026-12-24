/* Живая схема на главной */
(function () { // значения — из data.js, запись chevrolet-cobalt; при правке базы сверить
  var S = window.SCHEMES["front-suspension"], pic = document.getElementById("demo-pic"), read = document.getElementById("demo-read");
  var P = [["top-nut", "Верхняя гайка стойки", "65 Н·м"], ["strut-bolts", "Болты стойки к кулаку", "110 Н·м"], ["wheel", "Колёсные гайки", "140 Н·м"], ["hub-nut", "Гайка ступицы", "200–250 Н·м"]];
  function num(k) { for (var i = 0; i < P.length; i++) if (P[i][0] === k) return i + 1; return 0; }
  function layer(under) {
    return Object.keys(S.parts).filter(function (k) { var p = S.parts[k]; return !!p.under === under && (num(k) || !p.opt); }).map(function (k) {
      return '<g class="s-p"' + (num(k) ? ' data-pt="' + num(k) + '"' : "") + ">" + S.parts[k].svg + "</g>";
    }).join("");
  }
  pic.innerHTML = '<svg class="scheme" viewBox="0 0 360 484" role="group" aria-label="Передняя стойка, вид спереди">' + S.svg + layer(true) + (S.over || "") + layer(false) + P.map(function (p, i) {
    var a = S.parts[p[0]];
    return '<g class="s-pt" role="button" tabindex="0" data-pt="' + (i + 1) + '" aria-label="' + p[1] + ", " + p[2] + '">' + a.to.map(function (t) { return '<path d="M' + a.at.join(" ") + " L" + t.join(" ") + '"/>'; }).join("") +
      '<circle class="s-hit" cx="' + a.at[0] + '" cy="' + a.at[1] + '" r="27"/><circle class="s-num" cx="' + a.at[0] + '" cy="' + a.at[1] + '" r="17"/><text x="' + a.at[0] + '" y="' + (a.at[1] + 7) + '">' + (i + 1) + "</text></g>";
  }).join("") + "</svg>";
  function pick(n) {
    pic.querySelectorAll("[data-pt]").forEach(function (el) {
      var on = +el.getAttribute("data-pt") === n;
      el.classList.toggle("on", on); if (el.hasAttribute("role")) el.setAttribute("aria-pressed", on);
    });
    read.innerHTML = "<b>" + P[n - 1][2] + "</b><span>" + P[n - 1][1] + "</span>" + (n === 3 ? "" : "<i>сверить</i>");
  }
  pic.addEventListener("click", function (e) { var g = e.target.closest("[data-pt]"); if (g) pick(+g.getAttribute("data-pt")); });
  pic.addEventListener("keydown", function (e) { var g = e.target.closest("[data-pt]"); if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(+g.getAttribute("data-pt")); } });
  pick(2);
})();
