// Downloads: save songs to play offline. A downloaded song plays from the saved file (no
// internet, no buffering). In the Android app it's also copied to the phone's Music/Vybe
// folder, so other music apps and file managers can see it. Loaded after app.js.

const DL = {
  list: [], // newest first: { id, title, artist, album, duration, cover, coverFile, path, name, mime, size, at }
  busy: new Set(), // ids being downloaded right now
  queue: [],
};
window.vybeDownloaded = new Set();
window.vybeDownloadIds = () => DL.list.map((d) => d.id).filter((id) => D.byId.has(id));
const toPhone = () => !!window.VybeAndroid?.saveToMusic && store.get('dl.toPhone', true);

// Show downloaded songs with their saved artwork, so they look right offline too.
function absorbDownloads(list) {
  DL.list = list.slice().sort((a, b) => b.at - a.at);
  window.vybeDownloaded = new Set(DL.list.map((d) => d.id));
  register(DL.list.map((d) => ({
    id: d.id, online: true, title: d.title, artist: d.artist, album: d.album, duration: d.duration,
    ...(d.coverFile ? { cover: `/api/downloads/${encodeURIComponent(d.id)}/cover` } : d.cover ? { cover: d.cover } : {}),
  })));
}

function markRows(id, on) {
  $$(`.tr[data-id="${CSS.escape(id)}"]`).forEach((r) => r.classList.toggle('dl', on));
  if (route.name === 'downloads' || (route.name === 'playlists' || route.name === 'library')) render();
  if (typeof LY !== 'undefined' && LY.open) renderNow(); // the Now Playing page
}

// Download songs one after another, with a running count.
async function downloadSongs(ids) {
  const todo = ids.filter((id) => isOnline(id) && !window.vybeDownloaded.has(id) && !DL.busy.has(id) && !DL.queue.includes(id));
  if (!todo.length) return toast(ids.length > 1 ? 'Already downloaded' : 'Already downloaded');
  DL.queue.push(...todo);
  if (DL.running) { toast(`Added ${plural(todo.length, 'song')} to downloads`); return; }
  DL.running = true;
  let done = 0, failed = 0;
  const total = () => done + failed + DL.queue.length;
  while (DL.queue.length) {
    const id = DL.queue.shift();
    DL.busy.add(id);
    const t = T(id);
    toast(total() > 1 ? `Downloading ${done + failed + 1} of ${total()}: ${t?.title || ''}` : `Downloading "${t?.title || 'song'}"…`, 60000);
    try {
      const d = await api(withCountry(`/api/downloads/${encodeURIComponent(id)}`), { method: 'POST', body: { meta: metaFor([id]) }, timeout: 120000 });
      absorbDownloads([d, ...DL.list.filter((x) => x.id !== id)]);
      if (toPhone()) {
        try { window.VybeAndroid.saveToMusic(JSON.stringify({ path: d.path, name: d.name, mime: d.mime, title: d.title, artist: d.artist, album: d.album })); } catch {}
      }
      done++;
      markRows(id, true);
    } catch (e) {
      failed++;
      toast(`Couldn't download "${t?.title || 'song'}": ${e.message}`, 4000);
      await new Promise((r) => setTimeout(r, 1500));
    } finally { DL.busy.delete(id); }
  }
  DL.running = false;
  if (done) toast(done === 1 && !failed ? `Downloaded "${T(DL.list[0]?.id)?.title || 'song'}". It plays offline now.` : `Downloaded ${plural(done, 'song')}${failed ? `, ${failed} failed` : ''}. They play offline now.`, 3500);
}

