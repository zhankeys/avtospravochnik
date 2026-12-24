/* Боковое меню: одно на справочник и кабинет. Разделы кабинета зависят от роли, их знает только кабинет;
   он запоминает список в браузере, и справочник показывает те же пункты. */
(function () {
  "use strict";
  var KEY = "sto-menu";
  var ICONS = { // контуры 24×24, рисуем сами
    car: "M3 17v-4l2.200-5.200A2 2 0 0 1 7 6.500h10a2 2 0 0 1 1.800 1.300L21 13v4ZM3 13h18M6.500 17v2M17.500 17v2",
    dtc: "M12 4 2.800 19.500h18.400ZM12 10v4.500M12 17h.01",
    ai: "M12 3l2 5.500 5.500 2-5.500 2-2 5.500-2-5.500-5.500-2 5.500-2ZM19 16v5M16.500 18.500h5",
    cab: "M3 20V9l9-5 9 5v11M7 20v-8h10v8M7 16h10",
    home: "M4 4h7v7H4ZM13 4h7v7h-7ZM4 13h7v7H4ZM13 13h7v7h-7Z",
    orders: "M6 5h12v16H6ZM9 3h6v4H9ZM9 12h6M9 16h4",
    clients: "M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM2.500 20c0-3.500 3-5.500 6.500-5.500s6.500 2 6.500 5.500M16 4.500a3.500 3.500 0 0 1 0 6M18 15c2 .8 3.500 2.500 3.500 5",
    chat: "M4 5h16v11H10l-4 4v-4H4Z",
    market: "M4 4h8l8 8-8 8-8-8ZM8 8h.01",
    masters: "M20 7.500a4.500 4.500 0 0 1-6 4.200L7 19a2 2 0 0 1-3-3l7.300-7A4.500 4.500 0 0 1 16.500 4L14 6.700l.6 2.700 2.700.6Z",
    expenses: "M4 7h15v12H4ZM4 7l11-3v3M15 13h4",
    reports: "M4 20h16M7 20v-7M12 20V5M17 20V10",
    log: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7.500V12l3 2",
    data: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
    shops: "M4 10v10h16V10M3 10l2-6h14l2 6ZM10 20v-6h4v6"
  };
  var NAMES = { home: "Обзор", orders: "Заказ-наряды", clients: "Клиенты", chat: "Сообщения", market: "Барахолка", masters: "Мастера", expenses: "Расходы", reports: "Отчёты", log: "Журнал", data: "Настройки", shops: "Автосервисы" };
  var GROUPS = [ // своё, чужое, служебное; группа без названия прижата к низу
    ["Администратор", ["shops"]],
    ["Мой автосервис", ["home", "orders", "clients", "masters", "expenses", "reports"]],
    ["Другие автосервисы", ["chat", "market"]],
    ["", ["log", "data"]]
  ];

  function icon(k) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICONS[k] + '"/></svg>'; }

  // keys — разделы, открытые этой роли; без keys — те, что запомнил кабинет; [] — вход закончился, забыть
  window.sideMenu = function (keys, current) {
    try {
      if (keys) localStorage.setItem(KEY, JSON.stringify(keys));
      else keys = JSON.parse(localStorage.getItem(KEY));
    } catch (e) { /* хранилище недоступно */ }
    keys = Array.isArray(keys) ? keys : [];
    var html = GROUPS.map(function (g) {
      var items = g[1].filter(function (k) { return keys.indexOf(k) >= 0; });
      return items.length ? (g[0] ? '<p class="side-t">' + g[0] + "</p>" : '<i class="side-gap"></i>') + items.map(function (k) {
        return '<a href="cabinet.html#' + k + '" data-tab="' + k + '"' + (k === current ? ' class="active" aria-current="page"' : "") + ">" + icon(k) + NAMES[k] + "</a>";
      }).join("") : "";
    }).join("");
    document.getElementById("cab-tabs").innerHTML = html;
    document.body.classList.toggle("has-menu", !!html); // общий пункт «Кабинет» тогда нужен только на телефоне
  };
  Array.prototype.forEach.call(document.querySelectorAll("[data-ic]"), function (a) { a.insertAdjacentHTML("afterbegin", icon(a.getAttribute("data-ic"))); });
  window.sideMenu();
})();
