// Vybe usage counter: a tiny Cloudflare Worker with a D1 database.
//
//   POST /checkin   the app says "I'm open" (at most once a day, plus when the name changes)
//   POST /forget    the user turned sharing off: delete everything about that install
//   GET  /          your private dashboard (asks for the password set as DASHBOARD_PASSWORD)
//
// Only what the app's first-launch screen tells people is stored: the optional name, a random
// install ID, the app version, the phone brand/model, the Android/OS version, the country picked
// in Vybe, and when it was first and last seen. Nothing about what anyone listens to.

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};

const ID = /^[a-z0-9-]{8,64}$/;
const clean = (v, max = 60) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...CORS } });

async function body(req) {
  const text = await req.text();
  if (text.length > 4000) return null;
  try { const b = JSON.parse(text); return b && typeof b === 'object' ? b : null; } catch { return null; }
}

async function checkin(req, env) {
  const b = await body(req);
  if (!b || !ID.test(b.id || '')) return json({ error: 'bad request' }, 400);
  const now = new Date().toISOString();
  const row = {
    id: b.id,
    name: clean(b.name, 40),
    platform: clean(b.platform, 20),
    brand: clean(b.brand, 40),
    model: clean(b.model, 60),
    os: clean(b.os, 40),
    version: clean(b.version, 20),
    country: clean(b.country, 2).toUpperCase(),
  };
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO installs (id, name, platform, brand, model, os, version, country, first_seen, last_seen, opens)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, 1)
       ON CONFLICT(id) DO UPDATE SET name = ?2, platform = ?3, brand = ?4, model = ?5, os = ?6, version = ?7,
         country = ?8, last_seen = ?9, opens = opens + 1`
    ).bind(row.id, row.name, row.platform, row.brand, row.model, row.os, row.version, row.country, now),
    env.DB.prepare('INSERT OR IGNORE INTO active_days (day, id) VALUES (?1, ?2)').bind(today(), row.id),
  ]);
  return json({ ok: true });
}

async function forget(req, env) {
  const b = await body(req);
  if (!b || !ID.test(b.id || '')) return json({ error: 'bad request' }, 400);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM installs WHERE id = ?1').bind(b.id),
    env.DB.prepare('DELETE FROM active_days WHERE id = ?1').bind(b.id),
  ]);
  return json({ ok: true });
}

// Constant-time-ish comparison so the password can't be guessed a character at a time.
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function authorized(req, env) {
  const pass = env.DASHBOARD_PASSWORD;
  if (!pass) return false;
  const h = req.headers.get('authorization') || '';
  if (!h.startsWith('Basic ')) return false;
  let decoded = '';
  try { decoded = atob(h.slice(6)); } catch { return false; }
  return same(decoded.slice(decoded.indexOf(':') + 1), pass);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const when = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') + ' UTC' : '');

async function dashboard(req, env) {
  if (!authorized(req, env)) {
    return new Response(env.DASHBOARD_PASSWORD ? 'Password needed' : 'Set DASHBOARD_PASSWORD first (see stats-server/README.md)', {
      status: 401,
      headers: { 'www-authenticate': 'Basic realm="Vybe stats", charset="UTF-8"', 'content-type': 'text/plain' },
    });
  }
  const one = (sql, ...args) => env.DB.prepare(sql).bind(...args).first('n');
  const [total, dau, wau, mau, named] = await Promise.all([
    one('SELECT COUNT(*) AS n FROM installs'),
    one('SELECT COUNT(*) AS n FROM active_days WHERE day = ?1', today()),
    one('SELECT COUNT(DISTINCT id) AS n FROM active_days WHERE day > ?1', daysAgo(7)),
    one('SELECT COUNT(DISTINCT id) AS n FROM active_days WHERE day > ?1', daysAgo(30)),
    one("SELECT COUNT(*) AS n FROM installs WHERE name <> ''"),
  ]);
  const { results: daily } = await env.DB.prepare('SELECT day, COUNT(*) AS n FROM active_days WHERE day > ?1 GROUP BY day ORDER BY day').bind(daysAgo(30)).all();
  const { results: versions } = await env.DB.prepare('SELECT version, COUNT(*) AS n FROM installs GROUP BY version ORDER BY n DESC').all();
  const { results: people } = await env.DB.prepare('SELECT * FROM installs ORDER BY last_seen DESC LIMIT 500').all();

  const peak = Math.max(1, ...daily.map((d) => d.n));
  const bars = daily.map((d) => `<div class="bar" title="${esc(d.day)}: ${d.n}"><i style="height:${Math.round((d.n / peak) * 100)}%"></i><span>${esc(d.day.slice(5))}</span></div>`).join('');
  const tile = (label, n) => `<div class="tile"><b>${n ?? 0}</b><span>${label}</span></div>`;
  const rows = people.map((p) => `<tr><td>${p.name ? esc(p.name) : '<em>no name</em>'}</td><td>${esc([p.brand, p.model].filter(Boolean).join(' ') || p.platform)}</td><td>${esc(p.os)}</td><td>${esc(p.version)}</td><td>${esc(p.country)}</td><td>${esc(when(p.first_seen))}</td><td>${esc(when(p.last_seen))}</td><td>${p.opens}</td></tr>`).join('');

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Vybe stats</title><style>
:root{color-scheme:dark;--bg:#0b0a1a;--panel:#17132f;--line:#2b2550;--text:#efeaff;--muted:#a59fc8;--accent:#ff6b8f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,sans-serif;padding:24px 16px 48px}
main{max-width:1100px;margin:0 auto}h1{margin:0 0 4px;font-size:28px}p.sub{color:var(--muted);margin:0 0 24px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:24px}
.tile{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px}.tile b{display:block;font-size:30px}.tile span{color:var(--muted);font-size:13px}
h2{font-size:18px;margin:28px 0 12px}.chart{display:flex;align-items:flex-end;gap:4px;height:160px;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px 12px 28px;overflow-x:auto}
.bar{flex:1 0 18px;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;position:relative}.bar i{display:block;width:100%;background:linear-gradient(#ff6b8f,#ffa244);border-radius:4px 4px 0 0;min-height:2px}
.bar span{position:absolute;bottom:-20px;font-size:10px;color:var(--muted);white-space:nowrap}
.wrap{overflow-x:auto;background:var(--panel);border:1px solid var(--line);border-radius:16px}table{border-collapse:collapse;width:100%;min-width:760px}
th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);font-size:14px}th{color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.05em}
em{color:var(--muted)}.pills{display:flex;flex-wrap:wrap;gap:8px}.pill{background:var(--panel);border:1px solid var(--line);border-radius:99px;padding:6px 12px;font-size:13px}
</style></head><body><main>
<h1>Vybe stats</h1><p class="sub">Only installs that kept sharing on are counted. Names are whatever people typed, so they aren't verified.</p>
<div class="tiles">${tile('installs', total)}${tile('active today', dau)}${tile('active, last 7 days', wau)}${tile('active, last 30 days', mau)}${tile('gave a name', named)}</div>
<h2>Active each day (last 30 days)</h2><div class="chart">${bars || '<em>No check-ins yet.</em>'}</div>
<h2>Versions</h2><div class="pills">${versions.map((v) => `<span class="pill">${esc(v.version || '?')}: ${v.n}</span>`).join('') || '<em>none yet</em>'}</div>
<h2>People</h2><div class="wrap"><table><thead><tr><th>Name</th><th>Device</th><th>OS</th><th>Version</th><th>Country</th><th>First seen</th><th>Last seen</th><th>Opens</th></tr></thead><tbody>${rows || '<tr><td colspan="8"><em>No one yet.</em></td></tr>'}</tbody></table></div>
</main></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' } });
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (req.method === 'POST' && pathname === '/checkin') return await checkin(req, env);
      if (req.method === 'POST' && pathname === '/forget') return await forget(req, env);
      if (req.method === 'GET' && pathname === '/') return await dashboard(req, env);
    } catch (err) {
      return json({ error: 'server error' }, 500);
    }
    return new Response('Not found', { status: 404 });
  },
};
