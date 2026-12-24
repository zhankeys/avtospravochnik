// Нужен Postgres: TEST_DATABASE_URL, по умолчанию контейнер sto-cabinet-dev. База sto_test каждый раз создаётся заново.
"use strict";
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const { Pool } = require("pg");
process.env.PHOTOS = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "sto-photos-"));
const { createApp, migrate, appPool } = require("./index");
const { addShop, setUser } = require("./auth");

const ADMIN = process.env.TEST_DATABASE_URL || "postgres://postgres@127.0.0.1:5439/postgres";
const PASS = "test-password-1";
let asked, reply; // подставная модель ИИ-помощника: что ей отправили и что она ответит
let pool, low, server, base, ip = 0; // low — под ним работает сервер, pool — администратор базы

async function call(sid, method, url, data) {
  const r = await fetch(base + "/api/" + url, { method, headers: { ...(sid && { Cookie: "sid=" + sid }), ...(data && { "Content-Type": "application/json" }) }, body: data && JSON.stringify(data) });
  return { status: r.status, body: await r.json(), cookie: r.headers.get("set-cookie") };
}
async function login(name, pass = PASS) {
  const r = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0." + ++ip }, body: JSON.stringify({ login: name, pass }) });
  assert.equal(r.status, 200);
  return /sid=([\w-]+)/.exec(r.headers.get("set-cookie"))[1];
}
// удалённое авто (carId "gone"), авто текстом, копейки, пустой мастер — всё это есть в старых копиях
const fixture = () => ({
  seq: 7, shop: "Тест", info: { city: "Алматы", address: "Абая, 1", phone: "+7 727", hours: "9–19", about: "Ходовая" }, clients: [
    { id: "c1", name: "Клиент <1>", phone: "1", note: "", cars: [{ id: "a1", plate: "001AAA", model: "Cobalt", vin: "X" }] },
    { id: "c2", name: "Клиент 2", phone: "", note: "", cars: [] }],
  masters: [{ id: "m1", name: "Мастер 1", phone: "", percent: 40.5 }, { id: "m2", name: "Мастер 2", phone: "", percent: 0 }],
  orders: [
    { id: "o1", num: 3, date: "2026-12-01", clientId: "c1", carId: "a1", masterId: "m1", status: "В работе", lines: [{ type: "Работа", name: "Колодки", qty: 1.5, price: 1000.25 }], payments: [{ date: "2026-12-02", amount: 500 }] },
    { id: "o2", num: 9, date: "2026-12-31", clientId: "c2", carId: "gone", car: "Старое авто", masterId: "", status: "Новый", lines: [], payments: [] }],
  expenses: [{ id: "e1", date: "2026-01-01", title: "Аренда", amount: 0.1 }],
});
const strip = (d) => JSON.parse(JSON.stringify(d, (k, v) => (k === "version" ? undefined : v)));

before(async () => {
  const admin = new Pool({ connectionString: ADMIN });
  await admin.query("DROP DATABASE IF EXISTS sto_test WITH (FORCE)");
  await admin.query("CREATE DATABASE sto_test");
  await admin.end();
  const u = new URL(ADMIN); u.pathname = "/sto_test";
  pool = new Pool({ connectionString: String(u) });
  await migrate(pool); await migrate(pool); // повторный запуск безопасен
  low = await appPool(pool, String(u));
  server = createApp(low, (m) => (asked = m, reply));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  base = "http://127.0.0.1:" + server.address().port;
});
after(async () => { server.closeAllConnections(); server.close(); await low.end(); await pool.end(); fs.rmSync(process.env.PHOTOS, { recursive: true }); });

let shop, owner, m1;
beforeEach(async () => {
  await pool.query("TRUNCATE shops CASCADE");
  shop = await addShop(pool, "", "owner", PASS);
  owner = await login("owner");
  const r = await call(owner, "POST", "import", fixture());
  assert.equal(r.status, 200, r.body.error);
  assert.equal((await call(owner, "POST", "user", { role: "master", login: "m1", pass: PASS, masterId: "m1" })).status, 200);
  m1 = await login("m1");
});

