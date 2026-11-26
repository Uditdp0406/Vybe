/* Vybe — personal music player (front end). No build step, no framework. */
'use strict';

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (sec) => {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const fmtLong = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h} hr ${m} min` : `${m} min`;
};
const ago = (ts) => {
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} hr ago`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};
const strHash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); };
const shuffleArr = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
const store = {
  get(k, d) { try { const v = localStorage.getItem('vybe.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('vybe.' + k, JSON.stringify(v)); } catch {} },
};
async function api(url, opts = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

// ---------------------------------------------------------------- icons
const P_ = {
  play: 'M8 5.1v13.8a.6.6 0 0 0 .9.5l11-6.9a.6.6 0 0 0 0-1L8.9 4.6a.6.6 0 0 0-.9.5z',
  pause: 'M6 4.5h4v15H6zm8 0h4v15h-4z',
  note: 'M10 4v10.6A3.5 3.5 0 1 0 12 18V8h6V4z',
  more: 'M5 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm7 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm7 0a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z',
  heart: 'M12 20.5s-7.6-4.6-9.6-9.3C1.1 8.1 3.2 4.5 6.7 4.5c2.1 0 3.6 1.2 5.3 3 1.7-1.8 3.2-3 5.3-3 3.5 0 5.6 3.6 4.3 6.7-2 4.7-9.6 9.3-9.6 9.3z',
  person: 'M12 3a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 11c4.4 0 8 2.2 8 5v2H4v-2c0-2.8 3.6-5 8-5z',
  album: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0 2a1 1 0 1 1 0 2 1 1 0 0 1 0-2z',
  repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z',
  shuffle: 'M17 3l4 4-4 4V8h-1.6c-1 0-1.9.5-2.5 1.3l-1.3 1.9-1.2-1.8 1-1.4C12.4 6.8 13.8 6 15.4 6H17zM3 6h2.6c1.6 0 3 .8 3.9 2.1l5.6 8.2c.6.8 1.5 1.3 2.5 1.3H17v-3l4 4-4 4v-3h-1.6c-1.6 0-3-.8-3.9-2.1L6 9.3C5.4 8.5 4.6 8 3.6 8H3zm0 10h.6c1 0 1.9-.5 2.5-1.3l1.3-1.9 1.2 1.8-1 1.4C6.7 17.2 5.2 18 3.6 18H3z',
  volMute: 'M3 9v6h4l5 5V4L7 9zm13.6 3-2.7-2.7 1.4-1.4 2.7 2.7 2.7-2.7 1.4 1.4-2.7 2.7 2.7 2.7-1.4 1.4-2.7-2.7-2.7 2.7-1.4-1.4z',
  volLow: 'M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4z',
  volHigh: 'M3 9v6h4l5 5V4L7 9zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z',
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z',
  clock: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm1 3v4.6l3.4 2-1 1.7L11 12.7V7z',
  folder: 'M3 5h7l2 2h9v12H3z',
};
const ico = (name, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}"><path d="${P_[name]}"/></svg>`;
const heartIco = (on) => on
  ? `<svg viewBox="0 0 24 24"><path d="${P_.heart}"/></svg>`
  : `<svg viewBox="0 0 24 24"><path d="${P_.heart}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
const repeatIco = (mode) => mode === 'one'
  ? `<svg viewBox="0 0 24 24"><path d="${P_.repeat}"/><text x="12" y="14.6" font-size="7.5" font-weight="800" text-anchor="middle" fill="currentColor">1</text></svg>`
  : ico('repeat');

// ---------------------------------------------------------------- data
const D = {
  tracks: [], byId: new Map(), albums: new Map(), artists: new Map(), genres: new Map(),
  playlists: [], likes: new Set(), likesOrder: [], plays: {}, history: [],
  scannedAt: null, scanning: false, progress: { done: 0, total: 0 }, musicDirs: [],
};
const albumKey = (t) => strHash((t.albumArtist || '') + '\u0000' + (t.album || ''));

function indexLibrary(tracks) {
  D.tracks = tracks;
  D.byId = new Map(tracks.map((t) => [t.id, t]));
  D.albums = new Map(); D.artists = new Map(); D.genres = new Map();
  for (const t of tracks) {
    const k = albumKey(t); t.albumId = k;
    let a = D.albums.get(k);
    if (!a) D.albums.set(k, a = { id: k, name: t.album, artist: t.albumArtist, year: t.year, tracks: [], cover: null, addedAt: 0 });
    a.tracks.push(t.id);
    if (!a.cover && t.cover) a.cover = t.cover;
    if (!a.year && t.year) a.year = t.year;
    a.addedAt = Math.max(a.addedAt, t.addedAt || 0);

    for (const name of new Set([t.artist, t.albumArtist])) {
      if (!name) continue;
      let ar = D.artists.get(name);
      if (!ar) D.artists.set(name, ar = { name, tracks: [], albums: new Set(), cover: null });
      ar.tracks.push(t.id);
      if (t.albumArtist === name) ar.albums.add(k);
      if (!ar.cover && t.cover) ar.cover = t.cover;
    }
    if (t.genre) {
      let g = D.genres.get(t.genre);
      if (!g) D.genres.set(t.genre, g = { name: t.genre, tracks: [] });
      g.tracks.push(t.id);
    }
  }
  const byDiscTrack = (x, y) => {
    const a = D.byId.get(x), b = D.byId.get(y);
    return (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 999) - (b.trackNo || 999) || a.title.localeCompare(b.title);
  };
  for (const a of D.albums.values()) a.tracks.sort(byDiscTrack);
}
const T = (id) => D.byId.get(id);
const coverOf = (id) => T(id)?.cover || null;

// ---------------------------------------------------------------- art
function artHtml(url, cls = '', fallback = 'note') {
  return url
    ? `<div class="art ${cls}" style="background-image:url('${esc(url)}')"></div>`
    : `<div class="art ${cls}">${ico(fallback)}</div>`;
}
function playlistArt(pl, cls = '') {
  const covers = [];
  for (const id of pl.tracks) {
    const c = coverOf(id);
    if (c && !covers.includes(c)) covers.push(c);
    if (covers.length === 4) break;
  }
  if (covers.length >= 4) return `<div class="art mosaic ${cls}">${covers.map((c) => `<div style="background-image:url('${esc(c)}')"></div>`).join('')}</div>`;
  return artHtml(covers[0], cls);
}
const likedArt = (cls = '') => `<div class="art liked ${cls}">${heartIco(true)}</div>`;

const colorCache = new Map();
function dominantColor(url) {
  if (!url) return Promise.resolve(null);
  if (colorCache.has(url)) return colorCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 24;
        const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 24, 24);
        const d = x.getImageData(0, 0, 24, 24).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const w = 1 + (mx - mn) / 32; // favour saturated pixels
          r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        r /= n; g /= n; b /= n;
        const k = Math.min(1, 150 / Math.max(r, g, b, 1)); // keep it darkish
        resolve(`rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
  colorCache.set(url, p);
  return p;
}
const palette = ['#e13300', '#1e3264', '#8400e7', '#e8115b', '#148a08', '#bc5900', '#477d95', '#503750', '#af2896', '#0d73ec', '#8d67ab', '#27856a', '#ba5d07', '#e91429', '#777777'];
const colorFor = (s) => palette[parseInt(strHash(s), 36) % palette.length];

// ---------------------------------------------------------------- player
const audio = $('#audio');
const P = {
  ctx: null,         // { type, id, name, href }
  list: [],          // track ids in context order
  order: [],         // indices into list (shuffled or not)
  pos: -1,           // position in order
  manual: [],        // "Add to queue" items, played before the context continues
  current: null,     // current track id
  fromManual: false,
  shuffle: store.get('shuffle', false),
  repeat: store.get('repeat', 'off'), // off | all | one
  volume: store.get('volume', 0.8),
  muted: store.get('muted', false),
  counted: false,
};

function buildOrder(startIdx) {
  P.order = P.list.map((_, i) => i);
  if (P.shuffle) {
    const rest = shuffleArr(P.order.filter((i) => i !== startIdx));
    P.order = startIdx >= 0 ? [startIdx, ...rest] : rest;
    P.pos = 0;
  } else P.pos = Math.max(0, startIdx);
}

function playList(ids, startIdx = 0, ctx = null, { forceShuffle } = {}) {
  ids = ids.filter((id) => D.byId.has(id));
  if (!ids.length) return toast('Nothing to play');
  if (forceShuffle != null && forceShuffle !== P.shuffle) setShuffle(forceShuffle, true);
  P.list = ids; P.ctx = ctx;
  if (P.shuffle && startIdx === -1) startIdx = Math.floor(Math.random() * ids.length);
  buildOrder(Math.max(0, startIdx));
  P.fromManual = false;
  load(P.list[P.order[P.pos]], true);
}

function load(id, autoplay = true, startAt = 0) {
  const t = T(id);
  if (!t) return;
  P.current = id; P.counted = false;
  audio.src = `/api/stream/${id}`;
  if (startAt) audio.addEventListener('loadedmetadata', () => { audio.currentTime = startAt; }, { once: true });
  if (autoplay) audio.play().catch(() => {});
  updateNowPlaying();
  savePlayer();
}

function next(auto = false) {
  if (auto && P.repeat === 'one' && P.current) { audio.currentTime = 0; audio.play(); return; }
  if (P.manual.length) { P.fromManual = true; return load(P.manual.shift()); }
  P.fromManual = false;
  if (P.pos + 1 < P.order.length) { P.pos++; return load(P.list[P.order[P.pos]]); }
  if (P.repeat !== 'off' && P.list.length) {
    if (P.shuffle) shuffleArr(P.order);
    P.pos = 0;
    return load(P.list[P.order[0]]);
  }
  // end of queue
  audio.pause();
  if (auto) audio.currentTime = 0;
}

function prev() {
  if (audio.currentTime > 3 || P.pos <= 0) { audio.currentTime = 0; return; }
  P.pos--; P.fromManual = false;
  load(P.list[P.order[P.pos]]);
}

function togglePlay() {
  if (!P.current) {
    if (D.tracks.length) playList(D.tracks.map((t) => t.id), -1, { type: 'songs', id: 'all', name: 'All songs', href: '#/songs' });
    return;
  }
  audio.paused ? audio.play().catch(() => {}) : audio.pause();
}

function setShuffle(on, silent) {
  P.shuffle = on; store.set('shuffle', on);
  if (P.list.length) {
    const curIdx = P.fromManual ? -1 : P.order[P.pos];
    if (on) buildOrder(curIdx);
    else { P.order = P.list.map((_, i) => i); P.pos = Math.max(0, curIdx); }
  }
  if (!silent) toast(on ? 'Shuffle on' : 'Shuffle off');
  renderControls(); renderQueue(); savePlayer();
}
function cycleRepeat() {
  P.repeat = { off: 'all', all: 'one', one: 'off' }[P.repeat];
  store.set('repeat', P.repeat);
  renderControls();
}
function playNext(ids) { P.manual.unshift(...ids); toast(ids.length > 1 ? `${ids.length} songs will play next` : 'Playing next'); afterQueueChange(); }
function addToQueue(ids) { P.manual.push(...ids); toast(ids.length > 1 ? `Added ${ids.length} songs to queue` : 'Added to queue'); afterQueueChange(); }
function afterQueueChange() { if (!P.current) next(); renderQueue(); savePlayer(); }

function isCtxActive(type, id) { return P.ctx && P.ctx.type === type && P.ctx.id === id; }
function isCtxPlaying(type, id) { return isCtxActive(type, id) && !audio.paused; }

function savePlayer() {
  store.set('player', {
    ctx: P.ctx, list: P.list, order: P.order, pos: P.pos, manual: P.manual,
    current: P.current, time: audio.currentTime || 0,
  });
}
function restorePlayer() {
  const s = store.get('player', null);
  if (!s || !s.current || !D.byId.has(s.current)) return;
  P.ctx = s.ctx; P.list = (s.list || []);
  P.order = s.order || []; P.pos = s.pos ?? -1;
  if (P.list.some((id) => !D.byId.has(id))) { // library changed; drop missing tracks
    const curIdx = P.order[P.pos];
    const keep = P.list.map((id) => D.byId.has(id));
    const remap = []; let n = 0; keep.forEach((k, i) => { if (k) remap[i] = n++; });
    P.list = P.list.filter((_, i) => keep[i]);
    P.order = P.order.filter((i) => keep[i]).map((i) => remap[i]);
    P.pos = Math.max(0, P.order.indexOf(remap[curIdx]));
  }
  P.manual = (s.manual || []).filter((id) => D.byId.has(id));
  load(s.current, false, s.time || 0);
}

// audio events
audio.volume = P.muted ? 0 : P.volume;
audio.addEventListener('play', () => { renderControls(); updatePlayingMarks(); });
audio.addEventListener('pause', () => { renderControls(); updatePlayingMarks(); savePlayer(); });
audio.addEventListener('ended', () => next(true));
audio.addEventListener('error', () => {
  if (!audio.src || !P.current) return;
  toast(`Can't play "${T(P.current)?.title}" — skipping`);
  setTimeout(() => next(true), 600);
});
let lastSave = 0;
audio.addEventListener('timeupdate', () => {
  renderProgress();
  const d = audio.duration;
  if (!P.counted && P.current && (audio.currentTime > 30 || (d && audio.currentTime > d / 2))) {
    P.counted = true;
    const id = P.current;
    api(`/api/played/${id}`, { method: 'POST' }).catch(() => {});
    D.plays[id] = (D.plays[id] || 0) + 1;
    D.history.unshift({ id, at: Date.now() });
  }
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); savePlayer(); }
});
audio.addEventListener('loadedmetadata', renderProgress);
window.addEventListener('beforeunload', savePlayer);

// ---------------------------------------------------------------- player UI
function makeSlider(el, { onInput, onCommit }) {
  let dragging = false;
  const frac = (e) => { const r = el.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  el.addEventListener('pointerdown', (e) => {
    dragging = true; el.classList.add('drag'); el.setPointerCapture(e.pointerId);
    const f = frac(e); set(f); onInput?.(f);
  });
  el.addEventListener('pointermove', (e) => { if (dragging) { const f = frac(e); set(f); onInput?.(f); } });
  el.addEventListener('pointerup', (e) => { if (!dragging) return; dragging = false; el.classList.remove('drag'); onCommit?.(frac(e)); });
  function set(f) {
    el.firstElementChild.style.width = f * 100 + '%';
    el.lastElementChild.style.left = f * 100 + '%';
  }
  return { set, get dragging() { return dragging; } };
}
const seek = makeSlider($('#seek'), {
  onInput: (f) => { $('#curTime').textContent = fmt(f * (audio.duration || 0)); },
  onCommit: (f) => { if (audio.duration) audio.currentTime = f * audio.duration; },
});
const vol = makeSlider($('#volume'), {
  onInput: (f) => setVolume(f),
});
function setVolume(f) {
  P.volume = f; P.muted = f === 0 ? P.muted : false;
  audio.volume = P.muted ? 0 : f;
  store.set('volume', f); store.set('muted', P.muted);
  renderVolume();
}
function toggleMute() { P.muted = !P.muted; audio.volume = P.muted ? 0 : P.volume; store.set('muted', P.muted); renderVolume(); }
function renderVolume() {
  const v = P.muted ? 0 : P.volume;
  vol.set(v);
  $('#muteBtn').innerHTML = ico(v === 0 ? 'volMute' : v < 0.5 ? 'volLow' : 'volHigh');
}
function renderProgress() {
  const d = audio.duration || T(P.current)?.duration || 0;
  if (!seek.dragging) {
    seek.set(d ? audio.currentTime / d : 0);
    $('#curTime').textContent = fmt(audio.currentTime);
  }
  $('#durTime').textContent = fmt(d);
  if ('mediaSession' in navigator && d && isFinite(d)) {
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(audio.currentTime, d), playbackRate: audio.playbackRate }); } catch {}
  }
}
function renderControls() {
  $('#playBtn').innerHTML = ico(audio.paused ? 'play' : 'pause');
  $('#playBtn').title = audio.paused ? 'Play (Space)' : 'Pause (Space)';
  $('#shuffleBtn').classList.toggle('on', P.shuffle);
  $('#repeatBtn').innerHTML = repeatIco(P.repeat);
  $('#repeatBtn').classList.toggle('on', P.repeat !== 'off');
  $('#repeatBtn').title = { off: 'Enable repeat', all: 'Enable repeat one', one: 'Disable repeat' }[P.repeat] + ' (R)';
  $$('.big-play[data-ctx]').forEach((b) => {
    const [type, id] = b.dataset.ctx.split('|');
    b.innerHTML = ico(isCtxPlaying(type, id) ? 'pause' : 'play');
  });
  document.title = P.current && !audio.paused ? `${T(P.current).title} • ${T(P.current).artist}` : 'Vybe';
}
function updateNowPlaying() {
  const t = T(P.current);
  if (!t) return;
  $('#nowCover').style.backgroundImage = t.cover ? `url('${t.cover}')` : '';
  $('#nowCover').innerHTML = t.cover ? '' : `<div class="art" style="width:100%;height:100%;border-radius:4px">${ico('note')}</div>`;
  $('#nowTitle').textContent = t.title;
  $('#nowTitle').href = `#/album/${t.albumId}`;
  $('#nowArtist').textContent = t.artist;
  $('#nowArtist').href = `#/artist/${encodeURIComponent(t.artist)}`;
  $('#nowLike').hidden = false;
  renderLike();
  renderControls(); renderProgress(); renderQueue(); updatePlayingMarks();
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: t.album,
      artwork: t.cover ? [{ src: new URL(t.cover, location.href).href, sizes: '512x512' }] : [],
    });
  }
}
function renderLike() {
  const on = D.likes.has(P.current);
  $('#nowLike').innerHTML = heartIco(on);
  $('#nowLike').classList.toggle('on', on);
  $('#nowLike').title = on ? 'Remove from Liked Songs' : 'Save to Liked Songs';
}
function updatePlayingMarks() {
  const paused = audio.paused;
  $$('.tr[data-id]').forEach((row) => {
    const on = row.dataset.id === P.current;
    row.classList.toggle('playing', on);
    row.classList.toggle('paused', on && paused);
    const n = row.querySelector('.c-num .n');
    if (n) n.innerHTML = on && !paused ? '<span class="eq"><i></i><i></i><i></i></span>' : esc(n.dataset.n);
    const p = row.querySelector('.c-num .p');
    if (p) p.innerHTML = ico(on && !paused ? 'pause' : 'play');
  });
  $$('.lib-item[data-ctx]').forEach((el) => {
    const [type, id] = el.dataset.ctx.split('|');
    el.classList.toggle('playing', isCtxActive(type, id));
  });
  renderControls();
}