async function removeDownloads(ids) {
  for (const id of ids.filter((x) => window.vybeDownloaded.has(x))) {
    await api(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    absorbDownloads(DL.list.filter((d) => d.id !== id));
    markRows(id, false);
  }
  toast(ids.length > 1 ? 'Downloads removed' : 'Download removed');
}

// "Download" / "Remove download" in song and collection menus.
window.vybeDownloadMenu = (ids) => {
  const online = ids.filter(isOnline);
  if (!online.length) return [];
  const have = online.filter((id) => window.vybeDownloaded.has(id));
  const items = ['-'];
  if (have.length < online.length) items.push({ text: online.length > 1 ? `Download ${online.length - have.length === online.length ? 'all' : (online.length - have.length) + ' more'}` : 'Download', fn: () => downloadSongs(online) });
  if (have.length) items.push({ text: online.length > 1 ? `Remove ${plural(have.length, 'download')}` : 'Remove download', fn: () => removeDownloads(have) });
  return items;
};

// Your library: a Downloads card.
window.vybeDownloadsCard = () => (DL.list.length
  ? card({ title: 'Downloads', sub: `${plural(DL.list.length, 'song')} · offline`, art: `<div class="art dl-art">${dlIcon()}</div>`, href: '#/downloads', play: 'downloads|downloads' })
  : '');
const dlIcon = () => '<svg viewBox="0 0 24 24"><path d="M11 3h2v9.2l3.6-3.6L18 10l-6 6-6-6 1.4-1.4 3.6 3.6zM5 18h14v2H5z"/></svg>';

// Home: a Downloads tile next to Liked Songs, once something is downloaded.
window.vybeDownloadsTile = () => (window.vybeDownloadIds().length
  ? `<div class="quick-item" data-href="#/downloads"><div class="art dl-art">${dlIcon()}</div><span class="t">Downloads</span><button class="big-play" data-play="downloads|downloads" data-ctx="downloads|downloads">${ico('play')}</button></div>`
  : '');

// Now Playing: a download button next to the heart.
window.vybeDownloadBtn = (t) => {
  if (!t || !isOnline(t.id)) return '';
  const on = window.vybeDownloaded.has(t.id), busy = DL.busy.has(t.id) || DL.queue.includes(t.id);
  return `<button class="icon-btn dl-btn ${on ? 'on' : ''} ${busy ? 'busy' : ''}" data-dl-toggle="${esc(t.id)}" title="${on ? 'Downloaded (tap to remove)' : busy ? 'Downloading…' : 'Download'}" aria-label="${on ? 'Remove download' : 'Download'}">${dlIcon()}</button>`;
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-dl-toggle]');
  if (!b) return;
  e.stopPropagation();
  const id = b.dataset.dlToggle;
  if (window.vybeDownloaded.has(id)) removeDownloads([id]);
  else { b.classList.add('busy'); downloadSongs([id]); }
}, true);

views.downloads = {
  load: () => api('/api/downloads').then((list) => { absorbDownloads(list); return list; }).catch(() => DL.list),
  html() {
    const ids = window.vybeDownloadIds();
    const bytes = DL.list.reduce((s, d) => s + (d.size || 0), 0);
    after(() => setHero(null, '#2f6b5a'));
    bindActionBar(() => ids);
    return `<div class="hero"><div class="art dl-art">${dlIcon()}</div><div class="hero-meta"><div class="hero-type">Playlist</div><h1>Downloads</h1>
      <div class="hero-sub">${plural(ids.length, 'song')}${bytes ? `, ${(bytes / 1048576).toFixed(0)} MB` : ''} · plays without internet${window.VybeAndroid?.saveToMusic && toPhone() ? ' · also in Music/Vybe on your phone' : ''}</div></div></div>
      ${actionBar('downloads|downloads')}
      ${ids.length ? trackTable(ids, ctxFor('downloads')) : `<div class="empty">${dlIcon()}<h3>Download songs to play them offline</h3><p>Open a song's ••• menu and choose <b>Download</b>, or use <b>Download all</b> in a playlist or album's ••• menu.</p></div>`}`;
  },
};

// Settings (Android): also save downloads to the phone's Music folder.
window.vybeDownloadSetting = () => (window.VybeAndroid?.saveToMusic
  ? `<label class="set-row"><span><b>Save downloads to your phone</b><small>Also put downloaded songs in the phone's Music/Vybe folder, so other apps can play them. They stay there if you remove them from Vybe.</small></span>
      <input type="checkbox" class="switch" data-dl-phone ${toPhone() ? 'checked' : ''}></label>`
  : '');
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-dl-phone]')) store.set('dl.toPhone', e.target.checked); });

(function start() {
  if (!D.profile) return setTimeout(start, 300); // wait until app.js has loaded your state
  api('/api/downloads').then((list) => {
    absorbDownloads(list);
    if (['downloads', 'playlists', 'library'].includes(route.name) || (route.name === 'home' && list.length)) render();
  }).catch(() => {});
})();
