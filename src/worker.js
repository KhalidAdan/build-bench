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

// Hours and names. The page reads these keys as they are.
const DEFAULTS = { name1: "", name2: "", hours1: 4, hours2: 4, gap: 0, foot: 20, hero: 45, mount: 30, bike: 40, vehicle: 150, monster: 180 };

// Every write moves the version on, so an open page can ask "anything new?" by reading one row.
const bump = (db) => db.prepare("INSERT INTO meta (key, value) VALUES ('version', '1') ON CONFLICT (key) DO UPDATE SET value = CAST(value AS INTEGER) + 1");

// A batch is one transaction. These fail it on purpose when something isn't as the device last saw it.
const CHANGED = /NOT NULL constraint failed: meta\.value/;
const stop = "INSERT INTO meta (key, value) SELECT 'guard', NULL WHERE NOT EXISTS ";
const sameArmy = (db, id, text) => db.prepare(stop + "(SELECT 1 FROM armies WHERE id = ? AND text = ?)").bind(id, text);
const sameSettings = (db, value) => db.prepare(stop + "(SELECT 1 FROM meta WHERE key = 'settings' AND value = ?)").bind(value);
async function commit(db, statements) {
  try { await db.batch([...statements, bump(db)]); return true } catch (e) { if (CHANGED.test(String(e))) return false; throw e }
}

async function setUp(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS armies (id TEXT PRIMARY KEY, position INTEGER NOT NULL, text TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS progress (army TEXT NOT NULL, unit TEXT NOT NULL, done INTEGER NOT NULL, PRIMARY KEY (army, unit))"),
    db.prepare("CREATE TABLE IF NOT EXISTS log (at INTEGER NOT NULL, army TEXT NOT NULL, unit TEXT NOT NULL, delta INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)"),
  ]);
  await upgrade(db);
  if (await db.prepare("SELECT 1 AS yes FROM meta WHERE key = 'seeded'").first()) return;
  const lists = seed.split(/^(?=# )/m).map((t) => t.trim()).filter(Boolean);
  await db.batch([
    ...lists.map((text, i) =>
      db.prepare("INSERT OR IGNORE INTO armies (id, position, text) VALUES (?, ?, ?)")
        .bind(slug(text.split("\n")[0].slice(2)), i, text)),
    db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('seeded', '1')"),
  ]);
}

// Adds the calendar's tables and columns once. Ticks logged before this ran were mostly old builds being
// caught up on, so they stay ticked but out of the daily history. Grand Cathay was started after the site.
async function upgrade(db) {
  const has = () => db.prepare("SELECT 1 AS yes FROM meta WHERE key = 'calendar'").first();
  if (await has()) return;
  try {
    await db.batch([
      db.prepare("ALTER TABLE log ADD COLUMN op TEXT"),
      db.prepare("ALTER TABLE log ADD COLUMN day TEXT"),
      db.prepare("ALTER TABLE log ADD COLUMN who INTEGER"),
      db.prepare("ALTER TABLE log ADD COLUMN earlier INTEGER NOT NULL DEFAULT 0"),
      db.prepare("UPDATE log SET earlier = 1 WHERE army <> 'grand-cathay'"),
      db.prepare("CREATE INDEX log_unit ON log (army, unit)"),
      db.prepare("CREATE INDEX log_op ON log (op)"),
      db.prepare("CREATE TABLE ops (id TEXT PRIMARY KEY, at INTEGER NOT NULL, delta INTEGER NOT NULL, fresh INTEGER NOT NULL DEFAULT 1)"),
      db.prepare("CREATE TABLE weeks (who INTEGER NOT NULL, week TEXT NOT NULL, hours REAL NOT NULL, PRIMARY KEY (who, week))"),
      db.prepare("CREATE TABLE time (id TEXT PRIMARY KEY, at INTEGER NOT NULL, who INTEGER, army TEXT NOT NULL, unit TEXT NOT NULL, day TEXT, minutes REAL NOT NULL)"),
      db.prepare("INSERT INTO meta (key, value) VALUES ('settings', ?)").bind(JSON.stringify(DEFAULTS)),
      db.prepare("INSERT INTO meta (key, value) VALUES ('calendar', '1')"),
    ]);
  } catch (e) {
    if (!(await has())) throw e; // another copy of the Worker got there first
  }
}

/* Reading lists. This must number units exactly as parse() in index.html does, because ticks hang off those ids.
   A unit's "{week or group}" and "@Name" never count towards its id, whatever they say, so planning can't lose ticks. */
const DATES = /^(\d{4}-\d\d?-\d\d?)(?:\s+to\s+(\d{4}-\d\d?-\d\d?))?\s*/i;
const DETAIL = /^(game|start|due|points|note|builder):\s*(.*)$/i;
// The part of a unit line before its first "|", split around "@Name". The figure can come before or after it.
const UNIT_BY = /^(.*?\S)(\s+@)(\S[^@]*?)(\s*(?:(?:\[[^\]]*\]|\{[^}]*\})\s*)*)$/;
const SLOT = /\s*\{[^}]*\}/g;

