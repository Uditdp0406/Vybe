// "A new version of Vybe is out": in the Android app, check GitHub Releases now and then; if
// there's a newer APK, show a banner (and a phone notification). Update downloads it inside
// the app and hands it to Android's installer (see Updater.kt). Does nothing in a browser.
// Loaded after app.js and stats.js.

(function () {
  const app = window.VybeAndroid;
  if (!app?.downloadUpdate) return;
  const REPO = 'Uditdp0406/Vybe';
  const CHECK_EVERY = 20 * 60 * 1000; // GitHub allows 60 checks an hour per network; this stays far below

  const installed = () => { try { return JSON.parse(app.deviceInfo()).version || ''; } catch { return ''; } };
  // "v1.4.0" vs "1.3.2": compare number by number
  const parts = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const newer = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

  let latest = null; // { version, url, size, notes }

  // GitHub's API allows 60 checks an hour per network address, which phones on mobile data share
  // with strangers. When it refuses (or is slow), Vybe's own server reads the release page instead.
  async function fromGitHub() {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const rel = await r.json();
    const apk = (rel.assets || []).find((x) => /\.apk$/i.test(x.name));
    return apk ? { version: String(rel.tag_name || '').replace(/^v/i, ''), url: apk.browser_download_url, size: apk.size, notes: rel.body || '' } : null;
  }
  async function check(force = false) {
    if (!force && Date.now() - store.get('update.checkedAt', 0) < CHECK_EVERY) { latest = store.get('update.latest', null); return latest; }
    let found;
    try { found = await fromGitHub(); }
    catch { found = await api('/api/update', { timeout: 15000 }).catch(() => { throw new Error("Couldn't reach GitHub. Check your internet and try again."); }); }
    latest = found;
    store.set('update.checkedAt', Date.now());
    store.set('update.latest', latest);
    return latest;
  }
  const available = () => latest && newer(latest.version, installed()) ? latest : null;

  // ---------------------------------------------------------------- the banner
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.hidden = true;
  document.body.appendChild(bar);
  const mb = (n) => (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB';
  // the first thing in the release notes, as plain text (skipping the "What's new" heading)
  const summary = (md) => String(md || '').split('\n').map((l) => l.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[#*`>]|^\s*-\s/g, '').trim())
    .filter((l) => l && !/^what.?s new/i.test(l)).slice(0, 2).join(': ').slice(0, 140);

  // Where the update is: ready, downloading, checking, permission, installing, confirm,
  // cancelled, error, done. The banner and the Version row in Settings both show it.
  let now = { state: 'ready' };
  const BUSY = ['downloading', 'checking', 'installing'];
  const text = (u) => ({
    ready: [`Vybe ${u.version} is out`, summary(u.notes)],
    downloading: [`Downloading Vybe ${u.version}…`, (now.progress >= 0 ? now.progress + '%' : '') + (u.size ? `${now.progress >= 0 ? ' of ' : ''}${mb(u.size)}` : '')],
    checking: ['Checking the download…', ''],
    permission: ['One more step', 'Allow Vybe to install apps, then come back here.'],
    installing: ['Opening the installer…', ''],
    confirm: ['Tap Update on Android\'s screen to finish', 'Your likes and playlists stay.'],
    cancelled: ['Update cancelled', 'You can update any time.'],
    done: ['Updated!', ''],
    error: ["Couldn't update", now.message || ''],
  }[now.state] || ['', '']);
  const label = () => ({ permission: 'Continue', error: 'Try again', cancelled: 'Try again', confirm: 'Install' }[now.state] || 'Update');
  const progressBar = () => (now.state === 'downloading' ? `<div class="update-prog"><i style="width:${Math.max(0, now.progress || 0)}%"></i></div>` : '');
  const inSettings = () => location.hash.startsWith('#/settings');

  function drawBar(show) {
    const u = available();
    if (show !== undefined) bar.dataset.open = show ? '1' : '';
    // Settings shows the update in its own row, so no banner on top of it there.
    if (!u || !bar.dataset.open || inSettings()) { bar.hidden = true; return; }
    const [title, sub] = text(u), idle = !BUSY.includes(now.state) && now.state !== 'done';
    bar.innerHTML = `<div class="update-text"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${progressBar()}</div>
      ${idle ? `<button class="pill-btn small" data-update-go>${label()}</button><button class="icon-btn" data-update-later title="Later" aria-label="Later">${ico('close')}</button>` : ''}`;
    bar.hidden = false;
  }

  // ---------------------------------------------------------------- Settings: the Version row
  let look = null; // 'checking', or how the last check here went
  function rowHtml() {
    const u = available(), mine = `Version ${installed() || '?'}`;
    if (look === 'checking') return `<span><b>${esc(mine)}</b><small>Checking for updates…</small></span><button class="pill-btn small ghost" disabled>Checking…</button>`;
    if (u) {
      const [title, sub] = text(u), idle = !BUSY.includes(now.state) && now.state !== 'done';
      return `<span class="update-text"><b>${esc(title)}</b><small>${esc([sub, now.state === 'ready' ? `You have ${installed()}` : ''].filter(Boolean).join(' · '))}</small>${progressBar()}</span>${idle ? `<button class="pill-btn small" data-update-go>${label()}</button>` : ''}`;
    }
    return `<span><b>${esc(mine)}</b><small>${esc(look?.error || (look === 'latest' ? 'You have the latest version.' : 'Vybe also checks by itself when you open it.'))}</small></span><button class="pill-btn small ghost" data-update-check>${look?.error ? 'Try again' : 'Check for updates'}</button>`;
  }
  const drawRow = () => { const row = document.getElementById('updateRow'); if (row) row.innerHTML = rowHtml(); };
  window.vybeUpdateRow = () => `<div class="set-row" id="updateRow" aria-live="polite">${rowHtml()}</div>`;
  const draw = (show) => { drawBar(show); drawRow(); };

  function go() {
    const u = available();
    if (!u || BUSY.includes(now.state)) return;
    const s = now.state;
    if (s === 'permission' || s === 'confirm') { app.installUpdate(); return; }
    // (An update that's already downloaded isn't downloaded again; see Updater.kt.)
    now = { state: 'downloading', progress: 0 };
    draw(true);
    app.downloadUpdate(u.url);
  }
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-update-go]')) return go();
    if (e.target.closest('[data-update-later]')) { const u = available(); if (u) store.set('update.later', u.version); drawBar(false); return; }
    if (!e.target.closest('[data-update-check]') || look === 'checking') return;
    look = 'checking'; drawRow();
    try { await check(true); look = 'latest'; if (available()) { store.set('update.later', ''); bar.dataset.open = '1'; } }
    catch (err) { look = { error: err.message }; }
    draw();
  });
  addEventListener('hashchange', () => { if (look !== 'checking') look = null; drawBar(); });

  // Progress from the app (Updater.kt).
  window.vybeUpdate = (state) => { now = state; draw(true); };
  // Back from "Allow installing apps" in the phone's settings: carry on if it's allowed now.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && now.state === 'permission' && app.canInstall()) app.installUpdate(); });

  // ---------------------------------------------------------------- on start, and when you come back
  // Check when Vybe opens and whenever you return to it (at most every CHECK_EVERY), so a new
  // release shows up the next time you open the app, not up to half a day later.
  let checking = false;
  async function checkAndTell() {
    if (checking || look === 'checking' || BUSY.includes(now.state) || ['permission', 'confirm'].includes(now.state)) return;
    checking = true;
    try { await check(); } catch { return; } finally { checking = false; }
    const u = available();
    if (!u) return;
    if (store.get('update.later', '') !== u.version) draw(true); else drawRow();
    if (store.get('update.notified', '') !== u.version) { store.set('update.notified', u.version); app.notifyUpdate(u.version); }
  }
  setTimeout(checkAndTell, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(checkAndTell, 1500); });
})();