$('#playBtn').onclick = togglePlay;
$('#nextBtn').onclick = () => next();
$('#prevBtn').onclick = prev;
$('#shuffleBtn').onclick = () => setShuffle(!P.shuffle);
$('#repeatBtn').onclick = cycleRepeat;
$('#muteBtn').onclick = toggleMute;
$('#nowLike').onclick = () => P.current && toggleLike(P.current);
$('#nowCover').onclick = () => P.current && (location.hash = `#/album/${T(P.current).albumId}`);
$('#queueBtn').onclick = () => toggleQueue();
$('#closeQueue').onclick = () => toggleQueue(false);

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => audio.play());
  ms.setActionHandler('pause', () => audio.pause());
  ms.setActionHandler('previoustrack', prev);
  ms.setActionHandler('nexttrack', () => next());
  try { ms.setActionHandler('seekto', (e) => { audio.currentTime = e.seekTime; }); } catch {}
  try { ms.setActionHandler('seekbackward', () => { audio.currentTime -= 10; }); } catch {}
  try { ms.setActionHandler('seekforward', () => { audio.currentTime += 10; }); } catch {}
}

// ---------------------------------------------------------------- queue panel
function toggleQueue(force) {
  const show = force ?? $('#queuePanel').hidden;
  $('#queuePanel').hidden = !show;
  $('#queueBtn').classList.toggle('on', show);
  store.set('queueOpen', show);
  renderQueue();
}
function qItem(id, extra = '', attrs = '') {
  const t = T(id);
  if (!t) return '';
  return `<div class="q-item ${extra}" ${attrs}>${artHtml(t.cover)}<div><div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist)}</div></div>${extra.includes('current') ? '' : `<button class="icon-btn q-remove" title="Remove">${ico('close')}</button>`}</div>`;
}
function renderQueue() {
  if ($('#queuePanel').hidden) return;
  let h = '';
  if (P.current) h += `<h4>Now playing</h4>${qItem(P.current, 'current')}`;
  if (P.manual.length) h += `<h4>Next in queue</h4>` + P.manual.map((id, i) => qItem(id, '', `data-manual="${i}"`)).join('');
  const upcoming = P.order.slice(P.pos + 1, P.pos + 81);
  if (upcoming.length) h += `<h4>Next from: ${P.ctx?.href ? `<a href="${esc(P.ctx.href)}">${esc(P.ctx.name)}</a>` : esc(P.ctx?.name || 'Queue')}</h4>` + upcoming.map((li, k) => qItem(P.list[li], '', `data-up="${k}"`)).join('');
  if (!h) h = '<div class="empty" style="padding:40px 8px">Your queue is empty.<br>Play something!</div>';
  $('#queueBody').innerHTML = h;
}
$('#queueBody').addEventListener('click', (e) => {
  const item = e.target.closest('.q-item');
  if (!item) return;
  const rm = e.target.closest('.q-remove');
  if (item.dataset.manual != null) {
    const i = +item.dataset.manual;
    const [id] = P.manual.splice(i, 1);
    if (!rm) { P.fromManual = true; load(id); }
  } else if (item.dataset.up != null) {
    const k = +item.dataset.up;
    if (rm) P.order.splice(P.pos + 1 + k, 1);
    else { P.pos += 1 + k; P.fromManual = false; load(P.list[P.order[P.pos]]); }
  }
  renderQueue(); savePlayer();
});