function read(text) {
  const lines = text.split("\n"), steps = [], units = {}, seen = {}, rows = [];
  let step;
  lines.forEach((raw, at) => {
    const l = raw.trim();
    if (!l) return;
    if (/^##/.test(l)) return void steps.push(step = { at, line: l, key: "" });
    if (/^#\s*.+$/.test(l) || (!step && DETAIL.test(l))) return;
    const head = l.replace(/^[-*•]\s+/, "").split("|")[0].replace(SLOT, "").trim(), c = /^(\d+)\s*[x×]?\s+(.+)$/.exec(head);
    const name = (c ? c[2] : head).replace(/\s*\[[a-z]+\]/i, "").replace(/\s*\[(?:[a-z]+\s+)?\d+(?:\.\d+)?\s*h\]/i, "").replace(/\s+@\S[^@]*$/, "");
    if (!name) return;
    let id = slug(name) || "unit";
    seen[id] = (seen[id] || 0) + 1;
    if (seen[id] > 1) id += "-" + seen[id];
    if (!step) steps.push(step = { at, line: "", key: "" });
    step.key ||= id;
    units[id] = Math.min(200, Math.max(1, c ? +c[1] : 1));
    rows.push({ at, id, line: l });
  });
  return { lines, steps, units, rows };
}

// The "@Name" at the end of a heading, if it's one of the two builders or "both".
function owner(title, names) {
  const m = /(?:^|\s)@(\S[^@]*)$/.exec(title);
  return m && ["both", ...names].some((n) => n && n.toLowerCase() === m[1].trim().toLowerCase()) ? m : null;
}
function bare(line, names) {
  const title = line.replace(/^##\s*/, "").replace(DATES, "").trim(), m = owner(title, names);
  return (m ? title.slice(0, m.index) : title).trim();
}

// Swaps one heading and touches nothing else. A step is found by its first unit, whose id never changes with dates.
function setHeading(text, key, was, now, names) {
  const { lines, steps } = read(text), i = steps.findIndex((s) => s.key === key), s = steps[i];
  if (!s || s.line !== was || bare(was, names) !== bare(now, names)) return null;
  if (!was) lines.splice(s.at, 0, now);
  else if (!now) { if (i) return null; lines.splice(s.at, 1) }
  else lines[s.at] = lines[s.at].replace(was, () => now);
  return lines.join("\n");
}

// Swaps one unit's line, if only its week, group or builder is different.
function setUnit(text, id, was, now) {
  const { lines, rows, units } = read(text), u = rows.find((x) => x.id === id);
  const plain = (l) => { const cut = l.indexOf("|"), head = (cut < 0 ? l : l.slice(0, cut)).replace(SLOT, "").replace(UNIT_BY, "$1$4"); return head.replace(/\s+/g, " ").trim() + (cut < 0 ? "" : l.slice(cut)) };
  if (!u || u.line !== was || plain(was) !== plain(now)) return null;
  lines[u.at] = lines[u.at].replace(was, () => now);
  const next = lines.join("\n");
  return JSON.stringify(read(next).units) === JSON.stringify(units) ? next : null;
}

function renameBuilders(text, from, to) {
  const swap = (n) => { const i = from.findIndex((x) => x && x.toLowerCase() === n.trim().toLowerCase()); return i < 0 ? n : to[i] };
  const { lines, steps, rows } = read(text), top = steps.length ? steps[0].at : lines.length;
  for (let i = 0; i < top; i++) { const m = /^(\s*builder:\s*)(.*?)(\s*)$/i.exec(lines[i]); if (m) lines[i] = m[1] + swap(m[2]) + m[3] }
  for (const s of steps) {
    const m = s.line && owner(s.line, from);
    if (m) lines[s.at] = lines[s.at].replace(s.line, () => s.line.slice(0, m.index) + m[0].replace(m[1], () => swap(m[1])));
  }
  for (const { at } of rows) {
    const cut = lines[at].indexOf("|"), head = cut < 0 ? lines[at] : lines[at].slice(0, cut), m = UNIT_BY.exec(head);
    if (m) lines[at] = m[1] + m[2] + swap(m[3]) + m[4] + lines[at].slice(head.length);
  }
  return lines.join("\n");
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

async function state(db, edit, env, seen) {
  const head = { canEdit: edit, keySet: !!env.EDIT_KEY };
  const version = async () => Number((await db.prepare("SELECT value FROM meta WHERE key = 'version'").first())?.value || 0);
  if (seen !== null && Number(seen) === (await version())) return { ...head, same: true };
  const [armies, progress, history, weeks, time, meta] = await db.batch([
    db.prepare("SELECT id, text FROM armies ORDER BY position, id"),
    db.prepare("SELECT army, unit, done FROM progress"),
    db.prepare("SELECT day, CASE WHEN day IS NULL THEN at END AS at, who, army, unit, SUM(delta) AS n FROM log WHERE earlier = 0 GROUP BY 1, 2, 3, 4, 5 HAVING SUM(delta) <> 0"),
    db.prepare("SELECT who, week, hours FROM weeks"),
    db.prepare("SELECT id, who, army, unit, day, minutes FROM time ORDER BY at"),
    db.prepare("SELECT key, value FROM meta WHERE key IN ('version', 'settings')"),
  ]);
  const done = {}, m = Object.fromEntries(meta.results.map((r) => [r.key, r.value]));
  for (const p of progress.results) (done[p.army] ??= {})[p.unit] = p.done;
  return {
    ...head, version: Number(m.version || 0), settings: { ...DEFAULTS, ...JSON.parse(m.settings || "{}") },
    armies: armies.results, done, history: history.results, weeks: weeks.results, time: time.results,
    week: {}, // pages opened before the calendar launched still look for this
  };
}

const text = (v, max) => String(v ?? "").slice(0, max);
const who = (v) => (v === 1 || v === 2 ? v : null);
const isDay = (v) => /^\d{4}-\d\d-\d\d$/.test(v || "");
const isId = (v) => /^[a-z0-9-]{8,64}$/i.test(v || "");
const moved = (what) => json({ error: what || "That changed on another device.", changed: true }, 409);

// One tick is a change, not a total, so two people's ticks add up. "op" is made once by the device: sending it
// again does nothing. The ops row holds what was really applied after keeping the count between 0 and the squad's size.
async function tick(db, b) {
  const army = text(b.army, 80), unit = text(b.unit, 120), op = text(b.op, 64), undo = text(b.undo, 64), delta = Math.trunc(Number(b.delta)) || 0;
  if (!isId(op) || !army || !unit || Math.abs(delta) > 200 || (undo ? !isId(undo) : !delta || !isDay(b.day))) return json({ error: "Bad tick" }, 400);
  const row = await db.prepare("SELECT text FROM armies WHERE id = ?").bind(army).first(), size = row && read(row.text).units[unit];
  if (!size) return json({ error: "That unit isn't in the list any more.", gone: true }, 410);
  const now = Date.now(), fresh = "(SELECT delta FROM ops WHERE id = ?1 AND fresh = 1)";
  const make = undo
    // Taking back my own tick removes only what still stands of it, so a model someone else already unticked isn't taken twice.
    ? [db.prepare(`INSERT OR IGNORE INTO ops (id, at, delta) SELECT ?1, ?2, CASE WHEN o.delta > 0
          THEN -MAX(0, MIN(o.delta, p.done, ?5, (SELECT COALESCE(SUM(l.delta), 0) FROM log l JOIN log x ON x.op = ?6 AND l.army = x.army AND l.unit = x.unit AND l.day IS x.day AND l.who IS x.who AND l.earlier = x.earlier)))
          ELSE MIN(-o.delta, ?5 - MIN(p.done, ?5)) END
          FROM ops o, progress p WHERE o.id = ?6 AND p.army = ?3 AND p.unit = ?4`).bind(op, now, army, unit, size, undo),
       db.prepare(`INSERT INTO log (at, army, unit, delta, op, day, who, earlier)
          SELECT ?2, ?3, ?4, s * MIN(n, want - (cum - n)), ?1, day, who, earlier FROM (
            SELECT day, who, earlier, ABS(delta) AS n, -SIGN(delta) AS s, SUM(ABS(delta)) OVER (ORDER BY rowid) AS cum, ABS(${fresh}) AS want
            FROM log WHERE op = ?5 AND army = ?3 AND unit = ?4)
          WHERE cum - n < want`).bind(op, now, army, unit, undo)]
    : [db.prepare(`INSERT OR IGNORE INTO ops (id, at, delta) SELECT ?1, ?2, MAX(-MIN(done, ?5), MIN(?6, ?5 - MIN(done, ?5))) FROM progress WHERE army = ?3 AND unit = ?4`).bind(op, now, army, unit, size, delta),
       db.prepare(`INSERT INTO log (at, army, unit, delta, op, day, who, earlier) SELECT ?2, ?3, ?4, ${fresh}, ?1, ?5, ?6, ?7 WHERE ${fresh} > 0`).bind(op, now, army, unit, b.day, who(b.who), b.earlier ? 1 : 0),
       // Unticking takes models off the days they were logged on, newest first, so no day ever goes below zero.
       db.prepare(`INSERT INTO log (at, army, unit, delta, op, day, who, earlier)
          SELECT ?2, ?3, ?4, -MIN(net, want - (cum - net)), ?1, day, who, earlier FROM (
            SELECT day, who, earlier, net, SUM(net) OVER (ORDER BY last DESC, day DESC, who, earlier) AS cum, -${fresh} AS want FROM (
              SELECT day, who, earlier, SUM(delta) AS net, MAX(at) AS last FROM log WHERE army = ?3 AND unit = ?4 GROUP BY day, who, earlier HAVING SUM(delta) > 0))
          WHERE cum - net < want`).bind(op, now, army, unit)];
  const out = await db.batch([
    db.prepare("INSERT OR IGNORE INTO progress (army, unit, done) VALUES (?, ?, 0)").bind(army, unit),
    ...make,
    db.prepare(`UPDATE progress SET done = MIN(done, ?4) + ${fresh} WHERE army = ?2 AND unit = ?3 AND ${fresh} <> 0`).bind(op, army, unit, size),
    db.prepare("UPDATE ops SET fresh = 0 WHERE id = ?").bind(op),
    bump(db),
    db.prepare("SELECT done FROM progress WHERE army = ? AND unit = ?").bind(army, unit),
  ]);
  return json({ ok: true, done: out.at(-1).results[0].done });
}

// Changes step headings and unit lines, all of them or none. Each change gives the line the device last saw.
// Undo passes skip, so steps someone else has moved since are left alone and the rest go back.
async function changeSteps(db, b) {
  const changes = Array.isArray(b.changes) ? b.changes : [];
  if (!changes.length || changes.length > 2000 || changes.some((c) => [c.was, c.now].some((l) => typeof l !== "string" || l.length > 1000 || /[\r\n]/.test(l) || (c.unit === undefined ? l && !l.startsWith("##") : !l || l.startsWith("#"))))) return json({ error: "Bad change" }, 400);
  for (let go = 0; go < 4; go++) {
    const rows = (await db.prepare("SELECT id, text FROM armies").all()).results, before = new Map(rows.map((r) => [r.id, r.text])), after = new Map();
    const set = JSON.parse((await db.prepare("SELECT value FROM meta WHERE key = 'settings'").first()).value), skipped = [];
    for (const c of changes) {
      const t = after.get(c.army) ?? before.get(c.army), next = t === undefined ? null : c.unit !== undefined ? setUnit(t, c.unit, c.was, c.now) : setHeading(t, c.key, c.was, c.now, [set.name1, set.name2]);
      if (next !== null) after.set(c.army, next);
      else if (b.skip) skipped.push(c.unit ?? c.key);
      else return moved("That changed on another device.");
    }
    if (!after.size) return moved("That's changed since.");
    if (await commit(db, [...after].flatMap(([id, t]) => [sameArmy(db, id, before.get(id)), db.prepare("UPDATE armies SET text = ? WHERE id = ?").bind(t, id)]))) return json({ ok: true, skipped });
  }
  return moved();
}

async function changeSettings(db, b) {
  const set = b.set || {}, was = b.was || {};
  for (const [k, v] of Object.entries(set)) {
    const ok = !(k in DEFAULTS) ? false : k.startsWith("name") ? typeof v === "string" && v === v.trim() && v.length <= 24 && !/[@#|\r\n]/.test(v) && v.toLowerCase() !== "both"
      : typeof v === "number" && (k.startsWith("hours") ? v >= 0 && v <= 168 : k === "gap" ? v >= 0 && v <= 52 : v >= 1 && v <= 6000);
    if (!ok) return json({ error: k.startsWith("name") ? "Names can be up to 24 characters, without @, # or |, and not \"both\"." : "That number doesn't work." }, 400);
  }
  for (let go = 0; go < 4; go++) {
    const raw = (await db.prepare("SELECT value FROM meta WHERE key = 'settings'").first()).value, cur = { ...DEFAULTS, ...JSON.parse(raw) }, next = { ...cur, ...set };
    if (Object.keys(set).some((k) => k in was && was[k] !== cur[k])) return moved("Those settings changed on another device.");
    if (next.name1 && next.name1.toLowerCase() === next.name2.toLowerCase()) return json({ error: "Use two different names." }, 400);
    const from = [cur.name1, cur.name2], to = [next.name1, next.name2], work = [sameSettings(db, raw)];
    if (from.some((n, i) => n && !to[i])) return json({ error: "A name can be changed but not left empty." }, 400);
    if (from.join("|") !== to.join("|")) for (const a of (await db.prepare("SELECT id, text FROM armies").all()).results) {
      const t = renameBuilders(a.text, from, to);
      if (t !== a.text) work.push(sameArmy(db, a.id, a.text), db.prepare("UPDATE armies SET text = ? WHERE id = ?").bind(t, a.id));
    }
    work.push(db.prepare("UPDATE meta SET value = ? WHERE key = 'settings'").bind(JSON.stringify(next)));
    if (await commit(db, work)) return json({ ok: true });
  }
  return moved();
}

async function api(request, env, url) {
  const db = env.DB;
  const path = url.pathname.slice(4);
  const method = request.method;
  const edit = await canEdit(request, env);

  if (path === "/state" && method === "GET") return json(await state(db, edit, env, url.searchParams.get("v")));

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

  // Pages opened before ticks became changes send totals here. They keep them, and the new page converts them.
  if (path === "/progress") return json({ error: "Reload the page to save ticks." }, 410);

  if (path === "/ticks" && method === "POST") return tick(db, body);
  if (path === "/steps" && method === "POST") return changeSteps(db, body);
  if (path === "/settings" && method === "POST") return changeSettings(db, body);

  // "Built earlier" keeps a tick but leaves it out of the daily history. Rows come back so undo can name them.
  if (path === "/earlier" && method === "POST") {
    const flag = body.earlier ? 1 : 0, rows = Array.isArray(body.rows) ? body.rows.slice(0, 500).map(Number) : null;
    const where = rows ? "rowid IN (SELECT value FROM json_each(?2))" : body.op ? "op = ?2" : "army = ?2 AND unit = ?3 AND day IS ?4 AND who IS ?5";
    const args = rows ? [JSON.stringify(rows)] : body.op ? [text(body.op, 64)] : [text(body.army, 80), text(body.unit, 120), isDay(body.day) ? body.day : null, who(body.who)];
    const [r] = await db.batch([db.prepare(`UPDATE log SET earlier = ?1 WHERE ${where} AND earlier <> ?1 RETURNING rowid AS id`).bind(flag, ...args), bump(db)]);
    return json({ ok: true, rows: r.results.map((x) => x.id) });
  }

  // Changes who built the models logged on one day. Undo names the rows, so it leaves later ticks alone. If models
  // have been unticked since, moving the rows back would leave a day below zero, so nothing changes.
  if (path === "/credit" && method === "POST") {
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500).map(Number)
      : (await db.prepare("SELECT rowid AS id FROM log WHERE army = ? AND unit = ? AND day IS ? AND who IS ? AND earlier = 0").bind(text(body.army, 80), text(body.unit, 120), isDay(body.day) ? body.day : null, who(body.was)).all()).results.map((x) => x.id);
    const ids = JSON.stringify(rows), these = "(SELECT value FROM json_each(?))";
    const ok = rows.length && await commit(db, [
      db.prepare(`UPDATE log SET who = ? WHERE rowid IN ${these}`).bind(who(body.who), ids),
      db.prepare(stop + `(SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM log WHERE army || '|' || unit IN (SELECT army || '|' || unit FROM log WHERE rowid IN ${these}) GROUP BY army, unit, day, who, earlier HAVING SUM(delta) < 0))`).bind(ids),
    ]);
    return ok ? json({ ok: true, rows }) : moved("Those ticks have changed since.");
  }

  // One person's hours for one week. null goes back to their usual hours.
  if (path === "/weeks" && method === "POST") {
    const p = who(body.who), hours = body.hours, was = body.was ?? null;
    if (!p || !isDay(body.week) || new Date(body.week + "T00:00Z").getUTCDay() !== 1 || !(hours === null || (typeof hours === "number" && hours >= 0 && hours <= 168))) return json({ error: "Bad hours" }, 400);
    const ok = await commit(db, [
      db.prepare(stop + "(SELECT 1 WHERE (SELECT hours FROM weeks WHERE who = ? AND week = ?) IS ?)").bind(p, body.week, was),
      hours === null ? db.prepare("DELETE FROM weeks WHERE who = ? AND week = ?").bind(p, body.week)
        : db.prepare("INSERT INTO weeks (who, week, hours) VALUES (?, ?, ?) ON CONFLICT (who, week) DO UPDATE SET hours = excluded.hours").bind(p, body.week, hours),
    ]);
    return ok ? json({ ok: true }) : moved("Those hours changed on another device.");
  }

  // Time spent, hung off a step's first unit so it survives new dates and titles. No day means before tracking began.
  if (path === "/time" && method === "POST") {
    const minutes = Number(body.minutes);
    if (!isId(body.id) || !(minutes > 0 && minutes <= 60000) || !body.army || !body.unit || !(body.day === null || isDay(body.day))) return json({ error: "Bad time" }, 400);
    await db.batch([db.prepare("INSERT OR IGNORE INTO time (id, at, who, army, unit, day, minutes) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(body.id, Date.now(), who(body.who), text(body.army, 80), text(body.unit, 120), body.day, minutes), bump(db)]);
    return json({ ok: true });
  }
  const t = path.match(/^\/time\/([a-z0-9-]{8,64})$/i);
  if (t && method === "DELETE") { await db.batch([db.prepare("DELETE FROM time WHERE id = ?").bind(t[1]), bump(db)]); return json({ ok: true }) }

  if (path === "/order" && method === "POST") {
    const ids = Array.isArray(body.ids) ? body.ids.slice(0, 200).map(String) : [];
    if (ids.length) await db.batch([...ids.map((id, i) => db.prepare("UPDATE armies SET position = ? WHERE id = ?").bind(i, id)), bump(db)]);
    return json({ ok: true });
  }

  const m = path.match(/^\/armies\/([a-z0-9-]{1,80})$/);
  if (m && method === "PUT") {
    const list = String(body.text || "").trim();
    if (!list.startsWith("# ") || list.length > 50000) return json({ error: "A list starts with a line like: # Army name" }, 400);
    // "was" is the text this device started from, or null for a new army.
    const was = typeof body.was === "string" ? body.was : null;
    const ok = await commit(db, was === null
      ? [db.prepare(stop + "(SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM armies WHERE id = ?))").bind(m[1]),
         db.prepare("INSERT INTO armies (id, position, text) VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM armies), ?)").bind(m[1], list)]
      : [sameArmy(db, m[1], was), db.prepare("UPDATE armies SET text = ? WHERE id = ?").bind(list, m[1])]);
    return ok ? json({ ok: true }) : moved("This list changed on another device.");
  }
  if (m && method === "DELETE") {
    await db.batch([...["armies WHERE id", "progress WHERE army", "log WHERE army", "time WHERE army"].map((t) => db.prepare(`DELETE FROM ${t} = ?`).bind(m[1])), bump(db)]);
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
