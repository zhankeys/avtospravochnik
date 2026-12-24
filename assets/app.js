/* АвтоСправочник — справочник по ремонту автомобилей.
 * Чистый JavaScript без зависимостей, работает на GitHub Pages и при открытии файла с диска.
 */
(function () {
  "use strict";

  var STORAGE_KEY = "avtospravochnik-data-v1";

  /* ---------- Описание разделов (модулей) ---------- */
  var SECTIONS = [
    { id: "service", title: "Техобслуживание", icon: "🛠", kind: "group", parts: [
      { key: "intervals", title: "Интервалы ТО", cols: [["item", "Операция"], ["km", "Пробег, км", 1], ["months", "Срок, мес", 1], ["note", "Примечание"]] },
      { key: "fluids", title: "Жидкости и заправочные объёмы", cols: [["name", "Жидкость"], ["spec", "Спецификация / вязкость"], ["volume", "Объём, л", 1], ["note", "Примечание"]] }
    ] },
    { id: "timing", title: "Привод ГРМ", icon: "⚙", kind: "timing" },
    { id: "torque", title: "Моменты затяжки", icon: "🔩", kind: "table",
      cols: [["part", "Соединение"], ["value", "Момент, Н·м", 1], ["note", "Стадии / порядок / примечание"]] },
    { id: "adjust", title: "Регулировки и параметры", icon: "📐", kind: "table",
      cols: [["param", "Параметр"], ["value", "Значение", 1], ["note", "Примечание"]] },
    { id: "electric", title: "Электросхемы и расположение", icon: "⚡", kind: "media" },
    { id: "parts", title: "Запчасти и артикулы", icon: "📦", kind: "table",
      cols: [["part", "Деталь"], ["oem", "Номер OEM"], ["analog", "Аналоги"], ["note", "Примечание"]] },
    { id: "faults", title: "Неисправности", icon: "🩺", kind: "table",
      cols: [["symptom", "Признак"], ["cause", "Возможные причины"], ["check", "Проверка / устранение"]] },
    { id: "labor", title: "Нормо-часы", icon: "⏱", kind: "table",
      cols: [["work", "Работа"], ["hours", "Время, ч", 1], ["note", "Примечание"]] },
    { id: "notes", title: "Заметки мастера", icon: "📝", kind: "text" },
    { id: "sources", title: "Источники", icon: "📚", kind: "table",
      cols: [["title", "Книга / документ"], ["page", "Стр.", 1], ["note", "Что взято"]] }
  ];
  var MEDIA_COLS = [["title", "Название"], ["src", "Файл или ссылка (images/…)"], ["note", "Примечание"]];
  var DTC_COLS = [["code", "Код"], ["title", "Описание"], ["causes", "Частые причины"]];
  var VEHICLE_FIELDS = [
    ["make", "Марка", "Например: Toyota"],
    ["model", "Модель", "Например: Corolla E150"],
    ["years", "Годы выпуска", "2006–2013"],
    ["engine", "Двигатель", "1.6 16V"],
    ["engineCode", "Код двигателя", "1ZR-FE"],
    ["fuel", "Топливо", "Бензин / Дизель / Газ"],
    ["power", "Мощность", "124 л.с."],
    ["transmission", "Коробка", "МКПП / АКПП / вариатор"]
  ];

  function rowsOf(list, key) {
    return list.map(function (n) { var o = {}; o[key] = n; return o; });
  }
  function blankSections() {
    return {
      service: {
        intervals: rowsOf(["Замена моторного масла и масляного фильтра", "Замена воздушного фильтра", "Замена салонного фильтра",
          "Замена топливного фильтра", "Замена свечей зажигания", "Замена ремня (цепи) ГРМ", "Замена охлаждающей жидкости",
          "Замена тормозной жидкости", "Замена масла в КПП"], "item"),
        fluids: rowsOf(["Моторное масло (с фильтром)", "Охлаждающая жидкость", "Масло МКПП / жидкость АКПП", "Тормозная жидкость",
          "Жидкость ГУР", "Хладагент кондиционера"], "name")
      },
      timing: { type: "", interval: "", interference: "", steps: [], note: "", images: [] },
      torque: rowsOf(["Болты головки блока цилиндров", "Болты крышек коренных подшипников", "Болты (гайки) шатунов", "Болт шкива коленвала",
        "Болты маховика", "Свечи зажигания", "Сливная пробка поддона", "Колёсные болты / гайки"], "part"),
      adjust: rowsOf(["Зазоры клапанов (впуск / выпуск)", "Обороты холостого хода", "Компрессия (норма / минимум)", "Давление масла",
        "Давление топлива", "Схождение передних колёс", "Развал передних колёс", "Давление в шинах"], "param"),
      electric: [],
      parts: rowsOf(["Масляный фильтр", "Воздушный фильтр", "Комплект ГРМ"], "part"),
      faults: [],
      labor: [],
      notes: "",
      sources: []
    };
  }

  /* ---------- Данные и хранение ---------- */
  var data, hasLocal = false, editing = false;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function loadData() {
    var base = window.AUTO_DATA ? clone(window.AUTO_DATA) : { version: 1, vehicles: [], dtc: [] };
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) { data = JSON.parse(raw); hasLocal = true; }
    } catch (e) { /* хранилище недоступно */ }
    if (!data) data = base;
    data.vehicles = data.vehicles || [];
    data.dtc = data.dtc || [];
    data.vehicles.forEach(normalizeVehicle);
  }
  function normalizeVehicle(v) {
    var b = blankSections();
    v.sections = v.sections || {};
    Object.keys(b).forEach(function (k) {
      if (v.sections[k] === undefined) v.sections[k] = (k === "service" || k === "timing") ? b[k] : (Array.isArray(b[k]) ? [] : "");
    });
    if (!v.sections.service.intervals) v.sections.service.intervals = [];
    if (!v.sections.service.fluids) v.sections.service.fluids = [];
    var t = v.sections.timing;
    t.steps = t.steps || []; t.images = t.images || [];
  }
  var saveTimer = null;
  function save(immediate) {
    data.updatedAt = new Date().toISOString().slice(0, 10);
    var doIt = function () {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); hasLocal = true; }
      catch (e) { toast("Не удалось сохранить в браузере. Скачайте data.js, чтобы не потерять изменения."); }
      renderBanner();
    };
    clearTimeout(saveTimer);
    if (immediate) doIt(); else saveTimer = setTimeout(doIt, 300);
  }
  function resetLocal() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    hasLocal = false; data = null; loadData(); renderBanner(); route();
  }
  function dataFileText() {
    return "/*\n * АвтоСправочник — база данных.\n * Этот файл можно править вручную или выгружать из сайта:\n" +
      " * «Данные» → «Скачать data.js», затем заменить им этот файл в репозитории.\n */\n" +
      "window.AUTO_DATA = " + JSON.stringify(data, null, 2) + ";\n";
  }
  function downloadData() {
    var blob = new Blob([dataFileText()], { type: "text/javascript;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "data.js";
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function importText(text) {
    var t = text.trim().replace(/^\/\*[\s\S]*?\*\//, "").trim();
    t = t.replace(/^window\.AUTO_DATA\s*=\s*/, "").replace(/;\s*$/, "");
    var obj = JSON.parse(t);
    if (!obj || !Array.isArray(obj.vehicles)) throw new Error("В файле нет списка автомобилей");
    data = obj; data.dtc = data.dtc || [];
    data.vehicles.forEach(normalizeVehicle);
    save(true);
  }

  /* ---------- Утилиты ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function slug(s) {
    var map = { а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"h",ц:"c",ч:"ch",ш:"sh",щ:"sch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya" };
    return String(s).toLowerCase().split("").map(function (c) { return map[c] !== undefined ? map[c] : c; }).join("")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "auto";
  }
  function uniqueId(base) {
    var id = base, n = 2;
    while (data.vehicles.some(function (v) { return v.id === id; })) id = base + "-" + (n++);
    return id;
  }
  function filled(v) { return v != null && String(v).trim() !== ""; }
  function show(v) { return filled(v) ? esc(v) : '<span class="empty-val">—</span>'; }
  function vehicleTitle(v) { return [v.make, v.model].filter(filled).join(" ") || "Без названия"; }
  function vehicleSub(v) { return [v.engine, v.engineCode, v.years].filter(filled).join(" · "); }
  function findVehicle(id) { return data.vehicles.filter(function (v) { return v.id === id; })[0]; }
  function toast(msg) {
    var t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 2600);
  }

  /* ---------- Заполненность ---------- */
  function rowFilled(r) {
    return Object.keys(r).slice(1).some(function (k) { return filled(r[k]); });
  }
  function tableHasData(rows) { return (rows || []).some(rowFilled); }
  function sectionBadge(v, sec) {
    if (!moduleHasData(v, sec)) return "";
    var s = v.sections[sec.id], n = 0;
    if (sec.kind === "group") sec.parts.forEach(function (p) { n += (s[p.key] || []).filter(rowFilled).length; });
    else if (sec.kind === "table") n = (s || []).filter(rowFilled).length;
    else if (sec.kind === "media") n = s.length;
    else return "";
    return '<span class="badge">' + n + "</span>";
  }
  function filledSections(v) {
    return SECTIONS.filter(function (sec) { return moduleHasData(v, sec); }).length;
  }
  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }
  function visibleVehicles() {
    return data.vehicles.filter(function (v) { return editing || v.id !== "primer-shablon"; });
  }
  function linkify(html) {
    return html.replace(/https?:\/\/[^\s<]+/g, function (m) {
      var url = m.replace(/[.,)]+$/, ""), host = url.replace(/^https?:\/\/(www\.)?/, "").split(/[\/?#]/)[0];
      return '<a class="ext" href="' + url + '" target="_blank" rel="noopener" title="' + url + '">' + host + " ↗</a>" + m.slice(url.length);
    });
  }
  var RECENT_KEY = "avtospravochnik-recent";
  function recentIds() {
    try { var a = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function rememberRecent(id) {
    try {
      var a = recentIds().filter(function (x) { return x !== id; });
      a.unshift(id); localStorage.setItem(RECENT_KEY, JSON.stringify(a.slice(0, 6)));
    } catch (e) { /* хранилище недоступно */ }
  }
  function moduleHasData(v, sec) {
    var s = v.sections[sec.id];
    if (sec.kind === "group") return sec.parts.some(function (p) { return tableHasData(s[p.key]); });
    if (sec.kind === "timing") return filled(s.type) || filled(s.interval) || s.steps.length > 0 || s.images.length > 0;
    if (sec.kind === "media") return s.length > 0;
    if (sec.kind === "text") return filled(s);
    return tableHasData(s);
  }
  function fillPercent(v) {
    var n = SECTIONS.filter(function (sec) { return moduleHasData(v, sec); }).length;
    return Math.round(n * 100 / SECTIONS.length);
  }

  /* ---------- Баннер о локальных изменениях ---------- */
  function renderBanner() {
    var b = $("#banner");
    if (!hasLocal) { b.hidden = true; b.innerHTML = ""; return; }
    b.hidden = false;
    b.innerHTML = "<span>Изменения сохранены только в этом браузере. Чтобы они появились на сайте, скачайте <b>data.js</b> и замените им файл в репозитории.</span>" +
      '<button class="btn btn-sm btn-primary" data-act="download">Скачать data.js</button>' +
      '<a class="btn btn-sm" href="#/data">Как обновить сайт</a>';
  }

  /* ---------- Маршрутизация ---------- */
  function setNav(name) {
    $all(".topnav a").forEach(function (a) { a.classList.toggle("active", a.getAttribute("data-nav") === name); });
  }
  function route() {
    var h = location.hash.replace(/^#\/?/, "");
    var parts = h.split("/").map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } }); // испорченная ссылка не должна ронять страницу
    var app = $("#app");
    // data.js не догрузился (обрыв связи): не показываем пустую базу и не даём сохранить её поверх настоящей
    var noData = !window.AUTO_DATA && !hasLocal;
    $("#edit-toggle").hidden = noData;
    document.body.classList.remove("home"); // крупная шапка с вопросом и поиском только на главной
    if (noData) {
      app.innerHTML = '<div class="card empty" role="alert"><p><b>База не загрузилась</b><br>Похоже, прервалась связь. Данные на месте, попробуйте ещё раз.</p>' +
        '<button class="btn btn-primary" data-act="reload">Загрузить снова</button></div>';
      return;
    }
    if (parts[0] === "v" && parts[1]) { setNav("home"); renderVehicle(app, parts[1], parts[2] || "summary", parts[3]); }
    else if (parts[0] === "make" && parts[1] !== undefined) { setNav("home"); renderMake(app, parts[1]); }
    else if (parts[0] === "ask") { setNav("ask"); renderAsk(app, parts[1] || "", parts[2]); }
    else if (parts[0] === "dtc") { setNav("dtc"); renderDtc(app, parts[1] || ""); }
    else if (parts[0] === "data") { setNav("data"); renderDataPage(app); }
    else { setNav("home"); document.body.classList.add("home"); renderHome(app); }
    window.scrollTo(0, 0);
  }

  /* ---------- Главная ---------- */
  function uniq(arr) { return arr.filter(function (x, i) { return filled(x) && arr.indexOf(x) === i; }).sort(function (a, b) { return a.localeCompare(b, "ru"); }); }

  // withMake: на главной в строке нужна марка («Kia Rio»), на странице марки — только модель
  function vehicleCardHtml(v, withMake) {
    // «1.6 / 2.0» и код «1.6, 2.0» — одно и то же, второй раз не пишем
    var flat = function (x) { return String(x || "").replace(/[\s,\/]+/g, " ").trim(); }, sameCode = flat(v.engine) === flat(v.engineCode);
    return '<a class="vehicle-card" href="#/v/' + encodeURIComponent(v.id) + '">' +
      '<span class="vc-model">' + esc(withMake ? vehicleTitle(v) : (v.model || "Без модели")) + "</span>" +
      '<span class="vc-engine">' + esc(sameCode ? v.engine : [v.engine, v.engineCode].filter(filled).join(" · ")) + "</span>" +
      '<span class="vc-years">' + esc(v.years || "") + "</span>" +
      '<span class="vc-fill">' + filledSections(v) + " из " + SECTIONS.length + " разделов</span></a>";
  }

  function renderHome(app) {
    var list = visibleVehicles();
    var makes = uniq(list.map(function (v) { return v.make; }));
    var noMake = list.some(function (v) { return !filled(v.make); });
    var html = '<div class="hero">' +
      '<p class="stats-line">' + list.length + " " + plural(list.length, "автомобиль", "автомобиля", "автомобилей") +
      ", " + makes.length + " " + plural(makes.length, "марка", "марки", "марок") +
      ", " + data.dtc.length + " " + plural(data.dtc.length, "код ошибки", "кода ошибок", "кодов ошибок") + "</p>" +
      '<p style="margin:14px 0 0"><button class="btn btn-primary edit-only" data-act="add-vehicle">+ Добавить автомобиль</button></p></div>';

    if (!list.length) {
      html += '<div class="card empty">База пока пустая. Включите «Редактировать» и нажмите «Добавить автомобиль».</div>';
      app.innerHTML = html;
      return;
    }

    var cardHtml = function (v) { return vehicleCardHtml(v, true); };
    var favs = favIds().map(findVehicle).filter(function (v) { return v && (editing || v.id !== "primer-shablon"); });
    if (favs.length) {
      html += '<div class="block"><div class="block-head"><h2>Избранное</h2></div><div class="vehicle-grid">' +
        favs.map(cardHtml).join("") + "</div></div>";
    }

    html += '<div class="block"><div class="block-head"><h2>Марки</h2><span class="count">' + (makes.length + (noMake ? 1 : 0)) + "</span></div>" +
      '<div class="tile-grid">';
    makes.concat(noMake ? [""] : []).forEach(function (mk) {
      var n = uniq(list.filter(function (v) { return (v.make || "") === mk; }).map(function (v) { return v.model; })).length;
      html += '<a class="tile" href="#/make/' + encodeURIComponent(mk) + '" aria-label="' + esc((mk || "Без марки") + ", " + n + " " + plural(n, "модель", "модели", "моделей")) + '">' +
        '<span class="t-name">' + esc(mk || "Без марки") + '</span>' +
        '<span class="t-cnt">' + n + "</span></a>";
    });
    html += "</div></div>";

    var recent = recentIds().map(findVehicle).filter(function (v) { return v && (editing || v.id !== "primer-shablon"); }).slice(0, 4);
    if (recent.length) {
      html += '<div class="block"><div class="block-head"><h2>Недавно открытые</h2></div><div class="vehicle-grid">' +
        recent.map(cardHtml).join("") + "</div></div>";
    }
    app.innerHTML = html;
  }

  /* ---------- Страница марки ---------- */
  function renderMake(app, make) {
    var list = visibleVehicles().filter(function (v) { return (v.make || "") === make; })
      .sort(function (a, b) {
        return (a.model || "").localeCompare(b.model || "", "ru") || vehicleSub(a).localeCompare(vehicleSub(b), "ru");
      });
    var title = make || "Без марки";
    var html = '<div class="crumbs"><a href="#/">Автомобили</a> › ' + esc(title) + "</div>" +
      "<h1>" + esc(title) + '</h1><p class="lead">' + list.length + " " + plural(list.length, "автомобиль", "автомобиля", "автомобилей") + "</p>" +
      '<div class="field filter-box"><input id="mk-q" type="search" autocomplete="off" aria-label="Фильтр по модели, году, мотору" placeholder="Фильтр по модели, году, мотору…"></div>';
    if (!list.length) html += '<div class="card empty">Автомобилей этой марки пока нет. <a href="#/">К списку</a></div>';
    else html += '<div class="vehicle-grid" id="mk-grid">' + list.map(function (v) { return vehicleCardHtml(v, false); }).join("") + '</div><div class="empty" id="mk-none" hidden>Ничего не найдено</div>';
    app.innerHTML = html;

    var inp = $("#mk-q"), cards = $all("#mk-grid .vehicle-card");
    var hays = cards.map(function (c) { return c.textContent.toLowerCase(); });
    if (inp) inp.addEventListener("input", function () {
      var words = inp.value.trim().toLowerCase().split(/\s+/).filter(Boolean), shown = 0;
      cards.forEach(function (c, i) {
        var ok = words.every(function (w) { return hays[i].indexOf(w) >= 0; });
        c.hidden = !ok; if (ok) shown++;
      });
      if ($("#mk-none")) $("#mk-none").hidden = shown > 0;
    });
  }

  /* ---------- Сводка, поиск внутри авто, избранное, поиск по всей базе ---------- */
  var STALE_RE = /сверить|форум|drive2|шаблонн/i;
  var CHIP_STALE = '<span class="chip-warn">сверить</span>';
  var FAV_KEY = "avtospravochnik-favorites";
  var MAKE_RU = { kia: "Киа", hyundai: "Хендай Хэндай Хундай Хёндай Хендэ Хёндэ", mitsubishi: "Мицубиси Митсубиси", toyota: "Тойота", subaru: "Субару",
    nissan: "Ниссан", renault: "Рено", chevrolet: "Шевроле", chery: "Чери", geely: "Джили", haval: "Хавал Хавейл", changan: "Чанган",
    omoda: "Омода", jac: "Джак", livan: "Ливан", lada: "Лада ВАЗ", "уаз": "UAZ", jetour: "Джетур", gwm: "ГВМ Грейт Волл Great Wall" };
  // Карточки сводки: path — где лежат строки; ok/also/no — условия по имени строки
  var SUM_CARDS = [
    { title: "Моторное масло, л", to: "service", path: "service.fluids", ok: [/моторн\S* масл|систем\S* смазки|масло.*двигател/i], no: /долив/i },
    { title: "Замена масла", to: "service", path: "service.intervals", ok: [/масл/i], also: /мотор|двигател/i },
    { title: "Охлаждающая жидкость, л", to: "service", path: "service.fluids", ok: [/охлажд|антифриз/i], no: /инвертор/i },
    { title: "Коробка передач, л", to: "service", path: "service.fluids", ok: [/МКПП|АКПП|DCT|CVT|вариатор|трансмисс|короб/i], no: /раздат|дифференц/i },
    { title: "Тормозная жидкость, л", to: "service", path: "service.fluids", ok: [/тормоз/i] },
    { title: "Привод ГРМ", to: "timing" },
    { title: "Моменты затяжки, Н·м", to: "torque", path: "torque", ok: [/кол[её]с/i, /пробк.*(поддон|масл)/i, /свеч/i], no: /цилиндр/i },
    { title: "Шины и клапаны", to: "adjust", path: "adjust", ok: [/давление в шинах/i, /зазор.*клапан/i] }
  ];

  function norm(s) { return String(s == null ? "" : s).toLowerCase().replace(/ё/g, "е"); }
  // Пробег с тысячами: только целые числа из 4+ цифр, остальное как есть
  function fmtKm(v) {
    var s = String(v == null ? "" : v);
    return /^\d{4,}$/.test(s) ? s.replace(/\B(?=(\d{3})+$)/g, "\u00a0") : s;
  }
  // Русские названия моделей: ключ ищется в поле «Модель»
  var MODEL_RU = {
    "sonata": "соната", "tucson": "туксон туссан", "accent": "акцент", "creta": "крета", "staria": "стария",
    "palisade": "палисад", "jolion": "джолион", "dargo": "дарго", "coolray": "кулрей", "atlas": "атлас", "okavango": "окаванго",
    "emgrand": "эмгранд", "tugella": "тугелла", "monjaro": "монжаро", "cobalt": "кобальт", "onix": "оникс", "tracker": "трекер",
    "lacetti": "лачетти", "captiva": "каптива", "equinox": "эквинокс", "malibu": "малибу", "damas": "дамас", "labo": "лабо",
    "tahoe": "тахо", "suburban": "субурбан", "rio": "рио", "sportage": "спортейдж спортаж", "cerato": "церато серато",
    "sorento": "соренто", "seltos": "селтос", "niro": "ниро", "carnival": "карнивал", "picanto": "пиканто", "soul": "соул",
    "optima": "оптима", "stinger": "стингер", "ceed": "сид", "mohave": "мохаве", "outlander": "аутлендер", "pajero": "паджеро",
    "sport": "спорт", "eclipse": "эклипс", "cross": "кросс", "lancer": "лансер", "alphard": "альфард", "fortuner": "фортунер",
    "hiace": "хайс", "hilux": "хайлюкс", "land cruiser": "ленд крузер", "forester": "форестер", "crosstrek": "кросстрек",
    "outback": "аутбек", "terrano": "террано", "arrizo": "арризо", "tiggo": "тигго", "logan": "логан", "sandero": "сандеро",
    "granta": "гранта", "vesta": "веста", "niva": "нива", "priora": "приора", "largus": "ларгус", "x-ray": "иксрей",
    "camry": "камри", "corolla": "королла", "highlander": "хайлендер", "prado": "прадо", "prius": "приус", "rav4": "рав4 рав 4", "c-hr": "схр",
    "dashing": "дашинг", "poer": "поер пауэр", "kingkong": "кинг конг кингконг", "wingle": "вингл", "hunter": "хантер", "alsvin": "алсвин", "eado": "эадо", "uni-": "юни уни"
  };
  function ruAliases(v) {
    var model = String(v.model || "").toLowerCase();
    return [MAKE_RU[String(v.make || "").toLowerCase()] || ""].concat(Object.keys(MODEL_RU).filter(function (k) { return model.indexOf(k) >= 0; })
      .map(function (k) { return MODEL_RU[k]; })).join(" ");
  }
  function nameOf(r) { var k = Object.keys(r)[0]; return filled(r[k]) ? String(r[k]) : ""; }
  function rowText(r) { return Object.keys(r).map(function (k) { return r[k]; }).filter(filled).join(" · "); }
  function rowsByPath(v, path) {
    return path.split(".").reduce(function (o, k) { return o[k]; }, v.sections) || [];
  }
  function sumPick(card, name) {
    if (card.no && card.no.test(name)) return false;
    if (card.also && !card.also.test(name)) return false;
    return card.ok.some(function (re) { return re.test(name); });
  }
  function sumBig(r) {
    if (r.km !== undefined) {
      return [filled(r.km) ? fmtKm(r.km) + " км" : "", filled(r.months) ? r.months + " мес" : ""].filter(Boolean).join(" / ");
    }
    return filled(r.volume) ? r.volume : r.value; // единицы — в заголовке карточки, как в шапке таблиц
  }
  function sumRowHtml(name, big, spec, note, cls) {
    if (big && String(big).length > 14) cls = (cls ? cls + " " : "") + "long";
    return '<div class="sum-row"><div class="sum-name">' + esc(name) + (STALE_RE.test(note || "") ? " " + CHIP_STALE : "") + "</div>" +
      (big ? '<div class="sum-val' + (cls ? " " + cls : "") + '">' + esc(big) + "</div>" : "") +
      (filled(spec) ? '<div class="sum-spec">' + esc(spec) + "</div>" : "") +
      (filled(note) ? '<div class="sum-note">' + linkify(esc(note)) + "</div>" : "") + "</div>";
  }
  function sumCardHtml(v, card, items) {
    var rest = items.slice(4);
    return '<div class="sum-card"><div class="sum-head"><a href="#/v/' + encodeURIComponent(v.id) + "/" + card.to + '">' + esc(card.title) + "</a></div>" +
      items.slice(0, 4).join("") +
      (rest.length ? '<details class="sum-more"><summary>Ещё ' + rest.length + "</summary>" + rest.join("") + "</details>" : "") + "</div>";
  }
  function timingSumItems(t) {
    var items = [];
    if (filled(t.type)) items.push(sumRowHtml("Тип привода", t.type));
    if (filled(t.interval)) items.push(sumRowHtml("Интервал замены", t.interval));
    if (filled(t.interference)) items.push(sumRowHtml("Встреча клапанов с поршнями", t.interference, "", "", /^да/i.test(t.interference) ? "warn" : ""));
    if (filled(t.note)) items.push(sumRowHtml("Примечание", "", "", t.note));
    return items;
  }
  // Рисунок узла без номеров и ссылки на все работы: вход в «Ремонт по схеме» прямо из сводки
  function unitsCardHtml(v) {
    var u = (v.units || []).filter(function (x) { return SCHEMES[x.scheme]; })[0];
    if (!u) return "";
    var s = SCHEMES[u.scheme], keys = Object.keys(s.parts).filter(function (k) { return !s.parts[k].opt; });
    function draw(under) { return keys.filter(function (k) { return !!s.parts[k].under === under; }).map(function (k) { return s.parts[k].svg; }).join(""); }
    return '<div class="sum-card sum-unit"><div class="sum-head">Ремонт по схеме</div><a href="' + unitHref(v, u) + '" aria-label="' + esc(u.title) + '"><svg class="scheme" viewBox="' + s.box + '" aria-hidden="true">' +
      s.svg + draw(true) + (s.over || "") + draw(false) + '</svg></a><ul class="sum-units">' +
      v.units.map(function (x) { return '<li><a href="' + unitHref(v, x) + '">' + esc(x.title) + "</a></li>"; }).join("") + "</ul></div>";
  }
  function summaryHtml(v) {
    var cards = SUM_CARDS.map(function (card) {
      var items = card.to === "timing" ? timingSumItems(v.sections.timing) :
        rowsByPath(v, card.path).filter(rowFilled).filter(function (r) { return sumPick(card, nameOf(r)); })
          .map(function (r) { return sumRowHtml(nameOf(r), sumBig(r), r.spec, r.note); });
      return items.length ? sumCardHtml(v, card, items) : "";
    }).join("");
    return cards ? '<div class="sum-grid">' + cards + unitsCardHtml(v) + "</div>"
      : '<div class="plaque"><b>Данных пока нет</b><div class="muted">Можно заполнить в режиме редактирования</div></div>';
  }
  // Строки раздела для поиска; у таймингов и заметок строки собираются из полей
  function sectionRows(v, sec) {
    var s = v.sections[sec.id], rows = [];
    if (sec.kind === "group") sec.parts.forEach(function (p) { rows = rows.concat(s[p.key] || []); });
    else if (sec.kind === "table" || sec.kind === "media") rows = s || [];
    else if (sec.kind === "timing") {
      rows = [["Тип привода", s.type], ["Интервал замены", s.interval], ["Встреча клапанов с поршнями", s.interference], ["Примечание", s.note]]
        .concat(s.steps.map(function (x) { return ["Порядок работ", stepText(x)]; }))
        .filter(function (p) { return filled(p[1]); })
        .map(function (p) { return { _: "", label: p[0], text: p[1] }; });
    } else if (sec.kind === "text" && filled(s)) rows = [{ _: "", label: "Заметки мастера", text: s }];
    return rows;
  }
  function vehicleSearchHtml(v, q) {
    var words = norm(q).split(/\s+/).filter(Boolean), total = 0;
    var groups = SECTIONS.map(function (sec) {
      var hits = sectionRows(v, sec).filter(function (r) {
        var hay = norm(rowText(r));
        return rowFilled(r) && words.every(function (w) { return hay.indexOf(w) >= 0; });
      });
      if (!hits.length) return "";
      total += hits.length;
      return '<div class="vs-group"><div class="vs-head"><a href="#/v/' + encodeURIComponent(v.id) + "/" + sec.id + '">' + esc(sec.title) +
        '</a> <span class="count">' + hits.length + '</span></div><ul class="vs-list">' +
        hits.map(function (r) { return "<li>" + esc(rowText(r)) + "</li>"; }).join("") + "</ul></div>";
    }).join("");
    var units = (v.units || []).filter(function (u) {
      var hay = norm([u.title, u.stepsTitle].concat(u.points.map(function (p) { return p.title; }), unitSteps(v, u)).join(" "));
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
    if (units.length) {
      total += units.length;
      groups = '<div class="vs-group"><div class="vs-head">Ремонт по схеме</div><ul class="vs-list">' + units.map(function (u) {
        return '<li><a href="' + unitHref(v, u) + '">' + esc(u.stepsTitle) + "</a></li>";
      }).join("") + "</ul></div>" + groups;
    }
    return "<h2>Поиск: " + esc(q) + "</h2>" +
      (total ? groups : '<div class="plaque"><b>Ничего не найдено</b><div class="muted">в этом автомобиле</div></div>');
  }
  function favIds() {
    try { var a = JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function toggleFav(id) {
    var a = favIds(), on = a.indexOf(id) < 0;
    a = on ? a.concat([id]) : a.filter(function (x) { return x !== id; });
    try { localStorage.setItem(FAV_KEY, JSON.stringify(a)); } catch (e) { /* хранилище недоступно */ }
    return on;
  }
  function copyText(s) {
    if (!navigator.clipboard || !navigator.clipboard.writeText) { toast("Не удалось скопировать"); return; }
    navigator.clipboard.writeText(s).then(function () { toast("Скопировано"); }, function () { toast("Не удалось скопировать"); });
  }

  /* ---------- Страница автомобиля ---------- */
  function renderVehicle(app, id, modId, unitId) {
    var v = findVehicle(id);
    if (!v) { app.innerHTML = '<div class="card empty">Автомобиль не найден. <a href="#/">К списку</a></div>'; return; }
    var sec = SECTIONS.filter(function (s) { return s.id === modId; })[0];
    var unit = modId === "units" && (v.units || []).filter(function (u, i) { return unitId ? u.id === unitId : i === 0; })[0];
    var isSum = !sec && !unit;

    rememberRecent(v.id);
    var specs = VEHICLE_FIELDS.slice(2).map(function (f) {
      return "<div><dt>" + esc(f[1]) + "</dt><dd title=\"" + esc(v[f[0]]) + '">' + show(v[f[0]]) + "</dd></div>";
    }).join("");
    var mk = filled(v.make) ? '<a href="#/make/' + encodeURIComponent(v.make) + '">' + esc(v.make) + "</a>" : "Без марки";
    var isFav = favIds().indexOf(v.id) >= 0;

    var html = '<div class="crumbs"><a href="#/">Автомобили</a> › ' + mk + " › " + esc(v.model || "") + "</div>" +
      '<div class="vehicle-top"><div class="vehicle-head"><h1 style="flex:1 1 auto;min-width:0">' + esc(vehicleTitle(v)) + "</h1>" +
      '<div class="row"><button class="btn" data-fav="' + esc(v.id) + '" aria-pressed="' + isFav + '">' + (isFav ? "В избранном" : "В избранное") + "</button>" +
      '<a class="btn ai-only" href="#/ask/' + encodeURIComponent(v.id) + '">Спросить ИИ</a>' +
      '<button class="btn" data-act="print">Печать</button>' +
      '<button class="btn edit-only" data-act="edit-vehicle">Данные авто</button></div>' +
      '<dl class="specs">' + specs + "</dl></div></div>";

    html += '<div class="layout"><div class="field vsearch"><input id="vsearch" type="search" autocomplete="off" aria-label="Найти в этом авто" placeholder="Найти в этом авто…"></div>' +
      '<nav class="modules">' +
      '<a href="#/v/' + encodeURIComponent(v.id) + '" class="' + (isSum ? "active" : "") + '"><span class="lbl-t">Сводка</span></a>' +
      (v.units && v.units.length ? '<a href="' + unitHref(v, v.units[0]) + '" class="' + (unit ? "active" : "") + '"><span class="lbl-t">Ремонт по схеме</span><span class="badge">' + v.units.length + "</span></a>" : "") +
      SECTIONS.map(function (s) {
        return '<a href="#/v/' + encodeURIComponent(v.id) + "/" + s.id + '" class="' + (sec && s.id === sec.id ? "active" : "") + (moduleHasData(v, s) ? "" : " todo") + '">' +
          '<span class="lbl-t">' + esc(s.title) + "</span>" + sectionBadge(v, s) + "</a>";
      }).join("") + "</nav>";

    html += '<section class="module" id="module"></section></div>';
    app.innerHTML = html;
    var box = $("#module");
    function drawMain() {
      box.classList.toggle("plain", isSum);
      if (unit) { renderUnit(box, v, unit); return; }
      if (!isSum) { renderModule(box, v, sec); return; }
      box.innerHTML = "<h2>Сводка</h2>" +(editing ? '<p class="hint">Сводка собирается автоматически, правьте данные в разделах.</p>' : "") + summaryHtml(v);
    }
    drawMain();
    var vs = $("#vsearch");
    vs.addEventListener("input", function () {
      var q = vs.value.trim();
      if (q.length < 2) drawMain(); else { box.classList.remove("plain"); box.innerHTML = vehicleSearchHtml(v, q); }
    });
    var act = $(".modules a.active");
    if (act && window.innerWidth < 900) act.parentNode.scrollLeft = act.offsetLeft - 20;
  }

  /* ---------- Ремонт по схеме: v.units, рисунки в assets/schemes.js ---------- */
  var STEPS_KEY = "avtospravochnik-steps"; // отметки шагов; отдельно от базы, чтобы не создавать её локальную копию
  function unitHref(v, u) { return "#/v/" + encodeURIComponent(v.id) + "/units/" + encodeURIComponent(u.id); }
  function unitSteps(v, u) { return (u.stepsFrom ? v.sections[u.stepsFrom].steps : u.steps) || []; }
  function stepText(s) { return String(s).replace(/\s*\[\d+\]/g, ""); } // [3] в шаге — номер точки на схеме
  function stepMarks() {
    try { return JSON.parse(localStorage.getItem(STEPS_KEY)) || {}; } catch (e) { return {}; }
  }
  function renderUnit(box, v, u) {
    var sch = (window.SCHEMES || {})[u.scheme], steps = unitSteps(v, u), key = v.id + "/" + u.id;
    var pts = u.points.map(function (p) {
      var row = v.sections.torque.filter(function (r) { return p.torque && r.part === p.torque; })[0] || {};
      return { title: p.title, value: row.value, note: [p.note, row.note].filter(filled).join(". ") };
    });
    // Точка узла (p.at) называет деталь схемы; без детали — без номера, в список «Нет на рисунке»
    var shown = 0, owner = {};
    pts.forEach(function (p, i) {
      p.at = sch ? [].concat(u.points[i].at || []).filter(function (k) { return sch.parts[k]; }) : [];
      p.num = !sch || p.at.length ? ++shown : 0;
      p.at.forEach(function (k) { owner[k] = i + 1; });
    });
    function layer(under) {
      return Object.keys(sch.parts).filter(function (k) { var a = sch.parts[k]; return !!a.under === under && (owner[k] || !a.opt); }).map(function (k) {
        return '<g class="s-p" data-part="' + k + '"' + (owner[k] ? ' data-pt="' + owner[k] + '"' : "") + ">" + sch.parts[k].svg + "</g>";
      }).join("");
    }
    function short(p) { return !filled(p.value) ? "" : /Н·м|кгс/.test(p.value) ? p.value : p.value + " Н·м"; } // в старых строках единица уже внутри значения
    var svg = !sch ? "" : '<svg class="scheme" viewBox="' + sch.box + '" role="group" aria-label="' + esc(sch.title) + '">' + sch.svg + layer(true) + (sch.over || "") + layer(false) +
      pts.map(function (p, i) {
        return p.at.map(function (k, j) {
          var a = sch.parts[k];
          return '<g class="s-pt"' + (j ? ' aria-hidden="true"' : ' role="button" tabindex="0" aria-label="' + esc(p.num + ". " + p.title + " " + short(p)) + '"') + ' data-pt="' + (i + 1) + '">' +
            a.to.map(function (t) { return '<path d="M' + a.at.join(" ") + " L" + t.join(" ") + '"/>'; }).join("") +
            '<circle class="s-hit" cx="' + a.at[0] + '" cy="' + a.at[1] + '" r="27"/><circle class="s-num" cx="' + a.at[0] + '" cy="' + a.at[1] + '" r="17"/>' +
            '<text x="' + a.at[0] + '" y="' + (a.at[1] + 7) + '">' + p.num + "</text></g>";
        }).join("");
      }).join("") + "</svg>";
    function item(p) {
      return '<li><button data-pt="' + (pts.indexOf(p) + 1) + '"><b>' + (p.num || "") + "</b><span>" + esc(p.title) + "</span><i>" + esc(short(p)) + "</i></button></li>";
    }
    var hidden = pts.filter(function (p) { return !p.num; });
    box.innerHTML = "<h2>Ремонт по схеме</h2>" +
      '<div class="row unit-tabs">' + v.units.map(function (x) {
        return '<a class="btn" href="' + unitHref(v, x) + '"' + (x === u ? ' aria-current="page"' : "") + ">" + esc(x.title) + "</a>";
      }).join("") + "</div>" +
      (filled(u.warn) ? '<div class="warn-box">' + esc(u.warn) + "</div>" : "") +
      '<div class="unit"><div class="unit-pic">' + svg + '<div class="unit-read" aria-live="polite"></div>' +
      (sch ? '<p class="hint">' + esc(sch.title) + ". Схема упрощённая: масштаб, форма деталей и число колёсных гаек условные.</p>" : "") + "</div>" +
      '<div><ul class="unit-list">' + pts.filter(function (p) { return p.num; }).map(item).join("") + "</ul>" +
      (hidden.length ? '<h4 class="unit-off">Нет на рисунке</h4><ul class="unit-list">' + hidden.map(item).join("") + "</ul>" : "") + "</div></div>" +
      '<div class="row unit-steps-head"><h3>' + esc(u.stepsTitle) + '</h3><span class="muted" id="st-count"></span><span class="spacer"></span><button class="btn btn-sm" id="st-reset">Сбросить отметки</button></div>' +
      '<ol class="steps checks">' + steps.map(function (s, i) {
        var nums = (String(s).match(/\[\d+\]/g) || []).map(function (m) { return +m.slice(1, -1); }).filter(function (n) { return pts[n - 1]; });
        return '<li><label><input type="checkbox" data-st="' + i + '"><span>' + esc(stepText(s)) + "</span></label>" +
          (nums.length ? '<div class="step-pts">' + nums.map(function (n) {
            var p = pts[n - 1];
            return '<button data-pt="' + n + '" data-jump="1">' + (p.num ? "<b>" + p.num + "</b> " : "") + esc(p.title) + (short(p) ? ": <strong>" + esc(short(p)) + "</strong>" : "") + "</button>";
          }).join("") + "</div>" : "") + "</li>";
      }).join("") + "</ol>" +
      (filled(u.note || (u.stepsFrom && v.sections[u.stepsFrom].note)) ? '<div class="note-box">' + esc(u.note || v.sections[u.stepsFrom].note) + "</div>" : "");

    function select(n) {
      var p = pts[n - 1];
      $all(".unit [data-pt]", box).forEach(function (el) {
        var on = +el.getAttribute("data-pt") === n;
        el.classList.toggle("on", on); if (!el.hasAttribute("data-part")) el.setAttribute("aria-pressed", on ? "true" : "false");
      });
      $(".unit-read", box).innerHTML = '<div class="sum-name">' + (p.num ? p.num + ". " : "") + esc(p.title) + (STALE_RE.test(p.note) ? " " + CHIP_STALE : "") + "</div>" +
        (filled(p.value) ? '<div class="sum-val' + (p.value.length > 14 ? " long" : "") + '">' + esc(short(p)) + "</div>" : "") +
        '<div class="sum-note">' + esc(p.note) + "</div>" +
        (!p.num ? '<div class="sum-note">На схеме не показано.</div>' : "");
    }
    $all("[data-pt]", box).forEach(function (el) {
      function go() {
        select(+el.getAttribute("data-pt"));
        if (el.hasAttribute("data-jump")) $(".unit-pic", box).scrollIntoView({ block: "start" });
      }
      el.addEventListener("click", go);
      if (el.tagName === "g") el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
    if (pts.length) select(1);
    var tab = $(".unit-tabs [aria-current]", box);
    tab.parentNode.scrollLeft = tab.offsetLeft - tab.parentNode.offsetLeft - 40;

    var done = stepMarks()[key] || [], checks = $all("[data-st]", box);
    function count() { $("#st-count").textContent = "Готово " + checks.filter(function (c) { return c.checked; }).length + " из " + checks.length; }
    function store() {
      var all = stepMarks();
      all[key] = checks.filter(function (c) { return c.checked; }).map(function (c) { return +c.getAttribute("data-st"); });
      try { localStorage.setItem(STEPS_KEY, JSON.stringify(all)); } catch (e) { /* хранилище недоступно */ }
      count();
    }
    checks.forEach(function (c, i) { c.checked = done.indexOf(i) >= 0; c.addEventListener("change", store); });
    $("#st-reset").addEventListener("click", function () { checks.forEach(function (c) { c.checked = false; }); store(); });
    count();
  }

  function renderModule(box, v, sec) {
    var s = v.sections[sec.id];
    var html = "<h2>" + esc(sec.title) + "</h2>";
    if (!editing && !moduleHasData(v, sec)) {
      box.innerHTML = html + '<div class="plaque"><b>Данных пока нет</b><div class="muted">Можно заполнить в режиме редактирования</div></div>';
      return;
    }

    if (sec.kind === "group") {
      sec.parts.forEach(function (p, i) {
        html += "<h3>" + esc(p.title) + "</h3>" + tableHtml(s[p.key], p.cols, "p" + i);
      });
    } else if (sec.kind === "table") {
      html += tableHtml(s, sec.cols, "t");
    } else if (sec.kind === "timing") {
      html += timingHtml(s);
    } else if (sec.kind === "media") {
      html += mediaHtml(s, "m");
    } else if (sec.kind === "text") {
      html += editing
        ? '<div class="field"><textarea id="notes-ta" style="min-height:260px" placeholder="Особенности, подводные камни, советы…">' + esc(s) + "</textarea></div>"
        : (filled(s) ? '<div class="note-box">' + esc(s) + "</div>" : '<p class="muted">Заметок пока нет.</p>');
    }
    box.innerHTML = html;

    // Привязка редактирования
    if (sec.kind === "group") sec.parts.forEach(function (p, i) { bindTable(box, "p" + i, s[p.key], p.cols, v, sec); });
    if (sec.kind === "table") bindTable(box, "t", s, sec.cols, v, sec);
    if (sec.kind === "media") bindTable(box, "m", s, MEDIA_COLS, v, sec);
    if (sec.kind === "timing") bindTiming(box, s, v, sec);
    if (sec.kind === "text" && editing) {
      $("#notes-ta").addEventListener("input", function (e) { v.sections.notes = e.target.value; save(); });
    }
    bindImages(box);
  }

  /* Таблица (просмотр и редактирование) */
  function tableHtml(rows, cols, tid) {
    rows = rows || [];
    if (!rows.length && !editing) return '<p class="muted">Данных пока нет.</p>';
    var h = '<div class="table-wrap"><table class="data" data-tid="' + tid + '"><thead><tr>' +
      cols.map(function (c) { return "<th>" + esc(c[1]) + "</th>"; }).join("") + (editing ? "<th></th>" : "") + "</tr></thead><tbody>";
    rows.forEach(function (r, ri) {
      h += "<tr>" + cols.map(function (c, ci) {
        var cls = c[2] ? "num" : "";
        if (editing) return '<td class="' + cls + '" contenteditable="true" data-r="' + ri + '" data-k="' + c[0] + '">' + esc(r[c[0]]) + "</td>";
        if (c[0] === "note") cls += " cell-note";
        var extra = "";
        if (ci === 0 && STALE_RE.test(r.note || "")) extra += " " + CHIP_STALE;
        if (c[0] === "oem" && filled(r.oem)) extra += ' <button class="copy-btn" data-copy="' + esc(r.oem) + '" aria-label="Скопировать номер" title="Скопировать номер">⧉</button>';
        return '<td class="' + cls.trim() + '" data-label="' + esc(c[1]) + '">' + linkify(show(c[0] === "km" ? fmtKm(r.km) : r[c[0]])) + extra + "</td>";
      }).join("") + (editing ? '<td class="tools"><button class="btn-icon" title="Удалить строку" data-del="' + ri + '">✕</button></td>' : "") + "</tr>";
    });
    h += "</tbody></table></div>";
    if (editing) h += '<div class="row" style="margin-top:10px"><button class="btn btn-sm" data-addrow="' + tid + '">+ Строка</button></div>';
    return h;
  }
  function bindTable(box, tid, rows, cols, v, sec) {
    if (!editing) return;
    var table = $('table[data-tid="' + tid + '"]', box);
    if (table) {
      table.addEventListener("input", function (e) {
        var td = e.target.closest("td[data-k]"); if (!td) return;
        rows[+td.getAttribute("data-r")][td.getAttribute("data-k")] = td.innerText.replace(/\n+$/, "");
        save();
      });
      table.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey && e.target.matches("td[data-k]")) { e.preventDefault(); e.target.blur(); }
      });
      table.addEventListener("paste", function (e) {
        if (!e.target.matches("td[data-k]")) return;
        e.preventDefault();
        var text = (e.clipboardData || window.clipboardData).getData("text");
        document.execCommand("insertText", false, text);
      });
      $all("[data-del]", table).forEach(function (b) {
        b.onclick = function () { rows.splice(+b.getAttribute("data-del"), 1); save(true); renderModule(box, v, sec); };
      });
    }
    var add = $('[data-addrow="' + tid + '"]', box);
    if (add) add.onclick = function () {
      var r = {}; cols.forEach(function (c) { r[c[0]] = ""; }); rows.push(r); save(true); renderModule(box, v, sec);
      var cells = $all('table[data-tid="' + tid + '"] tbody tr:last-child td[data-k]', box); if (cells[0]) cells[0].focus();
    };
  }

  /* ГРМ */
  function timingHtml(t) {
    var h = "";
    if (editing) {
      h += '<div class="form-grid">' +
        fieldInput("tm-type", "Тип привода", t.type, "Ремень / Цепь / Шестерни") +
        fieldInput("tm-interval", "Интервал замены", t.interval, "Например: 90 000 км / 6 лет") +
        fieldInput("tm-interf", "Встреча клапанов с поршнями", t.interference, "Да / Нет") + "</div>" +
        '<div class="field" style="margin-top:12px"><label>Порядок работ (каждый шаг с новой строки)</label>' +
        '<textarea id="tm-steps" style="min-height:200px">' + esc(t.steps.join("\n")) + "</textarea></div>" +
        '<div class="field" style="margin-top:12px"><label>Примечание / предупреждения</label><textarea id="tm-note">' + esc(t.note) + "</textarea></div>";
    } else {
      h += '<div class="kv">' + kv("Тип привода", t.type) + kv("Интервал замены", t.interval) +
        kv("Встреча клапанов с поршнями", t.interference, /^да/i.test(t.interference || "") ? "warn" : "") + "</div>";
      if (/^да/i.test(t.interference || "")) h += '<div class="warn-box">⚠ Двигатель с встречей клапанов и поршней: при обрыве или перескоке ремня (цепи) клапаны гнёт.</div>';
      h += "<h3>Порядок работ</h3>" + (t.steps.length
        ? '<ol class="steps">' + t.steps.map(function (s) { return "<li>" + esc(stepText(s)) + "</li>"; }).join("") + "</ol>"
        : '<p class="muted">Порядок работ пока не заполнен.</p>');
      if (filled(t.note)) h += '<div class="note-box">' + esc(t.note) + "</div>";
    }
    h += "<h3>Метки и схемы</h3>" + mediaHtml(t.images, "tm-img");
    return h;
  }
  function bindTiming(box, t, v, sec) {
    bindTable(box, "tm-img", t.images, MEDIA_COLS, v, sec);
    if (!editing) return;
    [["tm-type", "type"], ["tm-interval", "interval"], ["tm-interf", "interference"], ["tm-note", "note"]].forEach(function (p) {
      $("#" + p[0]).addEventListener("input", function (e) { t[p[1]] = e.target.value; save(); });
    });
    $("#tm-steps").addEventListener("input", function (e) {
      t.steps = e.target.value.split("\n").map(function (s) { return s.trim(); }).filter(Boolean); save();
    });
  }
  function kv(k, val, extra) { return '<div class="item ' + (extra || "") + '"><div class="k">' + esc(k) + '</div><div class="v' + (String(val || "").length > 24 ? " long" : "") + '">' + show(val) + "</div></div>"; }
  function fieldInput(id, label, val, ph) {
    return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" value="' + esc(val) + '" placeholder="' + esc(ph || "") + '"></div>';
  }

  /* Изображения: в режиме просмотра — галерея, в режиме правки — таблица */
  function mediaHtml(items, tid) {
    items = items || [];
    if (editing) {
      return tableHtml(items, MEDIA_COLS, tid) +
        '<p class="hint">Картинки кладите в папку <code>images/</code> репозитория и пишите путь, например <code>images/toyota-1zr-grm.jpg</code>. Можно указать и полную ссылку.</p>';
    }
    if (!items.length) return '<p class="muted">Схем и фото пока нет.</p>';
    return '<div class="gallery">' + items.map(function (m) {
      var src = String(m.src || "").trim(), title = esc(m.title || "Без названия"), note = esc(m.note || "");
      if (filled(src) && !/\.(png|jpe?g|gif|webp|svg)(\?|#|$)/i.test(src) && !/^images\//.test(src)) {
        // Веб-страница: карточка-ссылка. Не-http значения (например javascript:) ссылкой не делаем.
        var isLink = /^https?:\/\//i.test(src), host = src.replace(/^https?:\/\/(www\.)?/i, "").split(/[\/?#]/)[0];
        return isLink
          ? '<a class="link-card" href="' + esc(src) + '" target="_blank" rel="noopener" title="' + esc(src) + '"><span class="lc-title">' + title + "</span>" +
            (note ? '<span class="lc-note">' + note + "</span>" : "") + '<span class="lc-go">' + esc(host) + " · Открыть ↗</span></a>"
          : '<div class="link-card"><span class="lc-title">' + title + "</span>" + (note ? '<span class="lc-note">' + note + "</span>" : "") + '<span class="lc-go">Ссылка не распознана</span></div>';
      }
      var img = filled(src) ? '<img loading="lazy" src="' + esc(src) + '" alt="' + title + '" data-zoom>' : '<div class="noimg">Файл не указан</div>';
      return '<div class="figure">' + img + '<div class="cap"><b>' + title + "</b>" + note + "</div></div>";
    }).join("") + "</div>";
  }
  function bindImages(box) {
    $all("img[data-zoom]", box).forEach(function (img) {
      img.onerror = function () { var d = document.createElement("div"); d.className = "noimg"; d.textContent = "Не найден файл: " + img.getAttribute("src"); img.replaceWith(d); };
      img.onclick = function () {
        var lb = document.createElement("div"); lb.className = "lightbox";
        lb.innerHTML = '<img src="' + esc(img.getAttribute("src")) + '" alt="">';
        lb.onclick = function () { lb.remove(); }; document.body.appendChild(lb);
      };
    });
  }

  /* ---------- Модальное окно автомобиля ---------- */
  function vehicleModal(v) {
    var isNew = !v;
    var back = document.createElement("div"); back.className = "modal-back";
    var html = '<div class="modal"><h2>' + (isNew ? "Новый автомобиль" : "Данные автомобиля") + '</h2><div class="form-grid">' +
      VEHICLE_FIELDS.map(function (f) { return fieldInput("vf-" + f[0], f[1], v ? v[f[0]] : "", f[2]); }).join("") + "</div>";
    if (isNew) {
      html += '<div class="field" style="margin-top:12px"><label>Создать на основе</label><select id="vf-base"><option value="">Пустой шаблон</option>' +
        data.vehicles.map(function (x) { return '<option value="' + esc(x.id) + '">Копия данных: ' + esc(vehicleTitle(x) + " " + vehicleSub(x)) + "</option>"; }).join("") +
        '</select><p class="hint">Копия удобна для того же двигателя на другой модели: моменты, ГРМ и жидкости часто совпадают.</p></div>';
    }
    html += '<div class="actions">' + (isNew ? "" : '<button class="btn btn-danger" data-m="delete">Удалить автомобиль</button><span class="spacer"></span>') +
      '<button class="btn" data-m="cancel">Отмена</button><button class="btn btn-primary" data-m="ok">' + (isNew ? "Создать" : "Сохранить") + "</button></div></div>";
    back.innerHTML = html;
    document.body.appendChild(back);
    var first = $("#vf-make", back); if (first) first.focus();
    function close() { back.remove(); }
    back.addEventListener("click", function (e) {
      if (e.target === back) return close();
      var act = e.target.getAttribute && e.target.getAttribute("data-m");
      if (act === "cancel") close();
      if (act === "delete") {
        if (confirm("Удалить «" + vehicleTitle(v) + "» со всеми данными? Это действие нельзя отменить (кроме как через «Данные» → «Отменить локальные изменения»).")) {
          data.vehicles = data.vehicles.filter(function (x) { return x !== v; }); save(true); close(); location.hash = "#/";
        }
      }
      if (act === "ok") {
        var vals = {}; VEHICLE_FIELDS.forEach(function (f) { vals[f[0]] = $("#vf-" + f[0], back).value.trim(); });
        if (!vals.make || !vals.model) { alert("Укажите хотя бы марку и модель."); return; }
        if (isNew) {
          var baseId = $("#vf-base", back).value, base = baseId ? findVehicle(baseId) : null;
          var nv = Object.assign({ id: uniqueId(slug(vals.make + " " + vals.model + " " + vals.engine)) }, vals,
            { sections: base ? clone(base.sections) : blankSections() });
          normalizeVehicle(nv); data.vehicles.push(nv); save(true); close();
          if (!editing) setEditing(true);
          location.hash = "#/v/" + encodeURIComponent(nv.id);
        } else {
          Object.assign(v, vals); save(true); close(); route();
        }
      }
    });
  }

  /* ---------- Коды ошибок ---------- */
  var dtcFilter = { q: "", group: "" };
  function renderDtc(app, preset) {
    if (preset) dtcFilter.q = preset;
    var html = '<div class="row"><h1 style="margin:0">Коды ошибок</h1><span class="spacer"></span></div>' +
      '<p class="lead">Общие коды OBD-II и ваши собственные. Коды производителей (P1xxx, B, C) добавляйте в режиме редактирования.</p>' +
      '<div class="card"><div class="filters"><div class="field" style="flex:1;min-width:220px"><input id="dtc-q" placeholder="Код или слово: P0300, лямбда, ГРМ…" value="' + esc(dtcFilter.q) + '"></div>' +
      ["", "P", "B", "C", "U"].map(function (g) {
        return '<button class="pill ' + (dtcFilter.group === g ? "on" : "") + '" data-g="' + g + '">' + (g ? g + " — " + { P: "двигатель и КПП", B: "кузов", C: "шасси", U: "сеть" }[g] : "Все") + "</button>";
      }).join("") + '</div><div id="dtc-table"></div></div>';
    app.innerHTML = html;
    drawDtcTable();
    $("#dtc-q").addEventListener("input", function (e) { dtcFilter.q = e.target.value; drawDtcTable(); });
    $all(".pill", app).forEach(function (p) {
      p.onclick = function () { dtcFilter.group = p.getAttribute("data-g"); renderDtc(app); };
    });
  }
  function drawDtcTable() {
    var box = $("#dtc-table");
    data.dtc.sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); });
    var q = dtcFilter.q.trim().toLowerCase();
    var idx = [];
    data.dtc.forEach(function (d, i) {
      var okG = !dtcFilter.group || String(d.code).toUpperCase().charAt(0) === dtcFilter.group;
      var okQ = !q || [d.code, d.title, d.causes].join(" ").toLowerCase().indexOf(q) >= 0;
      if (okG && okQ) idx.push(i);
    });
    if (!editing && !idx.length) { box.innerHTML = '<p class="muted">Ничего не найдено.</p>'; return; }
    var h = '<div class="table-wrap"><table class="data" data-tid="dtc"><thead><tr><th>Код</th><th>Описание</th><th>Частые причины</th>' + (editing ? "<th></th>" : "") + "</tr></thead><tbody>";
    idx.forEach(function (i) {
      var d = data.dtc[i];
      if (editing) {
        h += "<tr>" + DTC_COLS.map(function (c) { return '<td contenteditable="true" class="' + (c[0] === "code" ? "dtc-code" : "") + '" data-r="' + i + '" data-k="' + c[0] + '">' + esc(d[c[0]]) + "</td>"; }).join("") +
          '<td class="tools"><button class="btn-icon" data-del="' + i + '" title="Удалить">✕</button></td></tr>';
      } else {
        h += '<tr><td class="dtc-code">' + esc(d.code) + "</td><td>" + show(d.title) + "</td><td>" + show(d.causes) + "</td></tr>";
      }
    });
    h += "</tbody></table></div>";
    if (editing) h += '<div class="row" style="margin-top:10px"><button class="btn btn-sm" id="dtc-add">+ Добавить код</button></div>';
    h += '<p class="hint">Показано: ' + idx.length + " из " + data.dtc.length + ". Расшифровка общих кодов — по стандарту SAE J2012; у конкретной марки описание может отличаться.</p>";
    box.innerHTML = h;
    if (!editing) return;
    var table = $('table[data-tid="dtc"]', box);
    table.addEventListener("input", function (e) {
      var td = e.target.closest("td[data-k]"); if (!td) return;
      var val = td.innerText.replace(/\n+$/, "");
      if (td.getAttribute("data-k") === "code") val = val.toUpperCase().trim();
      data.dtc[+td.getAttribute("data-r")][td.getAttribute("data-k")] = val; save();
    });
    table.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.matches("td[data-k]")) { e.preventDefault(); e.target.blur(); } });
    $all("[data-del]", table).forEach(function (b) { b.onclick = function () { data.dtc.splice(+b.getAttribute("data-del"), 1); save(true); drawDtcTable(); }; });
    $("#dtc-add").onclick = function () {
      data.dtc.unshift({ code: "", title: "", causes: "" }); dtcFilter.q = ""; $("#dtc-q").value = ""; save(true);
      drawDtcTable(); // пустой код при сортировке окажется первым
      var c = $('table[data-tid="dtc"] tbody tr:first-child td[data-k="code"]'); if (c) c.focus();
    };
  }

  /* ---------- Страница «Данные» ---------- */
  function renderDataPage(app) {
    var filledCount = data.vehicles.reduce(function (n, v) { return n + (fillPercent(v) > 0 ? 1 : 0); }, 0);
    app.innerHTML =
      "<h1>Данные</h1><p class=\"lead\">Резервная копия, загрузка и обновление сайта.</p>" +
      '<div class="card"><div class="kv">' +
      kv("Автомобилей в базе", String(data.vehicles.length)) + kv("С заполненными данными", String(filledCount)) +
      kv("Кодов ошибок", String(data.dtc.length)) + kv("Последнее изменение", data.updatedAt || "") + "</div>" +
      '<div class="row"><button class="btn btn-primary" data-act="download">⬇ Скачать data.js</button>' +
      '<label class="btn">⬆ Загрузить файл<input type="file" id="imp" accept=".js,.json,application/json,text/javascript" hidden></label>' +
      (hasLocal ? '<button class="btn btn-danger" id="reset">Отменить локальные изменения</button>' : "") + "</div>" +
      '<p class="hint">' + (hasLocal ? "Сейчас открыта версия из этого браузера (с вашими правками)." : "Сейчас открыта версия с сайта, локальных правок нет.") + "</p></div>" +

      '<div class="card" style="margin-top:18px"><h2>Как обновить сайт после заполнения</h2><ol class="steps">' +
      "<li>Включите «Редактировать» и заполните данные прямо на сайте. Они сохраняются в этом браузере.</li>" +
      "<li>Здесь нажмите «Скачать data.js».</li>" +
      "<li>На GitHub откройте репозиторий → папку <code>data</code> → «Add file» → «Upload files» и загрузите скачанный <code>data.js</code> (он заменит старый). Нажмите «Commit changes».</li>" +
      "<li>Через 1–2 минуты обновления появятся на сайте. После этого можно нажать «Отменить локальные изменения» — сайт покажет ту же версию уже с GitHub.</li>" +
      "</ol>" +
      '<h3>Картинки (метки ГРМ, схемы)</h3><p>Загрузите файлы в папку <code>images/</code> репозитория и в разделе укажите путь, например <code>images/vaz-21126-grm.jpg</code>.</p>' +
      '<h3>Резервная копия</h3><p>Скачанный <code>data.js</code> — это и есть полная копия базы. Храните её у себя: если браузер очистится, правки, не загруженные на GitHub, пропадут.</p></div>';

    $("#imp").onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        try { importText(String(r.result)); toast("Данные загружены"); route(); }
        catch (err) { alert("Не удалось прочитать файл: " + err.message); }
      };
      r.readAsText(f, "utf-8");
    };
    var rs = $("#reset");
    if (rs) rs.onclick = function () {
      if (confirm("Удалить правки из этого браузера и показать версию с сайта? Если вы не скачали data.js, правки пропадут.")) { resetLocal(); toast("Показана версия с сайта"); }
    };
  }

  /* ---------- ИИ-помощник: только на сервере с ключом (server/ask.js) ---------- */
  // Чаты хранит сервер. Чат: { id (null, пока нет ответа), car, talk: [{ q, text, rows, own, off, error }] }
  var ai = { on: false, signed: false }, aiChats = null, aiCur = null, aiBusy = null; // список, открытый чат, чат, который ждёт ответа
  var ASK_EX = ["Сколько масла заливать и какого?", "Какой момент затяжки у колёсных болтов?", "Когда менять ремень или цепь ГРМ?", "Какие частые неисправности?"];
  var ASK_ANY = ["Стучит спереди на мелких кочках, что проверить?", "Чем отличаются масла 5W-30 и 5W-40?", "Не заводится на холодную, с чего начать?", "Как прокачать тормоза?"];
  function askApi(path, body, method) {
    return fetch("api/ask" + (path ? "/" + path : ""), method ? { method: method } : body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().then(function (d) { if (!r.ok) { if (r.status === 401) ai.signed = false; throw new Error(d.error); } return d; });
    });
  }
  function checkAi() {
    if (!/^http/.test(location.protocol) || /\.github\.io$/.test(location.hostname)) return; // сервера нет
    askApi().then(function (d) {
      ai = d; document.body.classList.toggle("has-ai", d.on);
      if (/^#\/ask/.test(location.hash)) route();
    }, function () {});
  }
  function answerHtml(m) {
    if (m.error || m.off) return '<p class="ai-err" role="alert">' + esc(m.error || m.text) + "</p>";
    if (!m.rows) return '<p class="ai-wait" role="status">Готовлю ответ… Обычно это до 20 секунд, иногда дольше.</p>';
    return '<p class="ai-text">' + esc(m.text || "Вот что есть в справочнике:") + "</p>" + (m.own ? '<p class="ai-own">' + (m.rows.length ? "Часть ответа — общие знания ИИ. Точные данные из справочника ниже." : "Это общие знания ИИ, не данные справочника. Он может ошибаться, важное проверьте.") + "</p>" : "") + (m.rows.length ? '<ul class="ai-rows">' + m.rows.map(function (r) {
      return '<li><span class="ai-name">' + esc(r.name) + "</span>" + (r.value ? "<b>" + esc(r.value) + "</b>" : "") + (r.note ? '<span class="ai-note">' + esc(r.note) + "</span>" : "") +
        '<a href="' + esc(r.href) + '">' + esc(r.kind) + "</a></li>";
    }).join("") + "</ul>" : "") + '<p class="hint">' + (m.rows.length ? "Текст написал ИИ, точные данные — в строках справочника. " : "") + 'Перед работой сверьте с руководством. Создано ИИ с помощью Cloud.ru Evolution Foundation Models.</p>';
  }
  function aiError(e) { return e instanceof TypeError || e instanceof SyntaxError ? "Нет связи с сервером." : e.message; }
  function aiHref(c) { return "#/ask/c/" + c.id; }
  function loadChats() { return askApi("all").then(function (d) { aiChats = d; drawChats(); }, function () {}); }
  function drawChats() {
    var box = $("#ai-list"); if (!box) return;
    $("#ai-count").textContent = aiChats ? "Мои чаты: " + aiChats.length : "Мои чаты";
    box.innerHTML = (aiChats || []).map(function (c) {
      var v = findVehicle(c.car), on = aiCur && aiCur.id === c.id;
      return '<div class="ai-item' + (on ? " on" : "") + '"><a href="' + aiHref(c) + '"' + (on ? ' aria-current="true"' : "") + "><b>" + esc(c.title) + "</b><span>" +
        esc([v ? vehicleTitle(v) : "", new Date(c.at).toLocaleDateString("ru", { day: "numeric", month: "short" })].filter(filled).join(", ")) + "</span></a>" +
        '<button type="button" class="btn-icon" data-del="' + esc(c.id) + '" aria-label="' + esc("Удалить чат: " + c.title) + '" title="Удалить чат">✕</button></div>';
    }).join("") || (aiChats ? '<p class="muted">Здесь появятся ваши чаты.</p>' : "");
    $all("[data-del]", box).forEach(function (b) {
      b.onclick = function () {
        if (!confirm("Удалить этот чат? Вернуть его нельзя.")) return;
        askApi(b.getAttribute("data-del"), null, "DELETE").catch(function (e) { if (e.message !== "Этот чат удалён.") throw e; }).then(function () {
          if (aiCur && String(aiCur.id) === b.getAttribute("data-del")) { aiCur = null; location.hash = "#/ask"; }
          return loadChats();
        }).catch(function (e) { toast(aiError(e)); });
      };
    });
  }
  function redrawAsk(text) { // перерисовать открытый чат, не потеряв набранное
    var box = $("#ai-q"); if (!box) return;
    var typed = box.value, focus = document.activeElement === box;
    route();
    if (box = $("#ai-q")) { box.value = typed || text || ""; if (focus) box.focus({ preventScroll: true }); }
    else if (typed || text) $(".ai .card").insertAdjacentHTML("beforeend", '<p>Вход закончился. Ваш вопрос, скопируйте его:</p><p class="ai-text">' + esc([text, typed].filter(filled).join("\n")) + "</p>");
  }
  function sendAsk(c, q) {
    q = q.trim(); if (!q || aiBusy) return;
    var m = { q: q }, isNew = !c.id;
    c.talk.push(m); aiBusy = c; $("#ai-q").value = ""; redrawAsk();
    askApi("", { chat: c.id, id: c.car, q: q }).then(function (d) {
      m.text = d.text; m.rows = d.rows; m.own = d.own; m.off = d.off; c.id = d.chat;
      loadChats();
    }, function (e) {
      // связь пропала, но сервер мог дописать ответ в чат: повтор создал бы второй такой же
      m.error = aiError(e) + (e instanceof TypeError ? " Ответ мог сохраниться: загляните в «Мои чаты», прежде чем спрашивать ещё раз." : " Отправьте вопрос ещё раз.");
      loadChats();
    }).then(function () {
      aiBusy = null;
      if (isNew && c.id && aiCur === c && /^#\/ask(\/(?!pick|c\/)|\/?$)/.test(location.hash)) history.replaceState(null, "", aiHref(c)); // обновление страницы откроет этот же чат
      redrawAsk(m.error && aiCur === c ? q : "");
    });
  }
  function renderAsk(app, id, chatId) {
    if (!ai.on || !ai.signed) {
      app.innerHTML = '<div class="ai"><h1>ИИ-помощник</h1><div class="card">' + (ai.on ? '<p>Помощник отвечает сотрудникам подключённых автосервисов.</p><a class="btn btn-primary" href="cabinet.html">Войти в кабинет</a>'
        : "<p>Здесь помощник не подключён. Справочник работает как обычно.</p>") + "</div></div>";
      return;
    }
    if (id === "pick") return renderPick(app);
    var saved = id === "c";
    aiCur = [aiCur, aiBusy].filter(function (c) { return c && (saved ? String(c.id) === chatId : !c.id && c.car === id); })[0] || (saved ? null : { id: null, car: findVehicle(id) ? id : "", talk: [] });
    var c = aiCur, v = c && c.car && findVehicle(c.car), wide = window.innerWidth > 900;
    app.innerHTML = '<div class="ai-wrap"><details class="ai-side"' + (wide ? " open" : "") + '><summary id="ai-count">Мои чаты</summary><div id="ai-list"></div></details>' +
      '<div class="ai"><div class="ai-head"><h1>ИИ-помощник</h1><a class="btn" href="#/ask" id="ai-new">Новый чат</a></div>' +
      (c ? '<p class="lead">' + (v ? esc(vehicleTitle(v)) + '<span class="ai-sub">' + esc(vehicleSub(v)) + '</span><a href="#/ask/pick">Другая машина</a> <a href="#/v/' + encodeURIComponent(v.id) + '">Карточка</a>'
        : c.talk.length ? 'Разговор без машины. <a href="#/ask/pick">Начать чат по машине</a>' : 'Спросите о ремонте, обслуживании или выборе авто. <a href="#/ask/pick">Выбрать машину</a>, чтобы ответить по её данным.') + "</p>" +
      '<div class="ai-log" id="ai-log"></div><form class="ai-form" id="ai-form"><label for="ai-q">' + (v ? "Вопрос по этой машине" : "Вопрос про автомобиль") + '</label><div>' +
      '<textarea id="ai-q" rows="2" maxlength="500" placeholder="Например: ' + (v ? "какой момент у болтов стойки?" : "гудит на скорости, что это?") + '"></textarea><button class="btn btn-primary"' + (aiBusy ? " disabled" : "") + ">Спросить</button></div>" +
      '<p class="hint">Помощник учитывает последние вопросы этого чата. Они уходят в Cloud.ru (Россия): не пишите имена, телефоны, госномера и VIN.</p></form>' : '<p class="ai-wait" id="ai-load" role="status">Открываю чат…</p>') + "</div></div>";
    drawChats(); if (!aiChats) loadChats();
    $(".ai-side").ontoggle = function () { if (this.open) loadChats(); };
    if (!c) {
      askApi(encodeURIComponent(chatId || "0")).then(function (d) {
        if (location.hash !== aiHref(d)) return;
        aiCur = d; route();
      }, function (e) { var p = $("#ai-load"); if (p) { p.className = "ai-err"; p.textContent = aiError(e); } });
      return;
    }
    $("#ai-log").innerHTML = c.talk.length ? c.talk.map(function (m) { return '<p class="ai-q">' + esc(m.q) + '</p><div class="ai-a">' + answerHtml(m) + "</div>"; }).join("")
      : '<div class="ai-ex">' + (v ? ASK_EX : ASK_ANY).map(function (x) { return '<button type="button" class="btn">' + esc(x) + "</button>"; }).join("") + "</div>";
    $all(".ai-ex button").forEach(function (b) { b.onclick = function () { sendAsk(c, b.textContent); }; });
    var box = $("#ai-q");
    $("#ai-form").onsubmit = function (e) { e.preventDefault(); sendAsk(c, box.value); };
    box.onkeydown = function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAsk(c, box.value); } };
    $("#ai-new").onclick = function () { if (!c.id && c !== aiBusy) { aiCur = null; if (location.hash === "#/ask") route(); } }; // остался вопрос с ошибкой: начать с чистого
    var last = $all(".ai-q").pop();
    if (last) setTimeout(function () { last.scrollIntoView({ block: "start" }); }, 0); // после прокрутки вверх в route()
  }
  function renderPick(app) {
    app.innerHTML = '<div class="ai"><h1>ИИ-помощник</h1><p class="lead">Выберите машину: возьму её данные из справочника. <a href="#/ask">Спросить без машины</a></p><div class="field"><label for="ai-car">Марка и модель</label>' +
      '<input id="ai-car" type="search" autocomplete="off" placeholder="Например: кобальт"></div><div class="vehicle-grid ai-cars" id="ai-cars"></div></div>';
    var inp = $("#ai-car"), cars = function () {
      var q = norm(inp.value.trim()).split(/\s+/), found = inp.value.trim() ? visibleVehicles().filter(function (c) {
        var hay = norm([c.make, c.model, c.years, c.engine, c.engineCode, ruAliases(c)].join(" "));
        return q.every(function (w) { return hay.indexOf(w) >= 0; });
      }).slice(0, 12) : recentIds().map(findVehicle).filter(Boolean).slice(0, 4);
      $("#ai-cars").hidden = !found.length && !inp.value.trim();
      $("#ai-cars").innerHTML = found.map(function (c) { return vehicleCardHtml(c, true).replace('href="#/v/', 'href="#/ask/'); }).join("") || '<p class="ai-none">Такой машины в справочнике нет.</p>';
    };
    inp.addEventListener("input", cars); cars(); inp.focus();
  }

  /* ---------- Поиск ---------- */
  function searchAll(q) {
    q = norm(q.trim()); if (q.length < 2) return [];
    var out = [];
    visibleVehicles().forEach(function (v) {
      var hay = norm([v.make, v.model, v.years, v.engine, v.engineCode, v.fuel, v.transmission, ruAliases(v)].join(" "));
      if (q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; }))
        out.push({ kind: "Автомобиль", title: vehicleTitle(v), sub: vehicleSub(v), href: "#/v/" + encodeURIComponent(v.id) });
    });
    data.dtc.forEach(function (d) {
      if (norm(d.code + " " + d.title).indexOf(q) >= 0)
        out.push({ kind: "Код ошибки", title: d.code + " — " + d.title, sub: "", href: "#/dtc/" + encodeURIComponent(d.code) });
    });
    visibleVehicles().forEach(function (v) {
      (v.units || []).forEach(function (u) {
        if (norm(vehicleTitle(v) + " " + ruAliases(v) + " " + u.title + " " + u.stepsTitle).indexOf(q) >= 0)
          out.push({ kind: "Ремонт по схеме", title: vehicleTitle(v), sub: u.stepsTitle, href: unitHref(v, u) });
      });
      SECTIONS.forEach(function (sec) {
        var s = v.sections[sec.id], rows = [];
        if (sec.kind === "group") sec.parts.forEach(function (p) { rows = rows.concat(s[p.key] || []); });
        else if (sec.kind === "table" || sec.kind === "media") rows = s || [];
        else if (sec.kind === "timing") rows = s.steps.map(function (x) { return { t: stepText(x) }; });
        else if (sec.kind === "text") rows = filled(s) ? [{ t: s }] : [];
        rows.forEach(function (r) {
          var vals = Object.keys(r).map(function (k) { return r[k]; });
          var text = vals.join(" · ");
          if (!vals.slice(1).some(filled) && sec.kind !== "timing" && sec.kind !== "text") return; // пустые строки шаблона не ищем
          if (norm(text).indexOf(q) >= 0)
            out.push({ kind: sec.title, title: vehicleTitle(v) + " " + (v.engine || ""), sub: text.length > 110 ? text.slice(0, 110) + "…" : text, href: "#/v/" + encodeURIComponent(v.id) + "/" + sec.id });
        });
      });
    });
    return out.slice(0, 25);
  }
  function bindSearch() {
    var inp = $("#search"), box = $("#search-results"), active = -1, results = [];
    function draw() {
      if (!inp.value.trim()) { box.hidden = true; return; }
      results = searchAll(inp.value);
      box.hidden = false;
      box.innerHTML = results.length ? results.map(function (r, i) {
        return '<a href="' + r.href + '" class="' + (i === active ? "active" : "") + '"><div class="sr-kind">' + esc(r.kind) + "</div><div>" + esc(r.title) + "</div>" +
          (r.sub ? '<div class="muted" style="font-size:.85rem">' + esc(r.sub) + "</div>" : "") + "</a>";
      }).join("") : '<div class="sr-empty">Ничего не найдено</div>';
    }
    inp.addEventListener("input", function () { active = -1; draw(); });
    inp.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { active = Math.min(active + 1, results.length - 1); draw(); e.preventDefault(); }
      if (e.key === "ArrowUp") { active = Math.max(active - 1, 0); draw(); e.preventDefault(); }
      if (e.key === "Enter" && results.length) { location.hash = results[Math.max(active, 0)].href; inp.value = ""; box.hidden = true; inp.blur(); }
      if (e.key === "Escape") { box.hidden = true; inp.blur(); }
    });
    box.addEventListener("click", function () { inp.value = ""; box.hidden = true; });
    // Примеры под поиском на главной: подставляют запрос (кнопки внутри .search, поэтому клик «вне» их не закрывает)
    $all(".examples button").forEach(function (b) {
      b.addEventListener("click", function () { inp.value = b.getAttribute("data-ex"); inp.dispatchEvent(new Event("input")); inp.focus(); });
    });
    document.addEventListener("click", function (e) { if (!e.target.closest(".search")) box.hidden = true; });
  }

  /* ---------- Режим редактирования ---------- */
  function setEditing(on) {
    editing = on;
    document.body.classList.toggle("editing", on);
    var b = $("#edit-toggle");
    b.classList.toggle("on", on);
    b.innerHTML = on ? '<span class="lbl">Готово</span>' : '<span class="lbl">Редактировать</span>';
    try { sessionStorage.setItem("avtospravochnik-editing", on ? "1" : ""); } catch (e) {}
  }

  /* ---------- Глобальные действия ---------- */
  document.addEventListener("click", function (e) {
    var cp = e.target.closest("[data-copy]");
    if (cp) { copyText(cp.getAttribute("data-copy")); return; }
    var fv = e.target.closest("[data-fav]");
    if (fv) {
      var on = toggleFav(fv.getAttribute("data-fav"));
      fv.textContent = on ? "В избранном" : "В избранное"; fv.setAttribute("aria-pressed", on ? "true" : "false");
      return;
    }
    var t = e.target.closest("[data-act]"); if (!t) return;
    var act = t.getAttribute("data-act");
    if (act === "download") downloadData();
    if (act === "reload") location.reload();
    if (act === "print") window.print();
    if (act === "add-vehicle") vehicleModal(null);
    if (act === "edit-vehicle") {
      var m = location.hash.match(/^#\/v\/([^/]+)/); if (m) vehicleModal(findVehicle(decodeURIComponent(m[1])));
    }
  });

  /* ---------- Запуск ---------- */
  loadData();
  try { if (sessionStorage.getItem("avtospravochnik-editing") && (window.AUTO_DATA || hasLocal)) setEditing(true); else setEditing(false); } catch (e) { setEditing(false); }
  $("#edit-toggle").addEventListener("click", function () { setEditing(!editing); route(); });
  bindSearch();
  // Клавиша «/» ставит фокус в поиск, если пользователь не печатает в поле
  document.addEventListener("keydown", function (e) {
    var t = e.target, tag = t && t.tagName;
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) return;
    var inp = $("#search"); if (!inp) return;
    e.preventDefault(); inp.focus();
  });
  renderBanner();
  window.addEventListener("hashchange", route);
  route();
  checkAi();
})();