// ---------------------------------------------------------------- likes & playlists
async function toggleLike(id, force) {
  const on = force ?? !D.likes.has(id);
  if (on) { D.likes.add(id); D.likesOrder = [id, ...D.likesOrder.filter((x) => x !== id)]; }
  else { D.likes.delete(id); D.likesOrder = D.likesOrder.filter((x) => x !== id); }
  toast(on ? 'Added to Liked Songs' : 'Removed from Liked Songs');
  renderLike();
  $$(`.tr[data-id="${id}"] .like-btn`).forEach((b) => { b.classList.toggle('on', on); b.innerHTML = heartIco(on); });
  renderSidebar();
  if (route.name === 'liked') render();
  await api(`/api/likes/${id}`, { method: 'PUT', body: { liked: on } }).catch(() => toast('Could not save like'));
}
async function createPlaylist(name, tracks = [], go = true) {
  const n = D.playlists.length + 1;
  const pl = await api('/api/playlists', { method: 'POST', body: { name: name || `My Playlist #${n}`, tracks } });
  D.playlists.push(pl);
  renderSidebar();
  if (go) location.hash = `#/playlist/${pl.id}`;
  return pl;
}
async function savePlaylist(pl) {
  await api(`/api/playlists/${pl.id}`, { method: 'PUT', body: pl }).catch(() => toast('Could not save playlist'));
  renderSidebar();
}
async function addToPlaylist(pl, ids) {
  const fresh = ids.filter((id) => !pl.tracks.includes(id));
  if (!fresh.length) return toast(`Already in ${pl.name}`);
  pl.tracks.push(...fresh);
  toast(`Added to ${pl.name}`);
  await savePlaylist(pl);
  if (route.name === 'playlist' && route.id === pl.id) render();
}
async function deletePlaylist(pl) {
  if (!confirm(`Delete "${pl.name}"? This can't be undone.`)) return;
  await api(`/api/playlists/${pl.id}`, { method: 'DELETE' });
  D.playlists = D.playlists.filter((p) => p !== pl);
  renderSidebar();
  if (route.name === 'playlist' && route.id === pl.id) location.hash = '#/';
  toast('Playlist deleted');
}
function editPlaylistModal(pl) {
  const m = $('#modal');
  m.innerHTML = `<form class="modal"><h3>Edit details</h3>
    <input name="name" maxlength="120" value="${esc(pl.name)}" placeholder="Add a name" required>
    <textarea name="description" rows="3" maxlength="500" placeholder="Add an optional description">${esc(pl.description || '')}</textarea>
    <div class="row"><button type="button" class="pill-btn ghost" data-close>Cancel</button><button class="pill-btn">Save</button></div></form>`;
  m.hidden = false;
  const f = $('form', m);
  f.name.focus(); f.name.select();
  f.onsubmit = async (e) => {
    e.preventDefault();
    pl.name = f.name.value.trim() || pl.name;
    pl.description = f.description.value.trim();
    m.hidden = true;
    await savePlaylist(pl); render();
  };
  $('[data-close]', m).onclick = () => { m.hidden = true; };
}
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') e.target.hidden = true; });
$('#newPlaylistBtn').onclick = () => createPlaylist();

// ---------------------------------------------------------------- context menu
const menu = $('#menu');
function openMenu(x, y, items) {
  menu.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : it.label ? `<div class="label">${esc(it.label)}</div>` : `<button data-i="${i}">${esc(it.text)}${it.sub ? ' ›' : ''}</button>`).join('');
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  menu.onclick = (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const it = items[+b.dataset.i];
    if (it.sub) { const rr = b.getBoundingClientRect(); openMenu(rr.left + 20, rr.top, it.sub()); return; }
    closeMenu(); it.fn();
  };
}
function closeMenu() { menu.hidden = true; }
document.addEventListener('mousedown', (e) => { if (!menu.contains(e.target)) closeMenu(); });
window.addEventListener('blur', closeMenu);
$('#main').addEventListener('scroll', closeMenu, { passive: true });

