// Usage check-in: lets Vybe's developer count how many people use the app.
//
// On first launch the app asks for a name (optional) and says exactly what is shared. If sharing
// stays on, the app sends one small check-in a day (and when the name changes) with: the name,
// a random ID made for this install, the app version, the phone's brand/model and Android version
// (or the computer's OS), and the country picked in Vybe. Never what anyone plays or searches.
// Turning it off in Settings deletes this install's record from the counter.
// Loaded after app.js and social.js.

// Where the counter lives (stats-server/, a Cloudflare Worker). Empty = check-ins are off.
const STATS_URL = 'https://vybe-stats.udp6002.workers.dev';

const stats = {
  on: () => store.get('stats.on', true),
  id() {
    let id = store.get('stats.id', '');
    if (!id) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')).toLowerCase();
      store.set('stats.id', id);
    }
    return id;
  },
  device() {
    if (window.VybeAndroid?.deviceInfo) {
      try { return { platform: 'android', ...JSON.parse(window.VybeAndroid.deviceInfo()) }; } catch {}
    }
    const ua = navigator.userAgent;
    const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
    return { platform: 'desktop', brand: '', model: '', os, version: D.version || '' };
  },
  async send(path, body) {
    if (!STATS_URL) return false;
    try {
      // text/plain keeps this a "simple" request, so no CORS preflight is needed
      const r = await fetch(STATS_URL.replace(/\/$/, '') + path, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body), keepalive: true });
      return r.ok;
    } catch { return false; }
  },
  async checkin(force = false) {
    if (!STATS_URL || !stats.on() || !store.get('stats.asked', false)) return;
    const day = new Date().toISOString().slice(0, 10);
    if (!force && store.get('stats.day', '') === day) return;
    const ok = await stats.send('/checkin', { id: stats.id(), name: myName(), country, ...stats.device() });
    if (ok) store.set('stats.day', day);
  },
  async setOn(on) {
    store.set('stats.on', on);
    if (on) return stats.checkin(true);
    store.set('stats.day', '');
    return stats.send('/forget', { id: stats.id() });
  },
};

const SHARED_LIST = 'your name (if you give one), a random ID for this install, the app version, your phone\'s brand, model and Android version (or your computer\'s OS), and the country you pick in Vybe';

function welcomeModal() {
  const m = $('#modal');
  m.innerHTML = `<form class="modal welcome"><h3>Welcome to Vybe</h3>
    <p class="hint">What should we call you?</p>
    <input name="name" maxlength="40" placeholder="Your name (optional)" autocomplete="name" value="${esc(myName())}">
    ${window.vybeRestoreOffer?.() || ''}
    <p class="fine">To count how many people use Vybe, the app sends Vybe's developer, about once a day: ${SHARED_LIST}. Never what you play or search. Leave the name empty to stay anonymous. You can change this any time in Settings.</p>
    <div class="row"><button type="button" class="pill-btn ghost" data-off>Don't share</button><button class="pill-btn">Continue</button></div></form>`;
  m.hidden = false;
  const f = $('form', m);
  const done = async (share) => {
    m.hidden = true;
    store.set('stats.asked', true);
    if (f.name.value.trim()) await saveName(f.name.value).catch(() => {});
    store.set('stats.on', share);
    if (share) stats.checkin(true);
  };
  f.onsubmit = (e) => { e.preventDefault(); done(true); };  $('[data-off]', m).onclick = () => done(false);
}

views.settings = function () {
  after(() => {
    const name = $('#setName');
    name.onchange = async () => { await saveName(name.value).catch(() => {}); stats.checkin(true); toast(name.value.trim() ? 'Name saved' : 'Name removed'); };
    $('#setShare').onchange = async (e) => {
      await stats.setOn(e.target.checked);
      toast(e.target.checked ? 'Sharing usage info' : 'Stopped sharing. Your record was deleted.');
    };
  });
  return `<h1 class="page-title">Settings</h1>
    <section class="settings">
      <label class="set-row"><span><b>Your name</b><small>Shown to friends in Blend and Listen together${STATS_URL ? ', and shared with Vybe\'s developer if sharing is on' : ''}.</small></span>
        <input id="setName" class="set-input" maxlength="40" placeholder="Your name" value="${esc(myName())}"></label>
      ${STATS_URL ? `<label class="set-row"><span><b>Share usage info</b><small>Helps count how many people use Vybe. Shares ${SHARED_LIST}, about once a day. Never what you play or search. Turning it off deletes what was shared.</small></span>
        <input type="checkbox" id="setShare" class="switch" ${stats.on() ? 'checked' : ''}></label>` : ''}
      ${window.vybeDownloadSetting?.() || ''}
      ${window.vybeBackupSetting?.() || ''}
      <div class="set-row"><span><b>Version</b><small id="updateNote">${esc(stats.device().version || D.version || '')}</small></span>${window.vybeUpdateButton ? window.vybeUpdateButton() : ''}</div>
    </section>`;
};

(function start() {
  if (!D.profile) return setTimeout(start, 300); // wait until app.js has loaded your state
  if (!STATS_URL) return;
  if (!store.get('stats.asked', false)) setTimeout(() => { if ($('#modal').hidden) welcomeModal(); else setTimeout(start, 2000); }, 1200);
  else stats.checkin();
})();
