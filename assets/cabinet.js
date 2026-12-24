/* Кабинет автосервиса: обзор, заказ-наряды, клиенты с авто, расходы, отчёты.
   Данные: на своём сервере (server/) — в Postgres через api/, на GitHub Pages — в localStorage этого браузера. */
(function () {
  "use strict";
  var KEY = "sto-cabinet-v1";
  var STATUSES = ["Новый", "В работе", "Готов", "Выдан"];
  var db, me = null, users = [], shops = []; // me — кто вошёл; null — данные в этом браузере
  var tab = "home", openClient = null, editOrder = null, filt = { q: "", status: "", month: "", rmonth: "", log: null };
  var chatTab = "shops", chatWith = null, drafts = {}; // открытый чат { id, item, title } (item пуст — обычная переписка); недописанное: chatKey → { id, text, photos }
  var app = document.getElementById("app"), busy = false;

  function load() {
    var d = { seq: 0, shop: "", clients: [], masters: [], orders: [], expenses: [] };
    try { Object.assign(d, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) {}
    return normalize(d);
  }
  function normalize(d) {
    d.masters = d.masters || [];
    d.clients.forEach(function (c) { c.cars = c.cars || []; });
    d.orders.forEach(function (o) { // миграция старой модели: один платёж «оплачено»
      if (!o.payments) o.payments = o.paid ? [{ date: o.date, amount: o.paid }] : [];
      delete o.paid;
      if (o.master && !o.masterId) { // миграция: мастер-текст → запись в справочнике мастеров
        var m = d.masters.filter(function (x) { return x.name === o.master; })[0];
        if (!m) d.masters.push(m = { id: uid(), name: o.master, phone: "", percent: 0 });
        o.masterId = m.id;
      }
      delete o.master;
    });
    return d;
  }
  function sound(d) { // файл копии мог собрать кто угодно, а номера, даты и числа попадают в страницу без esc()
    function id(x) { if (!/^[\w-]{1,40}$/.test(x.id)) throw 0; }
    function num(v) { if (typeof v !== "number" || !isFinite(v)) throw 0; }
    function day(v) { if (!/^\d{4}-\d\d-\d\d$/.test(v)) throw 0; }
    d.clients.forEach(function (c) { id(c); c.cars.forEach(id); });
    d.masters.forEach(function (m) { id(m); num(m.percent); });
    d.orders.forEach(function (o) {
      id(o); num(o.num); day(o.date);
      o.lines.forEach(function (l) { num(l.qty); num(l.price); if (l.type !== "Работа" && l.type !== "Запчасть") throw 0; });
      o.payments.forEach(function (p) { day(p.date); num(p.amount); });
    });
    d.expenses.forEach(function (x) { id(x); day(x.date); num(x.amount); });
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(db)); }

  /* ---------- Запись: в базу или в браузер. done — только после успеха, при ошибке форма остаётся как была ---------- */
  var LISTS = { client: "clients", master: "masters", order: "orders", expense: "expenses" };
  function put(kind, item, done) {
    if (me) return send("POST", kind, item, done);
    var a = db[LISTS[kind]], i = a.map(function (x) { return x.id; }).indexOf(item.id);
    if (kind === "order" && !item.num) item.num = ++db.seq;
    if (i < 0) a.push(item); else a[i] = item;
    save(); done();
  }
  function drop(kind, item, done) {
    if (me) return send("DELETE", kind + "/" + item.id + "?v=" + item.version, null, done);
    db[LISTS[kind]] = db[LISTS[kind]].filter(function (x) { return x.id !== item.id; });
    save(); done();
  }
  function api(method, url, data) {
    return fetch("api/" + url, { method: method, headers: data ? { "Content-Type": "application/json" } : {}, body: data ? JSON.stringify(data) : undefined }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) { return { status: r.status, body: b }; });
    });
  }
  function accept(b) { me = b.me; db = b.db; users = b.users || []; shops = b.shops || []; }
  function send(method, url, data, done) {
    if (busy) return; // второе нажатие, пока первое не дошло
    busy = true;
    app.classList.add("busy");
    api(method, url, data).then(function (r) {
      if (r.status === 200) { accept(r.body); return done; }
      if (r.status === 401) { alert("Вход закончился, запись не сохранена. Откройте кабинет в новой вкладке, войдите и нажмите кнопку здесь ещё раз."); return; }
      alert(r.body.error || "Сервер не отвечает, запись не сохранена. Попробуйте ещё раз.");
      if (r.status === 409 && url !== "user" && url !== "newshop") return api("GET", "state").then(function (s) { if (s.status === 200) { accept(s.body); return render; } });
    }, function () { alert("Нет связи с сервером, запись не сохранена. Проверьте интернет и нажмите ещё раз."); })
      .then(function (next) { busy = false; app.classList.remove("busy"); if (next) next(); })
      .catch(function (e) { busy = false; app.classList.remove("busy"); throw e; });
  }
  function boot() {
    // на GitHub Pages сервера нет: не спрашиваем, чтобы плохая связь не мешала открыть кабинет
    if (/\.github\.io$/.test(location.hostname) || location.protocol === "file:") return local();
    api("GET", "state").then(function (r) {
      if (r.status === 200) { accept(r.body); start(); }
      else if (r.status === 401) loginForm();
      else if (r.status === 404) local();
      else offline();
    }, offline);
  }
  function local() { db = load(); tab = wanted() || tab; render(); }
  function wanted() { return (location.hash.match(/^#([a-z]+)$/) || [])[1]; } // ссылки из меню справочника; чужую вкладку поправит render()
  function start() {
    document.body.classList.add("has-ai"); // помощник работает только через сервер
    document.querySelector(".footer").textContent = "Кабинет · данные хранятся на сервере · вход: " + me.login;
    tab = wanted() || { owner: "home", master: "orders", viewer: "market", admin: "shops" }[me.role]; render();
  }
  function menu(tabs) {
    sideMenu(tabs, tab);
    $("who").innerHTML = me && tabs.length ? "<span>" + esc(me.login) + '</span><button id="exit" class="cab-btn ghost sm">Выйти</button>' : "";
    if ($("exit")) $("exit").onclick = logout;
  }
  function logout() { api("POST", "logout", {}).then(boot, function () { alert("Нет связи с сервером, вы ещё не вышли."); }); }
  function viewerCard() { // наблюдателю кабинет закрыт, доступен только справочник
    menu([]);
    app.innerHTML = '<div class="cab-card"><h2>Вам открыт автосправочник</h2><p>Заказ-наряды и клиентов видят руководитель и мастера.</p><a class="cab-btn" href="catalog.html">Открыть автосправочник</a> <button class="cab-btn ghost" id="out">Выйти</button></div>';
    $("out").onclick = logout;
  }
  function offline() { // в браузер не переключаемся: иначе часть нарядов останется мимо базы
    menu([]);
    app.innerHTML = '<div class="cab-card"><h2>Нет связи с сервером</h2><p>Кабинет откроется, когда связь появится.</p><button class="cab-btn" id="again">Попробовать ещё раз</button></div>';
    $("again").onclick = boot;
  }
  function loginForm(why) {
    menu([]); badge();
    document.querySelector(".footer").textContent = "Кабинет · вход для сотрудников";
    app.innerHTML = '<div class="cab-card cab-login"><h2>Вход в кабинет</h2><form id="f"><div class="cab-form"><label>Логин<input name="login" autocomplete="username" autocapitalize="none" required></label>' +
      '<label>Пароль<input name="pass" type="password" autocomplete="current-password" required></label></div><p id="err" class="debt" role="alert">' + esc(why) + '</p><button class="cab-btn">Войти</button></form></div>';
    $("f").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", "login", { login: f.login.value, pass: f.pass.value }).then(function (r) {
        if (r.status === 200) { accept(r.body); if (me.role === "viewer") location.href = "catalog.html"; else start(); } else $("err").textContent = r.body.error || "Сервер не отвечает.";
      }, function () { $("err").textContent = "Нет связи с сервером."; });
    };
  }
  // Свежие данные при переходе между вкладками: их мог изменить другой сотрудник
  function refresh() {
    if (!me || busy) return render();
    api("GET", "state").then(function (r) { if (r.status === 401) return loginForm("Вход закончился. Войдите ещё раз."); if (r.status === 200) accept(r.body); render(); }, render);
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function monthSelect(id, sel) { // список, а не input type=month: Safari на компьютере показывает его пустым полем
    var ms = db.orders.map(function (o) { return o.date.slice(0, 7); }).concat(sel || []);
    return '<select id="' + id + '"><option value="">Все</option>' + ms.filter(function (m, i) { return ms.indexOf(m) === i; }).sort().reverse().map(function (m) {
      return '<option value="' + m + '"' + (m === sel ? " selected" : "") + ">" + m.slice(5) + "." + m.slice(0, 4) + "</option>";
    }).join("") + "</select>";
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(n) { return Math.round(n || 0).toLocaleString("ru-RU") + " ₸"; }
  function today() { var d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); } // по местным часам: по UTC ночью был бы вчерашний день
  function sum(a, f) { return a.reduce(function (s, x) { return s + f(x); }, 0); }
  function total(o) { return sum(o.lines, function (l) { return l.qty * l.price; }); }
  function paid(o) { return sum(o.payments, function (p) { return p.amount; }); }
  function client(id) { return db.clients.filter(function (c) { return c.id === id; })[0]; }
  function cname(id) { var c = client(id); return c ? c.name : "—"; }
  function masterName(o) { var m = db.masters.filter(function (x) { return x.id === o.masterId; })[0]; return m ? m.name : ""; }
  function works(o) { return sum(o.lines.filter(function (l) { return l.type === "Работа"; }), function (l) { return l.qty * l.price; }); }
  function carOf(o) {
    var c = client(o.clientId), car = c && c.cars.filter(function (x) { return x.id === o.carId; })[0];
    return car ? car.plate + (car.model ? " " + car.model : "") : o.car || "";
  }
  function $(id) { return document.getElementById(id); }
  function on(sel, fn) { $("view").querySelectorAll(sel).forEach(function (b) { b.onclick = function () { fn(b.dataset.id, b); return false; }; }); } // false: ссылка «#» не меняет адрес
  function table(head, rows, empty) {
    return '<table class="cab-table"><tr>' + head.map(function (h) { return "<th" + (h[0] === ">" ? ' class="n">' + h.slice(1) : ">" + h) + "</th>"; }).join("") + "</tr>" +
      (rows || '<tr><td colspan="' + head.length + '">' + empty + "</td></tr>") + "</table>";
  }
  function debtCell(d) { return "<td class='n" + (d > 0 ? " debt" : "") + "'>" + money(d) + "</td>"; }
  function labelCells() { // подписи колонок для мобильных карточек: текст шапки → td.dataset.label
    $("view").querySelectorAll(".cab-table").forEach(function (t) {
      var heads = t.querySelector("tr").children;
      t.querySelectorAll("tr").forEach(function (r) {
        Array.prototype.forEach.call(r.children, function (td, i) {
          if (td.tagName === "TD" && !td.hasAttribute("colspan") && heads[i] && heads[i].textContent) td.dataset.label = heads[i].textContent;
        });
      });
    });
  }

  function render() {
    var tabs = ["home", "orders", "clients", "masters", "expenses", "reports", "data"]; // подписи и группы — в menu.js
    if (me) {
      tabs = { owner: tabs.concat("chat", "log"), master: ["orders"], viewer: [], admin: ["shops"] }[me.role];
      if (me.market) tabs = tabs.concat("market");
      if (!tabs.length) return viewerCard();
    }
    if (tabs.indexOf(tab) < 0) tab = tabs[0]; // вкладку могли закрыть, пока кабинет открыт
    menu(tabs);
    history.replaceState(null, "", "#" + tab); // обновление страницы оставит на той же вкладке
    var cur = $("cab-tabs").querySelector(".active"); // на телефоне вкладки в одну строку: открытая не должна уезжать за край
    cur.parentNode.scrollLeft = cur.offsetLeft - cur.parentNode.offsetLeft - 60;
    app.innerHTML = '<div id="view"></div>';
    $("cab-tabs").querySelectorAll("[data-tab]").forEach(function (b) { b.onclick = function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return; // открыть в новой вкладке браузера
      e.preventDefault(); if (busy) return;
      tab = b.dataset.tab; openClient = editOrder = filt.log = chatWith = null; refresh();
    }; });
    badge();
    ({ home: viewHome, orders: viewOrders, clients: viewClients, masters: viewMasters, expenses: viewExpenses, reports: viewReports, data: viewData, log: viewLog, market: viewMarket, chat: viewChat, shops: viewAdmin })[tab]();
    labelCells();
  }
  function goOrder(id) { tab = "orders"; editOrder = id; render(); window.scrollTo(0, 0); }

  /* ---------- Администратор сервера: автосервисы ---------- */
  function viewAdmin() {
    var pass = '<label>Пароль, от 10 символов<input name="pass" type="password" autocomplete="new-password" minlength="10" required></label>';
    var levels = [["none", "Никому"], ["owner", "Руководителю"], ["master", "Руководителю и мастерам"], ["all", "Всем сотрудникам"]];
    $("view").innerHTML =
      '<div class="cab-card"><h2>Автосервисы</h2>' + table(["Название", "Руководитель", ">Сотрудников", "Кому видна барахолка", "Доступ", ""], shops.map(function (s) {
        return "<tr><td>" + esc(s.name || "Без названия") + "</td><td>" + esc(s.owner) + "</td><td class='n'>" + s.staff + "</td><td><select class='cab-sel' data-id='" + s.id + "' aria-label='Кому видна барахолка'>" +
          levels.map(function (l) { return "<option value='" + l[0] + "'" + (s.market === l[0] ? " selected" : "") + ">" + l[1] + "</option>"; }).join("") + "</select></td><td>" + (s.closed ? "Закрыт" : "Открыт") +
          "</td><td><button class='cab-btn ghost sm' data-id='" + s.id + "'>" + (s.closed ? "Открыть доступ" : "Закрыть доступ") + "</button></td></tr>";
      }).join(""), "Пока нет ни одного") + "</div>" +
      '<div class="cab-card"><h2>Новый автосервис</h2><form id="f" class="cab-form"><label>Название<input name="name" required></label><label>Логин руководителя<input name="login" autocomplete="off" autocapitalize="none" required></label>' + pass +
      '</form><button class="cab-btn" form="f">Создать</button></div>' +
      (shops.length ? '<div class="cab-card"><h2>Новый пароль руководителю</h2><p>Если руководитель забыл пароль. Его открытые входы закроются.</p><form id="pf" class="cab-form"><label>Автосервис<select name="shop">' + shops.map(function (s) {
        return '<option value="' + s.id + '">' + esc((s.name || "Без названия") + " (" + s.owner + ")") + "</option>";
      }).join("") + "</select></label>" + pass + '</form><button class="cab-btn" form="pf">Сменить пароль</button></div>' : "");
    $("view").querySelectorAll("select[data-id]").forEach(function (s) { s.onchange = function () { send("POST", "market", { id: +s.dataset.id, level: s.value }, render); }; });
    on("button[data-id]", function (id) {
      var s = shops.filter(function (x) { return x.id === +id; })[0];
      if (s.closed || confirm("Закрыть доступ всем сотрудникам «" + s.name + "»? Данные останутся.")) send("POST", "access", { id: s.id, closed: !s.closed }, render);
    });
    $("f").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target.elements;
      send("POST", "newshop", { name: f.name.value, login: f.login.value, pass: f.pass.value }, function () { render(); alert("Автосервис создан. Передайте руководителю логин и пароль: пароль он сможет сменить сам."); });
    };
    if ($("pf")) $("pf").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target.elements;
      send("POST", "ownerpass", { id: +f.shop.value, pass: f.pass.value }, function () { render(); alert("Пароль сменён."); });
    };
  }

  /* ---------- Сообщения: чат между автосервисами, только на своём сервере ---------- */
  var TITLE = document.title;
  function badge() { // непрочитанные видны с любой вкладки кабинета, в заголовке вкладки браузера и на телефоне в нижнем меню
    var b = $("cab-tabs").querySelector("[data-tab=chat]"), n = b && me && me.unread || 0;
    [b, document.querySelector(".side-cab")].forEach(function (a) {
      if (!a) return;
      var old = a.querySelector(".unread"); if (old) old.remove();
      if (n) a.insertAdjacentHTML("beforeend", '<span class="unread" aria-label="Непрочитанных: ' + n + '">' + n + "</span>");
    });
    document.title = (n ? "(" + n + ") " : "") + TITLE;
  }
  function ticks(m) {
    var t = m.read ? "Прочитано" : "Отправлено, не прочитано";
    return m.mine ? '<span class="ticks" role="img" aria-label="' + t + '" title="' + t + '">' + (m.read ? "✓✓" : "✓") + "</span>" : "";
  }
  var tickNo = 0, chatTick = null; // chatTick — обновление открытой вкладки «Сообщения»
  // shortcut: опрос раз в 5 с, в фоновой вкладке раз в 20 с; станет много сервисов — перейти на SSE
  function poll() {
    if (!me || me.role !== "owner" || !$("cab-tabs").querySelector("[data-tab=chat]")) return;
    if (document.hidden && ++tickNo % 4) return;
    if (tab === "chat" && chatTick) chatTick(); else loadChats(function () {});
  }
  setInterval(poll, 5000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(); });
  function loadChats(done, failed) {
    api("GET", "chat").then(function (r) {
      if (r.status !== 200) return failed && failed(r);
      me.unread = sum(r.body.chats, function (c) { return c.unread; });
      badge(); done(r.body);
    }, failed || function () {});
  }
  function chatKey(c) { return c.id + "/" + c.item; }
  function chatUrl(c, before) { return "chat/" + c.id + "?item=" + encodeURIComponent(c.item) + (before ? "&before=" + before : ""); }
  function say(to, d, done, failed) { // d — черновик { id, text, photos }: id прежний, пока не дошло, поэтому повтор не даёт дубля
    if (!(d.text.trim() || (d.photos || []).length) || d.sending) return false;
    d.sending = true;
    api("POST", "chat/" + to.id, { id: d.id, text: d.text, item: to.item, photos: d.photos || [] }).then(function (r) {
      d.sending = false;
      if (r.status === 200) done(r.body);
      else failed(r.status === 401 ? "Вход закончился, сообщение не отправлено. Войдите в новой вкладке и отправьте ещё раз." : r.body.error || "Сервер не отвечает, сообщение не отправлено.");
    }, function () { d.sending = false; failed("Нет связи, сообщение не отправлено. Попробуйте ещё раз."); });
    return true;
  }
  function shopName(p) { return p.name || "Автосервис № " + p.id; }
  function viewChat() {
    var list = null, msgs = [], more = false;
    $("view").innerHTML = '<div class="cab-card chat"><div class="chat-list"><h2>Сообщения</h2><div class="chat-tabs"><button type="button" data-kind="shops"></button><button type="button" data-kind="market"></button></div><div class="cab-form" id="cpick"><label>Написать автосервису<select id="cto" disabled><option>Загружаю…</option></select></label></div><div id="chats">Загружаю…</div></div><div class="chat-room" id="room"></div></div><dialog id="shot" class="item shot" tabindex="-1" aria-label="Фото"></dialog>';
    var view = $("view").firstChild, box = $("chats"), room = $("room");
    var pick = $("cto"), options = "", shown = "";
    pick.onchange = function () { chatWith = pick.value ? { id: +pick.value, item: "", title: "" } : null; draw(); open(); };
    view.querySelectorAll("[data-kind]").forEach(function (b) { b.onclick = function () { if (chatTab !== b.dataset.kind) { chatTab = b.dataset.kind; chatWith = null; draw(); open(); } }; });
    chatTick = function () { // открытый чат отмечается прочитанным, только когда страница на экране
      function all() { if (view.isConnected) loadChats(got); }
      if (!view.isConnected) return;
      if (chatWith && !document.hidden) pull(false, all); else all();
    };
    draw(); load(); open();
    function load() { loadChats(got, function (r) {
      if (!view.isConnected || list) return;
      if (r.status === 401) return loginForm("Вход закончился. Войдите ещё раз.");
      box.innerHTML = '<p>Список не загрузился.</p><button class="cab-btn ghost" id="again">Попробовать ещё раз</button>'; $("again").onclick = load;
    }); }
    function got(l) { if (!view.isConnected) return; var first = !list; list = l; draw(); if (first && chatWith) title(); }
    function partner(id) { return (list ? list.partners : []).filter(function (p) { return p.id === id; })[0] || { id: id, name: "", city: "" }; }
    function current() { return (list ? list.chats : []).filter(function (c) { return chatWith && chatKey(c) === chatKey(chatWith); })[0]; }
    function place(p) { return shopName(p) + (p.city ? ", " + p.city : ""); }
    function when(at) { var d = new Date(at), t = new Date(); return d.toDateString() === t.toDateString() ? d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }); }
    function draw() {
      var market = chatTab === "market", chats = list ? list.chats : [];
      view.querySelectorAll("[data-kind]").forEach(function (b) {
        var n = sum(chats, function (c) { return !c.item === (b.dataset.kind === "shops") ? c.unread : 0; });
        b.setAttribute("aria-pressed", b.dataset.kind === chatTab);
        b.innerHTML = (b.dataset.kind === "shops" ? "Автосервисы" : "Барахолка") + (n ? ' <i class="unread">' + n + "</i>" : "");
      });
      $("cpick").hidden = market;
      if (!list) return;
      var free = list.partners.filter(function (p) { return !p.closed; });
      var html = '<option value="">' + (free.length ? "Выберите автосервис" : "Других автосервисов пока нет") + "</option>" + free.map(function (p) { return '<option value="' + p.id + '">' + esc(place(p)) + "</option>"; }).join("");
      if (html !== options) pick.innerHTML = options = html; // не трогаем раскрытый список без причины
      pick.disabled = !free.length;
      pick.value = !market && chatWith && free.some(function (p) { return p.id === chatWith.id; }) ? chatWith.id : "";
      html = chats.filter(function (c) { return !c.item !== market; }).map(function (c) {
        var p = partner(c.id), on = chatWith && chatKey(c) === chatKey(chatWith);
        return '<button type="button" data-key="' + esc(chatKey(c)) + '"' + (on ? ' class="on" aria-current="true"' : "") + "><b>" + esc(market ? c.title : shopName(p)) + "</b><time>" + ticks(c) + when(c.at) + "</time>" +
          (market ? "<span>" + esc(role(c) + shopName(p)) + "</span>" : "") + "<span>" + esc((c.mine ? "Вы: " : "") + (c.photos ? "Фото" + (c.text ? ". " : "") : "") + c.text) + "</span>" + (c.unread ? '<i class="unread">' + c.unread + "</i>" : "") + "</button>";
      }).join("") || "<p>" + (market ? "Переписки о товарах пока нет. Напишите продавцу из карточки товара в барахолке." : "Переписки пока нет. Выберите автосервис выше.") + "</p>";
      if (html === shown) return; // иначе каждые 5 с терялся бы фокус
      box.innerHTML = shown = html;
      box.querySelectorAll("[data-key]").forEach(function (b) { b.onclick = function () { chatWith = list.chats.filter(function (c) { return chatKey(c) === b.dataset.key; })[0]; draw(); open(); }; });
    }
    function role(c) { return parseInt(c.item, 10) === c.id ? "Продавец: " : "Покупатель: "; } // номер товара начинается с номера продавца
    function open() {
      view.classList.toggle("open", !!chatWith);
      msgs = []; more = false;
      if (!chatWith) { room.innerHTML = '<p class="chat-empty">' + (chatTab === "market" ? "Выберите чат о товаре" : "Выберите автосервис, чтобы написать ему") + "</p>"; return; }
      var to = chatWith, key = chatKey(to), d = drafts[key] = drafts[key] || { id: uid(), text: "" };
      room.innerHTML = '<div class="chat-head"><button type="button" class="cab-btn ghost sm" id="back">← Все</button><img id="cphoto" alt="" hidden><div><h3 id="ctitle"></h3><p id="csub"></p></div></div><div class="chat-log" id="clog" role="log" aria-label="Переписка" tabindex="0"><p class="chat-empty">Загружаю…</p></div>' +
        '<p id="cerr" class="debt" role="alert"></p><form id="cf">' + CAM + '<textarea name="text" rows="1" maxlength="2000" placeholder="Сообщение" aria-label="Сообщение"></textarea><button class="cab-btn">Отправить</button></form>';
      title();
      var area = $("cf").elements.text;
      area.value = d.text; fit();
      area.oninput = function () { if (area.value !== d.text) { d.text = area.value; d.id = uid(); } fit(); };
      area.onkeydown = function (e) { // на телефоне Enter — новая строка
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); $("cf").requestSubmit(); }
      };
      var form = $("cf");
      function note(bad) { $("cerr").textContent = bad; $("clog").scrollTop = $("clog").scrollHeight; } // с миниатюрами лента ниже
      wireShots(form, d, key, note);
      draftDone = function (k, bad) { if (k === key && form.isConnected) { open(); if (bad) oops(to, bad); } };
      $("back").onclick = function () { chatWith = null; draw(); open(); };
      $("cf").onsubmit = function (e) {
        e.preventDefault();
        if (form.classList.contains("busy")) return;
        $("cerr").textContent = "";
        if (say(to, d, function (fresh) {
          drafts[key] = null;
          if (!form.isConnected) return draftDone(key);
          d = drafts[key] = { id: uid(), text: "" }; area.value = ""; fit(); wireShots(form, d, key, note);
          merge(fresh, true); loadChats(got);
        }, function (text) {
          if (!form.isConnected) return draftDone(key, text);
          lockForm(form, false); oops(to, text);
        })) lockForm(form, true);
      };
      function fit() { area.style.height = "auto"; area.style.height = Math.min(area.scrollHeight + 2, 160) + "px"; }
      if (!matchMedia("(pointer: coarse)").matches) area.focus();
      pull(true);
    }
    function here(to) { return view.isConnected && !!chatWith && chatKey(chatWith) === chatKey(to); }
    function oops(to, text) { if (here(to)) $("cerr").textContent = text; }
    function title() {
      var p = partner(chatWith.id);
      $("ctitle").textContent = chatWith.item ? chatWith.title : list ? place(p) : "";
      $("csub").textContent = chatWith.item && list ? role(chatWith) + place(p) : "";
      if (chatWith.photo) { // нет, если товар без фото или уже снят
        $("cphoto").onload = function () { this.hidden = false; };
        $("cphoto").src = photoSrc(chatWith.photo);
      }
      if (p.closed) { $("cf").hidden = true; $("cerr").textContent = "Этот автосервис сейчас отключён, написать ему нельзя."; }
    }
    function pull(first, after) {
      var to = chatWith;
      api("GET", chatUrl(to)).then(function (r) {
        if (!here(to)) return;
        if (r.status !== 200) { if (first) $("clog").innerHTML = '<p class="chat-empty">' + esc(r.body.error || "Переписка не загрузилась.") + "</p>"; return; }
        if (first) more = r.body.length === 50;
        merge(r.body, first);
        var c = current(); if (c && c.unread) { me.unread = Math.max(0, me.unread - c.unread); c.unread = 0; badge(); draw(); }
      }, function () { if (first && here(to)) $("clog").innerHTML = '<p class="chat-empty">Переписка не загрузилась. Повторяю…</p>'; }).then(after);
    }
    function merge(fresh, down) { // дописываем только новое; вниз — если человек и так внизу или сам отправил
      var last = msgs.length ? msgs[msgs.length - 1].pos : 0, add = fresh.filter(function (m) { return m.pos > last; });
      var seen = Math.max.apply(null, [0].concat(fresh.map(function (m) { return m.mine && m.read ? m.pos : 0; })));
      var news = msgs.filter(function (m) { return m.mine && !m.read && m.pos <= seen; }); // чат отмечают прочитанным целиком
      if (msgs.length && !add.length && !news.length) return;
      news.forEach(function (m) { m.read = true; });
      msgs = msgs.concat(add);
      var log = $("clog"), low = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
      paint(log); if (down || low) log.scrollTop = log.scrollHeight;
    }
    function shotUrls(m) { var u = []; for (var k = 1; k <= m.photos; k++) u.push("api/shot/" + m.pos + "-" + k); return u; }
    function paint(log) {
      var day = "", top = log.scrollTop;
      log.innerHTML = (more ? '<button type="button" class="cab-btn ghost sm" id="older">Показать раньше</button>' : "") + (msgs.map(function (m) {
        var d = new Date(m.at), s = d.toLocaleDateString("ru-RU"), head = s === day ? "" : '<p class="chat-day">' + s + "</p>";
        day = s;
        return head + '<div class="chat-msg' + (m.mine ? " mine" : "") + '">' + (m.photos ? '<div class="chat-pics">' + shotUrls(m).map(function (u, k) { return '<button type="button" data-shot="' + m.pos + "-" + k + '" aria-label="Открыть фото ' + (k + 1) + " из " + m.photos + '"><img src="' + u + '" alt=""></button>'; }).join("") + "</div>" : "") + esc(m.text) + "<time>" + d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) + ticks(m) + "</time></div>";
      }).join("") || '<p class="chat-empty">Сообщений пока нет. Напишите первым.</p>');
      log.scrollTop = top;
      log.querySelectorAll("[data-shot]").forEach(function (b) { b.onclick = function () {
        var k = b.dataset.shot.split("-"), m = msgs.filter(function (x) { return x.pos === +k[0]; })[0], box = $("shot");
        box.innerHTML = '<button type="button" class="cab-btn ghost sm close" aria-label="Закрыть">✕</button>' + gallery(shotUrls(m), "Сообщение");
        wireGallery(box, m.photos); box.showModal(); box.focus();
        var pics = box.querySelector(".pics"); pics.style.scrollBehavior = "auto"; pics.scrollLeft = k[1] * pics.clientWidth; pics.style.scrollBehavior = "";
      }; });
      if (more) $("older").onclick = function () {
        var to = chatWith; $("older").disabled = true;
        api("GET", chatUrl(to, msgs[0].pos)).then(function (r) {
          if (!here(to)) return;
          if (r.status !== 200) { $("older").disabled = false; return; }
          var h = log.scrollHeight;
          more = r.body.length === 50; msgs = r.body.concat(msgs);
          paint(log); log.scrollTop += log.scrollHeight - h;
        }, function () { if (here(to)) $("older").disabled = false; });
      };
    }
  }

  /* ---------- Барахолка: общая для всех автосервисов, только на своём сервере ---------- */
  function shrink(file) { // уменьшаем до отправки; заодно из фото пропадают место съёмки и прочие метки
    return new Promise(function (ok, no) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
        var x = c.getContext("2d");
        x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        ok(c.toDataURL("image/jpeg", .8).split(",")[1]);
      };
      img.onerror = function () { URL.revokeObjectURL(url); no(); };
      img.src = url;
    });
  }
  var CAM = '<div class="shots strip"></div><input type="file" accept="image/*" multiple hidden><button type="button" class="cab-btn ghost cam" aria-label="Добавить фото" title="Добавить фото"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/></svg></button>';
  var draftDone = null; // (key, ошибка) → обновить открытую форму черновика, если отправляла его уже закрытая
  function lockForm(form, on, text) { // во время отправки черновик не меняется: иначе правка пропала бы вместе с ним
    form.classList.toggle("busy", on); form.querySelector("textarea").readOnly = on;
    form.querySelectorAll("button").forEach(function (b) { b.disabled = on; });
    form.querySelector("button:not([type])").textContent = on ? text || "Отправляю…" : "Отправить";
  }
  function wireShots(form, d, key, note) { // фото в черновике: и в чате, и в карточке товара
    var strip = form.querySelector(".strip"), input = form.querySelector("[type=file]");
    d.photos = d.photos || [];
    shotStrip(strip, d.photos, function () { d.id = uid(); });
    form.querySelector(".cam").onclick = function () { input.click(); };
    input.onchange = function () {
      d.busy = true; lockForm(form, true, "Готовлю фото…");
      addShots(input, d.photos).then(function (bad) {
        d.busy = false; d.id = uid();
        if (!form.isConnected) { if (draftDone) draftDone(key, bad); return; } // пока готовили, форму открыли заново
        lockForm(form, false); wireShots(form, d, key, note); note(bad);
      });
    };
    lockForm(form, !!(d.sending || d.busy));
  }
  function shotStrip(box, photos, changed) { // миниатюры до отправки, у каждой «убрать»
    box.innerHTML = photos.map(function (p, i) { return '<div><img src="' + photoSrc(p) + '" alt="Фото ' + (i + 1) + '"><button type="button" class="cab-btn ghost sm" data-i="' + i + '" aria-label="Убрать фото ' + (i + 1) + '">✕</button></div>'; }).join("");
    box.querySelectorAll("button").forEach(function (b) { b.onclick = function () { photos.splice(+b.dataset.i, 1); shotStrip(box, photos, changed); if (changed) changed(); }; });
  }
  function addShots(input, photos) { // → текст замечания, пусто — всё добавлено
    var files = Array.prototype.slice.call(input.files), room = 8 - photos.length, bad = files.length > room ? "Можно не больше 8 фото, лишние не добавлены." : "";
    input.value = "";
    return files.slice(0, Math.max(0, room)).reduce(function (p, file) {
      return p.then(function () { return shrink(file); }).then(function (b) { photos.push(b); }, function () { bad = "Файл «" + file.name + "» не открылся. Подойдёт JPEG или PNG."; });
    }, Promise.resolve()).then(function () { return bad; });
  }
  function gallery(srcs, title) {
    var n = srcs.length;
    return n ? '<div class="photos"><div class="pics">' + srcs.map(function (p, k) { return '<div><img class="fill" src="' + p + '" alt=""><img src="' + p + '" alt="' + esc(title) + ", фото " + (k + 1) + " из " + n + '"></div>'; }).join("") + "</div>" +
      (n > 1 ? '<button type="button" class="prev" aria-label="Предыдущее фото">‹</button><button type="button" class="next" aria-label="Следующее фото">›</button><span class="count" aria-live="polite">1 из ' + n + "</span>" : "") + "</div>" : "";
  }
  function wireGallery(d, n) { // закрытие окна и листание
    d.querySelector(".close").onclick = function () { d.close(); };
    d.onclick = function (e) { if (e.target === d) d.close(); }; // щелчок мимо карточки
    d.onkeydown = null;
    if (n < 2) return;
    var pics = d.querySelector(".pics"), at = function () { return Math.round(pics.scrollLeft / pics.clientWidth); };
    var go = function (step) { pics.scrollLeft = (at() + step + n) % n * pics.clientWidth; };
    d.querySelector(".prev").onclick = function () { go(-1); };
    d.querySelector(".next").onclick = function () { go(1); };
    pics.onscroll = function () { var t = at() + 1 + " из " + n, c = d.querySelector(".count"); if (c.textContent !== t) c.textContent = t; };
    d.onkeydown = function (e) { if (e.target.tagName !== "TEXTAREA" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); go(e.key === "ArrowLeft" ? -1 : 1); } };
  }
  function photoSrc(p) { return p.length === 36 ? "api/photo/" + p : "data:image/jpeg;base64," + p; }
  function viewMarket() {
    var goods = [], owner = me.role === "owner";
    $("view").innerHTML = (owner ? '<div id="iform"><p><button class="cab-btn" id="newi">+ Выставить товар</button></p></div><div class="cab-card"><h2>Мои товары</h2><div id="mine">Загружаю…</div></div>' : "") +
      '<div class="cab-card"><h2>' + (owner ? "Товары других автосервисов" : "Барахолка") + '</h2><p>О покупке договаривайтесь с продавцом' + (me.role === "owner" ? ": позвоните или напишите из карточки товара" : " по телефону") + '.</p><div class="cab-form"><label>Поиск<input id="gq" type="search"></label></div><div id="goods">Загружаю…</div></div><dialog id="item" class="item" tabindex="-1" aria-labelledby="item-title"></dialog>';
    if (owner) $("newi").onclick = function () { itemForm(null); };
    $("gq").oninput = draw;
    var box = $("goods");
    api("GET", "market").then(function (r) {
      if (!box.isConnected) return; // уже ушли на другую вкладку
      if (r.status === 401) return loginForm("Вход закончился. Войдите ещё раз.");
      if (r.status !== 200) return fail(r.body.error);
      goods = r.body; draw();
    }, function () { fail(); });
    function fail(text) {
      if (!box.isConnected) return;
      if (owner) $("mine").textContent = "";
      box.innerHTML = "<p>" + esc(text || "Товары не загрузились.") + '</p><button class="cab-btn ghost" id="again">Попробовать ещё раз</button>'; $("again").onclick = viewMarket;
    }
    function draw() {
      var q = $("gq").value.toLowerCase();
      var others = goods.filter(function (g) { return !owner || !g.mine; }), list = others.filter(function (g) { return (g.title + " " + g.descr + " " + g.shop + " " + g.info.city).toLowerCase().indexOf(q) >= 0; });
      if (owner) tiles($("mine"), goods.filter(function (g) { return g.mine; }), "Вы пока ничего не выставили");
      tiles(box, list, others.length ? "Ничего не найдено" : owner ? "Другие автосервисы пока ничего не продают" : "Пока никто ничего не продаёт");
    }
    function tiles(el, list, empty) {
      el.innerHTML = list.length ? '<div class="goods">' + list.map(function (g) {
        var i = goods.indexOf(g);
        return '<article class="good">' + (g.photos.length ? '<div class="pics"><img loading="lazy" src="' + photoSrc(g.photos[0]) + '" alt="">' + (g.photos.length > 1 ? "<span>" + g.photos.length + " фото</span>" : "") + "</div>" : '<div class="pics none">Без фото</div>') +
          '<h3><button type="button" data-open="' + i + '">' + esc(g.title) + '</button></h3><div class="price">' + cost(g) + "</div><small>" + esc(from(g)) + "</small></article>";
      }).join("") + "</div>" : "<p>" + empty + "</p>";
      el.querySelectorAll("[data-open]").forEach(function (b) { b.onclick = function () { itemCard(goods[b.dataset.open]); }; });
    }
    function itemCard(g) {
      var d = $("item"), n = g.photos.length, edit = g.mine && owner;
      d.innerHTML = '<button type="button" class="cab-btn ghost sm close" aria-label="Закрыть">✕</button>' +
        gallery(g.photos.map(photoSrc), g.title) +
        '<div class="about"><h2 id="item-title">' + esc(g.title) + '</h2><div class="price">' + cost(g) + "</div>" + (g.descr ? '<p class="descr">' + esc(g.descr) + "</p>" : "") +
        '<p class="call">' + tel(g.phone) + "</p>" +
        (owner && !g.mine ? '<form class="write"><label>Сообщение продавцу<textarea rows="2" maxlength="2000"></textarea></label><div class="row">' + CAM + '<button class="cab-btn">Отправить</button><button type="button" class="cab-btn ghost" data-chat>Открыть чат</button></div><p role="status"></p></form>' : "") + seller(g) + "<p><small>Выставлен " + new Date(g.created).toLocaleDateString("ru-RU") + "</small></p>" +
        (edit ? '<button type="button" class="cab-btn ghost sm" data-edit>Изменить</button> ' : "") + (edit || me.role === "admin" ? '<button type="button" class="cab-btn ghost sm" data-rm>Снять с продажи</button>' : "") + "</div>";
      wireGallery(d, n);
      if (owner && !g.mine) writeForm(d, g);
      if (edit) d.querySelector("[data-edit]").onclick = function () { d.close(); itemForm(g); };
      if (edit || me.role === "admin") d.querySelector("[data-rm]").onclick = function () {
        if (!confirm("Снять с продажи «" + g.title + "»? Товар и фото удалятся.")) return;
        d.close();
        if (me.role === "admin") send("POST", "unlist", { shopId: g.shop_id, id: g.id, version: g.version }, render); else drop("item", g, render);
      };
      d.showModal(); d.focus(); // иначе Safari сразу обводит крестик
    }
    function writeForm(d, g) {
      var to = { id: g.shop_id, item: g.shop_id + "-" + g.id, title: g.title, photo: g.photos[0] }, key = chatKey(to), x = drafts[key] = drafts[key] || { id: uid(), text: "Здравствуйте! Ещё продаёте «" + g.title + "»?" };
      var form = d.querySelector(".write"), area = form.querySelector("textarea"), note = form.querySelector("[role=status]");
      function tell(text, bad) { if (form.isConnected) { note.textContent = text; note.className = bad ? "debt" : ""; } }
      area.value = x.text;
      area.oninput = function () { if (area.value !== x.text) { x.text = area.value; x.id = uid(); } tell(""); };
      form.onsubmit = function (e) {
        e.preventDefault(); tell("");
        if (form.classList.contains("busy")) return;
        if (say(to, x, function () {
          x = drafts[key] = { id: uid(), text: "" };
          if (!form.isConnected) return draftDone(key);
          area.value = ""; wireShots(form, x, key, bad); tell("Отправлено. Ответ придёт в «Сообщения», раздел «Барахолка».");
        }, function (text) {
          if (!form.isConnected) return draftDone(key, text);
          lockForm(form, false); tell(text, true);
        })) lockForm(form, true);
      };
      function bad(text) { tell(text, true); }
      wireShots(form, x, key, bad);
      draftDone = function (k, text) { if (k === key && form.isConnected) { writeForm(d, g); if (text) bad(text); } };
      form.querySelector("[data-chat]").onclick = function () { d.close(); tab = "chat"; chatTab = "market"; chatWith = to; render(); window.scrollTo(0, 0); };
    }
    function cost(g) { return g.price ? money(g.price) : "Договорная"; }
    function from(g) { return (g.shop || "Автосервис") + (g.info.city ? ", " + g.info.city : ""); }
    function tel(p) { return '<a href="tel:' + p.replace(/[^\d+]/g, "") + '">' + esc(p) + "</a>"; }
    function seller(g) {
      var i = g.info;
      var more = [i.address && "Адрес: " + esc(i.address), i.hours && "Часы работы: " + esc(i.hours), i.phone && i.phone !== g.phone && "Телефон сервиса: " + tel(i.phone), i.about && esc(i.about)].filter(Boolean);
      return '<p class="descr seller"><b>' + esc(from(g)) + "</b>" + more.map(function (x) { return "\n" + x; }).join("") + "</p>";
    }
    function itemForm(g) {
      var newId = uid(), photos = g ? g.photos.slice() : [], last = goods.filter(function (x) { return x.mine; })[0];
      $("iform").innerHTML = '<div class="cab-card"><h2>' + (g ? "Изменить товар" : "Новый товар") + '</h2><form id="f"><div class="cab-form"><label>Название<input name="title" maxlength="200" required value="' + esc(g ? g.title : "") + '"></label>' +
        '<label>Цена, ₸ (0 — договорная)<input name="price" type="number" min="0" step="any" required value="' + (g ? g.price : "") + '"></label><label>Телефон для связи<input name="phone" type="tel" maxlength="60" required value="' + esc(g ? g.phone : last ? last.phone : db.info.phone) + '"></label></div>' +
        '<div class="cab-form"><label>Описание<textarea name="descr" rows="4" maxlength="3000">' + esc(g ? g.descr : "") + '</textarea></label></div><p>Название, город, адрес и часы работы подставятся сами с вкладки «Настройки».</p><div id="shots" class="shots"></div><p id="perr" class="debt" role="alert"></p>' +
        '<label class="cab-btn ghost">+ Фото<input id="pick" type="file" accept="image/*" multiple hidden></label> <button class="cab-btn">' + (g ? "Сохранить" : "Выставить") + '</button> <button type="button" class="cab-btn ghost" id="cancel">Отмена</button></form></div>';
      window.scrollTo(0, 0);
      shotStrip($("shots"), photos);
      $("pick").onchange = function (e) {
        var form = $("f");
        form.classList.add("busy"); // пока фото готовятся, форму не отправить без них
        addShots(e.target, photos).then(function (bad) { form.classList.remove("busy"); if (form.isConnected) { $("perr").textContent = bad; shotStrip($("shots"), photos); } });
      };
      $("cancel").onclick = viewMarket;
      $("f").onsubmit = function (e) {
        e.preventDefault();
        var f = e.target.elements;
        if (e.target.classList.contains("busy")) return;
        send("POST", "item", { id: g ? g.id : newId, version: g ? g.version : undefined, title: f.title.value, price: +f.price.value, phone: f.phone.value, descr: f.descr.value, photos: photos }, render);
      };
    }
  }

  /* ---------- Обзор ---------- */
  function viewHome() {
    var ym = today().slice(0, 7);
    var active = db.orders.filter(function (o) { return o.status === "Новый" || o.status === "В работе"; });
    var debtors = db.orders.filter(function (o) { return total(o) - paid(o) > 0; });
    var inc = sum(db.orders, function (o) { return sum(o.payments.filter(function (p) { return p.date.slice(0, 7) === ym; }), function (p) { return p.amount; }); });
    var exp = sum(db.expenses.filter(function (x) { return x.date.slice(0, 7) === ym; }), function (x) { return x.amount; });
    function rows(list) {
      return list.map(function (o) {
        return "<tr class='go'><td><a href='#' data-id='" + o.id + "'>№" + o.num + "</a></td><td>" + esc(cname(o.clientId)) + "</td><td>" + esc(carOf(o)) + "</td><td>" + esc(o.status) + "</td>" +
          "<td class='n'>" + money(total(o)) + "</td>" + debtCell(total(o) - paid(o)) + "</tr>";
      }).join("");
    }
    var head = ["№", "Клиент", "Авто", "Статус", ">Сумма", ">Долг"];
    $("view").innerHTML = '<div class="stat"><div>В работе<b>' + active.length + "</b></div><div>Не оплачено<b class='debt'>" + money(sum(debtors, function (o) { return total(o) - paid(o); })) +
      "</b></div><div>Получено за месяц<b>" + money(inc) + "</b></div><div>Расходы за месяц<b>" + money(exp) + "</b></div><div>Прибыль за месяц<b>" + money(inc - exp) + "</b></div></div>" +
      '<div class="cab-card"><h2>Сейчас в работе</h2>' + table(head, rows(active), "Нет активных заказов") + "</div>" +
      '<div class="cab-card"><h2>Должники</h2>' + table(head, rows(debtors), "Долгов нет") + "</div>";
    on("a[data-id]", function (id) { goOrder(id); });
  }

  /* ---------- Клиенты и авто ---------- */
  function viewClients() {
    if (openClient && client(openClient)) return viewClientCard(client(openClient));
    var newId = uid();
    var rows = db.clients.map(function (c) {
      var os = db.orders.filter(function (o) { return o.clientId === c.id; });
      return "<tr class='go'><td><a href='#' data-id='" + c.id + "'>" + esc(c.name) + "</a></td><td>" + esc(c.phone) + "</td><td class='n'>" + c.cars.length + "</td><td class='n'>" + os.length +
        "</td><td class='n'>" + money(sum(os, total)) + "</td>" + debtCell(sum(os, function (o) { return total(o) - paid(o); })) + "</tr>";
    }).join("");
    $("view").innerHTML = '<div class="cab-card"><h2>Новый клиент</h2><form id="f" class="cab-form"><label>Имя<input name="name" required></label><label>Телефон<input name="phone"></label>' +
      '<label>Заметка<input name="note"></label></form><button class="cab-btn" form="f">Добавить</button></div><div class="cab-card"><h2>Клиенты</h2>' +
      table(["Имя", "Телефон", ">Авто", ">Заказов", ">Сумма", ">Долг"], rows, "Пока пусто") + "</div>";
    $("f").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target, c = { id: newId, name: f.name.value.trim(), phone: f.phone.value.trim(), note: f.note.value.trim(), cars: [] };
      put("client", c, function () { openClient = c.id; render(); });
    };
    on("a[data-id]", function (id) { openClient = id; render(); });
  }
  function viewClientCard(c) {
    function edit(part) { put("client", Object.assign({}, c, part), render); }
    var os = db.orders.filter(function (o) { return o.clientId === c.id; }).reverse();
    var cars = c.cars.map(function (x) {
      return "<tr><td>" + esc(x.plate) + "</td><td>" + esc(x.model) + "</td><td>" + esc(x.vin) + "</td><td><button class='cab-btn ghost sm' data-id='" + x.id + "'>✕</button></td></tr>";
    }).join("");
    var rows = os.map(function (o) {
      return "<tr class='go'><td><a href='#' data-oid='" + o.id + "'>№" + o.num + "</a></td><td>" + esc(o.date) + "</td><td>" + esc(carOf(o)) + "</td><td>" + esc(o.status) +
        "</td><td class='n'>" + money(total(o)) + "</td>" + debtCell(total(o) - paid(o)) + "</tr>";
    }).join("");
    $("view").innerHTML = '<p><button class="cab-btn ghost" id="back">← Все клиенты</button></p><div class="cab-card"><h2>' + esc(c.name) + '</h2><form id="f" class="cab-form">' +
      '<label>Имя<input name="name" required value="' + esc(c.name) + '"></label><label>Телефон<input name="phone" value="' + esc(c.phone) + '"></label><label>Заметка<input name="note" value="' + esc(c.note) + '"></label></form>' +
      '<button class="cab-btn" form="f">Сохранить</button> <button class="cab-btn ghost" id="del">Удалить клиента</button></div>' +
      '<div class="cab-card"><h2>Автомобили</h2>' + table(["Госномер", "Марка / модель", "VIN", ""], cars, "Авто не добавлены") +
      '<form id="cf" class="cab-form" style="margin-top:10px"><label>Госномер<input name="plate" required></label><label>Марка / модель<input name="model"></label><label>VIN<input name="vin"></label></form><button class="cab-btn" form="cf">+ Авто</button></div>' +
      '<div class="cab-card"><h2>История обслуживания</h2><button class="cab-btn" id="new">+ Заказ-наряд</button>' + table(["№", "Дата", "Авто", "Статус", ">Сумма", ">Долг"], rows, "Заказов нет") + "</div>";
    $("back").onclick = function () { openClient = null; render(); };
    $("f").onsubmit = function (e) { e.preventDefault(); var f = e.target; edit({ name: f.name.value.trim(), phone: f.phone.value.trim(), note: f.note.value.trim() }); };
    $("cf").onsubmit = function (e) { e.preventDefault(); var f = e.target; edit({ cars: c.cars.concat({ id: uid(), plate: f.plate.value.trim().toUpperCase(), model: f.model.value.trim(), vin: f.vin.value.trim().toUpperCase() }) }); };
    $("del").onclick = function () {
      if (os.length) return alert("Нельзя удалить: у клиента есть заказ-наряды.");
      if (!confirm("Удалить клиента?")) return;
      drop("client", c, function () { openClient = null; render(); });
    };
    $("new").onclick = function () { tab = "orders"; editOrder = "new:" + c.id; render(); };
    on("button[data-id]", function (id) {
      if (os.some(function (o) { return o.carId === id; })) return alert("Нельзя удалить: авто указано в заказ-нарядах.");
      if (confirm("Удалить авто?")) edit({ cars: c.cars.filter(function (x) { return x.id !== id; }) });
    });
    $("view").querySelectorAll("[data-oid]").forEach(function (a) { a.onclick = function () { goOrder(a.dataset.oid); return false; }; });
  }

  /* ---------- Заказ-наряды ---------- */
  function lineHtml(l) {
    l = l || { type: "Работа", name: "", qty: 1, price: 0 };
    return '<div class="line"><select name="type"><option' + (l.type === "Работа" ? " selected" : "") + ">Работа</option><option" + (l.type === "Запчасть" ? " selected" : "") + ">Запчасть</option></select>" +
      '<input name="name" placeholder="Наименование" value="' + esc(l.name) + '" required><input name="qty" type="number" min="0" step="any" value="' + l.qty + '" required>' +
      '<input name="price" type="number" min="0" step="any" value="' + l.price + '" required><button type="button" class="cab-btn ghost sm" data-rm>✕</button></div>';
  }
  function payHtml(p) {
    p = p || { date: today(), amount: 0 };
    return '<div class="pay"><input name="pdate" type="date" value="' + p.date + '" required><input name="pamount" type="number" min="0" step="any" value="' + p.amount + '" required><button type="button" class="cab-btn ghost sm" data-rm>✕</button></div>';
  }
  function readRows(sel, fn) { return Array.prototype.map.call(document.querySelectorAll(sel), fn); }
  function readLines() {
    return readRows(".line", function (r) { return { type: r.querySelector("[name=type]").value, name: r.querySelector("[name=name]").value.trim(), qty: +r.querySelector("[name=qty]").value, price: +r.querySelector("[name=price]").value }; });
  }
  function readPays() {
    return readRows(".pay", function (r) { return { date: r.querySelector("[name=pdate]").value, amount: +r.querySelector("[name=pamount]").value }; }).filter(function (p) { return p.amount > 0; });
  }
  function calc() {
    var t = sum(readLines(), function (l) { return l.qty * l.price; }), p = sum(readPays(), function (x) { return x.amount; });
    $("sum").innerHTML = "Итого: " + money(t) + " · Оплачено: " + money(p) + " · Долг: <span class='" + (t - p > 0 ? "debt" : "") + "'>" + money(t - p) + "</span>";
  }
  function bindRows() {
    $("view").querySelectorAll("[data-rm]").forEach(function (b) { b.onclick = function () { b.parentNode.remove(); calc(); }; });
    $("view").querySelectorAll(".line input,.pay input").forEach(function (i) { i.oninput = calc; });
  }
  function carOptions(clientId, sel, text) {
    var c = client(clientId), lost = sel && c && !c.cars.some(function (x) { return x.id === sel; }); // авто уже удалено: не подменяем первым из списка
    return c && c.cars.length ? (lost ? '<option value="' + esc(sel) + '" selected>' + esc(text || "авто удалено") + "</option>" : "") + c.cars.map(function (x) { return '<option value="' + x.id + '"' + (x.id === sel ? " selected" : "") + ">" + esc(x.plate + " " + x.model) + "</option>"; }).join("") : '<option value="">— добавьте авто в карточке клиента —</option>';
  }

  function orderForm() {
    var isNew = /^new/.test(editOrder), o = isNew ? null : db.orders.filter(function (x) { return x.id === editOrder; })[0];
    var cid = o ? o.clientId : (editOrder && editOrder.slice(4)) || (db.clients[0] && db.clients[0].id);
    var copts = db.clients.map(function (c) { return '<option value="' + c.id + '"' + (c.id === cid ? " selected" : "") + ">" + esc(c.name) + "</option>"; }).join("");
    return '<div class="cab-card"><h2>' + (o ? "Заказ-наряд №" + o.num : "Новый заказ-наряд") + "</h2>" + (db.clients.length ? "" : "<p>Сначала добавьте клиента на вкладке «Клиенты».</p>") +
      '<form id="f"><div class="cab-form"><label>Дата<input name="date" type="date" required value="' + (o ? o.date : today()) + '"></label>' +
      '<label>Клиент<select name="clientId" required>' + copts + '</select></label><label>Авто<select name="carId">' + carOptions(cid, o && o.carId, o && o.car) + "</select></label>" +
      '<label>Мастер<select name="masterId"><option value="">—</option>' + db.masters.map(function (m) { return '<option value="' + m.id + '"' + (o && o.masterId === m.id ? " selected" : "") + ">" + esc(m.name) + "</option>"; }).join("") + "</select></label>" +
      '<label>Статус<select name="status">' + STATUSES.map(function (s) { return "<option" + (o && o.status === s ? " selected" : "") + ">" + s + "</option>"; }).join("") + "</select></label></div>" +
      "<h3>Работы и запчасти</h3><div id='lines'>" + (o ? o.lines : [null]).map(lineHtml).join("") + '</div><button type="button" class="cab-btn ghost" id="add">+ Строка</button>' +
      "<h3>Платежи</h3><div id='pays'>" + (o ? o.payments : []).map(payHtml).join("") + '</div><button type="button" class="cab-btn ghost" id="addp">+ Платёж</button>' +
      '<div class="cab-total" id="sum"></div><button class="cab-btn">' + (o ? "Сохранить" : "Создать") + '</button> <button type="button" class="cab-btn ghost" id="cancel">' + (o ? "Закрыть" : "Отмена") + "</button>" +
      (o ? ' <button type="button" class="cab-btn ghost" id="toprint">Печать</button> ' + (me && me.role === "owner" ? '<button type="button" class="cab-btn ghost" id="hist">История правок</button> ' : "") + '<button type="button" class="cab-btn ghost" id="del">Удалить</button>' : "") + "</form></div>";
  }

  function viewOrders() {
    if (editOrder && !/^new/.test(editOrder) && !db.orders.some(function (o) { return o.id === editOrder; })) editOrder = null; // наряд удалил другой сотрудник
    var q = filt.q.toLowerCase(), newId = uid(), owner = !me || me.role === "owner";
    var list = db.orders.slice().reverse().filter(function (o) {
      return (!filt.status || o.status === filt.status) && (!filt.month || o.date.slice(0, 7) === filt.month) &&
        (!q || ("№" + o.num + " " + cname(o.clientId) + " " + carOf(o) + " " + masterName(o)).toLowerCase().indexOf(q) >= 0);
    });
    var rows = list.map(function (o) {
      return "<tr class='go'><td><a href='#' data-id='" + o.id + "'>№" + o.num + "</a></td><td>" + esc(o.date) + "</td><td>" + esc(cname(o.clientId)) + "</td><td>" + esc(carOf(o)) + "</td><td>" + esc(masterName(o)) + "</td><td>" + esc(o.status) +
        "</td><td class='n'>" + money(total(o)) + "</td>" + debtCell(total(o) - paid(o)) + "</tr>";
    }).join("");
    // под открытым нарядом списка нет: поиск в нём перерисовывал страницу и стирал несохранённое
    $("view").innerHTML = editOrder ? orderForm() : (owner ? '<p><button class="cab-btn" id="newo">+ Новый заказ-наряд</button></p>' : "") +
      '<div class="cab-card"><h2>Заказ-наряды</h2><div class="cab-form"><label>Поиск (№, клиент, госномер, мастер)<input id="q" value="' + esc(filt.q) + '"></label>' +
      '<label>Статус<select id="fs"><option value="">Все</option>' + STATUSES.map(function (s) { return "<option" + (filt.status === s ? " selected" : "") + ">" + s + "</option>"; }).join("") + "</select></label>" +
      '<label>Месяц' + monthSelect("fm", filt.month) + '</label></div>' +
      table(["№", "Дата", "Клиент", "Авто", "Мастер", "Статус", ">Сумма", ">Долг"], rows, "Ничего не найдено") + "</div>";
    labelCells(); // viewOrders перерисовывает #view сам (поиск, фильтры, редактирование)
    if (!editOrder) {
      $("q").oninput = function () { filt.q = this.value; var p = this.selectionStart; viewOrders(); $("q").focus(); $("q").setSelectionRange(p, p); };
      $("fs").onchange = function () { filt.status = this.value; viewOrders(); };
      $("fm").onchange = function () { filt.month = this.value; viewOrders(); };
      on("a[data-id]", function (id) { editOrder = id; viewOrders(); window.scrollTo(0, 0); });
      if ($("newo")) $("newo").onclick = function () { editOrder = "new"; viewOrders(); };
      return;
    }
    bindRows(); calc();
    $("add").onclick = function () { $("lines").insertAdjacentHTML("beforeend", lineHtml()); bindRows(); };
    $("addp").onclick = function () { $("pays").insertAdjacentHTML("beforeend", payHtml({ date: today(), amount: 0 })); bindRows(); };
    $("cancel").onclick = function () { editOrder = null; viewOrders(); };
    var f = $("f");
    f.clientId.onchange = function () { f.carId.innerHTML = carOptions(f.clientId.value); };
    var o = db.orders.filter(function (x) { return x.id === editOrder; })[0];
    f.onsubmit = function (e) {
      e.preventDefault();
      if (!f.clientId.value) return alert("Выберите клиента.");
      var data = { date: f.date.value, clientId: f.clientId.value, carId: f.carId.value, masterId: f.masterId.value, status: f.status.value, lines: readLines(), payments: readPays() };
      put("order", o ? Object.assign({}, o, data) : Object.assign({ id: newId }, data), function () { editOrder = null; render(); });
    };
    if (!owner) { // мастер правит только статус и строки; сервер остальное и не примет
      f.querySelectorAll("[name=date],[name=clientId],[name=carId],[name=masterId],#pays input").forEach(function (i) { i.disabled = true; });
      f.querySelectorAll("#pays [data-rm],#addp,#del").forEach(function (b) { b.remove(); });
    }
    if (o) {
      $("toprint").onclick = function () { printOrder(o); };
      if ($("hist")) $("hist").onclick = function () { filt.log = o; tab = "log"; editOrder = null; render(); };
      if (owner) $("del").onclick = function () {
        if (!confirm("Удалить заказ-наряд?")) return;
        drop("order", o, function () { editOrder = null; render(); });
      };
    }
  }

  function printOrder(o) {
    var c = client(o.clientId) || {};
    var p = document.getElementById("print") || document.body.appendChild(Object.assign(document.createElement("div"), { id: "print" }));
    p.innerHTML = "<h1>" + esc(db.shop || "Автосервис") + "</h1><h2>Заказ-наряд №" + o.num + " от " + esc(o.date) + "</h2>" +
      "<p>Клиент: <b>" + esc(c.name) + "</b> " + esc(c.phone) + "<br>Авто: <b>" + esc(carOf(o)) + "</b><br>Мастер: " + esc(masterName(o)) + "</p>" +
      table(["Тип", "Наименование", ">Кол-во", ">Цена", ">Сумма"], o.lines.map(function (l) {
        return "<tr><td>" + l.type + "</td><td>" + esc(l.name) + "</td><td class='n'>" + l.qty + "</td><td class='n'>" + money(l.price) + "</td><td class='n'>" + money(l.qty * l.price) + "</td></tr>";
      }).join(""), "") + "<p class='cab-total'>Итого: " + money(total(o)) + "<br>Оплачено: " + money(paid(o)) + "<br>К оплате: " + money(total(o) - paid(o)) + "</p>" +
      "<p>Исполнитель: ____________ &nbsp;&nbsp; Заказчик: ____________</p>";
    window.print();
  }

  /* ---------- Мастера ---------- */
  function viewMasters() {
    var newId = uid();
    var rows = db.masters.map(function (m) {
      var os = db.orders.filter(function (o) { return o.masterId === m.id; }), w = sum(os, works);
      return "<tr><td>" + esc(m.name) + "</td><td>" + esc(m.phone) + "</td><td class='n'>" + m.percent + " %</td><td class='n'>" + os.length + "</td><td class='n'>" + money(w) + "</td><td class='n'>" + money(w * m.percent / 100) +
        "</td><td><button class='cab-btn ghost sm' data-id='" + m.id + "'>✕</button></td></tr>";
    }).join("");
    $("view").innerHTML = '<div class="cab-card"><h2>Новый мастер</h2><form id="f" class="cab-form"><label>Имя<input name="name" required></label><label>Телефон<input name="phone"></label>' +
      '<label>% от работ (для расчёта зарплаты)<input name="percent" type="number" min="0" max="100" step="any" value="0"></label></form><button class="cab-btn" form="f">Добавить</button></div>' +
      '<div class="cab-card"><h2>Мастера</h2>' + table(["Имя", "Телефон", ">%", ">Заказов", ">Сумма работ", ">К выплате", ""], rows, "Пока пусто") + "</div>";
    $("f").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target;
      put("master", { id: newId, name: f.name.value.trim(), phone: f.phone.value.trim(), percent: +f.percent.value }, render);
    };
    on("button[data-id]", function (id) {
      if (db.orders.some(function (o) { return o.masterId === id; })) return alert("Нельзя удалить: мастер указан в заказ-нарядах.");
      if (confirm("Удалить мастера?")) drop("master", db.masters.filter(function (m) { return m.id === id; })[0], render);
    });
  }

  /* ---------- Расходы ---------- */
  function viewExpenses() {
    var newId = uid();
    var rows = db.expenses.slice().reverse().map(function (x) {
      return "<tr><td>" + esc(x.date) + "</td><td>" + esc(x.title) + "</td><td class='n'>" + money(x.amount) + "</td><td><button class='cab-btn ghost sm' data-id='" + x.id + "'>✕</button></td></tr>";
    }).join("");
    $("view").innerHTML = '<div class="cab-card"><h2>Новый расход</h2><form id="f" class="cab-form"><label>Дата<input name="date" type="date" required value="' + today() + '"></label>' +
      '<label>На что (аренда, запчасти, зарплата…)<input name="title" required></label><label>Сумма, ₸<input name="amount" type="number" min="0" step="any" required></label></form>' +
      '<button class="cab-btn" form="f">Добавить</button></div><div class="cab-card"><h2>Расходы</h2>' + table(["Дата", "На что", ">Сумма", ""], rows, "Пока пусто") + "</div>";
    $("f").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target;
      put("expense", { id: newId, date: f.date.value, title: f.title.value.trim(), amount: +f.amount.value }, render);
    };
    on("button[data-id]", function (id) { if (confirm("Удалить расход?")) drop("expense", db.expenses.filter(function (x) { return x.id === id; })[0], render); });
  }

  /* ---------- Отчёты ---------- */
  function viewReports() {
    var months = {};
    function m(d) { return months[d.slice(0, 7)] || (months[d.slice(0, 7)] = { rev: 0, paid: 0, exp: 0, n: 0 }); }
    db.orders.forEach(function (o) { var r = m(o.date); r.rev += total(o); r.n++; o.payments.forEach(function (p) { m(p.date).paid += p.amount; }); });
    db.expenses.forEach(function (x) { m(x.date).exp += x.amount; });
    var keys = Object.keys(months).sort().reverse();
    var t = keys.reduce(function (t, k) { var r = months[k]; t.rev += r.rev; t.paid += r.paid; t.exp += r.exp; return t; }, { rev: 0, paid: 0, exp: 0 });
    var mrows = db.masters.concat([{ id: "", name: "Без мастера", percent: 0 }]).map(function (m) {
      var os = db.orders.filter(function (o) { return o.masterId === m.id && (!filt.rmonth || o.date.slice(0, 7) === filt.rmonth); }), w = sum(os, works);
      return os.length || m.id ? "<tr><td>" + esc(m.name) + "</td><td class='n'>" + os.length + "</td><td class='n'>" + money(w) + "</td><td class='n'>" + money(w * m.percent / 100) + "</td></tr>" : "";
    }).join("");
    $("view").innerHTML = '<div class="stat"><div>Выручка<b>' + money(t.rev) + "</b></div><div>Получено<b>" + money(t.paid) + '</b></div><div>Долги клиентов<b class="debt">' + money(t.rev - t.paid) +
      "</b></div><div>Расходы<b>" + money(t.exp) + "</b></div><div>Прибыль (получено − расходы)<b>" + money(t.paid - t.exp) + "</b></div></div>" +
      '<div class="cab-card"><h2>По месяцам</h2>' + table(["Месяц", ">Заказов", ">Выручка", ">Получено", ">Расходы", ">Прибыль"], keys.map(function (k) {
        var r = months[k]; return "<tr><td>" + k + "</td><td class='n'>" + r.n + "</td><td class='n'>" + money(r.rev) + "</td><td class='n'>" + money(r.paid) + "</td><td class='n'>" + money(r.exp) + "</td><td class='n'>" + money(r.paid - r.exp) + "</td></tr>";
      }).join(""), "Нет данных") + '</div><div class="cab-card"><h2>По мастерам</h2><div class="cab-form"><label>Месяц' + monthSelect("rm", filt.rmonth) + '</label></div>' +
      table(["Мастер", ">Заказов", ">Сумма работ", ">К выплате"], mrows, "Нет данных") + "</div>";
    labelCells();
    $("rm").onchange = function () { filt.rmonth = this.value; viewReports(); };
  }

  /* ---------- Журнал: только руководитель и только на своём сервере ---------- */
  var KINDS = { client: "Клиент", master: "Мастер", expense: "Расход", order: "Заказ-наряд", item: "Товар", shop: "Данные автосервиса", user: "Вход сотрудника", import: "Перенос копии" };
  var FIELDS = { goods: "Название", price: "Цена", descr: "Описание", photos: "Фото, шт.", name: "Имя", phone: "Телефон", note: "Заметка", cars: "Авто", percent: "% от работ", date: "Дата", title: "На что", amount: "Сумма", client: "Клиент", car: "Авто", master: "Мастер", status: "Статус",
    lines: "Строка", payments: "Платёж", shop: "Название", city: "Город", address: "Адрес", hours: "Часы работы", about: "О сервисе", login: "Логин", clients: "Клиентов", orders: "Заказ-нарядов", masters: "Мастеров", expenses: "Расходов" };
  function roleName(role, master) { return role === "owner" ? "Руководитель" : role === "viewer" ? "Наблюдатель" : "Мастер: " + master; }
  function exact(n) { return Number(n).toLocaleString("ru-RU", { maximumFractionDigits: 10 }); } // money() округляет, а в журнале важна каждая цифра
  function show(v) {
    if (v && v.type) return v.type + " «" + v.name + "»: " + exact(v.qty) + " × " + exact(v.price) + " ₸";
    if (v && v.date) return v.date + ", " + exact(v.amount) + " ₸";
    return typeof v === "number" ? exact(v) : v === "" || v == null ? "пусто" : String(v);
  }
  function changes(x) {
    if (x.kind === "user") { var u = x.after || x.before; return [(x.before && x.after ? "Сменён пароль или роль: " : "") + esc(roleName(u.role, u.master))]; }
    var a = x.before || {}, b = x.after || {}, out = [];
    Object.keys(FIELDS).forEach(function (k) {
      if (!(k in a) && !(k in b)) return;
      if (Array.isArray(a[k] || b[k])) { // строки: чего не стало и что появилось
        var was = (a[k] || []).map(show), now = (b[k] || []).map(show);
        was.slice().forEach(function (t) { var i = now.indexOf(t); if (i >= 0) { now.splice(i, 1); was.splice(was.indexOf(t), 1); } });
        was.forEach(function (t) { out.push(FIELDS[k] + ": <del>" + esc(t) + "</del>"); });
        now.forEach(function (t) { out.push(FIELDS[k] + ": <ins>" + esc(t) + "</ins>"); });
      } else if (!x.before || !x.after) { if ((b[k] != null ? b[k] : a[k]) !== "") out.push(FIELDS[k] + ": " + esc(show(x.after ? b[k] : a[k]))); }
      else if (a[k] !== b[k]) out.push(FIELDS[k] + ": <del>" + esc(show(a[k])) + "</del> → <ins>" + esc(show(b[k])) + "</ins>");
    });
    return out.length ? out : ["Изменён порядок строк"];
  }
  function viewLog() {
    var only = filt.log, items = [];
    $("view").innerHTML = '<div class="cab-card"><h2>' + (only ? "История заказ-наряда №" + only.num : "Журнал изменений") + "</h2>" + (only ? '<p><button class="cab-btn ghost" id="all">Весь журнал</button></p>' : "") + '<div id="log">Загружаю…</div></div>';
    if (only) $("all").onclick = function () { filt.log = null; render(); };
    var box = $("log");
    function more() {
      var q = (only ? "&order=" + only.id : "") + (items.length ? "&before=" + items[items.length - 1].id : "");
      api("GET", "log?" + q.slice(1)).then(function (r) {
        if (!box.isConnected) return; // уже ушли на другую вкладку
        if (r.status === 401) return loginForm("Вход закончился. Войдите ещё раз.");
        if (r.status !== 200) return fail();
        items = items.concat(r.body);
        box.innerHTML = table(["Когда", "Кто", "Что", "Изменения"], items.map(function (x) {
          var d = x.after || x.before || {}, name = x.kind === "order" ? "№" + d.num : x.kind === "shop" || x.kind === "import" ? "" : d.goods || d.name || d.title || d.login || "";
          return "<tr><td>" + new Date(x.at).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" }) + "</td><td>" + esc(x.login) + "</td><td>" + KINDS[x.kind] + " " + esc(name) +
            (x.after ? x.before || x.kind === "import" ? "" : ": добавлено" : ": удалено") + '</td><td class="log">' + changes(x).map(function (t) { return "<div>" + t + "</div>"; }).join("") + "</td></tr>";
        }).join(""), "Изменений пока нет") + (r.body.length === 50 ? '<p><button class="cab-btn ghost" id="more">Показать ещё</button></p>' : "");
        labelCells();
        if ($("more")) $("more").onclick = more;
      }, fail);
    }
    function fail() { if (box.isConnected) { box.innerHTML = '<p>Журнал не загрузился.</p><button class="cab-btn ghost" id="again">Попробовать ещё раз</button>'; $("again").onclick = function () { items = []; more(); }; } }
    more();
  }

  /* ---------- Данные ---------- */
  function viewData() {
    $("view").innerHTML = (me ? infoHtml() : '<div class="cab-card"><h2>Название сервиса (для печати)</h2><div class="cab-form"><label><input id="shop" value="' + esc(db.shop) + '" placeholder="Автосервис «…»"></label></div></div>') +
      '<div class="cab-card"><h2>Резервная копия</h2><p>' + (me ? "Данные хранятся на сервере. Загрузить копию из браузера можно, пока база пустая." : "Данные живут только в этом браузере. Если очистить браузер, они пропадут, поэтому регулярно скачивайте копию.") + '</p>' +
      '<button class="cab-btn" id="exp">Скачать JSON</button> <label class="cab-btn ghost" style="display:inline-block">Загрузить из файла<input id="imp" type="file" accept=".json" hidden></label></div>' + (me ? staffHtml() : "");
    if (me) {
      bindStaff();
      $("sf").onsubmit = function (e) {
        e.preventDefault();
        var f = e.target.elements, x = {};
        ["city", "address", "phone", "hours", "about"].forEach(function (k) { x[k] = f[k].value; });
        send("POST", "shop", { shop: f.shop.value, info: x }, function () { render(); alert("Сохранено."); });
      };
    }
    else $("shop").oninput = function () { db.shop = this.value; save(); };
    $("exp").onclick = function () {
      var a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 1)], { type: "application/json" }));
      a.download = "sto-cabinet-" + today() + ".json"; a.click();
    };
    $("imp").onchange = function (e) {
      var r = new FileReader();
      r.onload = function () {
        try {
          var d = JSON.parse(r.result);
          if (!d.orders || !d.clients || !d.expenses) throw 0;
          if (me) return send("POST", "import", normalize(d), function () { render(); alert("Перенесено. Клиентов: " + db.clients.length + ", заказ-нарядов: " + db.orders.length + ". Копия в старом браузере осталась на месте."); });
          sound(normalize(d));
          if (!confirm("Заменить текущие данные данными из файла?")) return;
          localStorage.setItem(KEY, JSON.stringify(d)); db = load(); render();
        } catch (x) { alert("Файл не похож на копию кабинета."); }
      };
      r.readAsText(e.target.files[0]);
      e.target.value = ""; // тот же файл можно выбрать ещё раз
    };
  }
  function infoHtml() {
    function field(label, name, value, max, more) { return "<label>" + label + '<input name="' + name + '" maxlength="' + max + '" value="' + esc(value) + '"' + (more || "") + "></label>"; }
    var i = db.info;
    return '<div class="cab-card"><h2>Об автосервисе</h2><p>Эти данные видны в карточках ваших товаров в барахолке. Название печатается и в заказ-наряде.</p><form id="sf"><div class="cab-form">' +
      field("Название", "shop", db.shop, 500) + field("Город", "city", i.city, 100) + field("Адрес", "address", i.address, 300) + field("Телефон", "phone", i.phone, 60, ' type="tel"') + field("Часы работы", "hours", i.hours, 200, ' placeholder="Пн–Сб 9:00–19:00"') +
      '</div><div class="cab-form"><label>О сервисе<textarea name="about" rows="3" maxlength="2000">' + esc(i.about) + '</textarea></label></div><button class="cab-btn">Сохранить</button></form></div>';
  }
  function staffHtml() {
    var rows = users.map(function (u) {
      return "<tr><td>" + esc(u.login) + "</td><td>" + esc(roleName(u.role, masterName(u))) + "</td><td>" + (u.role === "owner" ? "" : "<button class='cab-btn ghost sm' data-id='" + u.id + "'>✕</button>") + "</td></tr>";
    }).join("");
    return '<div class="cab-card"><h2>Сотрудники и роли</h2><p>Мастер видит только свои заказ-наряды и меняет в них статус, работы и запчасти. Наблюдатель не видит клиентов, наряды и деньги: ему доступна только барахолка, если администратор открыл её всем сотрудникам. Автосправочник открыт всем без входа.</p>' + table(["Логин", "Роль", ""], rows, "") +
      '<form id="uf" class="cab-form" style="margin-top:10px"><label>Роль<select name="role"><option value="master">Мастер</option><option value="viewer">Наблюдатель</option></select></label><label>Мастер<select name="masterId" required>' + db.masters.map(function (m) { return '<option value="' + m.id + '">' + esc(m.name) + "</option>"; }).join("") +
        '</select></label><label>Логин<input name="login" autocomplete="off" autocapitalize="none" required></label><label>Пароль, от 10 символов<input name="pass" type="password" autocomplete="new-password" minlength="10" required></label></form><button class="cab-btn" form="uf">Дать вход или сменить пароль</button></div>' +
      '<div class="cab-card"><h2>Мой пароль</h2><form id="mp" class="cab-form"><label>Старый пароль<input name="old" type="password" autocomplete="current-password" required></label><label>Новый, от 10 символов<input name="pass" type="password" autocomplete="new-password" minlength="10" required></label></form><button class="cab-btn" form="mp">Сменить пароль</button></div>';
  }
  function bindStaff() {
    $("mp").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target;
      send("POST", "password", { old: f.old.value, pass: f.pass.value }, function () { alert("Пароль изменён. Войдите с новым паролем."); boot(); });
    };
    var role = $("uf").role, pick = $("uf").masterId;
    if (!db.masters.length) { pick.innerHTML = '<option value="">— добавьте на вкладке «Мастера» —</option>'; role.value = "viewer"; }
    role.onchange = function () { pick.disabled = role.value === "viewer"; pick.parentNode.hidden = pick.disabled; };
    role.onchange();
    $("uf").onsubmit = function (e) {
      e.preventDefault();
      var f = e.target;
      send("POST", "user", { role: f.role.value, masterId: f.masterId.value, login: f.login.value, pass: f.pass.value }, function () { render(); alert("Готово. Сотрудник может войти."); });
    };
    on("button[data-id]", function (id) { if (confirm("Закрыть сотруднику вход?")) send("DELETE", "user/" + id, null, render); });
  }

  // tr.go: нажатие в любом месте строки открывает её ссылку; выделенный мышью текст (телефон, госномер) не мешаем скопировать
  app.addEventListener("click", function (e) {
    var row = e.target.closest("tr.go");
    if (row && !e.target.closest("a, button") && !String(getSelection())) row.querySelector("a").click();
  });

  boot();
})();
