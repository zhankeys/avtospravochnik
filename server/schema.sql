-- Выполняется при каждом запуске сервера, поэтому только IF NOT EXISTS.
-- Один сервер — много автосервисов. Каждая строка принадлежит сервису (shop_id), границу держит сама база: см. конец файла.
CREATE TABLE IF NOT EXISTS shops (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL DEFAULT '',
  seq int NOT NULL DEFAULT 0,           -- последний выданный номер заказ-наряда
  closed boolean NOT NULL DEFAULT false, -- доступ закрыт администратором, данные на месте
  -- кому в сервисе видна барахолка: никому, руководителю, ему и мастерам, всем
  market text NOT NULL DEFAULT 'owner' CHECK (market IN ('none', 'owner', 'master', 'all'))
);
-- об автосервисе: показывается всем в карточках его товаров; поля — INFO в index.js
ALTER TABLE shops ADD COLUMN IF NOT EXISTS info jsonb NOT NULL DEFAULT '{"city": "", "address": "", "phone": "", "hours": "", "about": ""}';

CREATE TABLE IF NOT EXISTS clients (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  id text NOT NULL,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  version int NOT NULL DEFAULT 1,       -- растёт при каждой правке: защита от затирания чужих изменений
  pos bigint GENERATED ALWAYS AS IDENTITY, -- порядок добавления
  PRIMARY KEY (shop_id, id)
);
CREATE TABLE IF NOT EXISTS cars (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  client_id text NOT NULL,
  id text NOT NULL,
  pos int NOT NULL,
  plate text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  vin text NOT NULL DEFAULT '',
  PRIMARY KEY (shop_id, client_id, id),
  FOREIGN KEY (shop_id, client_id) REFERENCES clients ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS masters (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  id text NOT NULL,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  percent numeric NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  version int NOT NULL DEFAULT 1,
  pos bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (shop_id, id)
);
CREATE TABLE IF NOT EXISTS orders (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  id text NOT NULL,
  num int NOT NULL,
  date date NOT NULL,
  client_id text NOT NULL,
  car_id text NOT NULL DEFAULT '',      -- без внешнего ключа: авто могли удалить из карточки клиента
  car text NOT NULL DEFAULT '',         -- авто текстом из старых копий кабинета
  master_id text,
  status text NOT NULL CHECK (status IN ('Новый', 'В работе', 'Готов', 'Выдан')),
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (shop_id, id),
  UNIQUE (shop_id, num),
  FOREIGN KEY (shop_id, client_id) REFERENCES clients,
  FOREIGN KEY (shop_id, master_id) REFERENCES masters
);
CREATE INDEX IF NOT EXISTS orders_client ON orders (shop_id, client_id);
CREATE INDEX IF NOT EXISTS orders_master ON orders (shop_id, master_id);
CREATE TABLE IF NOT EXISTS order_lines (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  order_id text NOT NULL,
  pos int NOT NULL,
  type text NOT NULL CHECK (type IN ('Работа', 'Запчасть')),
  name text NOT NULL,
  qty numeric NOT NULL CHECK (qty >= 0),
  price numeric NOT NULL CHECK (price >= 0),
  PRIMARY KEY (shop_id, order_id, pos),
  FOREIGN KEY (shop_id, order_id) REFERENCES orders ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS payments (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  order_id text NOT NULL,
  pos int NOT NULL,
  date date NOT NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (shop_id, order_id, pos),
  FOREIGN KEY (shop_id, order_id) REFERENCES orders ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS expenses (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  id text NOT NULL,
  date date NOT NULL,
  title text NOT NULL,
  amount numeric NOT NULL CHECK (amount >= 0),
  version int NOT NULL DEFAULT 1,
  pos bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (shop_id, id)
);

-- Барахолка: товар принадлежит сервису, а видят его все через представление market (в конце файла)
CREATE TABLE IF NOT EXISTS items (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  id text NOT NULL,
  title text NOT NULL,
  descr text NOT NULL DEFAULT '',
  price numeric NOT NULL CHECK (price >= 0),
  phone text NOT NULL,
  photos text[] NOT NULL DEFAULT '{}',  -- имена файлов в папке фото
  created timestamptz NOT NULL DEFAULT now(),
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (shop_id, id)
);

-- Чат между сервисами: shop_id — кто написал, to_shop — кому. Видят только эти двое (правила в конце файла)
CREATE TABLE IF NOT EXISTS messages (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  id text NOT NULL,                     -- выдаёт браузер: повтор отправки после обрыва не даёт дубля
  pos int GENERATED ALWAYS AS IDENTITY UNIQUE,
  to_shop int NOT NULL REFERENCES shops,
  text text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  read boolean NOT NULL DEFAULT false,
  PRIMARY KEY (shop_id, id),
  CHECK (shop_id <> to_shop)
);
-- пусто — обычная переписка сервисов; «<номер продавца>-<номер товара>» — отдельный чат о товаре. Название храним: товар могут снять
ALTER TABLE messages ADD COLUMN IF NOT EXISTS item text NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS photos text[] NOT NULL DEFAULT '{}'; -- имена файлов, начинаются с «chat-»: как фото барахолки их не открыть
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_text_check, DROP CONSTRAINT IF EXISTS messages_body,
  ADD CONSTRAINT messages_body CHECK (text <> '' OR photos <> '{}');
CREATE INDEX IF NOT EXISTS messages_pair ON messages (shop_id, to_shop, pos);
CREATE INDEX IF NOT EXISTS messages_unread ON messages (to_shop, shop_id) WHERE NOT read;

CREATE TABLE IF NOT EXISTS users (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shop_id int REFERENCES shops,         -- NULL только у администратора сервера
  login text NOT NULL UNIQUE,           -- один на все сервисы: при входе сервис не спрашиваем
  pass text NOT NULL,                   -- scrypt: соль:хеш
  role text NOT NULL CHECK (role IN ('admin', 'owner', 'master', 'viewer')), -- администратор сервера, руководитель, мастер, наблюдатель
  master_id text,
  FOREIGN KEY (shop_id, master_id) REFERENCES masters ON DELETE CASCADE,
  CHECK ((role = 'master') = (master_id IS NOT NULL)),
  CHECK ((role = 'admin') = (shop_id IS NULL))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,          -- сам токен только в cookie
  user_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  expires timestamptz NOT NULL
);

-- Чаты с ИИ-помощником: у каждого входа свои, руководитель чужих не видит. Привязаны к входу, а не к сервису: помощник есть и у администратора
CREATE TABLE IF NOT EXISTS ai_chats (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id int NOT NULL DEFAULT current_setting('app.user')::int REFERENCES users ON DELETE CASCADE,
  car text NOT NULL,                    -- номер записи справочника, пусто — без машины
  title text NOT NULL,                  -- первый вопрос
  at timestamptz NOT NULL DEFAULT now(), -- последний ответ
  talk jsonb NOT NULL                   -- [{ q, text, rows, own, off }]
);
CREATE INDEX IF NOT EXISTS ai_chats_user ON ai_chats (user_id, at);

-- Журнал: кто, когда и что изменил. Только добавление; вход мастера могут удалить, поэтому логин текстом.
CREATE TABLE IF NOT EXISTS audit (
  shop_id int NOT NULL DEFAULT current_setting('app.shop')::int REFERENCES shops,
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  login text NOT NULL,
  kind text NOT NULL,
  key text NOT NULL DEFAULT '',
  before jsonb,                         -- NULL: запись создана
  after jsonb                           -- NULL: запись удалена
);
CREATE INDEX IF NOT EXISTS audit_key ON audit (shop_id, kind, key);

-- Изоляция сервисов. Запросы кабинета идут под ролью sto_cabinet (tenant() в index.js), и база сама
-- оставляет только строки сервиса из app.shop. Без app.shop запрос падает, а не показывает всё.
DO $$ BEGIN CREATE ROLE sto_cabinet NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['clients', 'cars', 'masters', 'orders', 'order_lines', 'payments', 'expenses', 'items', 'users', 'audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS shop ON %I', t);
    EXECUTE format('CREATE POLICY shop ON %I USING (shop_id = current_setting(''app.shop'')::int)', t);
  END LOOP;
END $$;
-- переписку видят оба сервиса, писать можно только от себя, отмечать прочитанным — только присланное себе
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS see ON messages;
CREATE POLICY see ON messages FOR SELECT USING (current_setting('app.shop')::int IN (shop_id, to_shop));
DROP POLICY IF EXISTS write ON messages;
CREATE POLICY write ON messages FOR INSERT WITH CHECK (shop_id = current_setting('app.shop')::int);
DROP POLICY IF EXISTS mark ON messages;
CREATE POLICY mark ON messages FOR UPDATE USING (to_shop = current_setting('app.shop')::int);
ALTER TABLE shops ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shop ON shops;
CREATE POLICY shop ON shops USING (id = current_setting('app.shop')::int);
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shop ON sessions;
CREATE POLICY shop ON sessions USING (user_id IN (SELECT id FROM users)); -- users здесь уже только своего сервиса
ALTER TABLE ai_chats ENABLE ROW LEVEL SECURITY; -- app.user ставит mine() в index.js
DROP POLICY IF EXISTS mine ON ai_chats;
CREATE POLICY mine ON ai_chats USING (user_id = current_setting('app.user')::int);
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_chats TO sto_cabinet;
GRANT SELECT, INSERT, UPDATE, DELETE ON clients, cars, masters, orders, order_lines, payments, expenses, items, users TO sto_cabinet;
GRANT SELECT, UPDATE ON shops TO sto_cabinet;
GRANT SELECT, DELETE ON sessions TO sto_cabinet;
GRANT SELECT, INSERT ON audit TO sto_cabinet; -- журнал только дополняется
GRANT SELECT, INSERT, UPDATE (read) ON messages TO sto_cabinet; -- отправленное не переписать и не удалить
-- Только здесь сервис видит чужое: представления читают таблицы в обход правил выше, поэтому
-- сюда — только то, что продавец сам показывает другим. Кому из сотрудников его отдавать, решает index.js.
CREATE OR REPLACE VIEW market AS
  SELECT i.shop_id, i.id, i.title, i.descr, i.price::float8 AS price, i.phone, i.photos, i.created, i.version, s.name AS shop, s.info
  FROM items i JOIN shops s ON s.id = i.shop_id WHERE NOT s.closed AND s.market <> 'none';
GRANT SELECT ON market TO sto_cabinet;
-- кому можно написать в чате: название и город
CREATE OR REPLACE VIEW partners AS SELECT id, name, info->>'city' AS city, closed FROM shops;
GRANT SELECT ON partners TO sto_cabinet;

-- Под этой ролью программа подключается к базе (appPool() в index.js). Прав администратора нет; данные кабинета
-- открываются только через SET ROLE sto_cabinet. Прямо — лишь то, что нужно входу, сессиям и администратору сервисов.
DO $$ BEGIN CREATE ROLE sto_app; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$;
ALTER ROLE sto_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
GRANT sto_cabinet TO sto_app WITH INHERIT FALSE, SET TRUE;
GRANT SELECT, INSERT, UPDATE ON users, shops TO sto_app;
GRANT SELECT, INSERT, DELETE ON sessions TO sto_app;
GRANT INSERT ON audit TO sto_app;
GRANT SELECT ON market TO sto_app;