function playlistSubmenu(ids) {
  return () => [
    { text: '+ New playlist', fn: () => createPlaylist(ids.length === 1 ? T(ids[0]).title : null, ids, false).then((pl) => toast(`Added to ${pl.name}`)) },
    ...(D.playlists.length ? ['-'] : []),
    ...D.playlists.map((pl) => ({ text: pl.name, fn: () => addToPlaylist(pl, ids) })),
  ];
}
function trackMenu(ids, x, y, { playlist } = {}) {
  const one = ids.length === 1 ? T(ids[0]) : null;
  const items = [
    { text: 'Add to queue', fn: () => addToQueue(ids) },
    { text: 'Play next', fn: () => playNext(ids) },
    '-',
    { text: 'Add to playlist', sub: playlistSubmenu(ids) },
  ];
  if (playlist) items.push({ text: 'Remove from this playlist', fn: () => { playlist.tracks = playlist.tracks.filter((id) => !ids.includes(id)); savePlaylist(playlist).then(render); } });
  if (one) {
    const liked = D.likes.has(one.id);
    items.push({ text: liked ? 'Remove from Liked Songs' : 'Save to Liked Songs', fn: () => toggleLike(one.id) });
    items.push('-');
    items.push({ text: 'Go to artist', fn: () => { location.hash = `#/artist/${encodeURIComponent(one.artist)}`; } });
    items.push({ text: 'Go to album', fn: () => { location.hash = `#/album/${one.albumId}`; } });
    items.push({ text: 'Show file info', fn: () => toast(`${one.codec || ''}${one.bitrate ? ' · ' + one.bitrate + ' kbps' : ''} · ${fmt(one.duration)}${one.year ? ' · ' + one.year : ''}`) });
  } else {
    items.push({ text: `Like all ${ids.length}`, fn: () => ids.forEach((id) => toggleLike(id, true)) });
  }
  openMenu(x, y, items);
}
function collectionMenu(ids, x, y, extra = []) {
  openMenu(x, y, [
    { text: 'Add to queue', fn: () => addToQueue(ids) },
    { text: 'Play next', fn: () => playNext(ids) },
    { text: 'Shuffle play', fn: () => playList(ids, -1, null, { forceShuffle: true }) },
    '-',
    { text: 'Add to playlist', sub: playlistSubmenu(ids) },
    ...extra,
  ]);
}

// ---------------------------------------------------------------- toast
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------------------------------------------------------------- track table
const lists = {}; // listId -> { ids, ctx, playlist }
let listSeq = 0;
let selection = { list: null, set: new Set(), anchor: null };

function trackTable(ids, ctx, { album = true, added = null, numbers = 'index', playlist = null, sort = null, playIds = null, offset = 0 } = {}) {
  const lid = 'l' + (++listSeq);
  lists[lid] = { ids, ctx, playlist, playIds, offset };
  const sortCls = (k) => (sort && sort.key === k ? 'sorted' : '');
  const arrow = (k) => (sort && sort.key === k ? (sort.dir > 0 ? ' ▲' : ' ▼') : '');
  const head = `<div class="tr head">
    <span class="c-num ${sortCls('index')}" data-sort="index">#</span>
    <span class="c-title ${sortCls('title')}" data-sort="title">Title${arrow('title')}</span>
    <span class="c-album ${sortCls('album')}" data-sort="album">Album${arrow('album')}</span>
    <span class="c-added ${sortCls('added')}" data-sort="added">${esc(added || 'Date added')}${arrow('added')}</span>
    <span class="c-dur ${sortCls('duration')}" data-sort="duration">${ico('clock')}</span>
  </div>`;
  const cls = `tracks ${album ? '' : 'no-album'} ${added ? '' : 'no-added'}`;
  const html = `<div class="${cls}" data-list="${lid}" data-sortable="${sort ? 1 : ''}">${head}<div class="rows"></div></div>`;
  requestAnimationFrame(() => renderRows(lid, numbers, added));
  return html;
}
function rowHtml(lid, i, id, numbers, added) {
  const t = T(id);
  if (!t) return '';
  const n = numbers === 'track' ? (t.trackNo || '–') : i + 1;
  const liked = D.likes.has(id);
  const addedTxt = added === 'Date added' ? ago(t.addedAt) : added === 'Plays' ? plural(D.plays[id] || 0, 'play') : '';
  return `<div class="tr" draggable="true" data-i="${i}" data-id="${id}">
    <div class="c-num"><span class="n" data-n="${n}">${n}</span><button class="p">${ico('play')}</button></div>
    <div class="c-title">${numbers === 'track' ? '' : artHtml(t.cover)}<div><div class="t">${esc(t.title)}</div><div class="s"><a href="#/artist/${encodeURIComponent(t.artist)}">${esc(t.artist)}</a></div></div></div>
    <div class="c-album"><a href="#/album/${t.albumId}">${esc(t.album)}</a></div>
    <div class="c-added">${esc(addedTxt)}</div>
    <div class="c-dur"><button class="icon-btn like-btn ${liked ? 'on' : ''}" title="Like">${heartIco(liked)}</button><span>${fmt(t.duration)}</span><button class="icon-btn more-btn" title="More">${ico('more')}</button></div>
  </div>`;
}
function renderRows(lid, numbers, added) {
  const box = $(`.tracks[data-list="${lid}"] .rows`);
  if (!box) return;
  const ids = lists[lid].ids;
  const CHUNK = 200;
  let shown = 0;
  const more = () => {
    const end = Math.min(ids.length, shown + CHUNK);
    let h = '';
    for (let i = shown; i < end; i++) h += rowHtml(lid, i, ids[i], numbers, added);
    box.insertAdjacentHTML('beforeend', h);
    shown = end;
    updatePlayingMarks();
    if (shown < ids.length) {
      const sentinel = document.createElement('div');
      sentinel.style.height = '1px';
      box.appendChild(sentinel);
      const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) { io.disconnect(); sentinel.remove(); more(); } }, { root: $('#main'), rootMargin: '800px' });
      io.observe(sentinel);
    }
  };
  more();
}

// row interactions (delegated)
const view = $('#view');
function rowCtx(row) {
  const lid = row.closest('.tracks').dataset.list;
  return { lid, L: lists[lid], i: +row.dataset.i, id: row.dataset.id };
}
function playRow(row) {
  const { L, i, id } = rowCtx(row);
  if (P.current === id) return togglePlay();
  playList(L.playIds || L.ids, i + (L.offset || 0), L.ctx);
}
function selectedIds(row) {
  const { lid, L, id } = rowCtx(row);
  if (selection.list === lid && selection.set.has(id) && selection.set.size > 1) return L.ids.filter((x) => selection.set.has(x));
  return [id];
}
view.addEventListener('click', (e) => {
  const sortEl = e.target.closest('.tr.head [data-sort]');
  if (sortEl && sortEl.closest('[data-sortable="1"]')) { changeSort(sortEl.dataset.sort); return; }
  const row = e.target.closest('.tr[data-id]');
  if (row) {
    if (e.target.closest('a')) return;
    if (e.target.closest('.p')) return playRow(row);
    if (e.target.closest('.like-btn')) return toggleLike(row.dataset.id);
    if (e.target.closest('.more-btn')) {
      const r = e.target.closest('.more-btn').getBoundingClientRect();
      return trackMenu(selectedIds(row), r.left - 160, r.bottom, { playlist: rowCtx(row).L.playlist });
    }
    selectRow(row, e);
    return;
  }
  const bp = e.target.closest('[data-play]');
  if (bp) { e.stopPropagation(); return handlePlayAttr(bp); }
  const go = e.target.closest('[data-href]');
  if (go) location.hash = go.dataset.href;
});
view.addEventListener('dblclick', (e) => {
  const row = e.target.closest('.tr[data-id]');
  if (row && !e.target.closest('button, a')) playRow(row);
});
view.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('.tr[data-id]');
  if (row) {
    e.preventDefault();
    const { lid, id, L } = rowCtx(row);
    if (!(selection.list === lid && selection.set.has(id))) selectRow(row, {});
    return trackMenu(selectedIds(row), e.clientX, e.clientY, { playlist: L.playlist });
  }
  const card = e.target.closest('[data-menu], [data-play]');
  if (card) { e.preventDefault(); const ids = idsForPlayAttr(card.dataset.menu || card.dataset.play); if (ids.length) collectionMenu(ids, e.clientX, e.clientY); }
});
function selectRow(row, e) {
  const { lid, L, i, id } = rowCtx(row);
  if (selection.list !== lid) selection = { list: lid, set: new Set(), anchor: null };
  if (e.shiftKey && selection.anchor != null) {
    const [a, b] = [Math.min(selection.anchor, i), Math.max(selection.anchor, i)];
    selection.set = new Set(L.ids.slice(a, b + 1));
  } else if (e.metaKey || e.ctrlKey) {
    selection.set.has(id) ? selection.set.delete(id) : selection.set.add(id);
    selection.anchor = i;
  } else { selection.set = new Set([id]); selection.anchor = i; }
  $$('.tr.selected').forEach((r) => r.classList.remove('selected'));
  $$(`.tracks[data-list="${lid}"] .tr[data-id]`).forEach((r) => r.classList.toggle('selected', selection.set.has(r.dataset.id)));
}

