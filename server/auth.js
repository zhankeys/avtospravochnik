"use strict";
const crypto = require("node:crypto");
const scrypt = require("node:util").promisify(crypto.scrypt);

async function hashPassword(pass) {
  const salt = crypto.randomBytes(16).toString("hex");
  return salt + ":" + (await scrypt(pass, salt, 64)).toString("hex");
}
async function checkPassword(pass, stored) {
  const [salt, hash] = stored.split(":");
  return crypto.timingSafeEqual(await scrypt(pass, salt, 64), Buffer.from(hash, "hex"));
}
const hashToken = (t) => crypto.createHash("sha256").update(t).digest("hex");
const newToken = () => crypto.randomBytes(32).toString("base64url");

// Создать пользователя или сменить ему пароль; старые входы при этом закрываются.
async function setUser(db, { login, pass, role, shopId, masterId }) {
  login = String(login || "").trim().toLowerCase();
  if (!/^[a-zа-яё0-9._@-]{2,60}$/.test(login)) throw Object.assign(new Error("Логин: от 2 символов, буквы, цифры, точка, дефис."), { status: 400 });
  if (typeof pass !== "string" || pass.length < 10 || pass.length > 200) throw Object.assign(new Error("Пароль: от 10 символов."), { status: 400 });
  // чужой сервис и вход руководителя не трогаем: иначе через форму сотрудника можно перехватить чужой вход
  const r = await db.query(
    `WITH u AS (
       INSERT INTO users (login, pass, role, shop_id, master_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (login) DO UPDATE SET pass = excluded.pass, role = excluded.role, master_id = excluded.master_id
         WHERE users.shop_id IS NOT DISTINCT FROM excluded.shop_id AND (users.role = 'owner') = (excluded.role = 'owner')
       RETURNING id)
     , s AS (DELETE FROM sessions WHERE user_id IN (SELECT id FROM u))
     SELECT id FROM u`, [login, await hashPassword(pass), role, shopId || null, masterId || null]);
  if (!r.rowCount) throw Object.assign(new Error("Этот логин уже занят."), { status: 409 });
}
async function tx(pool, fn) {
  const q = await pool.connect();
  try {
    await q.query("BEGIN");
    const r = await fn(q);
    await q.query("COMMIT");
    return r;
  } catch (e) { await q.query("ROLLBACK").catch(() => {}); throw e; } finally { q.release(); }
}
// Новый автосервис вместе с входом руководителя: либо оба, либо ничего.
const addShop = (pool, name, login, pass) => tx(pool, async (q) => {
  const shopId = (await q.query("INSERT INTO shops (name) VALUES ($1) RETURNING id", [name])).rows[0].id;
  await setUser(q, { login, pass, role: "owner", shopId });
  return shopId;
});
module.exports = { checkPassword, hashPassword, hashToken, newToken, setUser, addShop, tx };
