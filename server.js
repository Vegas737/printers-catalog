import express from "express";
import pg from "pg";

const { Pool } = pg;
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.static("public"));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("render.com")
    ? { rejectUnauthorized: false }
    : false,
});

const LOOKUPS = {
  brands: { table: "brands", fk: "brand_id" },
  printer_types: { table: "printer_types", fk: "type_id" },
  statuses: { table: "statuses", fk: "status_id" },
  locations: { table: "locations", fk: "location_id" },
};

function resolveLookup(key) {
  const cfg = LOOKUPS[key];
  if (!cfg) {
    const err = new Error("Недопустимая таблица справочника");
    err.status = 400;
    throw err;
  }
  return cfg;
}

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS brands (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS printer_types (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS statuses (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS locations (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS printers (
      id SERIAL PRIMARY KEY,
      model TEXT NOT NULL,
      brand_id INT NOT NULL REFERENCES brands(id),
      type_id INT NOT NULL REFERENCES printer_types(id),
      status_id INT NOT NULL REFERENCES statuses(id),
      location_id INT NOT NULL REFERENCES locations(id),
      price DOUBLE PRECISION NOT NULL,
      year INT NOT NULL
    );
    INSERT INTO brands (name) VALUES ('HP'), ('Canon'), ('Epson'), ('Brother'), ('Kyocera') ON CONFLICT (name) DO NOTHING;
    INSERT INTO printer_types (name) VALUES ('Лазерный'), ('Струйный'), ('Матричный') ON CONFLICT (name) DO NOTHING;
    INSERT INTO statuses (name) VALUES ('В наличии'), ('На складе'), ('В ремонте'), ('Списан') ON CONFLICT (name) DO NOTHING;
    INSERT INTO locations (name) VALUES ('Ауд. 101'), ('Ауд. 204'), ('Склад'), ('Бухгалтерия') ON CONFLICT (name) DO NOTHING;
  `);
}

async function getOrCreateId(client, lookupKey, name) {
  const { table } = resolveLookup(lookupKey);
  const clean = String(name ?? "").trim();
  const sel = await client.query(`SELECT id FROM ${table} WHERE name = $1 LIMIT 1`, [clean]);
  if (sel.rows.length) return sel.rows[0].id;
  const ins = await client.query(
    `INSERT INTO ${table} (name) VALUES ($1) RETURNING id`,
    [clean]
  );
  return ins.rows[0].id;
}

const BASE_SELECT = `
  SELECT p.id, p.model,
         p.brand_id AS "brandId", b.name AS brand,
         p.type_id AS "typeId", t.name AS type,
         p.status_id AS "statusId", s.name AS status,
         p.location_id AS "locationId", l.name AS location,
         p.price, p.year
  FROM printers p
  INNER JOIN brands b ON p.brand_id = b.id
  INNER JOIN printer_types t ON p.type_id = t.id
  INNER JOIN statuses s ON p.status_id = s.id
  INNER JOIN locations l ON p.location_id = l.id
`;

app.get("/api/printers", async (req, res, next) => {
  try {
    const q = req.query;
    const conditions = [];
    const params = [];
    const addLike = (col, val) => {
      if (val && String(val).trim()) {
        params.push(`%${String(val).trim()}%`);
        conditions.push(`${col} ILIKE $${params.length}`);
      }
    };
    addLike("p.model", q.model);
    addLike("b.name", q.brand);
    addLike("t.name", q.type);
    addLike("s.name", q.status);
    addLike("l.name", q.location);

    if (q.minPrice !== undefined && String(q.minPrice).trim() !== "") {
      const v = Number(String(q.minPrice).replace(",", "."));
      if (Number.isNaN(v)) return res.status(400).json({ error: "Некорректная Цена от" });
      params.push(v);
      conditions.push(`p.price >= $${params.length}`);
    }
    if (q.maxPrice !== undefined && String(q.maxPrice).trim() !== "") {
      const v = Number(String(q.maxPrice).replace(",", "."));
      if (Number.isNaN(v)) return res.status(400).json({ error: "Некорректная Цена до" });
      params.push(v);
      conditions.push(`p.price <= $${params.length}`);
    }
    if (q.minYear !== undefined && String(q.minYear).trim() !== "") {
      const v = Number(q.minYear);
      if (!Number.isInteger(v)) return res.status(400).json({ error: "Некорректный Год от" });
      params.push(v);
      conditions.push(`p.year >= $${params.length}`);
    }
    if (q.maxYear !== undefined && String(q.maxYear).trim() !== "") {
      const v = Number(q.maxYear);
      if (!Number.isInteger(v)) return res.status(400).json({ error: "Некорректный Год до" });
      params.push(v);
      conditions.push(`p.year <= $${params.length}`);
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const { rows } = await pool.query(`${BASE_SELECT} ${whereSql} ORDER BY p.id`, params);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

app.post("/api/printers", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { model, brand, type, status, location, price, year } = req.body;
    const maxYear = new Date().getFullYear() + 1;
    const parsedPrice = Number(String(price).replace(",", "."));
    const parsedYear = Number(year);

    if (!model?.trim() || !brand?.trim() || !type?.trim() || !status?.trim() || !location?.trim()) {
      return res.status(400).json({ error: "Введите модель и выберите значения из всех списков справочника." });
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      return res.status(400).json({ error: "Введите корректную цену." });
    }
    if (!Number.isInteger(parsedYear) || parsedYear < 1950 || parsedYear > maxYear) {
      return res.status(400).json({ error: "Введите корректный год выпуска." });
    }

    await client.query("BEGIN");
    const brandId = await getOrCreateId(client, "brands", brand);
    const typeId = await getOrCreateId(client, "printer_types", type);
    const statusId = await getOrCreateId(client, "statuses", status);
    const locationId = await getOrCreateId(client, "locations", location);

    const ins = await client.query(
      `INSERT INTO printers (model, brand_id, type_id, status_id, location_id, price, year)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [model.trim(), brandId, typeId, statusId, locationId, parsedPrice, parsedYear]
    );
    await client.query("COMMIT");
    res.status(201).json({ id: ins.rows[0].id });
  } catch (e) {
    await client.query("ROLLBACK");
    next(e);
  } finally {
    client.release();
  }
});

