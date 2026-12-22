// Build bench: one Worker that serves the page and keeps lists and ticks in D1.
// Anyone can look. Changing anything needs the EDIT_KEY secret, typed once per device.
import page from "./index.html";
import seed from "./seed.txt";

const COOKIE = "__Host-bench";
const YEAR = 60 * 60 * 24 * 365;
let ready; // set up the tables once per isolate

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

const slug = (s) =>
  s.normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

async function setUp(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS armies (id TEXT PRIMARY KEY, position INTEGER NOT NULL, text TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS progress (army TEXT NOT NULL, unit TEXT NOT NULL, done INTEGER NOT NULL, PRIMARY KEY (army, unit))"),
    db.prepare("CREATE TABLE IF NOT EXISTS log (at INTEGER NOT NULL, army TEXT NOT NULL, unit TEXT NOT NULL, delta INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)"),
  ]);
  if (await db.prepare("SELECT 1 AS yes FROM meta WHERE key = 'seeded'").first()) return;
  const lists = seed.split(/^(?=# )/m).map((t) => t.trim()).filter(Boolean);
  await db.batch([
    ...lists.map((text, i) =>
      db.prepare("INSERT OR IGNORE INTO armies (id, position, text) VALUES (?, ?, ?)")
        .bind(slug(text.split("\n")[0].slice(2)), i, text)),
    db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('seeded', '1')"),
  ]);
}

async function hmac(key, message) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Both sides are fixed-length hex digests, so this takes the same time for any wrong answer.
function same(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % b.length);
  return diff === 0;
}

async function canEdit(request, env) {
  if (!env.EDIT_KEY) return false;
  const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)__Host-bench=([0-9a-f]{64})/);
  return !!m && same(m[1], await hmac(env.EDIT_KEY, "session"));
}

async function state(db, edit, env) {
  const [armies, progress, week] = await db.batch([
    db.prepare("SELECT id, text FROM armies ORDER BY position, id"),
    db.prepare("SELECT army, unit, done FROM progress"),
    db.prepare("SELECT army, SUM(delta) AS n FROM log WHERE at > ? GROUP BY army").bind(Date.now() - 7 * 864e5),
  ]);
  const done = {};
  for (const p of progress.results) (done[p.army] ??= {})[p.unit] = p.done;
  return {
    armies: armies.results,
    done,
    week: Object.fromEntries(week.results.map((r) => [r.army, r.n])),
    canEdit: edit,
    keySet: !!env.EDIT_KEY,
  };
}

async function api(request, env, url) {
  const db = env.DB;
  const path = url.pathname.slice(4);
  const method = request.method;
  const edit = await canEdit(request, env);

  if (path === "/state" && method === "GET") return json(await state(db, edit, env));

  // Everything below changes something: same-origin only.
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return json({ error: "Wrong origin" }, 403);
  const body = method === "DELETE" ? {} : await request.json().catch(() => ({}));

  if (path === "/unlock" && method === "POST") {
    if (!env.EDIT_KEY) return json({ error: "No edit key is set on the site yet." }, 503);
    const ok = same(await hmac("compare", String(body.key || "")), await hmac("compare", env.EDIT_KEY));
    if (!ok) return json({ error: "That key isn't right." }, 401);
    const session = await hmac(env.EDIT_KEY, "session");
    return json({ ok: true }, 200, {
      "set-cookie": `${COOKIE}=${session}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Strict`,
    });
  }

  if (!edit) return json({ error: "Locked" }, 401);

  if (path === "/progress" && method === "POST") {
    const army = String(body.army || "").slice(0, 80), unit = String(body.unit || "").slice(0, 120);
    const done = Math.trunc(Number(body.done));
    if (!army || !unit || !(done >= 0 && done <= 500)) return json({ error: "Bad tick" }, 400);
    const was = (await db.prepare("SELECT done FROM progress WHERE army = ? AND unit = ?").bind(army, unit).first())?.done ?? 0;
    if (was !== done) await db.batch([
      db.prepare("INSERT INTO progress (army, unit, done) VALUES (?, ?, ?) ON CONFLICT (army, unit) DO UPDATE SET done = excluded.done").bind(army, unit, done),
      db.prepare("INSERT INTO log (at, army, unit, delta) VALUES (?, ?, ?, ?)").bind(Date.now(), army, unit, done - was),
    ]);
    return json({ ok: true });
  }

  if (path === "/order" && method === "POST") {
    const ids = Array.isArray(body.ids) ? body.ids.slice(0, 200).map(String) : [];
    if (ids.length) await db.batch(ids.map((id, i) => db.prepare("UPDATE armies SET position = ? WHERE id = ?").bind(i, id)));
    return json({ ok: true });
  }

  const m = path.match(/^\/armies\/([a-z0-9-]{1,80})$/);
  if (m && method === "PUT") {
    const text = String(body.text || "").trim();
    if (!text.startsWith("# ") || text.length > 50000) return json({ error: "A list starts with a line like: # Army name" }, 400);
    await db.prepare("INSERT INTO armies (id, position, text) VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM armies), ?) ON CONFLICT (id) DO UPDATE SET text = excluded.text").bind(m[1], text).run();
    return json({ ok: true });
  }
  if (m && method === "DELETE") {
    await db.batch(["armies WHERE id", "progress WHERE army", "log WHERE army"].map((t) => db.prepare(`DELETE FROM ${t} = ?`).bind(m[1])));
    return json({ ok: true });
  }
  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        ready ??= setUp(env.DB);
        await ready;
        return await api(request, env, url);
      } catch (e) {
        ready = undefined;
        console.error(e);
        return json({ error: "The site couldn't reach its database." }, 500);
      }
    }
    if (url.pathname !== "/") return new Response("Not found", { status: 404 });
    return new Response(page, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    });
  },
};
