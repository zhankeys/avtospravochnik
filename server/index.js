// Сервер кабинета: API к Postgres и файлы сайта с одного адреса (поэтому cookie, без CORS).
"use strict";
const { createHmac, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { Pool } = require("pg");
const { createAsk, cloudru } = require("./ask");
const { addShop, checkPassword, hashPassword, hashToken, newToken, setUser, tx } = require("./auth");

const ROOT = process.env.SITE_ROOT || path.join(__dirname, "..");
const PHOTOS = process.env.PHOTOS || path.join(__dirname, "photos"); // фото барахолки: обычная папка, доступ проверяет api()
const PHOTO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, PHOTO_MAX = 1.5e6, PER_ITEM = 8, PER_SHOP = 200;
const DAYS = 14; // срок входа
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

function fail(status, text) { return Object.assign(new Error(text), { status }); }
const STALE = "Эту запись уже изменили в другом окне. Данные обновлены, внесите правку ещё раз.";

/* ---------- Проверка входных данных ---------- */
function str(v, max = 500) {
  if (v == null) return "";
  if (typeof v !== "string" || v.length > max || v.includes("\0")) throw fail(400, "Слишком длинный или неверный текст.");
  return v.trim();
}
function must(v, name) { const s = str(v); if (!s) throw fail(400, "Не заполнено: " + name + "."); return s; }
function id(v) { if (typeof v !== "string" || !/^[\w-]{1,40}$/.test(v)) throw fail(400, "Неверный номер записи."); return v; }
function num(v) { if (typeof v !== "number" || !(v >= 0 && v < 1e12)) throw fail(400, "Неверное число."); return v; }
function date(v) {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\d$/.test(v) || isNaN(new Date(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw fail(400, "Неверная дата.");
  return v;
}
const INFO = { city: 100, address: 300, phone: 60, hours: 200, about: 2000 }; // об автосервисе: поле → длина
const info = (x) => Object.fromEntries(Object.entries(INFO).map(([k, max]) => [k, str((x || {})[k], max)]));
function list(v, max = 1000) { if (!Array.isArray(v) || v.length > max) throw fail(400, "Неверный список."); return v; }
function version(v) { if (!Number.isInteger(v) || v < 1) throw fail(400, "Неверная версия записи."); return v; }

/* ---------- Чаты с ИИ-помощником ---------- */
const AI_CHATS = 200, AI_TALK = 100, AI_PAST = 6; // чатов у человека, вопросов в чате, сколько прошлых видит модель
// как tenant(), но граница — сам человек: база отдаёт только его чаты
const mine = (pool, me, fn) => tx(pool, async (q) => {
  await q.query("SET LOCAL ROLE sto_cabinet");
  await q.query("SELECT set_config('app.user', $1, true)", [String(me.id)]);
  return fn(q);
});
async function talkTo(pool, me, ask, x, count) {
  const q = must(x.q, "вопрос").toWellFormed(), chat = x.chat == null ? null : int(String(x.chat));
  const old = await mine(pool, me, async (db) => {
    if (chat) return (await db.query("SELECT car, talk FROM ai_chats WHERE id = $1", [chat])).rows[0];
    if ((await db.query("SELECT count(*)::int AS n FROM ai_chats")).rows[0].n >= AI_CHATS) throw fail(409, "Чатов уже " + AI_CHATS + ". Удалите ненужные.");
  });
  if (chat && !old) throw fail(404, "Этот чат удалён.");
  if (old && old.talk.length >= AI_TALK) throw fail(409, "Чат стал слишком длинным. Начните новый.");
  count();
  const car = old ? old.car : str(x.id);
  // модель отвечает до минуты, соединение с базой на это время не занимаем
  const a = await ask(car, q, old ? old.talk.filter((m) => !m.off).slice(-AI_PAST) : []);
  const saved = await mine(pool, me, (db) => old
    ? db.query("UPDATE ai_chats SET talk = talk || jsonb_build_array($2::jsonb), at = now() WHERE id = $1 RETURNING id", [chat, JSON.stringify({ q, ...a })])
    : db.query("INSERT INTO ai_chats (car, title, talk) VALUES ($1, $2, jsonb_build_array($3::jsonb)) RETURNING id", [car, q.slice(0, 120).toWellFormed(), JSON.stringify({ q, ...a })]));
  if (!saved.rowCount) throw fail(404, "Этот чат удалён.");
  return { ...a, chat: saved.rows[0].id };
}

/* ---------- Граница между автосервисами ---------- */
// Все данные кабинета читаются и пишутся только здесь: под ролью sto_cabinet база видит один сервис (schema.sql).
// pool.query напрямую обходит эту границу, поэтому он только для входа, сессий и администратора.
const tenant = (pool, me, fn) => tx(pool, async (q) => {
  await q.query("SET LOCAL ROLE sto_cabinet");
  await q.query("SELECT set_config('app.shop', $1, true)", [String(me.shop_id)]);
  return fn(q);
});

// Пока один запрос сервиса считает предел и пишет, второй ждёт: иначе пачка одновременных запросов прошла бы мимо предела.
const inTurn = (q, me) => q.query("SELECT pg_advisory_xact_lock($1)", [me.shop_id]);

/* ---------- Чат между сервисами: ведут руководители ---------- */
const PER_MINUTE = 30, PER_DAY = 100; // сообщений в минуту и фото в сутки от одного сервиса
const PAIR = "((shop_id = $1 AND to_shop = $2) OR (shop_id = $2 AND to_shop = $1))";
const PARTNERS = `SELECT * FROM partners p WHERE id <> $1 AND (NOT closed OR EXISTS (SELECT 1 FROM messages WHERE p.id IN (shop_id, to_shop))) ORDER BY name, id`;
// shortcut: читает все сообщения сервиса; станут десятки тысяч — завести таблицу чатов
const CHATS = `SELECT c.*, g.photos[1] AS photo FROM (
    SELECT DISTINCT ON (other, item) other AS id, item, title, text, cardinality(photos) AS photos, at, pos, read, shop_id = $1 AS mine,
      (count(*) FILTER (WHERE to_shop = $1 AND NOT read) OVER (PARTITION BY other, item))::int AS unread
    FROM (SELECT *, CASE WHEN shop_id = $1 THEN to_shop ELSE shop_id END AS other FROM messages WHERE $1 IN (shop_id, to_shop)) m
    ORDER BY other, item, pos DESC) c
  LEFT JOIN market g ON g.shop_id = NULLIF(split_part(c.item, '-', 1), '')::int AND g.id = substr(c.item, strpos(c.item, '-') + 1) ORDER BY c.pos DESC`;
const THREAD = `SELECT pos, text, cardinality(photos) AS photos, at, read, shop_id = $1 AS mine FROM messages WHERE ${PAIR} AND item = $3 AND ($4::int IS NULL OR pos < $4) ORDER BY pos DESC LIMIT 50`;
function int(v) { const n = +v; if (!Number.isInteger(n) || n < 1 || n >= 2 ** 31) throw fail(400, "Неверный номер записи."); return n; }
async function chat(q, me, key, item, before, x, files) {
  if (!key) return { partners: (await q.query(PARTNERS, [me.shop_id])).rows, chats: (await q.query(CHATS, [me.shop_id])).rows };
  if (item && (typeof item !== "string" || !/^\d{1,9}-[\w-]{1,40}$/.test(item))) throw fail(400, "Неверный номер товара.");
  item = item || "";
  const to = int(key), p = (await q.query("SELECT closed FROM partners WHERE id = $1 AND id <> $2", [to, me.shop_id])).rows[0];
  if (!p) throw fail(404, "Нет такого автосервиса.");
  if (x) {
    const text = str(x.text, 2000), shots = x.photos === undefined ? [] : x.photos;
    if (!Array.isArray(shots) || shots.length > PER_ITEM || shots.some((p) => typeof p !== "string")) throw fail(400, "В одном сообщении может быть до 8 фото.");
    if (!text && !shots.length) throw fail(400, "Напишите сообщение или добавьте фото.");
    if (p.closed) throw fail(409, "Этот автосервис сейчас отключён, сообщение не отправлено.");
    await inTurn(q, me);
    if ((await q.query("SELECT count(*)::int AS n FROM messages WHERE shop_id = $1 AND at > now() - interval '1 minute'", [me.shop_id])).rows[0].n >= PER_MINUTE) throw fail(429, "Слишком много сообщений. Подождите минуту.");
    if (shots.length && (await q.query("SELECT coalesce(sum(cardinality(photos)), 0)::int AS n FROM messages WHERE shop_id = $1 AND at > now() - interval '1 day'", [me.shop_id])).rows[0].n + shots.length > PER_DAY) throw fail(429, `За сутки можно отправить до ${PER_DAY} фото.`);
    const values = [id(x.id), to, text, item, item && await about(q, me, to, item)], names = [];
    for (const p of shots) names.push(await savePhoto(p, files, "chat-"));
    const r = await q.query("INSERT INTO messages (id, to_shop, text, item, title, photos) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (shop_id, id) DO NOTHING", [...values, names]);
    if (!r.rowCount) files.drop.push(...names); // повтор: эти фото уже сохранены в первый раз
  }
  else await q.query("UPDATE messages SET read = true WHERE shop_id = $1 AND to_shop = $2 AND item = $3 AND NOT read", [to, me.shop_id, item]); // переписку открыли; отправка из карточки товара чужие ответы не показывает, поэтому не отмечает
  return (await q.query(THREAD, [me.shop_id, to, item, before == null ? null : int(before)])).rows.reverse();
}
// название товара: чат о нём начинает только покупатель, пока товар виден; начатый продолжается и после снятия
async function about(q, me, to, item) {
  const old = (await q.query(`SELECT title FROM messages WHERE ${PAIR} AND item = $3 ORDER BY pos DESC LIMIT 1`, [me.shop_id, to, item])).rows[0];
  if (old) return old.title;
  const g = seesMarket(me) && (await q.query("SELECT title FROM market WHERE shop_id = $1 AND shop_id || '-' || id = $2", [to, item])).rows[0];
  if (!g) throw fail(404, "Этот товар уже снят с продажи.");
  return g.title;
}

/* ---------- Барахолка ---------- */
const SEES = { none: [], owner: ["owner"], master: ["owner", "master"], all: ["owner", "master", "viewer"] };
const seesMarket = (me) => me.role === "admin" || SEES[me.market].includes(me.role);
// shortcut: последние 500 товаров одним списком, поиск в браузере; станет больше — искать и листать на сервере
const MARKET = "SELECT *, shop_id = $1 AS mine FROM market ORDER BY created DESC, id LIMIT 500";
const photoPath = (name) => path.join(PHOTOS, name + ".jpg");
async function dropPhotos(names) {
  for (const n of names) await fs.promises.unlink(photoPath(n)).catch((e) => { if (e.code !== "ENOENT") console.error("Фото не удалено:", n, e.code); });
}
// files: новые файлы удаляем, если запись не прошла, старые — только когда прошла
async function savePhoto(p, files, prefix = "") {
  const b = Buffer.from(p, "base64");
  if (b.length > PHOTO_MAX || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) throw fail(400, "Фото не подходит: нужен JPEG до 1,5 МБ.");
  const name = prefix + randomUUID();
  files.add.push(name);
  await fs.promises.writeFile(photoPath(name), b, { flag: "wx" });
  return name;
}

/* ---------- Чтение: та же структура, что кабинет хранит в браузере ---------- */
const STATE = `SELECT json_build_object(
  'seq', (SELECT seq FROM shops), 'shop', (SELECT name FROM shops), 'info', (SELECT info FROM shops),
  'clients', (SELECT coalesce(json_agg(json_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'note', c.note, 'version', c.version,
      'cars', (SELECT coalesce(json_agg(json_build_object('id', a.id, 'plate', a.plate, 'model', a.model, 'vin', a.vin) ORDER BY a.pos), '[]') FROM cars a WHERE a.client_id = c.id)
    ) ORDER BY c.pos), '[]') FROM clients c WHERE $1 OR EXISTS (SELECT 1 FROM orders o WHERE o.client_id = c.id AND o.master_id = $2)),
  'masters', (SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'phone', phone, 'percent', percent, 'version', version) ORDER BY pos), '[]')
    FROM masters WHERE $1 OR id = $2),
  'orders', (SELECT coalesce(json_agg(json_build_object('id', o.id, 'num', o.num, 'date', o.date, 'clientId', o.client_id, 'carId', o.car_id, 'car', o.car,
      'masterId', coalesce(o.master_id, ''), 'status', o.status, 'version', o.version,
      'lines', (SELECT coalesce(json_agg(json_build_object('type', type, 'name', name, 'qty', qty, 'price', price) ORDER BY pos), '[]') FROM order_lines WHERE order_id = o.id),
      'payments', (SELECT coalesce(json_agg(json_build_object('date', date, 'amount', amount) ORDER BY pos), '[]') FROM payments WHERE order_id = o.id)
    ) ORDER BY o.num), '[]') FROM orders o WHERE $1 OR o.master_id = $2),
  'expenses', (SELECT coalesce(json_agg(json_build_object('id', id, 'date', date, 'title', title, 'amount', amount, 'version', version) ORDER BY pos), '[]') FROM expenses WHERE $1)
) AS db, CASE WHEN $1 THEN (SELECT json_agg(json_build_object('id', id, 'login', login, 'role', role, 'masterId', master_id) ORDER BY id) FROM users) END AS users`;
// shortcut: после каждой записи отдаём всё состояние; когда нарядов станет больше ~10 тысяч, отдавать по периодам
async function state(q, me) {
  const r = (await q.query(STATE, [me.role === "owner", me.master_id])).rows[0];
  const unread = me.role === "owner" ? (await q.query("SELECT count(*)::int AS n FROM messages WHERE to_shop = $1 AND NOT read", [me.shop_id])).rows[0].n : 0;
  return { me: { login: me.login, role: me.role, market: seesMarket(me), unread }, db: r.db, users: r.users };
}

/* ---------- Администратор сервера: автосервисы и их руководители, но не данные клиентов ---------- */
const SHOPS = `SELECT id, name, closed, market, (SELECT string_agg(login, ', ') FROM users WHERE shop_id = h.id AND role = 'owner') AS owner,
  (SELECT count(*)::int FROM users WHERE shop_id = h.id AND role <> 'owner') AS staff FROM shops h ORDER BY id`;
const admin = {
  async newshop(pool, x) { await addShop(pool, must(x.name, "название"), x.login, x.pass); },
  // новый пароль руководителю; запись попадает в журнал его сервиса
  ownerpass: (pool, x, me) => tx(pool, async (q) => {
    const u = (await q.query("SELECT id, login, shop_id FROM users WHERE shop_id = $1 AND role = 'owner'", [version(x.id)])).rows[0];
    if (!u) throw fail(404, "Нет такого автосервиса.");
    await setUser(q, { login: u.login, pass: x.pass, role: "owner", shopId: u.shop_id });
    const d = { login: u.login, role: "owner", master: "" };
    await q.query("INSERT INTO audit (shop_id, login, kind, key, before, after) VALUES ($1, $2, 'user', $3, $4, $4)", [u.shop_id, me.login, String(u.id), d]);
  }),
  async market(pool, x) {
    if (!Object.hasOwn(SEES, x.level)) throw fail(400, "Неверные данные.");
    if (!(await pool.query("UPDATE shops SET market = $2 WHERE id = $1", [version(x.id), x.level])).rowCount) throw fail(404, "Нет такого автосервиса.");
  },
  // снять чужой товар; запись попадает в журнал его сервиса
  async unlist(pool, x, me) {
    const files = { add: [], drop: [] };
    await tenant(pool, { shop_id: version(x.shopId) }, async (q) => {
      const was = await snap(q, "item", id(x.id));
      if (!was) throw fail(404, "Этот товар уже снят.");
      await remove(q, "item", x.id, x.version, files);
      await record(q, me, "item", x.id, was, null);
    });
    await dropPhotos(files.drop);
  },
  async access(pool, x) {
    if (typeof x.closed !== "boolean") throw fail(400, "Неверные данные.");
    if (!(await pool.query("UPDATE shops SET closed = $2 WHERE id = $1", [version(x.id), x.closed])).rowCount) throw fail(404, "Нет такого автосервиса.");
  },
};

/* ---------- Запись ---------- */
async function writeCars(q, clientId, cars) {
  for (const [i, a] of list(cars).entries())
    await q.query("INSERT INTO cars (client_id, id, pos, plate, model, vin) VALUES ($1,$2,$3,$4,$5,$6)", [clientId, id(a.id), i, str(a.plate), str(a.model), str(a.vin)]);
}
async function writeLines(q, orderId, lines) {
  for (const [i, l] of list(lines).entries())
    await q.query("INSERT INTO order_lines (order_id, pos, type, name, qty, price) VALUES ($1,$2,$3,$4,$5,$6)", [orderId, i, str(l.type), must(l.name, "наименование"), num(l.qty), num(l.price)]);
}
async function writePays(q, orderId, pays) {
  for (const [i, p] of list(pays).entries())
    await q.query("INSERT INTO payments (order_id, pos, date, amount) VALUES ($1,$2,$3,$4)", [orderId, i, date(p.date), num(p.amount)]);
}
// Новая запись (version нет) или правка именно той версии, которую видел человек.
async function upsert(q, table, x, cols) {
  const names = Object.keys(cols), vals = Object.values(cols);
  if (x.version == null) {
    await q.query(`INSERT INTO ${table} (id, ${names.join(", ")}) VALUES ($1, ${names.map((n, i) => "$" + (i + 2)).join(", ")})`, [id(x.id), ...vals]);
    return;
  }
  const r = await q.query(`UPDATE ${table} SET ${names.map((n, i) => n + " = $" + (i + 3)).join(", ")}, version = version + 1 WHERE id = $1 AND version = $2`, [id(x.id), version(x.version), ...vals]);
  if (!r.rowCount) throw fail(409, STALE);
}
const save = {
  async client(q, x) {
    await upsert(q, "clients", x, { name: must(x.name, "имя"), phone: str(x.phone), note: str(x.note, 5000) });
    await q.query("DELETE FROM cars WHERE client_id = $1", [x.id]);
    await writeCars(q, x.id, x.cars);
  },
  async master(q, x) { await upsert(q, "masters", x, { name: must(x.name, "имя"), phone: str(x.phone), percent: num(x.percent) }); },
  async expense(q, x) { await upsert(q, "expenses", x, { date: date(x.date), title: must(x.title, "на что"), amount: num(x.amount) }); },
  async order(q, x, me) {
    if (me.role !== "owner") { // мастер: только статус и строки своего наряда
      const r = await q.query("UPDATE orders SET status = $3, version = version + 1 WHERE id = $1 AND version = $2 AND master_id = $4", [id(x.id), version(x.version), str(x.status), me.master_id]);
      if (!r.rowCount) throw fail(409, STALE);
    } else {
      const cols = { date: date(x.date), client_id: id(x.clientId), car_id: str(x.carId, 40), master_id: x.masterId ? id(x.masterId) : null, status: str(x.status) };
      if (x.version == null) cols.num = (await q.query("UPDATE shops SET seq = seq + 1 RETURNING seq")).rows[0].seq;
      await upsert(q, "orders", x, cols);
      await q.query("DELETE FROM payments WHERE order_id = $1", [x.id]);
      await writePays(q, x.id, x.payments);
    }
    await q.query("DELETE FROM order_lines WHERE order_id = $1", [x.id]);
    await writeLines(q, x.id, x.lines);
  },
  async item(q, x, me, files) {
    if (me.market === "none") throw fail(403, "Барахолка вашему автосервису закрыта.");
    await inTurn(q, me);
    const old = (await q.query("SELECT photos FROM items WHERE id = $1 FOR UPDATE", [id(x.id)])).rows[0];
    if (x.version == null && (await q.query("SELECT count(*)::int AS n FROM items")).rows[0].n >= PER_SHOP) throw fail(409, "Можно выставить не больше " + PER_SHOP + " товаров.");
    if (list(x.photos).length > PER_ITEM) throw fail(400, "Не больше " + PER_ITEM + " фото.");
    const photos = [];
    for (const p of x.photos) {
      if (typeof p !== "string") throw fail(400, "Неверное фото.");
      if (!PHOTO.test(p)) photos.push(await savePhoto(p, files));
      else if (old && old.photos.includes(p) && !photos.includes(p)) photos.push(p);
      else throw fail(400, "Неверное фото.");
    }
    await upsert(q, "items", x, { title: must(x.title, "название"), descr: str(x.descr, 3000), price: num(x.price), phone: must(x.phone, "телефон"), photos });
    if (old) files.drop.push(...old.photos.filter((p) => !photos.includes(p)));
  },
  async shop(q, x) { await q.query("UPDATE shops SET name = $1, info = $2", [str(x.shop), info(x.info)]); },
  async user(q, x, me) {
    if (x.role !== "master" && x.role !== "viewer") throw fail(400, "Неверная роль.");
    await setUser(q, { login: x.login, pass: x.pass, role: x.role, shopId: me.shop_id, masterId: x.role === "master" ? id(x.masterId) : null });
  },
  // Перенос копии из браузера: только в пустую базу, чтобы ничего не затереть.
  async import(q, d) {
    await q.query("SELECT 1 FROM shops FOR UPDATE");
    const busy = await q.query("SELECT 1 WHERE EXISTS (SELECT 1 FROM clients) OR EXISTS (SELECT 1 FROM orders) OR EXISTS (SELECT 1 FROM masters) OR EXISTS (SELECT 1 FROM expenses)");
    if (busy.rowCount) throw fail(409, "В базе уже есть данные. Загрузить копию можно только в пустую базу.");
    for (const c of list(d.clients, 1e5)) await save.client(q, { ...c, version: null });
    for (const m of list(d.masters, 1e5)) await save.master(q, { ...m, version: null });
    const known = new Set(d.masters.map((m) => m.id)), clients = new Set(d.clients.map((c) => c.id));
    let seq = Number.isInteger(d.seq) && d.seq > 0 ? d.seq : 0;
    for (const o of list(d.orders, 1e5)) {
      if (!Number.isInteger(o.num) || o.num < 1) throw fail(400, "В копии есть наряд без номера.");
      if (!clients.has(o.clientId)) throw fail(400, "Наряд №" + o.num + ": в копии нет его клиента.");
      seq = Math.max(seq, o.num);
      await upsert(q, "orders", { id: o.id }, { num: o.num, date: date(o.date), client_id: o.clientId, car_id: str(o.carId, 40), car: str(o.car), master_id: known.has(o.masterId) ? o.masterId : null, status: str(o.status) });
      await writeLines(q, o.id, o.lines);
      await writePays(q, o.id, o.payments);
    }
    for (const x of list(d.expenses, 1e5)) await save.expense(q, { ...x, version: null });
    await q.query("UPDATE shops SET seq = $1, name = $2, info = $3", [seq, str(d.shop), info(d.info)]);
  },
};
const TABLES = { client: "clients", master: "masters", expense: "expenses", order: "orders", item: "items" };
async function remove(q, kind, key, ver, files) {
  if (kind === "user") { // себя не удалить, иначе можно остаться без руководителя
    if (!(await q.query("DELETE FROM users WHERE id = $1 AND role <> 'owner'", [int(key)])).rowCount) throw fail(409, "Этот вход удалить нельзя.");
    return;
  }
  if (kind === "item") files.drop.push(...((await q.query("SELECT photos FROM items WHERE id = $1", [id(key)])).rows[0] || { photos: [] }).photos);
  if (!(await q.query(`DELETE FROM ${TABLES[kind]} WHERE id = $1 AND version = $2`, [id(key), version(+ver)])).rowCount) throw fail(409, STALE);
}

/* ---------- Журнал ---------- */
// Вид записи для журнала: имена вместо номеров, чтобы читалось и после удаления клиента или мастера
const SNAP = {
  client: `SELECT json_build_object('name', name, 'phone', phone, 'note', note, 'cars',
    (SELECT coalesce(json_agg(concat_ws(' ', nullif(plate, ''), nullif(model, ''), nullif(vin, '')) ORDER BY pos), '[]') FROM cars WHERE client_id = c.id)) AS x FROM clients c WHERE id = $1`,
  master: "SELECT json_build_object('name', name, 'phone', phone, 'percent', percent) AS x FROM masters WHERE id = $1",
  expense: "SELECT json_build_object('date', date, 'title', title, 'amount', amount) AS x FROM expenses WHERE id = $1",
  order: `SELECT json_build_object('num', o.num, 'date', o.date, 'client', c.name, 'car', coalesce(nullif(concat_ws(' ', nullif(a.plate, ''), nullif(a.model, '')), ''), o.car),
    'master', coalesce(m.name, ''), 'status', o.status,
    'lines', (SELECT coalesce(json_agg(json_build_object('type', type, 'name', name, 'qty', qty, 'price', price) ORDER BY pos), '[]') FROM order_lines WHERE order_id = o.id),
    'payments', (SELECT coalesce(json_agg(json_build_object('date', date, 'amount', amount) ORDER BY pos), '[]') FROM payments WHERE order_id = o.id)) AS x
    FROM orders o JOIN clients c ON c.id = o.client_id LEFT JOIN cars a ON a.client_id = o.client_id AND a.id = o.car_id LEFT JOIN masters m ON m.id = o.master_id WHERE o.id = $1`,
  item: "SELECT json_build_object('goods', title, 'price', price, 'phone', phone, 'descr', descr, 'photos', cardinality(photos)) AS x FROM items WHERE id = $1",
  shop: "SELECT jsonb_build_object('shop', name) || info AS x FROM shops WHERE $1::text IS NOT NULL",
  user: "SELECT json_build_object('login', u.login, 'role', u.role, 'master', coalesce(m.name, '')) AS x FROM users u LEFT JOIN masters m ON m.id = u.master_id WHERE u.id::text = $1",
};
async function snap(q, kind, key) { return SNAP[kind] ? ((await q.query(SNAP[kind], [key])).rows[0] || { x: null }).x : null; }
async function record(q, me, kind, key, before, after) {
  if (kind !== "user" && JSON.stringify(before) === JSON.stringify(after)) return; // сохранили без изменений
  await q.query("INSERT INTO audit (login, kind, key, before, after) VALUES ($1, $2, $3, $4, $5)", [me.login, kind, key, before, after]);
}
const LOG = `SELECT id, at, login, kind, key, before, after FROM audit
  WHERE ($1::int IS NULL OR id < $1) AND ($2::text IS NULL OR (kind = 'order' AND key = $2)) ORDER BY id DESC LIMIT 50`;

/* ---------- HTTP ---------- */
async function body(req, max) {
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) throw fail(415, "Нужен JSON.");
  const parts = []; let size = 0;
  for await (const c of req) { if ((size += c.length) > max) throw fail(413, "Слишком большой запрос."); parts.push(c); }
  let d; try { d = JSON.parse(Buffer.concat(parts)); } catch { throw fail(400, "Неверный JSON."); }
  if (!d || typeof d !== "object" || Array.isArray(d)) throw fail(400, "Неверный JSON.");
  return d;
}
function send(res, status, data, headers) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'", ...headers });
  res.end(JSON.stringify(data));
}
// Safari не сохраняет Secure-cookie на http://localhost, и вход там терялся; на любом другом адресе Secure остаётся
const cookie = (req, token, age) => ({ "Set-Cookie": `sid=${token}; HttpOnly;${/^localhost(:\d+)?$/.test(req.headers.host || "") ? "" : " Secure;"} SameSite=Strict; Path=/; Max-Age=${age}` });

function createApp(pool, model = cloudru) { // model подменяют тесты
  const ask = createAsk(path.join(ROOT, "data/data.js"), model);
  fs.mkdirSync(PHOTOS, { recursive: true });
  const tries = new Map(); // «ip:адрес», «login:логин» или «pass:вход» → { n, until }: неверные пароли за 15 минут
  const dummy = hashPassword("нет такого пользователя");

  function attempt(key, max = 10) { // считаем до проверки пароля, верный возвращаем через forgive()
    const now = Date.now();
    for (const [k, t] of tries) if (t.until < now) tries.delete(k);
    const t = tries.get(key) || { n: 0, until: now + 15 * 60e3 };
    if (t.n >= max) throw fail(429, "Слишком много попыток. Подождите 15 минут.");
    t.n++; tries.set(key, t);
  }
  function forgive(key) { const t = tries.get(key); if (t) t.n--; } // не обнуляем: иначе между попытками хватало бы входить под своим логином
  const stateOf = async (me) => me.role === "admin"
    ? { me: { login: me.login, role: me.role, market: true }, shops: (await pool.query(SHOPS)).rows }
    : tenant(pool, me, (q) => state(q, me));

  async function login(req, res) {
    // за Caddy настоящий адрес — последний в X-Forwarded-For
    const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",").pop().trim();
    attempt("ip:" + ip);
    const x = await body(req, 1e4), name = str(x.login).toLowerCase();
    attempt("login:" + name, 100); // подбор одного логина со многих адресов; открытые входы продолжают работать
    const u = (await pool.query("SELECT u.*, h.closed, h.market FROM users u LEFT JOIN shops h ON h.id = u.shop_id WHERE u.login = $1", [name])).rows[0];
    const ok = await checkPassword(str(x.pass) && x.pass, u ? u.pass : await dummy);
    if (!u || !ok) throw fail(403, "Неверный логин или пароль.");
    forgive("ip:" + ip); forgive("login:" + name);
    if (u.closed) throw fail(403, "Доступ вашего автосервиса закрыт. Обратитесь к администратору.");
    const token = newToken();
    await pool.query("DELETE FROM sessions WHERE expires < now()");
    await pool.query("INSERT INTO sessions VALUES ($1, $2, now() + $3 * interval '1 day')", [hashToken(token), u.id, DAYS]);
    send(res, 200, await stateOf(u), cookie(req, token, DAYS * 86400));
  }

  const sidOf = (req) => (/(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || "") || [])[1];
  async function who(req) {
    const sid = sidOf(req);
    return sid && (await pool.query("SELECT u.*, h.market FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN shops h ON h.id = u.shop_id WHERE s.token_hash = $1 AND s.expires > now() AND h.closed IS NOT TRUE", [hashToken(sid)])).rows[0];
  }

  function photo(res, name) {
    const f = fs.createReadStream(photoPath(name));
    f.on("open", () => { res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=604800, immutable" }); f.pipe(res); });
    f.on("error", () => { if (res.headersSent) res.destroy(); else send(res, 404, { error: "Нет такого фото." }); });
    res.on("close", () => f.destroy());
  }

  async function api(req, res, url) {
    const [, , kind, key] = url.pathname.split("/").map(decodeURIComponent);
    // второй замок после SameSite-cookie: браузер сам говорит, что запрос пришёл с другого сайта
    if (req.method !== "GET" && !["same-origin", "none", undefined].includes(req.headers["sec-fetch-site"])) throw fail(403, "Запрос с другого сайта отклонён.");
    if (req.method === "POST" && kind === "login") return login(req, res);
    const me = await who(req);
    if (kind === "ask" && req.method === "GET" && !key) return send(res, 200, { on: !!process.env.CLOUDRU_API_KEY, signed: !!me });
    if (!me) throw fail(401, "Нужно войти.");
    if (kind === "ask" && !key && req.method === "POST") return send(res, 200, await talkTo(pool, me, ask, await body(req, 1e4), () => attempt("ask:" + me.id, 20)));
    if (kind === "ask" && key === "all" && req.method === "GET") return send(res, 200, (await mine(pool, me, (q) => q.query("SELECT id, car, title, at FROM ai_chats ORDER BY at DESC, id DESC"))).rows);
    if (kind === "ask" && key && (req.method === "GET" || req.method === "DELETE")) {
      const sql = req.method === "GET" ? "SELECT id, car, talk FROM ai_chats WHERE id = $1" : "DELETE FROM ai_chats WHERE id = $1 RETURNING id";
      const r = (await mine(pool, me, (q) => q.query(sql, [int(key)]))).rows[0];
      if (!r) throw fail(404, "Этот чат удалён.");
      return send(res, 200, r);
    }
    if (req.method === "GET" && kind === "state") return send(res, 200, await stateOf(me));
    if (req.method === "POST" && kind === "logout") {
      await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(sidOf(req))]);
      return send(res, 200, {}, cookie(req, "", 0));
    }
    if (req.method === "GET" && (kind === "market" || kind === "photo")) {
      if (!seesMarket(me)) throw fail(403, "Барахолка вам не открыта.");
      if (kind === "photo") {
        if (!PHOTO.test(key)) throw fail(404, "Нет такого фото.");
        return photo(res, key);
      }
      const get = (q) => q.query(MARKET, [me.shop_id]);
      return send(res, 200, (await (me.role === "admin" ? get(pool) : tenant(pool, me, get))).rows);
    }
    if (me.role === "admin") {
      if (req.method !== "POST" || !Object.hasOwn(admin, kind)) throw fail(404, "Нет такого адреса.");
      await admin[kind](pool, await body(req, 1e4), me);
      return send(res, 200, await stateOf(me));
    }
    if (req.method === "POST" && kind === "password" && me.role === "owner") {
      const x = await body(req, 1e4);
      attempt("pass:" + me.id);
      if (!(await checkPassword(str(x.old) && x.old, me.pass))) throw fail(403, "Старый пароль неверный.");
      tries.delete("pass:" + me.id);
      return send(res, 200, await tenant(pool, me, async (q) => { // setUser закрывает все входы, этот тоже
        await setUser(q, { login: me.login, pass: x.pass, role: "owner", shopId: me.shop_id });
        const d = await snap(q, "user", me.id);
        await record(q, me, "user", me.id, d, d);
        return state(q, me);
      }));
    }
    if (kind === "chat" && (req.method === "GET" || (req.method === "POST" && key))) {
      if (me.role !== "owner") throw fail(403, "Недостаточно прав.");
      const x = req.method === "POST" ? await body(req, 17e6) : null, files = { add: [], drop: [] };
      const r = await tenant(pool, me, (q) => chat(q, me, key, x ? x.item : url.searchParams.get("item"), url.searchParams.get("before"), x, files))
        .catch(async (e) => { await dropPhotos(files.add); throw e; });
      await dropPhotos(files.drop);
      return send(res, 200, r);
    }
    if (kind === "shot" && req.method === "GET") { // фото из переписки: «номер сообщения-номер фото», чужие сообщения база не отдаёт
      if (me.role !== "owner") throw fail(403, "Недостаточно прав.");
      const [, pos, n] = /^(\d{1,10})-([1-8])$/.exec(key) || [];
      const m = pos && (await tenant(pool, me, (q) => q.query("SELECT photos[$2::int] AS name FROM messages WHERE pos = $1", [int(pos), +n]))).rows[0];
      if (!m || !m.name) throw fail(404, "Нет такого фото.");
      return photo(res, m.name);
    }
    const write = req.method === "POST" && Object.hasOwn(save, kind), del = req.method === "DELETE" && (kind === "user" || Object.hasOwn(TABLES, kind));
    const log = req.method === "GET" && kind === "log";
    if (!write && !del && !log) throw fail(404, "Нет такого адреса.");
    // руководителю можно всё, мастеру — свои наряды, наблюдателю — только справочник
    if (!(me.role === "owner" || (me.role === "master" && write && kind === "order"))) throw fail(403, "Недостаточно прав.");
    if (log) {
      const p = url.searchParams, before = p.has("before") ? +p.get("before") : null;
      if (before !== null && !(Number.isInteger(before) && before > 0 && before < 2 ** 31)) throw fail(400, "Неверный номер записи.");
      return send(res, 200, (await tenant(pool, me, (q) => q.query(LOG, [before, p.has("order") ? id(p.get("order")) : null]))).rows);
    }
    const data = write && await body(req, kind === "import" ? 50e6 : kind === "item" ? 17e6 : 1e6); // 8 фото по 1,5 МБ в base64
    if (write && TABLES[kind]) id(data.id);
    const files = { add: [], drop: [] };
    const s = await tenant(pool, me, async (q) => {
      const userId = async () => ((await q.query("SELECT id::text FROM users WHERE login = $1", [str(data.login).toLowerCase()])).rows[0] || {}).id;
      let rec = del ? key : data.id || "";
      if (write && kind === "user") rec = await userId() || "";
      const was = await snap(q, kind, rec);
      if (write) await save[kind](q, data, me, files); else await remove(q, kind, key, url.searchParams.get("v"), files);
      if (write && kind === "user") rec = await userId();
      const now = kind === "import" ? { clients: data.clients.length, orders: data.orders.length, masters: data.masters.length, expenses: data.expenses.length } : await snap(q, kind, rec);
      await record(q, me, kind, rec, was, now);
      return state(q, me);
    }).catch(async (e) => {
      await dropPhotos(files.add);
      if (e.code === "23503") throw fail(409, del ? "Нельзя удалить: запись указана в заказ-нарядах." : "Клиент или мастер уже удалён.");
      if (e.code === "23505") throw fail(409, kind === "import" ? "В копии повторяются номера или записи." : "Запись уже сохранена.");
      if (e.code === "42501" && kind === "user") throw fail(409, "Этот логин уже занят."); // вход другого сервиса: база не дала его тронуть
      if (/^2[23]/.test(e.code || "")) throw fail(400, "Неверные данные.");
      throw e;
    });
    await dropPhotos(files.drop);
    send(res, 200, s);
  }

  function file(req, res, url) { // справочник открыт всем, данные кабинета закрывает api()
    let p; try { p = decodeURIComponent(url.pathname); } catch { p = ""; }
    if (p === "/") p = "/index.html";
    // только сам сайт: .git, server и остальное наружу не отдаём
    if (!/^\/(index\.html|catalog\.html|cabinet\.html|assets\/[\w.-]+|data\/data\.js)$/.test(p) || !/^(GET|HEAD)$/.test(req.method)) { res.writeHead(404); return res.end("404"); }
    fs.stat(path.join(ROOT, p), (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end("404"); }
      const h = { "Content-Type": (TYPES[path.extname(p)] || "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-cache", "ETag": `"${st.size}-${+st.mtime}"` };
      if (req.headers["if-none-match"] === h.ETag) { res.writeHead(304, h); return res.end(); }
      res.writeHead(200, { ...h, "Content-Length": st.size });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(path.join(ROOT, p)).on("error", () => res.destroy()).pipe(res);
    });
  }

  return http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'"); // остальная политика — в <meta> страниц: она действует и на GitHub Pages
    if (req.headers["x-forwarded-proto"] === "https") res.setHeader("Strict-Transport-Security", "max-age=31536000");
    try {
      const url = new URL(req.url, "http://x");
      if (url.pathname.startsWith("/api/")) await api(req, res, url); else file(req, res, url);
    } catch (e) {
      const known = e.status || (e instanceof URIError || e.code === "ERR_INVALID_URL" ? 400 : 0);
      if (!known) console.error(new Date().toISOString(), req.method, e.code || "", e.message); // без тел запросов: там данные клиентов
      if (res.headersSent) return res.destroy();
      send(res, known || 500, { error: e.status ? e.message : "Ошибка сервера. Данные не сохранены." }, e.status === 413 ? { Connection: "close" } : {});
    }
  });
}
const migrate = (pool) => pool.query(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));
// Таблицы создаёт администратор базы, а запросы идут от sto_app: даже удачная инъекция не прочтёт файлы сервера и не удалит таблицы.
// Пароль выводим из пароля администратора базы, чтобы не заводить второй секрет.
async function appPool(admin, url) {
  const u = new URL(url), pass = createHmac("sha256", decodeURIComponent(u.password)).update("sto_app").digest("hex");
  await admin.query(`ALTER ROLE sto_app PASSWORD '${pass}'`); // только hex, параметры ALTER ROLE не принимает
  u.username = "sto_app"; u.password = pass;
  const pool = new Pool({ connectionString: String(u) });
  pool.on("error", (e) => console.error("Postgres:", e.message)); // обрыв простаивающего соединения не должен ронять сервер
  return pool;
}
module.exports = { createApp, migrate, appPool };

if (require.main === module) {
  if (!process.env.DATABASE_URL) { console.error("Не задан DATABASE_URL"); process.exit(1); }
  const admin = new Pool({ connectionString: process.env.DATABASE_URL });
  migrate(admin).then(() => appPool(admin, process.env.DATABASE_URL)).then(async (pool) => {
    await admin.end();
    const port = +process.env.PORT || 8790;
    createApp(pool).listen(port, process.env.HOST || "127.0.0.1", () => console.log("Кабинет: http://localhost:" + port + "/cabinet.html"));
  }).catch((e) => { console.error("База недоступна:", e.message); process.exit(1); });
}