test("копия переносится без потерь, номер продолжается с наибольшего", async () => {
  const { db } = (await call(owner, "GET", "state")).body, want = fixture();
  want.seq = 9; want.orders[0].car = "";
  assert.deepEqual(strip(db), want);
  const r = await call(owner, "POST", "order", { ...want.orders[1], id: "o3" });
  assert.equal(r.body.db.orders.find((o) => o.id === "o3").num, 10);
});
test("в непустую базу копия не загружается, ошибка в копии откатывает всё", async () => {
  assert.equal((await call(owner, "POST", "import", fixture())).status, 409);
  await pool.query("DELETE FROM orders; DELETE FROM clients; DELETE FROM masters; DELETE FROM expenses");
  const bad = fixture(); bad.expenses[0].date = "2026-02-31";
  assert.equal((await call(owner, "POST", "import", bad)).status, 400);
  assert.equal((await call(owner, "GET", "state")).body.db.clients.length, 0);
});
test("одновременные наряды получают разные номера", async () => {
  const o = fixture().orders[0];
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => call(owner, "POST", "order", { ...o, id: "p" + i })));
  assert.ok(rs.every((r) => r.status === 200));
  const { orders } = (await call(owner, "GET", "state")).body.db;
  assert.equal(new Set(orders.map((x) => x.num)).size, 14);
});
test("чужая правка не затирается, повтор создания не даёт дубля", async () => {
  const o = (await call(owner, "GET", "state")).body.db.orders[0];
  const both = await Promise.all([call(owner, "POST", "order", { ...o, status: "Готов" }), call(owner, "POST", "order", { ...o, payments: [] })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await call(owner, "DELETE", "order/o1?v=1")).status, 409);
  assert.equal((await call(owner, "POST", "client", { id: "c1", name: "Дубль", cars: [] })).status, 409);
});
test("клиента и мастера с нарядами не удалить", async () => {
  assert.equal((await call(owner, "DELETE", "client/c1?v=1")).status, 409);
  assert.equal((await call(owner, "DELETE", "master/m1?v=1")).status, 409);
  assert.equal((await call(owner, "DELETE", "master/m2?v=1")).status, 200);
  assert.equal((await call(owner, "DELETE", "order/o1?v=1")).status, 200);
  assert.equal((await call(owner, "DELETE", "client/c1?v=1")).status, 200);
});
test("мастер видит и меняет только своё", async () => {
  const s = (await call(m1, "GET", "state")).body;
  assert.deepEqual([s.db.orders.map((o) => o.id), s.db.clients.map((c) => c.id), s.db.masters.map((m) => m.id), s.db.expenses, s.users], [["o1"], ["c1"], ["m1"], [], null]);
  const o = s.db.orders[0];
  const r = await call(m1, "POST", "order", { ...o, status: "Готов", clientId: "c2", masterId: "m2", date: "2020-01-01", payments: [] });
  assert.equal(r.status, 200);
  const now = r.body.db.orders[0];
  assert.deepEqual([now.status, now.clientId, now.masterId, now.date, now.payments.length], ["Готов", "c1", "m1", "2026-12-01", 1]);
  assert.equal((await call(m1, "POST", "order", { ...fixture().orders[1], version: 1 })).status, 409); // чужой наряд
  assert.equal((await call(m1, "POST", "order", { ...o, id: "new", version: undefined })).status, 400); // новый
  for (const [m, u, d] of [["DELETE", "order/o1?v=2"], ["DELETE", "user/1"], ["POST", "expense", {}], ["POST", "client", {}], ["POST", "master", {}], ["POST", "import", {}], ["POST", "shop", {}], ["POST", "user", {}], ["GET", "log"]])
    assert.equal((await call(m1, m, u, d)).status, 403, m + " " + u);
});
test("вход: без сессии 401, выход и смена пароля закрывают сессию", async () => {
  assert.equal((await call(null, "GET", "state")).status, 401);
  assert.equal((await call("x".repeat(43), "GET", "state")).status, 401);
  assert.equal((await call(null, "POST", "import", {})).status, 401);
  await call(owner, "POST", "user", { role: "master", login: "m1", pass: PASS + "new", masterId: "m1" });
  assert.equal((await call(m1, "GET", "state")).status, 401);
  await call(owner, "POST", "logout");
  assert.equal((await call(owner, "GET", "state")).status, 401);
});
test("нельзя перехватить вход владельца или удалить его", async () => {
  assert.equal((await call(owner, "POST", "user", { role: "master", login: "OWNER", pass: PASS + "x", masterId: "m1" })).status, 409);
  assert.equal((await call(owner, "POST", "user", { role: "owner", login: "boss2", pass: PASS })).status, 400);
  const { users } = (await call(owner, "GET", "state")).body;
  assert.equal((await call(owner, "DELETE", "user/" + users.find((u) => u.role === "owner").id)).status, 409);
  await login("owner");
});
test("подбор пароля останавливается, cookie закрыта от скриптов", async () => {
  const go = (pass) => fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "9.9.9.9" }, body: JSON.stringify({ login: "owner", pass }) });
  const ok = await go(PASS);
  assert.match(ok.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
  for (let i = 0; i < 10; i++) assert.equal((await go("wrong")).status, 403);
  assert.equal((await go(PASS)).status, 429);
});
test("cookie без Secure только на localhost: иначе Safari теряет вход", async () => {
  const at = (host) => new Promise((ok, no) => { // fetch не даёт менять Host
    const r = http.request(base + "/api/login", { method: "POST", headers: { Host: host, "Content-Type": "application/json", "X-Forwarded-For": "10.0.1.1" } }, (x) => { x.resume(); ok([].concat(x.headers["set-cookie"]).join()); });
    r.on("error", no); r.end(JSON.stringify({ login: "owner", pass: PASS }));
  });
  for (const h of ["localhost", "localhost:8790"]) assert.match(await at(h), /HttpOnly; SameSite=Strict/);
  for (const h of ["sto.example.kz", "localhost.evil.kz", "evil.kz:8790"]) assert.match(await at(h), /HttpOnly; Secure; SameSite=Strict/);
});
test("неверные данные отклоняются", async () => {
  const o = fixture().orders[0];
  for (const bad of [{ id: "x' onclick='" }, { date: "2026-02-30" }, { status: "Взломан" }, { lines: [{ type: "<b>", name: "x", qty: 1, price: 1 }] }, { payments: [{ date: "2026-01-01", amount: -5 }] }, { lines: [{ type: "Работа", name: "x", qty: "1", price: 1 }] }])
    assert.equal((await call(owner, "POST", "order", { ...o, id: "n1", ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await call(owner, "GET", "state")).body.db.seq, 9); // номер не потрачен
  assert.equal((await call(owner, "POST", "constructor", {})).status, 404);
});
test("наружу отдаётся только сайт", async () => {
  // fetch сам убирает «..», поэтому путь шлём как есть
  const get = (p, sid = "") => new Promise((ok, no) => http.get({ port: server.address().port, host: "127.0.0.1", path: p, headers: { Cookie: "sid=" + sid } }, (r) => { r.resume(); ok(r.statusCode); }).on("error", no));
  for (const p of ["/cabinet.html", "/assets/cabinet.js"]) assert.equal(await get(p), 200, p);
  for (const p of ["/.git/config", "/server/.env", "/server/index.js", "/AGENTS.md", "/assets/../.git/config", "/assets/%2e%2e/.git/config", "/assets/..%2f.git%2fconfig", "/assets/", "/%"]) assert.notEqual(await get(p), 200, p);
});
test("журнал: кто и что изменил, без паролей и пустых сохранений", async () => {
  const o = (await call(m1, "GET", "state")).body.db.orders[0];
  await call(m1, "POST", "order", { ...o, lines: [{ ...o.lines[0], price: 1200 }] });
  await call(m1, "POST", "order", { ...o, version: 2, lines: [{ ...o.lines[0], price: 1200 }] }); // без изменений
  assert.equal((await call(m1, "POST", "order", { ...o, status: "Выдан" })).status, 409); // отклонено: в журнал не попадает
  await call(owner, "DELETE", "order/o1?v=3");
  const log = (await call(owner, "GET", "log?order=o1")).body;
  assert.deepEqual(log.map((x) => [x.login, x.before && x.before.lines[0].price, x.after && x.after.lines[0].price]), [["owner", 1200, null], ["m1", 1000.25, 1200]]);
  assert.equal(log[0].before.client, "Клиент <1>");
  await call(owner, "POST", "client", { id: "c9", name: "Новый", cars: [] });
  await call(owner, "POST", "shop", { shop: "Другое" });
  await call(owner, "POST", "user", { role: "master", login: "m1", pass: PASS + "2", masterId: "m1" });
  const all = (await call(owner, "GET", "log")).body;
  assert.deepEqual(all.map((x) => x.kind), ["user", "shop", "client", "order", "order", "user", "import"]);
  assert.ok(!JSON.stringify(all).includes(PASS));
  assert.deepEqual((await call(owner, "GET", "log?before=" + all[4].id)).body.map((x) => x.id), [all[5].id, all[6].id]);
  assert.equal((await call(owner, "GET", "log?before=x")).status, 400);
});

test("справочник открыт всем без входа, кабинет — нет; наблюдателю данные закрыты", async () => {
  assert.equal((await call(owner, "POST", "user", { role: "viewer", login: "look", pass: PASS })).status, 200);
  const v = await login("look");
  for (const p of ["/", "/index.html", "/catalog.html", "/data/data.js", "/cabinet.html"]) assert.equal((await fetch(base + p, { redirect: "manual" })).status, 200, p);
  for (const u of ["state", "log", "market", "photo/x"]) assert.equal((await call(null, "GET", u)).status, 401, u);
  const s = (await call(v, "GET", "state")).body;
  assert.deepEqual([s.me.role, s.db.orders, s.db.clients, s.db.masters, s.db.expenses, s.users], ["viewer", [], [], [], [], null]);
  const o = fixture().orders[0];
  for (const [m, u, d] of [["POST", "order", { ...o, version: 1 }], ["POST", "order", { ...o, id: "n" }], ["DELETE", "order/o1?v=1"], ["POST", "client", {}], ["POST", "master", {}], ["POST", "expense", {}], ["POST", "user", {}], ["POST", "shop", {}], ["POST", "import", {}], ["GET", "log"]])
    assert.equal((await call(v, m, u, d)).status, 403, m + " " + u);
  // мастера можно сделать наблюдателем: старый вход закрывается, наряды больше не видны
  assert.equal((await call(owner, "POST", "user", { role: "viewer", login: "m1", pass: PASS })).status, 200);
  assert.equal((await call(m1, "GET", "state")).status, 401);
  assert.deepEqual((await call(await login("m1"), "GET", "state")).body.db.orders, []);
});
test("автосервисы не видят и не меняют данные друг друга, даже при одинаковых номерах записей", async () => {
  await addShop(pool, "Второй", "owner2", PASS);
  const other = await login("owner2");
  assert.equal((await call(other, "GET", "state")).body.db.orders.length, 0);
  assert.equal((await call(other, "POST", "import", fixture())).status, 200); // те же id, что в первом сервисе
  assert.equal((await call(other, "POST", "user", { role: "master", login: "m2", pass: PASS, masterId: "m2" })).status, 200);
  const all = async () => [(await call(other, "GET", "state")).body, (await call(other, "GET", "log")).body];
  const was = await all(), m2 = was[0].users.find((u) => u.login === "m2").id;
  const f = fixture(), ok = async (m, u, d) => assert.equal((await call(owner, m, u, d)).status, 200, m + " " + u);
  await ok("POST", "client", { ...f.clients[0], name: "Чужой", cars: [], version: 1 });
  await ok("POST", "master", { ...f.masters[0], percent: 99, version: 1 });
  await ok("POST", "expense", { ...f.expenses[0], amount: 77, version: 1 });
  await ok("POST", "order", { ...f.orders[0], lines: [], payments: [], version: 1 });
  await ok("POST", "order", { ...f.orders[1], id: "o3" });
  await ok("POST", "shop", { shop: "Первый" });
  await ok("DELETE", "order/o3?v=1"); await ok("DELETE", "order/o1?v=2"); await ok("DELETE", "order/o2?v=1");
  await ok("DELETE", "client/c1?v=2"); await ok("DELETE", "expense/e1?v=2"); await ok("DELETE", "master/m2?v=1");
  // чужой вход не перехватить и не удалить
  assert.equal((await call(owner, "POST", "user", { role: "viewer", login: "m2", pass: PASS + "x" })).status, 409);
  assert.equal((await call(owner, "DELETE", "user/" + m2)).status, 409);
  assert.deepEqual(await all(), was);
  await login("m2");
  // ссылка на запись, которая есть только в другом сервисе
  assert.equal((await call(owner, "POST", "order", { ...f.orders[0], id: "x", masterId: "m2" })).status, 409);
  assert.ok(!JSON.stringify((await call(owner, "GET", "log")).body).includes("owner2"));
});
test("граница держится в самой базе: без сервиса запрос падает, журнал не переписать", async () => {
  const q = await pool.connect();
  try {
    await q.query("BEGIN; SET LOCAL ROLE sto_cabinet");
    await assert.rejects(q.query("SELECT * FROM clients"));
    await q.query("ROLLBACK; BEGIN; SET LOCAL ROLE sto_cabinet");
    await q.query("SELECT set_config('app.shop', $1, true)", [String(shop)]);
    await assert.rejects(q.query("DELETE FROM audit"), { code: "42501" });
    await q.query("ROLLBACK");
    const open = await q.query("SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND NOT relrowsecurity");
    assert.deepEqual(open.rows, []); // новую таблицу без правила доступа не забыть
  } finally { await q.query("ROLLBACK"); q.release(); }
});
test("новый автосервис не создаётся наполовину", async () => {
  await assert.rejects(addShop(pool, "Третий", "owner", PASS), { status: 409 });
  await assert.rejects(addShop(pool, "Третий", "short", "123"), { status: 400 });
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM shops")).rows[0].n, 1);
  await setUser(pool, { login: "owner", pass: PASS + "z", role: "owner", shopId: shop });
  await login("owner", PASS + "z");
});

test("администратор заводит автосервисы, меняет пароль руководителю, закрывает доступ; данных клиентов не видит", async () => {
  await setUser(pool, { login: "root", pass: PASS, role: "admin" });
  const root = await login("root");
  const made = await call(root, "POST", "newshop", { name: "Новый", login: "boss", pass: PASS });
  assert.equal(made.status, 200);
  assert.deepEqual(made.body.shops.map((s) => [s.name, s.owner, s.staff, s.closed]), [["Тест", "owner", 1, false], ["Новый", "boss", 0, false]]);
  assert.ok(!("db" in made.body) && !JSON.stringify(made.body).includes("Клиент"));
  for (const x of [{ name: "Х", login: "m1", pass: PASS }, { name: "Х", login: "root", pass: PASS }]) assert.equal((await call(root, "POST", "newshop", x)).status, 409);
  assert.equal((await call(root, "POST", "newshop", { name: " ", login: "b3", pass: PASS })).status, 400);
  for (const [m, u] of [["POST", "client"], ["POST", "order"], ["POST", "import"], ["POST", "user"], ["POST", "constructor"], ["GET", "log"], ["DELETE", "user/1"]])
    assert.equal((await call(root, m, u, m === "POST" ? {} : undefined)).status, 404, u);
  // сотрудникам сервиса это закрыто, вход администратора не перехватить
  for (const sid of [owner, m1]) for (const u of ["newshop", "ownerpass", "access"]) assert.ok([403, 404].includes((await call(sid, "POST", u, { id: shop, closed: true, pass: PASS })).status));
  assert.equal((await call(owner, "POST", "user", { role: "viewer", login: "root", pass: PASS })).status, 409);
  // новый пароль: старый вход закрыт, запись видна руководителю в журнале
  assert.equal((await call(root, "POST", "ownerpass", { id: shop, pass: PASS + "n" })).status, 200);
  assert.equal((await call(owner, "GET", "state")).status, 401);
  const again = await login("owner", PASS + "n");
  assert.deepEqual((await call(again, "GET", "log")).body[0].login, "root");
  // закрытый сервис: не войти и не продолжить; соседний работает; после открытия всё на месте
  const boss = await login("boss");
  assert.equal((await call(root, "POST", "access", { id: shop, closed: true })).status, 200);
  for (const sid of [again, m1]) assert.equal((await call(sid, "GET", "state")).status, 401);
  assert.equal((await call(null, "POST", "login", { login: "m1", pass: PASS })).status, 403);
  assert.equal((await call(boss, "GET", "state")).status, 200);
  assert.equal((await call(root, "POST", "access", { id: shop, closed: false })).status, 200);
  assert.equal((await call(m1, "GET", "state")).body.db.orders.length, 1);
  assert.equal((await call(root, "POST", "access", { id: 999999, closed: true })).status, 404);
});
test("руководитель меняет свой пароль, только зная старый", async () => {
  const go = (sid, old, pass) => call(sid, "POST", "password", { old, pass });
  assert.equal((await go(owner, "wrong", PASS + "n")).status, 403);
  assert.equal((await go(owner, PASS, "short")).status, 400);
  assert.equal((await go(m1, PASS, PASS + "n")).status, 404);
  assert.equal((await go(owner, PASS, PASS + "n")).status, 200);
  assert.equal((await call(owner, "GET", "state")).status, 401);
  const now = await login("owner", PASS + "n"), log = (await call(now, "GET", "log")).body;
  assert.deepEqual([log[0].kind, log[0].after.login], ["user", "owner"]);
  assert.ok(!JSON.stringify(log).includes(PASS));
  for (let i = 0; i < 10; i++) assert.equal((await go(now, "wrong", PASS)).status, 403);
  assert.equal((await go(now, PASS + "n", PASS)).status, 429);
});

test("барахолка: чужие товары видны, но меняет их только продавец; видимость задаёт администратор", async () => {
  const jpg = (n) => Buffer.from([0xff, 0xd8, 0xff, n]).toString("base64"), files = () => fs.readdirSync(process.env.PHOTOS).length;
  const photo = (sid, p) => fetch(base + "/api/photo/" + p, { headers: sid ? { Cookie: "sid=" + sid } : {} });
  await setUser(pool, { login: "root", pass: PASS, role: "admin" });
  await addShop(pool, "Второй", "owner2", PASS);
  await call(owner, "POST", "user", { role: "viewer", login: "look", pass: PASS });
  const root = await login("root"), other = await login("owner2"), v = await login("look");
  const item = { id: "i1", title: "Подъёмник", descr: "б/у", price: 1500.5, phone: "+7 700", photos: [jpg(1), jpg(2)] };
  assert.equal((await call(owner, "POST", "item", item)).status, 200);
  assert.equal(files(), 2);
  const seen = (await call(other, "GET", "market")).body;
  assert.deepEqual(seen.map((g) => [g.title, g.price, g.shop, g.mine, g.photos.length]), [["Подъёмник", 1500.5, "Тест", false, 2]]);
  const [p1, p2] = seen[0].photos;
  // данные продавца идут в карточку и обновляются в уже выставленных товарах; лишних полей не хранится
  assert.deepEqual(seen[0].info, fixture().info);
  assert.equal((await call(owner, "POST", "shop", { shop: "Тест", info: { city: "Астана", role: "admin" } })).status, 200);
  assert.deepEqual((await call(other, "GET", "market")).body[0].info, { city: "Астана", address: "", phone: "", hours: "", about: "" });
  assert.equal((await call(other, "GET", "state")).body.db.info.city, "");
  const edit = (await call(owner, "GET", "log")).body[0];
  assert.deepEqual([edit.kind, edit.before.city, edit.after.city], ["shop", "Алматы", "Астана"]);
  assert.equal((await call(owner, "POST", "shop", { shop: "Тест", info: { city: "я".repeat(101) } })).status, 400);
  const r = await photo(other, p1);
  assert.deepEqual([r.status, r.headers.get("content-type"), (await r.arrayBuffer()).byteLength], [200, "image/jpeg", 4]);
  // чужой товар не изменить и не снять; тот же id в другом сервисе — это другой товар, чужое фото к нему не привязать
  assert.equal((await call(other, "POST", "item", { ...item, version: 1, photos: [] })).status, 409);
  assert.equal((await call(other, "DELETE", "item/i1?v=1")).status, 409);
  assert.equal((await call(other, "POST", "item", { ...item, photos: [p1] })).status, 400);
  assert.equal((await call(other, "POST", "item", { ...item, title: "Свой", photos: [] })).status, 200);
  // отклонённая запись не оставляет файлов
  for (const bad of [{ photos: [jpg(3), Buffer.from("<svg>").toString("base64")] }, { photos: [jpg(3)], price: -1 }, { photos: [jpg(3)], title: "" }, { photos: Array(9).fill(jpg(3)) }, { photos: [jpg(3), "../../x"] }, { photos: [p1, p1] }])
    assert.equal((await call(owner, "POST", "item", { ...item, version: 1, ...bad })).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.equal((await call(owner, "POST", "item", { ...item, version: 7, photos: [jpg(3)] })).status, 409);
  assert.equal(files(), 2);
  // правка: одно фото оставили, одно убрали, одно добавили
  assert.equal((await call(owner, "POST", "item", { ...item, version: 1, photos: [p2, jpg(4)] })).status, 200);
  assert.deepEqual([files(), (await photo(owner, p1)).status, (await photo(owner, p2)).status], [2, 404, 200]);
  // видимость
  const who = async () => { const a = []; for (const s of [owner, m1, v]) a.push((await call(s, "GET", "market")).status); return a; };
  const level = async (level) => assert.equal((await call(root, "POST", "market", { id: shop, level })).status, 200);
  assert.deepEqual(await who(), [200, 403, 403]);
  assert.equal((await photo(m1, p2)).status, 403); assert.equal((await photo(null, p2)).status, 401);
  await level("master"); assert.deepEqual(await who(), [200, 200, 403]);
  await level("all"); assert.deepEqual(await who(), [200, 200, 200]);
  for (const s of [m1, v]) assert.equal((await call(s, "POST", "item", { ...item, id: "z" })).status, 403);
  await level("none"); assert.deepEqual(await who(), [403, 403, 403]);
  assert.equal((await call(owner, "POST", "item", { ...item, id: "z" })).status, 403);
  assert.deepEqual((await call(other, "GET", "market")).body.map((g) => g.title), ["Свой"]); // и товары этого сервиса скрыты
  assert.equal((await call(root, "POST", "market", { id: shop, level: "constructor" })).status, 400);
  await level("owner");
  assert.equal((await call(owner, "POST", "market", { id: shop, level: "all" })).status, 404);
  // администратор снимает товар: фото удалены, запись в журнале продавца
  assert.equal((await call(root, "GET", "market")).body.length, 2);
  assert.equal((await call(root, "POST", "unlist", { shopId: shop, id: "i1", version: 2 })).status, 200);
  assert.equal(files(), 0);
  const log = (await call(owner, "GET", "log")).body[0];
  assert.deepEqual([log.login, log.kind, log.before.goods, log.after], ["root", "item", "Подъёмник", null]);
  assert.equal((await call(other, "DELETE", "item/i1?v=1")).status, 200);
});
test("чат: переписку видят только двое, чужое не подделать, непрочитанное считается", async () => {
  await setUser(pool, { login: "root", pass: PASS, role: "admin" });
  const two = await addShop(pool, "Второй", "owner2", PASS), three = await addShop(pool, "Третий", "owner3", PASS);
  const root = await login("root"), b = await login("owner2"), c = await login("owner3");
  const say = (sid, to, text, id = "x" + Math.random().toString(36).slice(2)) => call(sid, "POST", "chat/" + to, { id, text });
  const unread = async (sid) => (await call(sid, "GET", "state")).body.me.unread;
  const first = (await call(owner, "GET", "chat")).body;
  assert.deepEqual([first.partners.map((p) => p.name), first.chats], [["Второй", "Третий"], []]);
  assert.equal((await say(owner, two, " Есть домкрат? <b> ", "k1")).status, 200);
  assert.deepEqual((await say(owner, two, "Есть домкрат? <b>", "k1")).body.map((m) => [m.text, m.mine]), [["Есть домкрат? <b>", true]]); // повтор после обрыва — без дубля
  await say(owner, two, "Второе");
  assert.deepEqual([await unread(b), await unread(c), await unread(owner)], [2, 0, 0]);
  const { partners, chats: [row] } = (await call(b, "GET", "chat")).body, from = partners.find((p) => p.id === shop);
  assert.deepEqual([row.id, row.item, from.name, from.city, row.text, row.mine, row.unread], [shop, "", "Тест", "Алматы", "Второе", false, 2]);
  assert.deepEqual((await call(b, "GET", "chat/" + shop)).body.map((m) => m.mine), [false, false]);
  assert.equal(await unread(b), 0);
  assert.deepEqual((await say(b, shop, "Есть")).body.map((m) => m.text), ["Есть домкрат? <b>", "Второе", "Есть"]);
  assert.equal(await unread(owner), 1);
  // третий не видит ничего и не может писать от чужого имени
  assert.deepEqual((await call(c, "GET", "chat/" + shop)).body, []);
  assert.deepEqual((await call(c, "GET", "chat")).body.chats, []);
  const q = await pool.connect();
  try {
    const as = async (n) => { await q.query("ROLLBACK; BEGIN; SET LOCAL ROLE sto_cabinet"); await q.query("SELECT set_config('app.shop', $1, true)", [String(n)]); };
    await as(three); assert.equal((await q.query("SELECT 1 FROM messages")).rowCount, 0);
    await assert.rejects(q.query("INSERT INTO messages (shop_id, id, to_shop, text) VALUES ($1, 'z', $2, 'подделка')", [two, shop]), { code: "42501" });
    await as(shop); assert.equal((await q.query("UPDATE messages SET read = false WHERE shop_id = $1", [shop])).rowCount, 0); // своё прочитанным отмечает только получатель
    await as(shop); await assert.rejects(q.query("UPDATE messages SET text = 'другое'"), { code: "42501" });
    await as(shop); await assert.rejects(q.query("DELETE FROM messages"), { code: "42501" });
  } finally { await q.query("ROLLBACK"); q.release(); }
  // кому нельзя и что нельзя
  for (const s of [m1, root]) assert.ok([403, 404].includes((await call(s, "GET", "chat")).status));
  assert.equal((await call(null, "GET", "chat")).status, 401);
  for (const to of [shop, 999999]) assert.equal((await say(owner, to, "а")).status, 404);
  for (const to of ["abc", "0", "99999999999"]) assert.equal((await say(owner, to, "а")).status, 400);
  for (const t of ["", "  ", "я".repeat(2001), 5]) assert.equal((await say(owner, two, t)).status, 400);
  // отключённому не написать, но переписка на месте
  await call(root, "POST", "access", { id: two, closed: true });
  assert.equal((await say(owner, two, "а")).status, 409);
  assert.deepEqual((await call(owner, "GET", "chat")).body.partners.map((p) => [p.name, p.closed]), [["Второй", true], ["Третий", false]]);
  assert.deepEqual((await call(c, "GET", "chat")).body.partners.map((p) => p.name), ["Тест"]); // с кем не переписывались — отключённого не видно
  // длинная переписка листается назад, поток сообщений останавливается
  await pool.query("INSERT INTO messages (shop_id, id, to_shop, text, at) SELECT $1, 'l' || n, $2, n::text, now() - interval '1 day' FROM generate_series(1, 60) n", [three, shop]);
  const last = (await call(owner, "GET", "chat/" + three)).body;
  assert.deepEqual([last.length, last[49].text], [50, "60"]);
  assert.equal((await call(owner, "GET", "chat/" + three + "?before=" + last[0].pos)).body.length, 10);
  const got = []; for (let i = 0; i < 31; i++) got.push((await say(c, shop, "спам")).status);
  assert.deepEqual([got.filter((x) => x === 200).length, got[30]], [30, 429]);
});
test("чат о товаре отдельно от обычной переписки, начинает его только покупатель", async () => {
  const two = await addShop(pool, "Второй", "owner2", PASS), three = await addShop(pool, "Третий", "owner3", PASS);
  const b = await login("owner2"), c = await login("owner3");
  const item = (sid, id, title, photos = []) => call(sid, "POST", "item", { id, title, descr: "", price: 1, phone: "1", photos });
  const photos = async (sid) => (await call(sid, "GET", "chat")).body.chats.map((x) => x.photo);
  const say = (sid, to, text, item) => call(sid, "POST", "chat/" + to, { id: "x" + Math.random().toString(36).slice(2), text, item });
  const chats = async (sid) => (await call(sid, "GET", "chat")).body.chats.map((x) => [x.id, x.item, x.title, x.text, x.unread]);
  assert.equal((await item(b, "i1", "Пресс", [Buffer.from([255, 216, 255, 1]).toString("base64")])).status, 200);
  assert.equal((await item(owner, "i1", "Домкрат")).status, 200); // тот же номер у другого сервиса
  const press = two + "-i1", jack = shop + "-i1";
  await say(owner, two, "Привет");
  assert.deepEqual((await say(owner, two, "Продаёте?", press)).body.map((m) => m.text), ["Продаёте?"]);
  assert.equal((await say(b, shop, "Беру", jack)).status, 200);
  assert.deepEqual(await chats(b), [[shop, jack, "Домкрат", "Беру", 0], [shop, press, "Пресс", "Продаёте?", 1], [shop, "", "", "Привет", 1]]);
  const [jackPhoto, pressPhoto, plain] = await photos(owner).then((l) => [l[0], l[1], l[2]]);
  assert.deepEqual([jackPhoto, plain], [null, null]);
  assert.equal(pressPhoto, (await call(owner, "GET", "market")).body.find((g) => g.title === "Пресс").photos[0]); // первое фото объявления
  await call(b, "GET", "chat/" + shop + "?item=" + press); // прочитан только открытый чат
  assert.deepEqual((await chats(b)).map((x) => x[4]), [0, 0, 1]);
  // отметки «прочитано»: отправитель видит их, когда собеседник открыл чат; ответ сам по себе — не прочтение
  const marks = async (sid, to, item) => (await call(sid, "GET", "chat/" + to + "?item=" + item)).body.filter((m) => m.mine).map((m) => m.read);
  assert.deepEqual([await marks(owner, two, press), await marks(owner, two, "")], [[true], [false]]);
  await say(owner, two, "Ещё вопрос", press);
  await say(b, shop, "Отвечаю", press);
  assert.deepEqual(await marks(owner, two, press), [true, false]);
  assert.equal((await call(b, "GET", "chat")).body.chats.find((x) => x.item === press).read, true); // последнее — своё, его прочитали строкой выше
  // сняли с продажи: начатый чат живёт, новый не начать
  assert.equal((await call(b, "DELETE", "item/i1?v=1")).status, 200);
  assert.equal((await say(b, shop, "Продан", press)).status, 200);
  assert.deepEqual(await photos(owner), [null, null, null]); // файл удалён вместе с товаром
  assert.deepEqual((await chats(owner)).find((x) => x[1] === press), [two, press, "Пресс", "Продан", 1]);
  assert.equal((await say(c, two, "Ещё есть?", press)).status, 404);
  // о чужом для собеседника товаре и о своём первым не написать
  assert.equal((await say(c, two, "а", jack)).status, 404);
  assert.equal((await say(owner, three, "а", jack)).status, 404);
  for (const x of ["i1", "1-", "1-<b>", 5, "9999999999-i1"]) assert.equal((await say(owner, two, "а", x)).status, 400);
  assert.deepEqual(await chats(c), []);
});
test("фото в чате: видят только двое, повтор и отказ не оставляют лишних файлов", async () => {
  const two = await addShop(pool, "Второй", "owner2", PASS); await addShop(pool, "Третий", "owner3", PASS);
  const b = await login("owner2"), c = await login("owner3");
  const jpg = (n) => Buffer.from([0xff, 0xd8, 0xff, n]).toString("base64"), files = () => fs.readdirSync(process.env.PHOTOS);
  const say = (sid, to, x) => call(sid, "POST", "chat/" + to, { id: "x" + Math.random().toString(36).slice(2), text: "", ...x });
  const shot = async (sid, key) => { const r = await fetch(base + "/api/shot/" + key, { headers: sid ? { Cookie: "sid=" + sid } : {} }); return [r.status, [...new Uint8Array(await r.arrayBuffer())]]; };
  const start = files().length;
  const sent = await say(owner, two, { id: "k1", photos: [jpg(1), jpg(2)] }); // можно без текста
  assert.equal(sent.status, 200);
  const [{ pos, photos, text }] = sent.body;
  assert.deepEqual([photos, text, files().length - start], [2, "", 2]);
  assert.equal((await say(owner, two, { id: "k1", photos: [jpg(1), jpg(2)] })).body.length, 1); // повтор после обрыва
  assert.equal(files().length - start, 2);
  assert.deepEqual((await call(b, "GET", "chat")).body.chats.map((x) => [x.photos, x.unread]), [[2, 1]]);
  for (const s of [owner, b]) assert.deepEqual(await shot(s, pos + "-2"), [200, [0xff, 0xd8, 0xff, 2]]);
  // посторонним, без входа, мастеру и по адресу фото барахолки — нет
  for (const [s, code] of [[c, 404], [null, 401], [m1, 403]]) assert.equal((await shot(s, pos + "-1"))[0], code);
  const name = files().find((f) => f.startsWith("chat-")).replace(".jpg", "");
  assert.equal((await call(c, "GET", "photo/" + name)).status, 404);
  for (const k of [pos + "-3", pos + "-9", "x-1", "9999999999-1", "..%2F1-1"]) assert.ok([400, 404].includes((await shot(owner, k))[0]), k);
  // отказы: ничего не остаётся ни в базе, ни в папке
  for (const bad of [{}, { photos: [] }, { photos: "нет" }, { photos: [5] }, { photos: [jpg(1), Buffer.from("<svg>").toString("base64")] }, { photos: Array(9).fill(jpg(1)) }, { photos: [name] }]) assert.equal((await say(owner, two, bad)).status, 400);
  assert.equal(files().length - start, 2);
  // суточный предел
  await pool.query("INSERT INTO messages (shop_id, id, to_shop, text, photos) SELECT $1, 'd', $2, '', array_agg('chat-' || n) FROM generate_series(1, 97) n", [shop, two]);
  assert.equal((await say(owner, two, { photos: [jpg(1), jpg(2)] })).status, 429);
  assert.equal((await say(owner, two, { photos: [jpg(1)] })).status, 200);
});

/* ---------- Защита: каждая проверка — попытка взлома ---------- */
const tryLogin = (login, pass, addr) => fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": addr }, body: JSON.stringify({ login, pass }) }).then((r) => r.status);

test("подбор пароля: свой удачный вход не обнуляет счётчик, смена адресов не спасает", async () => {
  await addShop(pool, "Чужой", "thief", PASS);
  let wrong = 0;
  for (let i = 0; i < 30; i++) { // девять попыток на чужой вход, потом свой вход, и снова
    if (i % 10 === 9) await tryLogin("thief", PASS, "10.9.0.1");
    else if (await tryLogin("owner", "wrong-password", "10.9.0.1") === 403) wrong++;
  }
  assert.ok(wrong <= 10, "прошло попыток: " + wrong);
  const codes = [];
  for (let n = 0; n < 130; n += 26) codes.push(...await Promise.all(Array.from({ length: 26 }, (x, i) => tryLogin("nobody", "wrong-password", "10.8.0." + (n + i)))));
  assert.ok(codes.filter((c) => c === 403).length <= 100, "со многих адресов прошло: " + codes.filter((c) => c === 403).length);
  assert.equal(await tryLogin("thief", PASS, "10.7.0.1"), 200); // остальным вход открыт
});
test("инъекции: код в любом поле остаётся текстом, в адресе — отказ", async () => {
  const evil = "'); DROP TABLE clients; -- \"<img src=x onerror=alert(1)>${7*7}\\";
  assert.equal((await call(owner, "POST", "client", { id: "z1", name: evil, phone: evil, note: evil, cars: [{ id: "k", plate: evil, model: evil, vin: evil }] })).status, 200);
  const r = await call(owner, "POST", "shop", { shop: evil, info: { city: evil, about: evil } });
  const c = r.body.db.clients.find((x) => x.id === "z1");
  assert.deepEqual([c.name, c.note, c.cars[0].vin, r.body.db.shop, r.body.db.info.city, r.body.db.clients.length], [evil, evil, evil, evil, evil, 3]);
  const q = encodeURIComponent("1' OR '1'='1"), json = { "$ne": 1 };
  for (const [m, u, d] of [["GET", "log?order=" + q], ["GET", "log?before=" + q], ["GET", "chat/" + q], ["GET", "chat/1?item=" + q], ["DELETE", "client/" + q + "?v=1"], ["DELETE", "client/c1?v=" + q], ["DELETE", "user/" + q],
    ["POST", "client", { id: evil, name: "x", cars: [] }], ["POST", "client", { id: "q", name: json, cars: [] }], ["POST", "client", { id: json, name: "x", cars: [] }], ["POST", "login", { login: json, pass: json }], ["GET", "photo/..%2F..%2Fetc%2Fpasswd"], ["GET", "shot/..%2F1"]]) {
    const s = (await call(owner, m, u, d)).status;
    assert.ok(s >= 400 && s < 500, m + " " + u + " → " + s);
  }
  // имена встроенных свойств JavaScript вместо раздела
  for (const k of ["constructor", "__proto__", "toString", "hasOwnProperty"]) for (const m of ["GET", "POST", "DELETE"]) assert.equal((await call(owner, m, k + "/x?v=1", m === "POST" ? {} : undefined)).status, 404, m + " " + k);
  assert.equal((await call(owner, "POST", "client", JSON.parse('{"id":"p1","name":"x","cars":[],"__proto__":{"role":"admin"}}'))).status, 200);
  for (const p of ["/server/.env", "/.git/config", "/assets/..%2fserver/.env", "/%2e%2e/etc/passwd", "/assets/../server/index.js", "/server/demo-login.txt"]) assert.equal((await fetch(base + p)).status, 404, p);
});
test("запрос с чужого сайта не проходит, заголовки защиты на месте", async () => {
  for (const [m, u] of [["POST", "logout"], ["DELETE", "expense/e1?v=1"]]) for (const site of ["cross-site", "same-site"])
    assert.equal((await fetch(base + "/api/" + u, { method: m, headers: { Cookie: "sid=" + owner, "Sec-Fetch-Site": site } })).status, 403, m + " " + site);
  const own = await fetch(base + "/api/state", { headers: { Cookie: "sid=" + owner, "Sec-Fetch-Site": "same-origin" } });
  assert.match(own.headers.get("content-security-policy") || "", /default-src 'none'/);
  const page = await fetch(base + "/cabinet.html", { headers: { "X-Forwarded-Proto": "https" } });
  assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  assert.match(page.headers.get("strict-transport-security") || "", /max-age=\d{7,}/);
  for (const f of ["index", "catalog", "cabinet"]) { // политика в самой странице действует и на GitHub Pages
    const html = await (await fetch(base + "/" + f + ".html")).text();
    assert.match(html, /http-equiv="Content-Security-Policy" content="[^"]*script-src 'self';/, f);
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)|\son\w+=|javascript:/i, f + ": код внутри страницы");
  }
  assert.doesNotMatch(await (await fetch(base + "/assets/cabinet.js")).text(), /javascript:/);
});
test("пределы держатся и при одновременных запросах", async () => {
  const two = await addShop(pool, "Второй", "owner2", PASS);
  const r = await Promise.all(Array.from({ length: 45 }, (x, i) => call(owner, "POST", "chat/" + two, { id: "r" + i, text: "спам" })));
  assert.equal(r.filter((x) => x.status === 200).length, 30);
  assert.equal((await call(owner, "POST", "client", { id: "big", name: "x", cars: Array.from({ length: 1001 }, (x, i) => ({ id: "a" + i })) })).status, 400);
});
test("сервер работает с базой без прав администратора", async () => {
  const me = (await low.query("SELECT current_user AS u, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user")).rows[0];
  assert.deepEqual(me, { u: "sto_app", rolsuper: false, rolcreaterole: false, rolcreatedb: false });
  for (const sql of ["COPY (SELECT 1) TO PROGRAM 'id'", "SELECT pg_read_file('/etc/passwd')", "DROP TABLE clients", "DELETE FROM audit", "UPDATE audit SET login = 'x'", "SELECT * FROM pg_authid", "SET ROLE postgres", "SELECT * FROM clients", "SELECT * FROM messages"])
    await assert.rejects(low.query(sql), { code: "42501" }, sql);
});
test("ИИ-помощник: только про авто, строки из базы, свои числа помечены, данные кабинета не уходят", async () => {
  const ask = (sid, q, id = "chevrolet-cobalt") => call(sid, "POST", "ask", { id, q });
  assert.equal((await ask(null, "масло")).status, 401);
  assert.equal((await ask(m1, "масло", "нет-такой")).status, 404);
  assert.equal((await ask(m1, " ")).status, 400);
  for (const x of [{ auto: false, rows: [1], answer: "Стих про весну" }, { rows: [1], answer: "Стих про весну" }]) { // не про авто или неясно — отказ без текста модели
    reply = x;
    const no = (await ask(m1, "ошибка р0300")).body;
    assert.equal(no.off, true); assert.deepEqual(no.rows, []); assert.doesNotMatch(no.text, /весну/);
  }
  let r;
  const text = asked[1].content;
  for (const secret of ["Клиент <1>", "001AAA", "Мастер 1", "Абая"]) assert.ok(!text.includes(secret), secret);
  assert.match(text, /Коды ошибок \| P0300/); // русская «р» в коде понятна
  const n = +/^(\d+)\. Моменты затяжки \| Гайка передней ступицы \| 200–250/m.exec(text)[1];
  reply = { auto: true, rows: [n, n, 99999, "1"], answer: "Гайка ступицы — 200–250 Н·м [" + n + "] (строки 3, 5–7)." };
  r = (await ask(m1, "момент ступицы")).body;
  assert.equal(r.text, "Гайка ступицы — 200–250 Н·м."); assert.equal(r.own, false);
  assert.deepEqual(r.rows.map((x) => [x.name, x.value]), [["Гайка передней ступицы", "200–250 Н·м"]]);
  reply = { auto: true, rows: [n], answer: "Да, 90 Н·м" };
  r = (await ask(m1, "ступица 90 Нм?")).body;
  assert.equal(r.own, true); assert.equal(r.rows[0].value, "200–250 Н·м"); // чужое число помечено, рядом верное из базы
  reply = { auto: true, rows: [], answer: "Проверьте стойки стабилизатора." };
  r = (await ask(m1, "стучит", "")).body; // без машины
  assert.equal(r.own, true); assert.match(r.text, /стабилизатора/);
  let last; for (let i = 0; i < 20; i++) last = await ask(m1, "ещё");
  assert.equal(last.status, 429);
});
test("ИИ-помощник без ключа выключен, кабинет работает", async () => {
  await assert.rejects(require("./ask").cloudru([], ""), { status: 503 });
  const r = await call(null, "GET", "ask");
  assert.equal(r.status, 200); assert.equal(r.body.signed, false);
});
test("чаты с ИИ: сохраняются, модель видит прошлое этого чата, чужие не открыть даже руководителю", async () => {
  const ask = (sid, d) => call(sid, "POST", "ask", d), say = (answer, auto = true) => { reply = { auto, rows: [], answer }; };
  say("Проверьте опоры\0 \ud800"); // такое база в jsonb не примет, если не почистить
  const a = (await ask(m1, { q: "стучит спереди" })).body;
  assert.ok(a.chat);
  say("", false); await ask(m1, { chat: a.chat, q: "сварить борщ" });
  say("Тогда втулки"); await ask(m1, { chat: a.chat, q: "а на холодную?" });
  assert.match(asked[1].content, /стучит спереди[^]*Проверьте опоры[^]*а на холодную/); assert.doesNotMatch(asked[1].content, /борщ/);
  await ask(m1, { id: "chevrolet-cobalt", q: "другой чат" });
  assert.doesNotMatch(asked[1].content, /стучит спереди/); // чаты не смешиваются
  const all = (await call(m1, "GET", "ask/all")).body;
  assert.deepEqual(all.map((c) => [c.title, c.car]), [["другой чат", "chevrolet-cobalt"], ["стучит спереди", ""]]);
  assert.deepEqual((await call(m1, "GET", "ask/" + a.chat)).body.talk.map((m) => [m.q, !!m.off]), [["стучит спереди", false], ["сварить борщ", true], ["а на холодную?", false]]);
  // чужое: руководитель того же сервиса, без входа, мусор в адресе
  assert.deepEqual((await call(owner, "GET", "ask/all")).body, []);
  assert.equal((await call(owner, "GET", "ask/" + a.chat)).status, 404);
  assert.equal((await call(owner, "DELETE", "ask/" + a.chat)).status, 404);
  assert.equal((await ask(owner, { chat: a.chat, q: "x" })).status, 404);
  assert.equal((await call(null, "GET", "ask/all")).status, 401);
  assert.equal((await call(m1, "GET", "ask/1%20or%201=1")).status, 400);
  // ошибка модели чат не портит, удалённый чат не воскресает
  reply = { auto: true, rows: [], answer: "" };
  assert.equal((await ask(m1, { chat: a.chat, q: "сбой" })).status, 503);
  assert.equal((await call(m1, "GET", "ask/" + a.chat)).body.talk.length, 3);
  assert.equal((await call(m1, "DELETE", "ask/" + a.chat)).status, 200);
  say("ответ"); assert.equal((await ask(m1, { chat: a.chat, q: "ещё" })).status, 404);
  // администратор без сервиса тоже может, вместе с входом уходят и чаты
  await setUser(pool, { login: "root", pass: PASS, role: "admin" });
  assert.equal((await ask(await login("root"), { q: "масло" })).status, 200);
  assert.equal((await call(owner, "DELETE", "master/m1?v=1")).status, 409); // у мастера есть наряды
  await pool.query("DELETE FROM users WHERE login IN ('m1', 'root')");
  assert.equal((await pool.query("SELECT 1 FROM ai_chats")).rowCount, 0);
});
test("ИИ-помощник: число из примечания или кода не считается данными справочника, длинный список не обрезается", async () => {
  const { createAsk } = require("./ask");
  let rows, answer, lines;
  const ask = createAsk(require("node:path").join(__dirname, "../data/data.js"), async (m) => (lines = m[1].content.split("\n"), { auto: true, rows, answer }));
  const own = async (name, text) => {
    rows = []; answer = "x"; await ask("chevrolet-cobalt", "момент");
    rows = [+lines.find((l) => l.includes("Моменты затяжки | " + name)).split(".")[0]]; answer = text;
    return (await ask("chevrolet-cobalt", "момент")).own;
  };
  assert.equal(await own("Колёсные гайки", "Затяните моментом 140 Н·м"), false);
  assert.equal(await own("Колёсные гайки", "Затяните моментом 11 Н·м"), true); // в примечании «стр. 11-10»
  assert.equal(await own("Болт тормозного диска", "Затяните моментом 4 Н·м"), true); // «Ravon R4»
  assert.equal(await own("Направляющие штифты", "Затяните моментом 93 Н·м"), true); // код J93 в самом значении
  assert.equal(await own("Направляющие штифты", "Для J93 — 28 Н·м"), false);
  rows = Array.from({ length: 30 }, (_, i) => i + 1); answer = "Вот все";
  assert.equal((await ask("chevrolet-cobalt", "все")).rows.length, 30);
});
test("Cloud.ru: при перегрузке повторяет, лишнее вокруг JSON отбрасывает, непонятный ответ — ошибка", async (t) => {
  const { cloudru } = require("./ask"), say = (content, status = 200) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status });
  let queue = []; const pauses = [];
  t.mock.method(globalThis, "fetch", async () => queue.shift());
  const wait = globalThis.setTimeout; // чужие таймеры (pg, fetch) не трогаем
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...x) => (ms === 4e3 || ms === 8e3 ? (pauses.push(ms), setImmediate(fn)) : wait(fn, ms, ...x)));
  const good = '{"auto":true,"rows":[1],"answer":"1. А\\n2. Б"}', want = { auto: true, rows: [1], answer: "1. А\n2. Б" };
  queue = [say("", 429), say("Вот ответ:\n```json\n" + good + "\n```\nУдачи!")];
  assert.deepEqual(await cloudru([], "k"), want); assert.deepEqual(pauses, [4000]);
  queue = [say(good)]; assert.deepEqual(await cloudru([], "k"), want);
  for (const bad of ["не знаю", "", null]) { queue = [say(bad)]; await assert.rejects(cloudru([], "k"), { status: 503 }); }
  queue = [say("", 429), say("", 429), say("", 429)]; await assert.rejects(cloudru([], "k"), /перегружен/);
});