// drag rows -> sidebar playlists / reorder within playlist
let dragIds = null, dragFrom = null;
view.addEventListener('dragstart', (e) => {
  const row = e.target.closest('.tr[data-id]');
  if (!row) return;
  dragIds = selectedIds(row);
  dragFrom = { ...rowCtx(row) };
  e.dataTransfer.effectAllowed = 'copyMove';
  e.dataTransfer.setData('text/plain', dragIds.map((id) => T(id).title).join('\n'));
});
view.addEventListener('dragend', () => { dragIds = null; dragFrom = null; $$('.drag-over').forEach((x) => x.classList.remove('drag-over')); });
view.addEventListener('dragover', (e) => {
  const row = e.target.closest('.tr[data-id]');
  if (!row || !dragFrom?.L.playlist) return;
  if (rowCtx(row).lid !== dragFrom.lid) return;
  e.preventDefault();
  $$('.drag-over').forEach((x) => x.classList.remove('drag-over'));
  row.classList.add('drag-over');
});
view.addEventListener('drop', (e) => {
  const row = e.target.closest('.tr[data-id]');
  if (!row || !dragFrom?.L.playlist) return;
  e.preventDefault();
  const pl = dragFrom.L.playlist;
  const to = +row.dataset.i;
  const moving = pl.tracks.filter((id) => dragIds.includes(id));
  const rest = pl.tracks.filter((id) => !dragIds.includes(id));
  const target = pl.tracks[to];
  let at = rest.indexOf(target);
  if (at === -1) at = rest.length; else if (to > dragFrom.i) at++;
  rest.splice(at, 0, ...moving);
  pl.tracks = rest;
  savePlaylist(pl).then(render);
});

// [data-play] buttons on cards, headers, etc.
function idsForPlayAttr(v) {
  const [type, id] = v.split('|');
  if (type === 'album') return D.albums.get(id)?.tracks || [];
  if (type === 'artist') return artistTracks(id);
  if (type === 'playlist') return D.playlists.find((p) => p.id === id)?.tracks || [];
  if (type === 'liked') return D.likesOrder.filter((x) => D.byId.has(x));
  if (type === 'genre') return D.genres.get(id)?.tracks || [];
  if (type === 'songs') return sortedSongs();
  if (type === 'track') return [id];
  return [];
}
function ctxFor(type, id) {
  if (type === 'album') { const a = D.albums.get(id); return { type, id, name: a?.name, href: `#/album/${id}` }; }
  if (type === 'artist') return { type, id, name: id, href: `#/artist/${encodeURIComponent(id)}` };
  if (type === 'playlist') { const p = D.playlists.find((x) => x.id === id); return { type, id, name: p?.name, href: `#/playlist/${id}` }; }
  if (type === 'liked') return { type, id: 'liked', name: 'Liked Songs', href: '#/liked' };
  if (type === 'genre') return { type, id, name: id, href: `#/genre/${encodeURIComponent(id)}` };
  if (type === 'songs') return { type, id: 'all', name: 'All songs', href: '#/songs' };
  return null;
}
function handlePlayAttr(el) {
  const [type, id] = el.dataset.play.split('|');
  if (type === 'track') { const t = T(id); const a = D.albums.get(t.albumId); return playList(a.tracks, a.tracks.indexOf(id), ctxFor('album', t.albumId)); }
  if (isCtxActive(type, id)) return togglePlay();
  const ids = idsForPlayAttr(el.dataset.play);
  playList(ids, P.shuffle ? -1 : 0, ctxFor(type, id));
}

// ---------------------------------------------------------------- views
const route = { name: 'home' };
function parseRoute() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const [name, ...rest] = h.split('/');
  const arg = rest.join('/');
  Object.assign(route, { name: name || 'home', id: arg, q: arg });
}
window.addEventListener('hashchange', () => { parseRoute(); render(true); });

function setHero(url) {
  const hero = $('.hero', view);
  $('#topbar').style.setProperty('--topbar-bg', '#181818');
  if (!hero) return;
  if (!url) return;
  dominantColor(url).then((c) => {
    if (!c) return;
    hero.style.setProperty('--hero', c);
    $('#topbar').style.setProperty('--topbar-bg', c);
  });
}

function card({ title, sub, art, href, play, round }) {
  return `<div class="card ${round ? 'round' : ''}" data-href="${esc(href)}" ${play ? `data-menu="${esc(play)}"` : ''}>
    <div class="art-wrap">${art}${play ? `<button class="big-play card-play" data-play="${esc(play)}" data-ctx="${esc(play)}">${ico(isCtxPlaying(...play.split('|')) ? 'pause' : 'play')}</button>` : ''}</div>
    <div class="t">${esc(title)}</div><div class="s">${sub}</div></div>`;
}
const albumCard = (a) => card({ title: a.name, sub: `${a.year ? a.year + ' • ' : ''}${esc(a.artist)}`, art: artHtml(a.cover, '', 'album'), href: `#/album/${a.id}`, play: `album|${a.id}` });
const artistCard = (ar) => card({ title: ar.name, sub: 'Artist', art: artHtml(ar.cover, '', 'person'), href: `#/artist/${encodeURIComponent(ar.name)}`, play: `artist|${ar.name}`, round: true });
const playlistCard = (pl) => card({ title: pl.name, sub: esc(pl.description || plural(pl.tracks.length, 'song')), art: playlistArt(pl), href: `#/playlist/${pl.id}`, play: `playlist|${pl.id}` });

function actionBar(playAttr, { shuffle = true, more = true, extra = '' } = {}) {
  const [type, id] = playAttr.split('|');
  return `<div class="action-bar">
    <button class="big-play" data-play="${esc(playAttr)}" data-ctx="${esc(playAttr)}">${ico(isCtxPlaying(type, id) ? 'pause' : 'play')}</button>
    ${shuffle ? `<button class="icon-btn ${P.shuffle ? 'on' : ''}" id="heroShuffle" title="Shuffle">${ico('shuffle')}</button>` : ''}
    ${extra}
    ${more ? `<button class="icon-btn" id="heroMore" title="More options">${ico('more')}</button>` : ''}
  </div>`;
}
function bindActionBar(ids, extraMenu = []) {
  const sh = $('#heroShuffle');
  if (sh) sh.onclick = () => { setShuffle(!P.shuffle); sh.classList.toggle('on', P.shuffle); };
  const mo = $('#heroMore');
  if (mo) mo.onclick = (e) => { const r = mo.getBoundingClientRect(); collectionMenu(ids(), r.left, r.bottom + 4, extraMenu); };
}

function emptyLibrary() {
  return `<div class="empty">${ico('folder')}<h3>Your library is empty</h3>
    <p>Put your music files (MP3, FLAC, M4A, OGG, WAV…) into:</p>
    <p>${D.musicDirs.map((d) => `<code>${esc(d)}</code>`).join('<br>')}</p>
    <p>then hit <b>Rescan</b> (top right). Subfolders are fine — Artist/Album/01 Song.mp3 works great.</p>
    <p style="margin-top:24px"><button class="pill-btn" onclick="rescan()">Rescan now</button></p></div>`;
}

