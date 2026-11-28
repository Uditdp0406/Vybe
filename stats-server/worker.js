// Vybe usage counter: a tiny Cloudflare Worker with a D1 database.
//
//   POST /checkin   the app says "I'm open" (at most once a day, plus when the name changes)
//   POST /forget    the user turned sharing off: delete everything about that install
//   GET  /          your private dashboard, behind a sign-in page (password: DASHBOARD_PASSWORD)
//   POST /login, /logout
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

// ---- signing in
// A signed-in browser holds a cookie "expiry.signature", signed with a key made from the
// dashboard password, so changing the password signs everyone out.
const SESSION_DAYS = 30;
const MAX_FAILS = 8; // wrong passwords allowed per address...
const FAIL_WINDOW = 15 * 60 * 1000; // ...in this many milliseconds
const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sign(env, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode('vybe-session:' + env.DASHBOARD_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

async function signedIn(req, env) {
  if (!env.DASHBOARD_PASSWORD) return false;
  const m = /(?:^|;\s*)vybe_session=([^;]+)/.exec(req.headers.get('cookie') || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return same(sig, await sign(env, exp));
}

// Compare hashes, so neither the length nor the content of the password leaks through timing.
async function passwordMatches(given, env) {
  const h = async (s) => b64url(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return same(await h(given), await h(env.DASHBOARD_PASSWORD));
}

const sessionCookie = (value, maxAge) => `vybe_session=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const redirect = (to, cookie) => new Response(null, { status: 303, headers: { location: to, ...(cookie ? { 'set-cookie': cookie } : {}), 'cache-control': 'no-store' } });

async function login(req, env) {
  if (!env.DASHBOARD_PASSWORD) return page(loginHtml('The dashboard password isn\'t set yet. See stats-server/README.md.'), 503);
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  const now = Date.now();
  await env.DB.prepare('DELETE FROM login_fails WHERE at < ?1').bind(now - FAIL_WINDOW).run();
  const fails = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_fails WHERE ip = ?1').bind(ip).first('n');
  if (fails >= MAX_FAILS) return page(loginHtml('Too many wrong passwords. Try again in 15 minutes.'), 429);
  let password = '';
  try { password = String((await req.formData()).get('password') || ''); } catch {}
  if (!password || !(await passwordMatches(password, env))) {
    await env.DB.prepare('INSERT INTO login_fails (ip, at) VALUES (?1, ?2)').bind(ip, now).run();
    const left = MAX_FAILS - fails - 1;
    return page(loginHtml(left > 0 ? `That password isn't right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong passwords. Try again in 15 minutes.'), 401);
  }
  await env.DB.prepare('DELETE FROM login_fails WHERE ip = ?1').bind(ip).run();
  const exp = String(now + SESSION_DAYS * 864e5);
  return redirect('/', sessionCookie(`${exp}.${await sign(env, exp)}`, SESSION_DAYS * 86400));
}

const page = (html, status = 200) => new Response(html, {
  status,
  headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  },
});

// Shared look: Vybe's "night glow".
const BASE_CSS = `:root{color-scheme:dark;--bg:#0b0a1a;--panel:rgba(26,21,56,.72);--line:rgba(255,255,255,.1);--text:#efeaff;--muted:#a59fc8;--grad:linear-gradient(135deg,#ff4f9a,#ffa244)}
*{box-sizing:border-box}html{background:var(--bg)}
body{margin:0;min-height:100vh;color:var(--text);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
background:radial-gradient(900px 600px at 15% -10%,rgba(124,58,237,.35),transparent 60%),radial-gradient(800px 600px at 110% 10%,rgba(255,79,154,.22),transparent 60%),radial-gradient(700px 500px at 50% 120%,rgba(255,162,68,.16),transparent 60%),var(--bg);background-attachment:fixed}
.logo{width:44px;height:44px;flex:none}`;
const LOGO = '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff4f9a"/><stop offset="1" stop-color="#ffa244"/></linearGradient></defs><rect width="32" height="32" rx="10" fill="url(#g)"/><g fill="#fff"><rect x="7" y="13" width="3.4" height="9" rx="1.7"/><rect x="12.2" y="8" width="3.4" height="16" rx="1.7"/><rect x="17.4" y="11" width="3.4" height="12" rx="1.7"/><rect x="22.6" y="15" width="3.4" height="6" rx="1.7"/></g></svg>';

