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

  async function check(force = false) {
    if (!force && Date.now() - store.get('update.checkedAt', 0) < CHECK_EVERY) { latest = store.get('update.latest', null); return latest; }
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const rel = await r.json();
    const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
    latest = apk ? { version: String(rel.tag_name || '').replace(/^v/i, ''), url: apk.browser_download_url, size: apk.size, notes: rel.body || '' } : null;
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
  // the first "What's new" lines of the release notes, as plain text
  const summary = (md) => String(md || '').split('\n').map((l) => l.replace(/[#*`>_]|\[([^\]]*)\]\([^)]*\)/g, '$1').trim()).filter(Boolean).slice(0, 1).join(' ').slice(0, 140);

  function showBar(state = {}) {
    const u = available();
    if (!u) { bar.hidden = true; return; }
    const s = state.state || 'ready';
    const msg = {
      ready: `<b>Vybe ${esc(u.version)} is out</b><small>${esc(summary(u.notes))}</small>`,
      downloading: `<b>Downloading Vybe ${esc(u.version)}…</b><small>${state.progress >= 0 ? state.progress + '% of ' + mb(u.size) : mb(u.size)}</small>`,
      checking: `<b>Checking the download…</b>`,
      permission: `<b>One more step</b><small>Allow Vybe to install apps, then come back here.</small>`,
      installing: `<b>Opening the installer…</b>`,
      confirm: `<b>Tap Update to finish</b><small>Your likes and playlists stay.</small>`,
      cancelled: `<b>Update cancelled</b><small>You can update any time.</small>`,
      done: `<b>Updated!</b>`,
      error: `<b>Couldn't update</b><small>${esc(state.message || '')}</small>`,
    }[s] || '';
    const busy = ['downloading', 'checking', 'installing'].includes(s);
    const button = s === 'permission' ? 'Continue' : s === 'error' || s === 'cancelled' ? 'Try again' : s === 'confirm' ? 'Install' : 'Update';
    bar.innerHTML = `<div class="update-text">${msg}${s === 'downloading' ? `<div class="update-prog"><i style="width:${Math.max(0, state.progress || 0)}%"></i></div>` : ''}</div>
      ${busy || s === 'done' ? '' : `<button class="pill-btn small" data-update-go>${button}</button><button class="icon-btn" data-update-later title="Later" aria-label="Later">${ico('close')}</button>`}`;
    bar.hidden = false;
    bar.dataset.state = s;
  }

  bar.addEventListener('click', (e) => {
    const u = available();
    if (!u) return;
    if (e.target.closest('[data-update-later]')) { store.set('update.later', u.version); bar.hidden = true; return; }
    if (!e.target.closest('[data-update-go]')) return;
    const s = bar.dataset.state;
    if (s === 'permission' || s === 'confirm' || (s === 'cancelled' && store.get('update.downloaded', '') === u.version)) app.installUpdate();
    else { showBar({ state: 'downloading', progress: 0 }); app.downloadUpdate(u.url); }
  });

  // Progress from the app (Updater.kt).
  window.vybeUpdate = (state) => {
    if (state.state === 'installing' && latest) store.set('update.downloaded', latest.version);
    showBar(state);
    if (state.state === 'error') toast(`Update failed: ${state.message || 'unknown error'}`, 5000);
  };
  // Back from "Allow installing apps" in Settings: carry on.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && bar.dataset.state === 'permission') app.installUpdate(); });

  // ---------------------------------------------------------------- Settings: "Check for updates"
  window.vybeUpdateButton = () => `<button class="pill-btn small ghost" data-update-check>Check for updates</button>`;
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-update-check]');
    if (!b) return;
    b.disabled = true; b.textContent = 'Checking…';
    try {
      await check(true);
      const u = available();
      if (u) { store.set('update.later', ''); showBar(); toast(`Vybe ${u.version} is available`); }
      else toast(`You have the latest version (${installed()})`);
    } catch (err) { toast(`Couldn't check for updates: ${err.message}`, 4000); }
    b.disabled = false; b.textContent = 'Check for updates';
  });

  // ---------------------------------------------------------------- on start, and when you come back
  // Check when Vybe opens and whenever you return to it (at most every CHECK_EVERY), so a new
  // release shows up the next time you open the app, not up to half a day later.
  let checking = false;
  async function checkAndTell() {
    if (checking || ['downloading', 'checking', 'installing', 'permission', 'confirm'].includes(bar.dataset.state)) return;
    checking = true;
    try { await check(); } catch { return; } finally { checking = false; }
    const u = available();
    if (!u) return;
    if (store.get('update.later', '') !== u.version && bar.hidden) showBar();
    if (store.get('update.notified', '') !== u.version) { store.set('update.notified', u.version); app.notifyUpdate(u.version); }
  }
  setTimeout(checkAndTell, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(checkAndTell, 1500); });
})();