const views = {
  home() {
    if (!D.tracks.length) return D.scanning ? `<div class="empty"><h3>Scanning your music…</h3><p>${D.progress.done} / ${D.progress.total}</p></div>` : emptyLibrary();
    const hr = new Date().getHours();
    const greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
    const quick = [`<div class="quick-item" data-href="#/liked">${likedArt()}<span class="t">Liked Songs</span><button class="big-play" data-play="liked|liked" data-ctx="liked|liked">${ico('play')}</button></div>`];
    const seenAlbums = new Set(); const recentAlbums = [];
    for (const h of D.history) {
      const t = T(h.id); if (!t || seenAlbums.has(t.albumId)) continue;
      seenAlbums.add(t.albumId); recentAlbums.push(D.albums.get(t.albumId));
      if (recentAlbums.length >= 12) break;
    }
    for (const pl of D.playlists.slice(-4).reverse()) quick.push(`<div class="quick-item" data-href="#/playlist/${pl.id}">${playlistArt(pl)}<span class="t">${esc(pl.name)}</span><button class="big-play" data-play="playlist|${pl.id}" data-ctx="playlist|${pl.id}">${ico('play')}</button></div>`);
    for (const a of recentAlbums) { if (quick.length >= 8) break; quick.push(`<div class="quick-item" data-href="#/album/${a.id}">${artHtml(a.cover, '', 'album')}<span class="t">${esc(a.name)}</span><button class="big-play" data-play="album|${a.id}" data-ctx="album|${a.id}">${ico('play')}</button></div>`); }

    const albums = [...D.albums.values()];
    const newest = albums.slice().sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
    const top = Object.entries(D.plays).filter(([id]) => D.byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => id);
    const artistPlays = new Map();
    for (const [id, n] of Object.entries(D.plays)) { const t = T(id); if (t) artistPlays.set(t.artist, (artistPlays.get(t.artist) || 0) + n); }
    const topArtists = [...artistPlays.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => D.artists.get(n)).filter(Boolean);
    const artists = (topArtists.length >= 6 ? topArtists : [...topArtists, ...shuffleArr([...D.artists.values()].filter((a) => !topArtists.includes(a)))]).slice(0, 12);
    const rediscover = shuffleArr(albums.filter((a) => !seenAlbums.has(a.id))).slice(0, 12);

    let h = `<h1 class="greeting">${greet}</h1>
      <div class="mobile-nav"><a class="chip" href="#/search">Search</a><a class="chip" href="#/liked">Liked</a><a class="chip" href="#/songs">Songs</a><a class="chip" href="#/albums">Albums</a><a class="chip" href="#/artists">Artists</a><a class="chip" href="#/playlists">Playlists</a></div>
      <div class="quick">${quick.join('')}</div>`;
    if (recentAlbums.length) h += `<h2 class="section">Recently played</h2><div class="grid row">${recentAlbums.map(albumCard).join('')}</div>`;
    if (top.length) h += `<h2 class="section">Your top tracks</h2>${trackTable(top, null, { album: true, added: 'Plays' })}`;
    h += `<h2 class="section">Recently added <a href="#/albums">Show all</a></h2><div class="grid row">${newest.map(albumCard).join('')}</div>`;
    if (D.playlists.length) h += `<h2 class="section">Your playlists</h2><div class="grid row">${D.playlists.map(playlistCard).join('')}</div>`;
    h += `<h2 class="section">${topArtists.length ? 'Your favourite artists' : 'Artists'} <a href="#/artists">Show all</a></h2><div class="grid row">${artists.map(artistCard).join('')}</div>`;
    if (rediscover.length) h += `<h2 class="section">Rediscover</h2><div class="grid row">${rediscover.map(albumCard).join('')}</div>`;
    return h;
  },

  search() {
    const q = (route.q || '').trim();
    setTimeout(() => { const i = $('#searchInput'); if (document.activeElement !== i) { i.value = q; i.focus(); } });
    if (!q) {
      const genres = [...D.genres.values()].sort((a, b) => b.tracks.length - a.tracks.length);
      let h = `<h2 class="section">Browse all</h2><div class="genres">`;
      h += `<div class="genre" style="background:#e13300" data-href="#/songs">All songs<span class="count">${plural(D.tracks.length, 'song')}</span></div>`;
      h += `<div class="genre" style="background:#1e3264" data-href="#/albums">Albums<span class="count">${plural(D.albums.size, 'album')}</span></div>`;
      h += `<div class="genre" style="background:#8400e7" data-href="#/artists">Artists<span class="count">${plural(D.artists.size, 'artist')}</span></div>`;
      h += `<div class="genre" style="background:#148a08" data-href="#/liked">Liked Songs<span class="count">${plural(D.likes.size, 'song')}</span></div>`;
      h += genres.map((g) => `<div class="genre" style="background:${colorFor(g.name)}" data-href="#/genre/${encodeURIComponent(g.name)}">${esc(g.name)}<span class="count">${plural(g.tracks.length, 'song')}</span></div>`).join('');
      return h + '</div>';
    }
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (s) => { s = s.toLowerCase(); return terms.every((t) => s.includes(t)); };
    const score = (name) => { const n = name.toLowerCase(), ql = q.toLowerCase(); return n === ql ? 3 : n.startsWith(ql) ? 2 : n.includes(ql) ? 1 : 0; };
    const songs = D.tracks.filter((t) => match(`${t.title} ${t.artist} ${t.album} ${t.genre || ''}`))
      .sort((a, b) => score(b.title) - score(a.title) || (D.plays[b.id] || 0) - (D.plays[a.id] || 0));
    const songIds = songs.map((t) => t.id);
    const artists = [...D.artists.values()].filter((a) => match(a.name)).sort((a, b) => score(b.name) - score(a.name) || b.tracks.length - a.tracks.length);
    const albums = [...D.albums.values()].filter((a) => match(`${a.name} ${a.artist}`)).sort((a, b) => score(b.name) - score(a.name));
    const pls = D.playlists.filter((p) => match(p.name));
    if (!songs.length && !artists.length && !albums.length && !pls.length) return `<div class="empty"><h3>No results found for "${esc(q)}"</h3><p>Check the spelling, or try fewer keywords.</p></div>`;

    const cand = [
      artists[0] && { s: score(artists[0].name) + 0.5, html: `<div class="top-result round" data-href="#/artist/${encodeURIComponent(artists[0].name)}">${artHtml(artists[0].cover, '', 'person')}<div class="t">${esc(artists[0].name)}</div><div class="s"><span class="tag">Artist</span></div><button class="big-play" data-play="artist|${esc(artists[0].name)}" data-ctx="artist|${esc(artists[0].name)}">${ico('play')}</button></div>` },
      albums[0] && { s: score(albums[0].name) + 0.2, html: `<div class="top-result" data-href="#/album/${albums[0].id}">${artHtml(albums[0].cover, '', 'album')}<div class="t">${esc(albums[0].name)}</div><div class="s">${esc(albums[0].artist)}<span class="tag">Album</span></div><button class="big-play" data-play="album|${albums[0].id}" data-ctx="album|${albums[0].id}">${ico('play')}</button></div>` },
      songs[0] && { s: score(songs[0].title), html: `<div class="top-result" data-href="#/album/${songs[0].albumId}">${artHtml(songs[0].cover)}<div class="t">${esc(songs[0].title)}</div><div class="s">${esc(songs[0].artist)}<span class="tag">Song</span></div><button class="big-play" data-play="track|${songs[0].id}">${ico('play')}</button></div>` },
    ].filter(Boolean).sort((a, b) => b.s - a.s);

    let h = `<div class="search-top"><div><h2 class="section">Top result</h2>${cand[0].html}</div>`;
    h += `<div><h2 class="section">Songs</h2>${trackTable(songIds.slice(0, 4), { type: 'search', id: q, name: `Search “${q}”`, href: location.hash }, { album: false })}</div></div>`;
    if (songs.length > 4) h += `<h2 class="section">All matching songs (${songs.length})</h2>${trackTable(songIds, { type: 'search', id: q, name: `Search “${q}”`, href: location.hash })}`;
    if (artists.length) h += `<h2 class="section">Artists</h2><div class="grid">${artists.slice(0, 12).map(artistCard).join('')}</div>`;
    if (albums.length) h += `<h2 class="section">Albums</h2><div class="grid">${albums.slice(0, 18).map(albumCard).join('')}</div>`;
    if (pls.length) h += `<h2 class="section">Playlists</h2><div class="grid">${pls.map(playlistCard).join('')}</div>`;
    return h;
  },

  songs() {
    if (!D.tracks.length) return emptyLibrary();
    const ids = sortedSongs();
    const total = D.tracks.reduce((s, t) => s + (t.duration || 0), 0);
    const h = `<div class="hero"><div class="art" style="background:linear-gradient(135deg,#1db954,#0d4f2a);color:#fff">${ico('note')}</div><div class="hero-meta">
      <div class="hero-type">Library</div><h1>All Songs</h1><div class="hero-sub">${plural(D.tracks.length, 'song')}, ${fmtLong(total)}</div></div></div>
      ${actionBar('songs|all')}
      ${trackTable(ids, ctxFor('songs'), { added: 'Date added', sort: songSort })}`;
    setTimeout(() => { bindActionBar(() => sortedSongs()); }, 0);
    return h;
  },

  albums() {
    const sort = store.get('albumSort', 'recent');
    const albums = [...D.albums.values()];
    const sorters = {
      recent: (a, b) => b.addedAt - a.addedAt,
      name: (a, b) => a.name.localeCompare(b.name),
      artist: (a, b) => a.artist.localeCompare(b.artist) || (a.year || 0) - (b.year || 0),
      year: (a, b) => (b.year || 0) - (a.year || 0),
    };
    albums.sort(sorters[sort] || sorters.recent);
    setTimeout(() => { $('#albumSort').onchange = (e) => { store.set('albumSort', e.target.value); render(); }; });
    return `<h1 class="page-title" style="display:flex;justify-content:space-between;align-items:center">Albums
      <select id="albumSort" style="background:#242424;border:0;color:#fff;border-radius:4px;padding:6px 8px;font-size:13px">
      ${['recent:Recently added', 'name:Alphabetical', 'artist:Artist', 'year:Release year'].map((o) => { const [v, l] = o.split(':'); return `<option value="${v}" ${v === sort ? 'selected' : ''}>${l}</option>`; }).join('')}
      </select></h1><div class="grid">${albums.map(albumCard).join('')}</div>`;
  },

  artists() {
    const artists = [...D.artists.values()].sort((a, b) => a.name.localeCompare(b.name));
    return `<h1 class="page-title">Artists</h1><div class="grid">${artists.map(artistCard).join('')}</div>`;
  },

  playlists() {
    return `<h1 class="page-title">Playlists</h1><div class="grid">
      ${card({ title: 'Liked Songs', sub: plural(D.likes.size, 'song'), art: likedArt(), href: '#/liked', play: 'liked|liked' })}
      ${D.playlists.map(playlistCard).join('')}</div>
      <p><button class="pill-btn" onclick="createPlaylist()">Create playlist</button></p>`;
  },

  album() {
    const a = D.albums.get(route.id);
    if (!a) return notFound();
    const total = a.tracks.reduce((s, id) => s + (T(id).duration || 0), 0);
    const multiDisc = new Set(a.tracks.map((id) => T(id).discNo || 1)).size > 1;
    setTimeout(() => { setHero(a.cover); bindActionBar(() => a.tracks); });
    const more = [...D.albums.values()].filter((x) => x.artist === a.artist && x.id !== a.id);
    return `<div class="hero">${artHtml(a.cover, '', 'album')}<div class="hero-meta"><div class="hero-type">Album</div>
      <h1 class="${a.name.length > 30 ? 'long' : ''}">${esc(a.name)}</h1>
      <div class="hero-sub"><b><a href="#/artist/${encodeURIComponent(a.artist)}">${esc(a.artist)}</a></b>${a.year ? ' • ' + a.year : ''} • ${plural(a.tracks.length, 'song')}, ${fmtLong(total)}</div></div></div>
      ${actionBar(`album|${a.id}`, { extra: likeAllBtn(a.tracks) })}
      ${multiDisc ? discTables(a) : trackTable(a.tracks, ctxFor('album', a.id), { album: false, numbers: 'track' })}
      ${more.length ? `<h2 class="section">More by ${esc(a.artist)} <a href="#/artist/${encodeURIComponent(a.artist)}">Show discography</a></h2><div class="grid row">${more.map(albumCard).join('')}</div>` : ''}`;
  },

  artist() {
    const name = route.id;
    const ar = D.artists.get(name);
    if (!ar) return notFound();
    const ids = artistTracks(name);
    const popular = ids.slice().sort((a, b) => (D.plays[b] || 0) - (D.plays[a] || 0)).slice(0, 10);
    const albums = [...ar.albums].map((k) => D.albums.get(k)).sort((a, b) => (b.year || 0) - (a.year || 0));
    const appearsOn = [...new Set(ar.tracks.map((id) => T(id).albumId))].filter((k) => !ar.albums.has(k)).map((k) => D.albums.get(k));
    const totalPlays = ids.reduce((s, id) => s + (D.plays[id] || 0), 0);
    setTimeout(() => { setHero(ar.cover); bindActionBar(() => ids); });
    return `<div class="hero round">${artHtml(ar.cover, '', 'person')}<div class="hero-meta"><div class="hero-type">Artist</div>
      <h1 class="${name.length > 30 ? 'long' : ''}">${esc(name)}</h1>
      <div class="hero-sub">${plural(ids.length, 'song')} • ${plural(albums.length, 'album')}${totalPlays ? ` • ${plural(totalPlays, 'play')} by you` : ''}</div></div></div>
      ${actionBar(`artist|${name}`)}
      <h2 class="section">Popular</h2>${trackTable(popular, ctxFor('artist', name), { added: totalPlays ? 'Plays' : null })}
      ${albums.length ? `<h2 class="section">Discography</h2><div class="grid">${albums.map(albumCard).join('')}</div>` : ''}
      ${appearsOn.length ? `<h2 class="section">Appears on</h2><div class="grid">${appearsOn.map(albumCard).join('')}</div>` : ''}
      <h2 class="section">All songs</h2>${trackTable(ids, ctxFor('artist', name))}`;
  },

  genre() {
    const g = D.genres.get(route.id);
    if (!g) return notFound();
    const total = g.tracks.reduce((s, id) => s + (T(id).duration || 0), 0);
    setTimeout(() => { $('.hero', view)?.style.setProperty('--hero', colorFor(g.name)); bindActionBar(() => g.tracks); });
    return `<div class="hero"><div class="art" style="background:${colorFor(g.name)};color:#fff">${ico('note')}</div><div class="hero-meta"><div class="hero-type">Genre</div>
      <h1>${esc(g.name)}</h1><div class="hero-sub">${plural(g.tracks.length, 'song')}, ${fmtLong(total)}</div></div></div>
      ${actionBar(`genre|${g.name}`)}${trackTable(g.tracks, ctxFor('genre', g.name))}`;
  },

  liked() {
    const ids = D.likesOrder.filter((id) => D.byId.has(id));
    setTimeout(() => { $('.hero', view)?.style.setProperty('--hero', '#5038a0'); $('#topbar').style.setProperty('--topbar-bg', '#3d2c7a'); bindActionBar(() => ids); });
    return `<div class="hero">${likedArt()}<div class="hero-meta"><div class="hero-type">Playlist</div><h1>Liked Songs</h1>
      <div class="hero-sub">${plural(ids.length, 'song')}</div></div></div>
      ${actionBar('liked|liked')}
      ${ids.length ? trackTable(ids, ctxFor('liked')) : `<div class="empty">${heartIco(false)}<h3>Songs you like will appear here</h3><p>Save songs by tapping the heart icon.</p></div>`}`;
  },

  playlist() {
    const pl = D.playlists.find((p) => p.id === route.id);
    if (!pl) return notFound();
    const ids = pl.tracks.filter((id) => D.byId.has(id));
    const total = ids.reduce((s, id) => s + (T(id).duration || 0), 0);
    setTimeout(() => {
      const first = ids.map(coverOf).find(Boolean);
      setHero(first);
      bindActionBar(() => ids, ['-', { text: 'Edit details', fn: () => editPlaylistModal(pl) }, { text: 'Delete', fn: () => deletePlaylist(pl) }]);
      $('.hero h1', view).onclick = () => editPlaylistModal(pl);
      $('.hero .art', view).onclick = () => editPlaylistModal(pl);
    });
    return `<div class="hero">${playlistArt(pl)}<div class="hero-meta"><div class="hero-type">Playlist</div>
      <h1 class="${pl.name.length > 30 ? 'long' : ''}" style="cursor:pointer" title="Edit details">${esc(pl.name)}</h1>
      ${pl.description ? `<div class="hero-desc">${esc(pl.description)}</div>` : ''}
      <div class="hero-sub">${plural(ids.length, 'song')}${ids.length ? ', ' + fmtLong(total) : ''}</div></div></div>
      ${actionBar(`playlist|${pl.id}`)}
      ${ids.length ? trackTable(ids, ctxFor('playlist', pl.id), { playlist: pl }) : `<div class="empty"><h3>Let's find something for your playlist</h3><p>Right-click any song (or use the ••• button) → <b>Add to playlist</b>, or drag songs onto this playlist in the sidebar.</p><p><a class="pill-btn" href="#/search">Find songs</a></p></div>`}`;
  },
};
function notFound() { return `<div class="empty"><h3>Not found</h3><p>This page doesn't exist (maybe the library changed).</p><p><a class="pill-btn" href="#/">Go home</a></p></div>`; }
function likeAllBtn(ids) {
  const all = ids.every((id) => D.likes.has(id));
  setTimeout(() => {
    const b = $('#likeAll');
    if (b) b.onclick = () => { ids.forEach((id) => toggleLike(id, !all)); render(); };
  });
  return `<button class="icon-btn like-btn ${all ? 'on' : ''}" id="likeAll" title="${all ? 'Remove all from Liked Songs' : 'Like all songs'}">${heartIco(all)}</button>`;
}
function discTables(a) {
  const discs = new Map();
  a.tracks.forEach((id) => { const d = T(id).discNo || 1; if (!discs.has(d)) discs.set(d, []); discs.get(d).push(id); });
  // Each disc table plays the whole album starting from the clicked song.
  return [...discs.entries()].map(([d, ids]) =>
    `<h3 style="color:var(--muted);margin:20px 16px 8px;font-size:15px;display:flex;gap:8px;align-items:center">${ico('album')} Disc ${d}</h3>` +
    trackTable(ids, ctxFor('album', a.id), { album: false, numbers: 'track', playIds: a.tracks, offset: a.tracks.indexOf(ids[0]) })).join('');
}
function artistTracks(name) {
  const ar = D.artists.get(name);
  if (!ar) return [];
  const albums = [...ar.albums].map((k) => D.albums.get(k)).sort((a, b) => (a.year || 0) - (b.year || 0));
  const seen = new Set(); const out = [];
  for (const a of albums) for (const id of a.tracks) if (!seen.has(id)) { seen.add(id); out.push(id); }
  for (const id of ar.tracks) if (!seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}

let songSort = store.get('songSort', { key: 'added', dir: -1 });
function sortedSongs() {
  const k = songSort.key, d = songSort.dir;
  const cmp = {
    index: (a, b) => a.title.localeCompare(b.title),
    title: (a, b) => a.title.localeCompare(b.title),
    album: (a, b) => a.album.localeCompare(b.album) || (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 0) - (b.trackNo || 0),
    added: (a, b) => (a.addedAt || 0) - (b.addedAt || 0) || a.title.localeCompare(b.title),
    duration: (a, b) => a.duration - b.duration,
  }[k] || ((a, b) => a.title.localeCompare(b.title));
  return D.tracks.slice().sort((a, b) => cmp(a, b) * d).map((t) => t.id);
}
function changeSort(key) {
  if (route.name !== 'songs') return;
  songSort = songSort.key === key ? { key, dir: -songSort.dir } : { key, dir: key === 'added' ? -1 : 1 };
  store.set('songSort', songSort);
  render();
}

let lastRouteKey = '';
function render(navigated = false) {
  closeMenu();
  const key = location.hash;
  const scroll = $('#main').scrollTop;
  for (const k in lists) delete lists[k];
  selection = { list: null, set: new Set(), anchor: null };
  $('#topbar').style.removeProperty('--topbar-bg');
  const fn = views[route.name] || notFound;
  view.innerHTML = fn();
  $('#searchBox').hidden = route.name !== 'search';
  $$('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === route.name));
  $$('.lib-item').forEach((el) => el.classList.toggle('active', el.dataset.href === key));
  if (navigated && key !== lastRouteKey && route.name !== 'search') $('#main').scrollTop = 0;
  else $('#main').scrollTop = scroll;
  lastRouteKey = key;
  updatePlayingMarks();
  onScroll();
}

// sidebar
function renderSidebar() {
  const items = [
    `<div class="lib-item" data-href="#/liked" data-ctx="liked|liked" data-drop="liked">${likedArt()}<div><div class="t">Liked Songs</div><div class="s">Playlist • ${plural(D.likes.size, 'song')}</div></div></div>`,
    ...D.playlists.map((pl) => `<div class="lib-item" data-href="#/playlist/${pl.id}" data-ctx="playlist|${pl.id}" data-drop="${pl.id}">${playlistArt(pl)}<div><div class="t">${esc(pl.name)}</div><div class="s">Playlist • ${plural(pl.tracks.length, 'song')}</div></div></div>`),
  ];
  const recent = [];
  const seen = new Set();
  for (const h of D.history) { const t = T(h.id); if (t && !seen.has(t.albumId)) { seen.add(t.albumId); recent.push(D.albums.get(t.albumId)); } if (recent.length >= 15) break; }
  const albums = recent.length ? recent : [...D.albums.values()].sort((a, b) => b.addedAt - a.addedAt).slice(0, 15);
  for (const a of albums) items.push(`<div class="lib-item" data-href="#/album/${a.id}" data-ctx="album|${a.id}">${artHtml(a.cover, '', 'album')}<div><div class="t">${esc(a.name)}</div><div class="s">Album • ${esc(a.artist)}</div></div></div>`);
  $('#libList').innerHTML = items.join('');
  updatePlayingMarks();
  $$('.lib-item').forEach((el) => el.classList.toggle('active', el.dataset.href === location.hash));
}
const libList = $('#libList');
libList.addEventListener('click', (e) => { const it = e.target.closest('.lib-item'); if (it) location.hash = it.dataset.href; });
libList.addEventListener('dblclick', (e) => { const it = e.target.closest('.lib-item'); if (it) handlePlayAttr({ dataset: { play: it.dataset.ctx } }); });
libList.addEventListener('contextmenu', (e) => {
  const it = e.target.closest('.lib-item'); if (!it) return;
  e.preventDefault();
  const [type, id] = it.dataset.ctx.split('|');
  const extra = [];
  if (type === 'playlist') {
    const pl = D.playlists.find((p) => p.id === id);
    extra.push('-', { text: 'Edit details', fn: () => editPlaylistModal(pl) }, { text: 'Delete', fn: () => deletePlaylist(pl) });
  }
  collectionMenu(idsForPlayAttr(it.dataset.ctx), e.clientX, e.clientY, extra);
});
libList.addEventListener('dragover', (e) => {
  const it = e.target.closest('.lib-item[data-drop]');
  if (!it || !dragIds) return;
  e.preventDefault();
  $$('.lib-item.drag-over').forEach((x) => x.classList.remove('drag-over'));
  it.classList.add('drag-over');
});
libList.addEventListener('dragleave', (e) => { e.target.closest?.('.lib-item')?.classList.remove('drag-over'); });
libList.addEventListener('drop', (e) => {
  const it = e.target.closest('.lib-item[data-drop]');
  if (!it || !dragIds) return;
  e.preventDefault(); it.classList.remove('drag-over');
  if (it.dataset.drop === 'liked') dragIds.forEach((id) => toggleLike(id, true));
  else addToPlaylist(D.playlists.find((p) => p.id === it.dataset.drop), dragIds);
});

// topbar behaviour
function onScroll() { $('#topbar').classList.toggle('solid', $('#main').scrollTop > 180); }
$('#main').addEventListener('scroll', onScroll, { passive: true });
let searchTimer;
$('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { history.replaceState(null, '', '#/search/' + encodeURIComponent(e.target.value)); parseRoute(); render(); }, 150);
});

// ---------------------------------------------------------------- keyboard
document.addEventListener('keydown', (e) => {
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key === 'Escape') { closeMenu(); $('#modal').hidden = true; return; }
  const k = e.key.toLowerCase();
  if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowRight' && (e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); next(); }
  else if (e.key === 'ArrowLeft' && (e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); prev(); }
  else if (e.key === 'ArrowRight') { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5); }
  else if (e.key === 'ArrowLeft') { audio.currentTime = Math.max(0, audio.currentTime - 5); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setVolume(Math.min(1, P.volume + 0.05)); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); setVolume(Math.max(0, P.volume - 0.05)); }
  else if (k === 's' && !e.ctrlKey && !e.metaKey) setShuffle(!P.shuffle);
  else if (k === 'r' && !e.ctrlKey && !e.metaKey) cycleRepeat();
  else if (k === 'm') toggleMute();
  else if (k === 'l' && P.current) toggleLike(P.current);
  else if (k === 'q') toggleQueue();
  else if (e.key === '/' || (k === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); location.hash = '#/search'; setTimeout(() => $('#searchInput').focus(), 50); }
  else if (k === 'a' && (e.ctrlKey || e.metaKey) && selection.list) {
    e.preventDefault();
    selection.set = new Set(lists[selection.list].ids);
    $$(`.tracks[data-list="${selection.list}"] .tr[data-id]`).forEach((r) => r.classList.add('selected'));
  }
});