function loginHtml(error = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Vybe stats · Sign in</title><style>${BASE_CSS}
body{display:grid;place-items:center;padding:24px 16px}
.card{width:min(400px,100%);background:var(--panel);border:1px solid var(--line);border-radius:28px;padding:32px 28px 28px;box-shadow:0 30px 80px rgba(0,0,0,.55);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px)}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:26px}.brand b{font-size:22px;letter-spacing:-.3px}.brand span{display:block;color:var(--muted);font-size:13px}
label{display:block;font-size:13px;color:var(--muted);margin-bottom:8px}
.field{position:relative}
input{width:100%;background:rgba(255,255,255,.06);border:1px solid var(--line);border-radius:14px;padding:14px 16px;color:var(--text);font:inherit;font-size:16px;outline:0;transition:border-color .15s,box-shadow .15s}
input:focus{border-color:rgba(255,92,157,.6);box-shadow:0 0 0 4px rgba(255,79,154,.15)}
button{width:100%;margin-top:16px;border:0;border-radius:999px;padding:14px;font:inherit;font-weight:700;font-size:16px;color:#fff;background:var(--grad);cursor:pointer;box-shadow:0 10px 30px rgba(255,79,154,.35);transition:transform .1s,filter .15s}
button:hover{filter:brightness(1.07)}button:active{transform:scale(.98)}
.err{display:flex;gap:10px;align-items:flex-start;background:rgba(255,79,120,.12);border:1px solid rgba(255,79,120,.35);color:#ffd2dc;border-radius:14px;padding:11px 14px;font-size:14px;margin-bottom:16px}
.foot{margin:18px 0 0;text-align:center;color:var(--muted);font-size:12.5px}
</style></head><body>
<main class="card">
  <div class="brand">${LOGO}<div><b>Vybe stats</b><span>Sign in to see who's listening</span></div></div>
  ${error ? `<div class="err" role="alert">${esc(error)}</div>` : ''}
  <form method="post" action="/login">
    <label for="pw">Dashboard password</label>
    <div class="field"><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus></div>
    <button type="submit">Sign in</button>
  </form>
  <p class="foot">You'll stay signed in on this browser for ${SESSION_DAYS} days.</p>
</main></body></html>`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

async function dashboard(req, env) {
  if (!(await signedIn(req, env))) return page(loginHtml(env.DASHBOARD_PASSWORD ? '' : 'The dashboard password isn\'t set yet. See stats-server/README.md.'), env.DASHBOARD_PASSWORD ? 200 : 503);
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
  const rows = people.map((p) => `<tr><td>${p.name ? `<b>${esc(p.name)}</b>` : '<em>no name</em>'}</td><td>${esc([p.brand, p.model].filter(Boolean).join(' ') || p.platform)}</td><td>${esc(p.os)}</td><td>${esc(p.version)}</td><td>${esc(p.country)}</td><td>${esc(when(p.first_seen))}</td><td>${esc(when(p.last_seen))}</td><td>${p.opens}</td></tr>`).join('');

  return page(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Vybe stats</title><style>${BASE_CSS}
body{padding:24px 16px 48px}main{max-width:1100px;margin:0 auto}
header{display:flex;align-items:center;gap:14px;margin-bottom:6px}header h1{margin:0;font-size:28px;letter-spacing:-.5px;flex:1}
.out{background:rgba(255,255,255,.06);border:1px solid var(--line);color:var(--text);border-radius:999px;padding:9px 16px;font:inherit;font-size:14px;cursor:pointer}.out:hover{background:rgba(255,255,255,.12)}
p.sub{color:var(--muted);margin:0 0 24px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:8px}
.tile,.chart,.wrap{background:var(--panel);border:1px solid var(--line);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.tile{border-radius:20px;padding:18px}.tile b{display:block;font-size:32px;background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent}.tile span{color:var(--muted);font-size:13px}
h2{font-size:18px;margin:30px 0 12px}.chart{display:flex;align-items:flex-end;gap:4px;height:170px;border-radius:20px;padding:16px 12px 30px;overflow-x:auto}
.bar{flex:0 1 26px;min-width:14px;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;position:relative}.bar i{display:block;width:100%;background:linear-gradient(#ff4f9a,#ffa244);border-radius:5px 5px 0 0;min-height:2px}
.bar span{position:absolute;bottom:-21px;font-size:10px;color:var(--muted);white-space:nowrap}
.wrap{overflow-x:auto;border-radius:20px}table{border-collapse:collapse;width:100%;min-width:820px}
th,td{text-align:left;padding:12px 14px;border-bottom:1px solid var(--line);font-size:14px}tr:last-child td{border-bottom:0}th{color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.05em}
em{color:var(--muted)}.pills{display:flex;flex-wrap:wrap;gap:8px}.pill{background:var(--panel);border:1px solid var(--line);border-radius:99px;padding:7px 14px;font-size:13px}
</style></head><body><main>
<header>${LOGO}<h1>Vybe stats</h1><form method="post" action="/logout"><button class="out">Sign out</button></form></header>
<p class="sub">Only installs that kept sharing on are counted. Names are whatever people typed, so they aren't verified. Times are India time.</p>
<div class="tiles">${tile('installs', total)}${tile('active today', dau)}${tile('active, last 7 days', wau)}${tile('active, last 30 days', mau)}${tile('gave a name', named)}</div>
<h2>Active each day (last 30 days)</h2><div class="chart">${bars || '<em>No check-ins yet.</em>'}</div>
<h2>Versions</h2><div class="pills">${versions.map((v) => `<span class="pill">${esc(v.version || '?')}: ${v.n}</span>`).join('') || '<em>none yet</em>'}</div>
<h2>People</h2><div class="wrap"><table><thead><tr><th>Name</th><th>Device</th><th>OS</th><th>Version</th><th>Country</th><th>First seen</th><th>Last seen</th><th>Check-ins</th></tr></thead><tbody>${rows || '<tr><td colspan="8"><em>No one yet.</em></td></tr>'}</tbody></table></div>
</main></body></html>`);
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (req.method === 'POST' && pathname === '/checkin') return await checkin(req, env);
      if (req.method === 'POST' && pathname === '/forget') return await forget(req, env);
      if (req.method === 'GET' && pathname === '/') return await dashboard(req, env);
      if (req.method === 'POST' && pathname === '/login') return await login(req, env);
      if (req.method === 'POST' && pathname === '/logout') return redirect('/', sessionCookie('', 0));
      if (req.method === 'GET' && (pathname === '/login' || pathname === '/logout')) return redirect('/');
    } catch (err) {
      return json({ error: 'server error' }, 500);
    }
    return new Response('Not found', { status: 404 });
  },
};
