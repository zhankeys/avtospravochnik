/* Схемы узлов: нарисованы сами, упрощённые, не в масштабе. Чужие рисунки сюда не копировать.
 * parts: деталь → svg — сам рисунок детали, at — где стоит номер, to — куда ведут выноски (конец обязан лежать на детали).
 * opt: деталь рисуется, только если точка узла на неё ссылается (units[].points[].at в data.js). */
window.SCHEMES = (function () {
  function c(cls, x, y, r) { return '<circle class="' + cls + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>'; }
  function box(cls, x, y, w, h, r) { return '<rect class="' + cls + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (r || 0) + '"/>'; }
  function path(cls, d) { return '<path class="' + cls + '" d="' + d + '"/>'; }
  function cap(x, y, t) { return '<text class="s-cap" x="' + x + '" y="' + y + '">' + t + "</text>"; }
  function tube(d, w) { return '<path class="s-to" style="stroke-width:' + (w + 3) + '" d="' + d + '"/><path class="s-ti" style="stroke-width:' + w + '" d="' + d + '"/>'; }
  function hex(x, y, r) { // головка болта или гайка с торца
    var p = [];
    for (var i = 0; i < 6; i++) p.push((x + r * Math.cos(i * Math.PI / 3)).toFixed(1) + " " + (y + r * Math.sin(i * Math.PI / 3)).toFixed(1));
    return c("s-body", x, y, r + 3) + path("s-bolt", "M" + p.join("L") + "Z");
  }
  function arc(cx, cy, r, a, b) {
    function p(t) { t = t * Math.PI / 180; return (cx + r * Math.cos(t)).toFixed(1) + " " + (cy + r * Math.sin(t)).toFixed(1); }
    return "M" + p(a) + " A" + r + " " + r + " 0 " + (b - a > 180 ? 1 : 0) + " 1 " + p(b);
  }
  function sector(cx, cy, r1, r2, a, b) {
    function p(r, t) { t = t * Math.PI / 180; return (cx + r * Math.cos(t)).toFixed(1) + " " + (cy + r * Math.sin(t)).toFixed(1); }
    return "M" + p(r2, a) + " A" + r2 + " " + r2 + " 0 0 1 " + p(r2, b) + " L" + p(r1, b) + " A" + r1 + " " + r1 + " 0 0 0 " + p(r1, a) + " Z";
  }
  function coil(x1, x2, y, n, h) {
    var d = "M" + x1 + " " + y, s = (x2 - x1) / (n * 2);
    for (var i = 1; i < n * 2; i++) d += " L" + (x1 + s * i) + " " + (y + (i % 2 ? -h : h));
    return d + " L" + x2 + " " + y;
  }
  var S = {};

  /* ---------- Передний тормоз ---------- */
  S["front-brake"] = {
    title: "Передний тормоз с двух сторон", box: "0 0 360 630",
    svg: cap(8, 18, "Снаружи, колесо снято") + cap(8, 330, "Изнутри, со стороны двигателя") +
      c("s-body", 190, 156, 112) + c("s-line", 190, 156, 66) + c("s-part", 190, 156, 56) + c("s-body", 190, 156, 19) +
      path("s-body", "M62 98 H118 Q102 156 118 214 H62 Q46 156 62 98 Z") + path("s-line", "M80 122 Q72 156 80 190") +
      // изнутри: диск, кулак с проушинами, скоба, суппорт
      c("s-body", 150, 474, 112) + c("s-line", 150, 474, 66) +
      path("s-part", "M150 430 L206 412 L236 404 V436 L196 452 V496 L236 512 V544 L206 536 L150 518 Q112 474 150 430 Z") + c("s-body", 150, 474, 27) + c("s-part", 150, 474, 13) +
      path("s-shoe", "M214 394 H262 V420 H246 V528 H262 V554 H214 Z") +
      box("s-body", 254, 392, 32, 34, 8) + box("s-body", 254, 522, 32, 34, 8) + box("s-body", 250, 418, 72, 112, 14) + c("s-line", 284, 474, 28) + c("s-line", 284, 474, 20),
    parts: {
      "disc-screw": { opt: 1, at: [334, 52], to: [[198, 118]], svg: hex(190, 118, 5) },
      "disc-screws": { opt: 1, at: [334, 110], to: [[234, 152]], svg: hex(228, 156, 5) + hex(152, 156, 5) },
      wheel: { at: [334, 262], to: [[218, 188]], svg: hex(164, 130, 7) + hex(216, 130, 7) + hex(216, 182, 7) + hex(164, 182, 7) },
      "guide-bolts": { at: [262, 350], to: [[269, 400]], svg: hex(270, 406, 8) + hex(270, 542, 8) },
      "bracket-bolts": { at: [60, 606], to: [[220, 532]], svg: hex(226, 424, 8) + hex(226, 527, 8) },
      bleeder: { at: [334, 376], to: [[307, 412]], svg: box("s-bolt", 300, 402, 11, 19, 2) },
      hose: { at: [300, 606], to: [[313, 512]], svg: tube("M314 505 C350 506 350 540 344 592", 7) + hex(312, 505, 7) }
    }
  };

  /* ---------- Задний барабан. Рычаг ручника стоит на задней колодке, поэтому перёд слева ---------- */
  function drum(title, middle, parts) {
    var p = {
      lever: { at: [334, 300], to: [[254, 266]], svg: "" },
      cylinder: { at: [180, 26], to: [[180, 100]], svg: box("s-body", 132, 100, 96, 18, 4) + box("s-part", 150, 92, 60, 32, 6) },
      "upper-spring": { at: [306, 48], to: [[219, 135]], svg: tube("M112 137 H136 " + coil(138, 222, 137, 7, 4).replace("M", "L") + " H248", 2.5) },
      adjuster: { opt: 1, at: [36, 62], to: [[120, 155]], svg: box("s-part", 104, 151, 152, 9, 2) + box("s-body", 124, 146, 14, 19, 2) + path("s-line", "M128 146 V165 M133 146 V165") },
      bar: { opt: 1, at: [36, 62], to: [[120, 155]], svg: path("s-part", "M102 150 H258 V161 H244 L238 157 H122 L116 161 H102 Z") },
      "hold-downs": { at: [22, 218], to: [[64, 218]], svg: c("s-body", 73, 218, 12) + c("s-bolt", 73, 218, 5) + c("s-body", 287, 218, 12) + c("s-bolt", 287, 218, 5) },
      "lower-spring": { at: [58, 398], to: [[133, 304]], svg: tube("M114 302 H124 " + coil(126, 152, 302, 3, 4).replace("M", "L") + " H208 " + coil(210, 234, 302, 3, 4).replace("M", "L") + " H246", 2.5) }
    };
    var lever = tube("M242 281 Q224 292 208 282", 4) + tube(arc(180, 218, 88, -44, 45), 9) + c("s-bolt", 246, 156, 5);
    var shoes = [[-63, 63], [117, 243]].map(function (a) {
      return path("s-lining", sector(180, 218, 112, 125, a[0] + 6, a[1] - 6)) + path("s-body", sector(180, 218, 95, 113, a[0], a[1]));
    }).join("");
    p.lever.svg = lever; p.lever.under = 1; // под колодками: виден только внутренний край и трос
    Object.keys(parts).forEach(function (k) { p[k] = parts[k]; });
    return { title: title, box: "0 0 360 424",
      svg: c("s-block", 180, 218, 142), over: shoes + box("s-part", 130, 310, 100, 20, 3) + c("s-bolt", 166, 322, 4) + c("s-bolt", 194, 322, 4) + middle, parts: p };
  }
  var LEFT = "Задний тормоз левого колеса, барабан снят, перёд машины слева";
  S["rear-drum"] = drum(LEFT, c("s-part", 180, 218, 49) + c("s-body", 180, 218, 18), {
    "drum-screw": { opt: 1, at: [24, 140], to: [[142, 214]], svg: hex(146, 218, 4.5) },
    "drum-screws": { opt: 1, at: [24, 140], to: [[142, 214]], svg: hex(146, 218, 4.5) + hex(214, 218, 4.5) },
    wheel: { at: [24, 306], to: [[154, 244]], svg: hex(157, 195, 6) + hex(203, 195, 6) + hex(203, 241, 6) + hex(157, 241, 6) }
  });
  // Барабан вместе со ступицей: под ним голая ось, колёсных болтов здесь нет
  S["rear-drum-axle"] = drum(LEFT + " вместе со ступицей", c("s-part", 180, 218, 26) + c("s-body", 180, 218, 17), {
    "drum-nut": { opt: 1, at: [24, 140], to: [[172, 214]], svg: hex(180, 218, 12) + c("s-body", 180, 218, 5) }
  });

  /* ---------- Передняя подвеска: вид спереди и рычаг сверху ---------- */
  var wheelSide = box("s-body", 100, 284, 13, 156, 3) + box("s-part", 92, 318, 8, 84, 2) + box("s-body", 112, 346, 48, 28, 3);
  var knuckle = path("s-part", "M172 268 H202 V324 L262 326 V340 L206 346 V396 L196 424 H160 L156 380 L150 374 V344 L166 334 Z");
  var knucklePlain = path("s-part", "M172 268 H202 V330 L206 346 V396 L196 418 H160 L156 380 L150 374 V344 L166 334 Z");
  function suspension(title, kn, arm, parts) {
    var p = {
      "strut-bolts": { at: [56, 226], to: [[178, 279], [178, 309]], svg: hex(186, 282, 7) + hex(186, 311, 7) },
      "hub-nut": { at: [28, 412], to: [[82, 366]], svg: box("s-bolt", 76, 350, 17, 20, 2) },
      wheel: { at: [28, 296], to: [[84, 330]], svg: box("s-bolt", 76, 325, 17, 11, 2) + box("s-bolt", 76, 384, 17, 11, 2) },
      "mount-nuts": { opt: 1, at: [326, 34], to: [[238, 58]], svg: hex(156, 66, 5) + hex(233, 57, 5) + hex(233, 78, 5) },
      "rod-nut": { opt: 1, at: [70, 38], to: [[199, 62]], svg: hex(206, 65, 8) },
      "top-nut": { opt: 1, at: [326, 34], to: [[213, 62]], svg: '<ellipse class="s-body" cx="206" cy="67" rx="34" ry="9"/>' + hex(206, 65, 8) },
      "rod-nut-low": { opt: 1, at: [62, 126], to: [[199, 97]], svg: box("s-bolt", 195, 90, 22, 13, 2) }
    };
    Object.keys(parts).forEach(function (k) { p[k] = parts[k]; });
    return { title: title, box: "0 0 360 724", parts: p,
      svg: cap(8, 18, "Вид спереди") + cap(8, 516, "Рычаг сверху, перёд машины внизу") +
        path("s-block", "M112 84 L132 62 H280 L300 84 V94 H112 Z") + '<ellipse class="s-body" cx="206" cy="67" rx="66" ry="18"/>' +
        path("s-block", "M292 398 H354 V460 H292 Z") + tube("M206 360 H352", 7) +
        box("s-body", 201, 74, 10, 40) + tube("M174 122 L240 132 L174 146 L240 156 L174 170 L240 180 L174 194 L240 204 L176 214", 6) +
        '<ellipse class="s-part" cx="206" cy="112" rx="46" ry="8"/><ellipse class="s-part" cx="206" cy="220" rx="46" ry="8"/>' +
        box("s-body", 194, 222, 24, 72, 3) + path("s-body", "M174 262 H214 V322 H174 Z") + kn + wheelSide +
        path("s-shoe", "M158 432 H198 L300 414 H338 V442 H300 L198 454 H158 Z") + arm };
  }
  var frontBolt = tube("M284 612 V690", 5) + box("s-part", 266, 626, 36, 44, 5) + box("s-bolt", 274, 686, 20, 12, 2);
  var ball = c("s-part", 72, 596, 15) + c("s-body", 72, 596, 7);
  var armL = path("s-block", "M256 520 H354 V712 H256 Z") + path("s-shoe", "M50 598 Q52 576 78 576 L168 578 L252 532 L270 580 Q236 592 238 618 L268 632 V664 L212 658 L78 618 Q52 616 50 598 Z") + ball;
  var armA = path("s-block", "M256 520 H354 V712 H256 Z") + path("s-shoe", "M50 598 Q52 576 78 576 L168 578 L268 532 V572 Q232 592 238 618 L268 632 V664 L212 658 L78 618 Q52 616 50 598 Z") + ball;
  var armOne = path("s-block", "M256 548 H354 V640 H256 Z") + path("s-shoe", "M50 596 Q52 576 78 576 L268 580 V612 L78 616 Q52 616 50 596 Z") + ball;
  var pinch = { at: [44, 470], to: [[172, 412]], svg: c("s-body", 178, 436, 12) + hex(178, 410, 7) };
  var tieKnuckle = { at: [330, 252], to: [[277, 326]], svg: tube("M270 332 L352 320", 6) + c("s-body", 270, 332, 11) + c("s-bolt", 270, 332, 5) };
  var linkStrut = { at: [326, 178], to: [[232, 278]], svg: tube("M216 240 H226", 5) + tube("M227 240 L244 390", 6) + c("s-body", 227, 240, 9) + c("s-bolt", 227, 240, 4) + c("s-body", 244, 390, 9) + c("s-bolt", 244, 390, 4) };
  var linkArm = { at: [326, 480], to: [[250, 430]], svg: tube("M246 390 V430", 6) + c("s-body", 246, 390, 9) + c("s-bolt", 246, 390, 4) + box("s-bolt", 238, 424, 16, 10, 2) };
  var bar = tube("M246 392 H352", 6);
  var front = { at: [332, 634], to: [[290, 690]], svg: frontBolt };
  S["front-suspension"] = suspension("Передняя подвеска правого колеса, стабилизатор закреплён на стойке", knuckle, bar + armL, {
    link: linkStrut, "tie-rod": tieKnuckle, "ball-joint": pinch, "arm-front": front,
    "arm-rear": { at: [332, 524], to: [[284, 548]], svg: c("s-part", 272, 554, 24) + hex(272, 554, 9) }
  });
  var rearLying = { at: [334, 540], to: [[290, 516]], svg: tube("M284 516 V586", 5) + box("s-part", 266, 530, 36, 44, 5) + box("s-bolt", 274, 508, 20, 12, 2) };
  S["front-suspension-b0"] = suspension("Передняя подвеска правого колеса, стабилизатор закреплён на стойке", knuckle, bar + armA, {
    link: linkStrut, "tie-rod": tieKnuckle, "ball-joint": pinch, "arm-rear": rearLying, // болты головками назад
    "arm-front": { at: [332, 634], to: [[290, 608]], svg: tube("M284 612 V686", 5) + box("s-part", 266, 626, 36, 44, 5) + box("s-bolt", 274, 602, 20, 12, 2) }
  });
  S["front-suspension-b0-arm"] = suspension("Передняя подвеска правого колеса, стабилизатор закреплён на рычаге", knuckle, bar + armA, {
    link: linkArm, "tie-rod": tieKnuckle, "ball-joint": pinch, "arm-front": front, "arm-rear": rearLying
  });
  // Granta, Priora: тяга на стойке, шаровая на двух болтах, прямой рычаг с растяжкой
  S["front-suspension-vaz"] = suspension("Передняя подвеска правого колеса: рулевая тяга на стойке, рычаг с растяжкой", knucklePlain, bar + armOne, {
    link: linkArm,
    "tie-rod": { at: [326, 178], to: [[248, 242]], svg: path("s-part", "M218 240 H236 V256 H218 Z") + tube("M242 248 L352 262", 6) + c("s-body", 242, 248, 11) + c("s-bolt", 242, 248, 5) },
    "ball-joint": { at: [44, 470], to: [[160, 414]], svg: path("s-body", "M154 402 H202 V420 H190 V434 H166 V420 H154 Z") + hex(165, 411, 6) + hex(191, 411, 6) },
    "ball-nut": { opt: 1, at: [114, 480], to: [[172, 461]], svg: box("s-bolt", 168, 453, 20, 13, 2) },
    "arm-bolt": { at: [332, 596], to: [[290, 632]], svg: tube("M284 558 V632", 5) + box("s-part", 266, 574, 36, 44, 5) + box("s-bolt", 274, 628, 20, 12, 2) },
    "brace-nut": { at: [66, 546], to: [[140, 566]], svg: tube("M150 616 L196 708", 9) + box("s-body", 137, 570, 26, 7, 1) + box("s-bolt", 139, 558, 22, 13, 2) }
  });

  /* ---------- Сцепление ---------- */
  function clutch(title, inner, parts) {
    var p = {
      flywheel: { at: [82, 24], to: [[90, 84]], svg: box("s-part", 82, 62, 18, 206, 3) + box("s-bolt", 98, 142, 9, 12, 2) + box("s-bolt", 98, 176, 9, 12, 2) },
      disc: { at: [130, 316], to: [[130, 236]], svg: box("s-shoe", 124, 88, 12, 154, 2) + box("s-body", 118, 142, 24, 46, 4) },
      "cover-bolts": { at: [160, 24], to: [[165, 80]], svg: box("s-bolt", 154, 76, 22, 11, 2) + box("s-bolt", 154, 243, 22, 11, 2) },
      "box-bolts-top": { at: [326, 24], to: [[272, 60]], svg: box("s-bolt", 244, 56, 30, 11, 2) },
      "box-bolts-low": { at: [334, 306], to: [[272, 268]], svg: box("s-bolt", 244, 263, 30, 11, 2) }
    };
    Object.keys(parts).forEach(function (k) { p[k] = parts[k]; });
    return { title: title, box: "0 0 360 340", parts: p,
      svg: path("s-block", "M6 50 H64 V280 H6 Z") + cap(10, 170, "Мотор") + path("s-block", "M256 48 L300 78 H354 V252 H300 L256 282 Z") + cap(304, 118, "Коробка") + tube("M64 165 H80", 8) +
        path("s-body", "M160 66 H172 V92 L194 122 V208 L172 238 V264 H160 Z") + box("s-part", 154, 94, 9, 142) + inner + box("s-body", 200, 158, 156, 14) };
  }
  S["clutch-fork"] = clutch("Сцепление, детали раздвинуты. Подшипник двигает вилка", "", {
    bearing: { at: [222, 24], to: [[222, 146]], svg: box("s-part", 212, 140, 20, 50, 4) + path("s-line", "M218 140 V190") },
    "slave-out": { opt: 1, at: [270, 322], to: [[260, 294]], svg: tube("M226 290 H240", 5) + box("s-part", 238, 281, 44, 17, 4) }
  });
  S["clutch-fork"].svg += tube("M228 186 L222 310", 6);
  S["clutch-cylinder"] = clutch("Сцепление, детали раздвинуты. Рабочий цилиндр надет на вал", "", {
    bearing: { at: [222, 316], to: [[222, 188]], svg: box("s-body", 218, 132, 24, 66, 4) + box("s-part", 208, 142, 14, 46, 4) },
    pipe: { opt: 1, at: [222, 24], to: [[230, 72]], svg: tube("M231 134 V62", 6) + box("s-bolt", 224, 56, 14, 12, 2) }
  });

  /* ---------- Цепь ГРМ (Cobalt) ---------- */
  function sprocket(x, y, r) { return '<circle class="s-teeth" cx="' + x + '" cy="' + y + '" r="' + r + '"/>' + c("s-part", x, y, r - 4) + hex(x, y, 9); }
  var chain = "M140 66 H230 A44 44 0 0 1 273 119 L207.5 425 A23 23 0 0 1 162.5 425 L97 119 A44 44 0 0 1 140 66 Z";
  S["timing-chain"] = {
    title: "Цепь ГРМ, вид спереди, передняя крышка снята. Шкив показан отдельно", box: "0 0 360 540",
    svg: path("s-block", "M58 52 H306 V214 H290 V380 L262 464 H108 L58 400 Z") + path("s-line", "M58 214 H306"),
    over: path("s-chain", chain) + path("s-chain-in", chain) + '<circle class="s-teeth" cx="185" cy="420" r="18"/>' + c("s-part", 185, 420, 14) + path("s-axis", "M192 424 L300 482"),
    parts: {
      "cam-sprockets": { under: 1, at: [334, 116], to: [[240, 112]], svg: sprocket(140, 110, 40) + sprocket(230, 110, 40) },
      "cam-marks": { at: [185, 24], to: [[144, 60], [226, 60]], svg: box("s-dot", 130, 58, 20, 15, 4) + box("s-dot", 220, 58, 20, 15, 4) + c("s-dot", 140, 82, 5) + c("s-dot", 230, 82, 5) },
      "crank-mark": { at: [150, 514], to: [[180, 450]], svg: box("s-dot", 175, 440, 20, 15, 4) + c("s-dot", 185, 432, 4) },
      guide: { at: [334, 262], to: [[266, 252]], svg: path("s-shoe", "M269 168 L283 171 L240 382 L226 379 Z") + hex(262, 222, 5) + hex(240, 332, 5) },
      shoe: { at: [26, 214], to: [[88, 222]], svg: path("s-shoe", "M92 160 Q124 290 142 392 L128 396 Q86 310 74 168 Z") + hex(87, 184, 5) },
      tensioner: { at: [26, 372], to: [[68, 356]], svg: box("s-part", 96, 345, 16, 14) + box("s-body", 60, 324, 38, 56, 4) + hex(72, 336, 5) + hex(72, 368, 5) },
      "crank-pulley": { at: [240, 514], to: [[284, 494]], svg: c("s-part", 312, 488, 34) + c("s-line", 312, 488, 28) + c("s-line", 312, 488, 23) + hex(312, 488, 9) }
    }
  };
  return S;
})();