// ---------------------------------------------------------------- loading
async function loadLibrary() {
  const lib = await api('/api/library');
  D.scanning = lib.scanning; D.progress = lib.progress; D.scannedAt = lib.scannedAt; D.musicDirs = lib.musicDirs;
  indexLibrary(lib.tracks);
  renderScanStatus();
  return lib;
}
async function loadState() {
  const s = await api('/api/state');
  D.playlists = s.playlists; D.likesOrder = s.likes; D.likes = new Set(s.likes); D.plays = s.plays; D.history = s.history;
}
function renderScanStatus() {
  $('#scanStatus').textContent = D.scanning ? `Scanning… ${D.progress.done}/${D.progress.total}` : D.tracks.length ? plural(D.tracks.length, 'song') : '';
}
async function rescan() {
  $('#rescanBtn').disabled = true;
  D.scanning = true; renderScanStatus();
  const poll = setInterval(async () => { const l = await api('/api/library').catch(() => null); if (l) { D.progress = l.progress; renderScanStatus(); } }, 700);
  try {
    const before = D.tracks.length;
    await api('/api/rescan', { method: 'POST' });
    await loadLibrary();
    const diff = D.tracks.length - before;
    toast(diff > 0 ? `Found ${plural(diff, 'new song')}` : diff < 0 ? `${plural(-diff, 'song')} removed` : 'Library is up to date');
    renderSidebar(); render();
  } catch { toast('Rescan failed — is the server running?'); }
  finally { clearInterval(poll); $('#rescanBtn').disabled = false; D.scanning = false; renderScanStatus(); }
}
window.rescan = rescan;
window.createPlaylist = createPlaylist;
$('#rescanBtn').onclick = rescan;

(async function init() {
  renderControls(); renderVolume();
  try { await Promise.all([loadLibrary(), loadState()]); }
  catch { view.innerHTML = '<div class="empty"><h3>Can\'t reach the Vybe server</h3><p>Start it with <code>npm start</code> and reload.</p></div>'; return; }
  parseRoute();
  renderSidebar(); render();
  restorePlayer();
  if (store.get('queueOpen', false)) toggleQueue(true);
  // The server scans on start; refresh once it finishes.
  if (D.scanning) {
    const t = setInterval(async () => {
      const lib = await loadLibrary().catch(() => null);
      if (lib && !lib.scanning) { clearInterval(t); renderSidebar(); render(); if (!P.current) restorePlayer(); }
      else if (!D.tracks.length && route.name === 'home') render();
    }, 1000);
  }
})();