app.delete("/api/printers/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "Некорректный ID" });
    const r = await pool.query("DELETE FROM printers WHERE id = $1", [id]);
    res.json({ deleted: r.rowCount > 0 });
  } catch (e) {
    next(e);
  }
});

app.get("/api/lookups/:key", async (req, res, next) => {
  try {
    const { table } = resolveLookup(req.params.key);
    const { rows } = await pool.query(`SELECT id, name FROM ${table} ORDER BY id`);
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

app.post("/api/lookups/:key", async (req, res, next) => {
  try {
    const { table } = resolveLookup(req.params.key);
    const clean = String(req.body?.name ?? "").trim();
    if (!clean) {
      return res.json({ added: false, message: "Введите значение для справочника." });
    }
    const r = await pool.query(
      `INSERT INTO ${table} (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`,
      [clean]
    );
    res.json(
      r.rowCount > 0
        ? { added: true, message: "Запись добавлена в справочник." }
        : { added: false, message: "Такое значение уже есть в справочнике." }
    );
  } catch (e) {
    next(e);
  }
});

app.delete("/api/lookups/:key/:id", async (req, res, next) => {
  try {
    const { table, fk } = resolveLookup(req.params.key);
    const id = Number(req.params.id);
    const check = await pool.query(`SELECT COUNT(*)::int AS cnt FROM printers WHERE ${fk} = $1`, [id]);
    if (check.rows[0].cnt > 0) {
      return res.json({ deleted: false, message: "Нельзя удалить: запись используется в таблице принтеров." });
    }
    const del = await pool.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
    res.json(
      del.rowCount > 0
        ? { deleted: true, message: "Запись удалена из справочника." }
        : { deleted: false, message: "Запись не найдена." }
    );
  } catch (e) {
    next(e);
  }
});

app.use((err, _req, res, _next) => {
  res.status(err.status || 500).json({ error: err.message || "Ошибка сервера" });
});

const port = process.env.PORT || 3000;
initDb().then(() => app.listen(port, () => console.log(`Listening on ${port}`)));