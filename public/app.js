/* Vybe — personal music player (front end). No build step, no framework.
 * Songs come from two places:
 *   • online: search/charts/albums/artists from the iTunes catalog, audio streamed from YouTube via the server
 *   • local:  audio files in your music folder (optional)
 */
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
const fmtLong = (sec) => { const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return h ? `${h} hr ${m} min` : `${m} min`; };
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
const isOnline = (id) => /^(it|yt|sp):/.test(id || ''); // Apple catalog, YouTube, imported from Spotify
const store = {
  get(k, d) { try { const v = localStorage.getItem('vybe.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('vybe.' + k, JSON.stringify(v)); } catch {} },
};
// Talk to Vybe's server. Nothing may wait forever: every request has a time limit (a stuck
// request used to leave a page spinning for good), and a read that fails because of the
// connection gets one more try (e.g. right after the phone wakes the app up).
async function api(url, opts = {}) {
  const { timeout = 20000, retry = !opts.method || opts.method === 'GET', ...rest } = opts;
  for (let attempt = 0; ; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeout);
    try {
      const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...rest, body: rest.body ? JSON.stringify(rest.body) : undefined, signal: ac.signal });
      if (!res.ok) {
        let msg = `${res.status}`;
        try { msg = (await res.json()).error || msg; } catch {}
        throw Object.assign(new Error(msg), { http: res.status });
      }
      return await res.json();
    } catch (e) {
      const connection = !e.http; // didn't get an answer (timeout, dropped connection…)
      if (retry && connection && attempt === 0) { await new Promise((r) => setTimeout(r, 600)); continue; }
      if (connection) throw new Error(e.name === 'AbortError' ? "Vybe took too long to answer. Try again." : "Couldn't reach Vybe. Try again.");
      throw e;
    } finally { clearTimeout(timer); }
  }
}

// region for charts + catalog
const COUNTRIES = { US: 'United States', IN: 'India', GB: 'United Kingdom', CA: 'Canada', AU: 'Australia', IE: 'Ireland', NZ: 'New Zealand', DE: 'Germany', FR: 'France', ES: 'Spain', IT: 'Italy', NL: 'Netherlands', SE: 'Sweden', NO: 'Norway', PL: 'Poland', TR: 'Türkiye', BR: 'Brazil', MX: 'Mexico', AR: 'Argentina', CO: 'Colombia', JP: 'Japan', KR: 'South Korea', ID: 'Indonesia', PH: 'Philippines', SG: 'Singapore', MY: 'Malaysia', TH: 'Thailand', VN: 'Vietnam', AE: 'UAE', SA: 'Saudi Arabia', EG: 'Egypt', NG: 'Nigeria', ZA: 'South Africa', KE: 'Kenya', PK: 'Pakistan' };
let country = store.get('country', null) || 'IN'; // India by default (the server can say otherwise)
if (!COUNTRIES[country]) country = 'IN';
const withCountry = (url) => url + (url.includes('?') ? '&' : '?') + 'country=' + country;

// small client cache for catalog calls (fast back/forward)
const netCache = new Map();
async function cachedApi(url, ttl = 10 * 60 * 1000) {
  url = withCountry(url);
  const hit = netCache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.p;
  const p = api(url);
  netCache.set(url, { at: Date.now(), p });
  p.catch(() => netCache.delete(url));
  return p;
}

// ---------------------------------------------------------------- icons
const P_ = {
  play: 'M8 5.1v13.8a.6.6 0 0 0 .9.5l11-6.9a.6.6 0 0 0 0-1L8.9 4.6a.6.6 0 0 0-.9.5z',
  prev: 'M6 5h2v14H6zm3.5 7L19 5v14z',
  next: 'M16 5h2v14h-2zm-1.5 7L5 19V5z',
  chevronDown: 'M5.6 8.6 12 15l6.4-6.4L17 7.2l-5 5-5-5z',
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
  plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z',
  chart: 'M4 20h16v2H4zm1-9h3v7H5zm5.5-5h3v12h-3zM16 9h3v9h-3z',
  yt: 'M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2 26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8zM10 15V9l5.2 3z',
  wifiOff: 'M2.3 3.7 3.7 2.3l18 18-1.4 1.4-6.1-6.1a3 3 0 0 0-4.4 2.4L8 16.2a5 5 0 0 1 4.1-2.2zM12 18.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM1 8.6A16 16 0 0 1 5.3 6l1.5 1.5A14 14 0 0 0 2.4 10zm22 0L21.6 10a14 14 0 0 0-9.8-4h-1.3L8.7 4.2A16 16 0 0 1 23 8.6z',
};
const ico = (name, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}"><path d="${P_[name]}"/></svg>`;
const heartIco = (on) => on
  ? `<svg viewBox="0 0 24 24"><path d="${P_.heart}"/></svg>`
  : `<svg viewBox="0 0 24 24"><path d="${P_.heart}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
const repeatIco = (mode) => mode === 'one'
  ? `<svg viewBox="0 0 24 24"><path d="${P_.repeat}"/><text x="12" y="14.6" font-size="7.5" font-weight="800" text-anchor="middle" fill="currentColor">1</text></svg>`
  : ico('repeat');
const explicitTag = (t) => (t.explicit ? '<span class="e-tag" title="Explicit">E</span>' : '');

// ---------------------------------------------------------------- data
const D = {
  tracks: [],            // local library tracks
  byId: new Map(),       // every known track: local + online
  albums: new Map(), artists: new Map(), genres: new Map(), // local library indexes
  playlists: [], likes: new Set(), likesOrder: [], plays: {}, history: [],
  scannedAt: null, scanning: false, progress: { done: 0, total: 0 }, musicDirs: [],
};
const albumKey = (t) => strHash((t.albumArtist || '') + '\u0000' + (t.album || ''));
const T = (id) => D.byId.get(id);
const coverOf = (id) => T(id)?.cover || null;
const register = (list) => { for (const t of list || []) if (t?.id) D.byId.set(t.id, { ...D.byId.get(t.id), ...t }); return list; };
const metaFor = (ids) => ids.filter(isOnline).map(T).filter(Boolean);
const artistHref = (t) => `#/artist/${encodeURIComponent(t.artistId || t.artist)}`;
const albumHref = (t) => (t.albumId ? `#/album/${encodeURIComponent(t.albumId)}` : null);

function indexLibrary(tracks) {
  for (const t of D.tracks) D.byId.delete(t.id);
  D.tracks = tracks;
  for (const t of tracks) D.byId.set(t.id, t);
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
    const a = T(x), b = T(y);
    return (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 999) - (b.trackNo || 999) || a.title.localeCompare(b.title);
  };
  for (const a of D.albums.values()) a.tracks.sort(byDiscTrack);
}

// ---------------------------------------------------------------- art
function artHtml(url, cls = '', fallback = 'note', extraBg = '') {
  return url
    ? `<div class="art ${cls}" style="background-image:${extraBg ? `url('${esc(extraBg)}'),` : ''}url('${esc(url)}')"></div>`
    : `<div class="art ${cls}">${ico(fallback)}</div>`;
}
function playlistArt(pl, cls = '') {
  if (pl.cover) return artHtml(pl.cover, cls); // e.g. an imported Spotify playlist's own cover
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
const artistImg = (id) => (String(id).startsWith('it:') ? withCountry(`/api/artist/${encodeURIComponent(id)}/image`) : '');

const colorCache = new Map();
function dominantColor(url) {
  if (!url) return Promise.resolve(null);
  if (colorCache.has(url)) return colorCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 24;
        const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 24, 24);
        const d = x.getImageData(0, 0, 24, 24).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const w = 1 + (mx - mn) / 32;
          r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
        }
        r /= n; g /= n; b /= n;
        const k = Math.min(1, 150 / Math.max(r, g, b, 1));
        resolve(`rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
  colorCache.set(url, p);
  return p;
}
// A glow-friendly version of a colour: keep its hue, but make it rich enough to glow.
// Grey or near-black artwork falls back towards Vybe's violet.
function vivid(rgb) {
  const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(rgb || '');
  if (!m) return '#6d3bff';
  const [r, g, b] = m.slice(1).map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round(h * 60 + 360) % 360;
  const s = d / (1 - Math.abs(mx + mn - 1) || 1);
  return s < 0.18 ? 'hsl(258 70% 52%)' : `hsl(${h} ${Math.round(Math.max(s, 0.6) * 100)}% 52%)`;
}
const palette = ['#7c3aed', '#db2777', '#f97316', '#0ea5e9', '#14b8a6', '#a21caf', '#e11d48', '#6366f1', '#d97706', '#0891b2', '#8b5cf6', '#ec4899', '#059669', '#3b82f6', '#c026d3'];
const colorFor = (s) => palette[parseInt(strHash(s), 36) % palette.length];

// ---------------------------------------------------------------- player
const audio = $('#audio');
const P = {
  ctx: null, list: [], order: [], pos: -1, manual: [], current: null, fromManual: false,
  shuffle: store.get('shuffle', false),
  repeat: store.get('repeat', 'off'),
  volume: store.get('volume', 0.8),
  muted: store.get('muted', false),
  counted: false,
  failures: 0,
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
  P.fromManual = false; P.failures = 0;
  load(P.list[P.order[P.pos]], true);
}

const streamUrl = (id) => (isOnline(id) ? withCountry(`/api/stream/${encodeURIComponent(id)}`) : `/api/stream/${id}`);
function load(id, autoplay = true, startAt = 0) {
  const t = T(id);
  if (!t) return;
  P.current = id; P.counted = false;
  audio.src = streamUrl(id);
  setLoading(isOnline(id) && autoplay);
  if (startAt) audio.addEventListener('loadedmetadata', () => { audio.currentTime = startAt; }, { once: true });
  if (autoplay) audio.play().catch(() => {});
  updateNowPlaying();
  savePlayer();
  window.dispatchEvent(new CustomEvent('vybe:load', { detail: { id } }));
}
function upcomingId() {
  if (P.manual.length) return P.manual[0];
  if (P.pos + 1 < P.order.length) return P.list[P.order[P.pos + 1]];
  return null;
}
function prefetchNext() {
  const id = upcomingId();
  if (id && isOnline(id)) api(withCountry(`/api/prepare/${encodeURIComponent(id)}`), { method: 'POST' }).catch(() => {});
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
  if (window.vybeAutoplay?.(auto)) return; // queue ran out: keep going with similar songs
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
    const home = lastChart.length ? lastChart : D.tracks.map((t) => t.id);
    if (home.length) playList(home, 0, lastChart.length ? { type: 'charts', id: country, name: 'Top songs', href: '#/charts' } : ctxFor('songs'));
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
function afterQueueChange() { if (!P.current) next(); renderQueue(); savePlayer(); if (!audio.paused) prefetchNext(); }

function isCtxActive(type, id) { return P.ctx && P.ctx.type === type && P.ctx.id === id; }
function isCtxPlaying(type, id) { return isCtxActive(type, id) && !audio.paused; }

function savePlayer() {
  store.set('player', { ctx: P.ctx, list: P.list, order: P.order, pos: P.pos, manual: P.manual, current: P.current, time: audio.currentTime || 0, meta: metaFor([...new Set([...P.list, ...P.manual, P.current].filter(Boolean))]).slice(0, 500) });
}
function restorePlayer() {
  const s = store.get('player', null);
  if (!s) return;
  register(s.meta);
  if (!s.current || !D.byId.has(s.current)) return;
  P.ctx = s.ctx; P.list = s.list || [];
  P.order = s.order || []; P.pos = s.pos ?? -1;
  if (P.list.some((id) => !D.byId.has(id))) {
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
function setLoading(on) { $('#playBtn').classList.toggle('loading', on); }
audio.volume = P.muted ? 0 : P.volume;
audio.addEventListener('play', () => { renderControls(); updatePlayingMarks(); });
audio.addEventListener('playing', () => { setLoading(false); P.failures = 0; prefetchNext(); });
// If the song is stuck loading for a while mid-play (a dropped connection), reconnect and carry
// on from the same second, rather than sitting there.
let stallTimer = 0, resumes = 0;
function resumeHere() {
  const id = P.current, at = audio.currentTime;
  if (!id || !isOnline(id) || resumes >= 3) return false;
  resumes++;
  audio.src = streamUrl(id) + (streamUrl(id).includes('?') ? '&' : '?') + 'retry=' + Date.now();
  audio.addEventListener('loadedmetadata', () => { if (at) audio.currentTime = at; }, { once: true });
  audio.play().catch(() => {});
  return true;
}
audio.addEventListener('waiting', () => {
  setLoading(true);
  clearTimeout(stallTimer);
  stallTimer = setTimeout(() => { if (!audio.paused && audio.readyState < 3 && audio.currentTime > 0) resumeHere(); }, 8000);
});
audio.addEventListener('canplay', () => { setLoading(false); clearTimeout(stallTimer); });
audio.addEventListener('playing', () => clearTimeout(stallTimer));
audio.addEventListener('pause', () => clearTimeout(stallTimer));
window.addEventListener('vybe:load', () => { resumes = 0; clearTimeout(stallTimer); });
audio.addEventListener('pause', () => { renderControls(); updatePlayingMarks(); savePlayer(); });
// While listening together, only the person in control moves on to the next song.
audio.addEventListener('ended', () => { if (window.vybeFollowing?.()) return; next(true); });
audio.addEventListener('error', async () => {
  if (!audio.src || !P.current) return;
  // It broke partway through: pick it up again from the same second instead of skipping it.
  if (audio.currentTime > 1 && resumeHere()) return;
  setLoading(false);
  const id = P.current, t = T(id);
  let why = '';
  if (isOnline(id)) { try { await api(withCountry(`/api/prepare/${encodeURIComponent(id)}?wait=1`), { method: 'POST', timeout: 45000 }); } catch (e) { why = e.message; } }
  if (P.current !== id) return;
  P.failures++;
  toast(`Can't play "${t?.title}"${why ? ' — ' + why : ''}`, 4000);
  if (P.failures < 4) setTimeout(() => { if (P.current === id) next(true); }, 1200);
});
let lastSave = 0;
audio.addEventListener('timeupdate', () => {
  renderProgress();
  const d = audio.duration;
  if (!P.counted && P.current && (audio.currentTime > 30 || (d && audio.currentTime > d / 2))) {
    P.counted = true;
    const id = P.current;
    api(`/api/played/${encodeURIComponent(id)}`, { method: 'POST', body: { meta: metaFor([id]) } }).catch(() => {});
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
  el.addEventListener('pointerdown', (e) => { dragging = true; el.classList.add('drag'); el.setPointerCapture(e.pointerId); const f = frac(e); set(f); onInput?.(f); });
  el.addEventListener('pointermove', (e) => { if (dragging) { const f = frac(e); set(f); onInput?.(f); } });
  el.addEventListener('pointerup', (e) => { if (!dragging) return; dragging = false; el.classList.remove('drag'); onCommit?.(frac(e)); });
  function set(f) { el.firstElementChild.style.width = f * 100 + '%'; el.lastElementChild.style.left = f * 100 + '%'; }
  return { set, get dragging() { return dragging; } };
}
const curDuration = () => (isFinite(audio.duration) && audio.duration) || T(P.current)?.duration || 0;
const seek = makeSlider($('#seek'), {
  onInput: (f) => { $('#curTime').textContent = fmt(f * curDuration()); },
  onCommit: (f) => { if (curDuration()) audio.currentTime = f * curDuration(); },
});
const vol = makeSlider($('#volume'), { onInput: (f) => setVolume(f) });
function setVolume(f) {
  P.volume = f; P.muted = f === 0 ? P.muted : false;
  audio.volume = P.muted ? 0 : f;
  store.set('volume', f); store.set('muted', P.muted);
  renderVolume();
}
function toggleMute() { P.muted = !P.muted; audio.volume = P.muted ? 0 : P.volume; store.set('muted', P.muted); renderVolume(); }
function renderVolume() { const v = P.muted ? 0 : P.volume; vol.set(v); $('#muteBtn').innerHTML = ico(v === 0 ? 'volMute' : v < 0.5 ? 'volLow' : 'volHigh'); }
function renderProgress() {
  const d = curDuration();
  if (!seek.dragging) { seek.set(d ? audio.currentTime / d : 0); $('#curTime').textContent = fmt(audio.currentTime); }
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
  $$('.big-play[data-ctx]').forEach((b) => { const [type, ...rest] = b.dataset.ctx.split('|'); b.innerHTML = ico(isCtxPlaying(type, rest.join('|')) ? 'pause' : 'play'); });
  $('#player').classList.toggle('is-playing', !audio.paused); // spins the cover disc
  const t = T(P.current);
  document.title = t && !audio.paused ? `${t.title} • ${t.artist}` : 'Vybe';
}
function updateNowPlaying() {
  const t = T(P.current);
  if (!t) return;
  $('#nowCover').style.backgroundImage = t.cover ? `url('${t.cover}')` : '';
  $('#nowCover').innerHTML = t.cover ? '' : `<div class="art" style="width:100%;height:100%">${ico('note')}</div>`;
  // The background glow takes its colour from the song's artwork.
  if (t.cover) dominantColor(t.cover).then((c) => { if (c && P.current === t.id) document.body.style.setProperty('--aura', vivid(c)); });
  $('#nowTitle').textContent = t.title;
  $('#nowTitle').href = albumHref(t) || artistHref(t);
  $('#nowArtist').textContent = t.artist;
  $('#nowArtist').href = artistHref(t);
  $('#nowLike').hidden = false;
  renderLike(); renderControls(); renderProgress(); renderQueue(); updatePlayingMarks();
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: t.album,
      artwork: t.cover ? [{ src: new URL(t.cover, location.href).href, sizes: '600x600' }] : [],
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
  $$('.lib-item[data-ctx]').forEach((el) => { const [type, ...rest] = el.dataset.ctx.split('|'); el.classList.toggle('playing', isCtxActive(type, rest.join('|'))); });
  renderControls();
}

$('#playBtn').onclick = togglePlay;
$('#nextBtn').onclick = () => next();
$('#prevBtn').onclick = prev;
$('#shuffleBtn').onclick = () => setShuffle(!P.shuffle);
$('#repeatBtn').onclick = cycleRepeat;
$('#muteBtn').onclick = toggleMute;
$('#nowLike').onclick = () => P.current && toggleLike(P.current);
// Tapping the song in the player opens the Now Playing page (see lyrics.js).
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
    const [id] = P.manual.splice(+item.dataset.manual, 1);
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
  $$(`.tr[data-id="${CSS.escape(id)}"] .like-btn`).forEach((b) => { b.classList.toggle('on', on); b.innerHTML = heartIco(on); });
  renderSidebar();
  if (route.name === 'liked') render();
  await api(`/api/likes/${encodeURIComponent(id)}`, { method: 'PUT', body: { liked: on, meta: metaFor([id]) } }).catch(() => toast('Could not save like'));
}
async function createPlaylist(name, tracks = [], go = true) {
  const n = D.playlists.length + 1;
  const pl = await api('/api/playlists', { method: 'POST', body: { name: name || `My Playlist #${n}`, tracks, meta: metaFor(tracks) } });
  D.playlists.push(pl);
  renderSidebar();
  if (go) location.hash = `#/playlist/${pl.id}`;
  return pl;
}
async function savePlaylist(pl) {
  await api(`/api/playlists/${pl.id}`, { method: 'PUT', body: { ...pl, meta: metaFor(pl.tracks) } }).catch(() => toast('Could not save playlist'));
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
// Name a new playlist before creating it. `ids`: songs to put in it straight away.
function newPlaylistModal(ids = [], { go = true, suggest = '' } = {}) {
  const m = $('#modal');
  m.innerHTML = `<form class="modal"><h3>New playlist</h3>
    <input name="name" maxlength="120" placeholder="Give it a name" value="${esc(suggest)}" required>
    <textarea name="description" rows="2" maxlength="500" placeholder="Add an optional description"></textarea>
    <div class="row"><button type="button" class="pill-btn ghost" data-close>Cancel</button><button class="pill-btn">Create</button></div></form>`;
  m.hidden = false;
  const f = $('form', m);
  f.name.focus(); f.name.select();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const name = f.name.value.trim();
    if (!name) return f.name.focus();
    m.hidden = true;
    const pl = await createPlaylist(name, ids, go);
    if (f.description.value.trim()) { pl.description = f.description.value.trim(); savePlaylist(pl); }
    if (ids.length) toast(`Added to ${pl.name}`);
    if (route.name === 'playlists' || route.name === 'library') render();
  };
  $('[data-close]', m).onclick = () => { m.hidden = true; };
}
window.newPlaylistModal = newPlaylistModal;

// Bring in a Spotify playlist (or album) from its link.
function importSpotifyModal() {
  const m = $('#modal');
  m.innerHTML = `<form class="modal"><h3>Import from Spotify</h3>
    <p class="hint">In Spotify, open the playlist, tap <b>•••</b> → <b>Share</b> → <b>Copy link</b>, and paste it here. The playlist must be public. Up to 100 songs come across.</p>
    <input name="url" inputmode="url" autocomplete="off" placeholder="https://open.spotify.com/playlist/…" required>
    <input name="name" maxlength="120" placeholder="Name in Vybe (leave empty to keep Spotify's)">
    <div class="row"><button type="button" class="pill-btn ghost" data-close>Cancel</button><button class="pill-btn" data-go>Import</button></div></form>`;
  m.hidden = false;
  const f = $('form', m);
  f.url.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const go = $('[data-go]', m);
    go.disabled = true; go.textContent = 'Importing…';
    try {
      const r = await api('/api/import/spotify', { method: 'POST', body: { url: f.url.value.trim(), name: f.name.value.trim() }, timeout: 60000 });
      register(r.tracks);
      D.playlists.push(r.playlist);
      m.hidden = true;
      renderSidebar();
      location.hash = `#/playlist/${r.playlist.id}`;
      toast(`Imported ${plural(r.playlist.tracks.length, 'song')}${r.maybeMore ? ' (Spotify shares the first 100)' : ''}`, 4000);
      // each song's artwork arrives a little later
      for (const wait of [8000, 25000, 60000]) setTimeout(refreshTracks, wait, r.playlist.tracks);
    } catch (err) {
      toast(err.message, 5000);
      go.disabled = false; go.textContent = 'Import';
    }
  };
  $('[data-close]', m).onclick = () => { m.hidden = true; };
}
window.importSpotifyModal = importSpotifyModal;
async function refreshTracks(ids) {
  const s = await api('/api/state').catch(() => null);
  if (!s) return;
  register(s.tracks.filter((t) => ids.includes(t.id)));
  if (['playlist', 'playlists', 'library', 'home'].includes(route.name)) render();
  renderSidebar();
}

$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') e.target.hidden = true; });
$('#newPlaylistBtn').onclick = () => newPlaylistModal();

// ---------------------------------------------------------------- context menu
const menu = $('#menu');
function openMenu(x, y, items) {
  menu.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}">${esc(it.text)}${it.sub ? ' ›' : ''}</button>`).join('');
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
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
    { text: '+ New playlist', fn: () => newPlaylistModal(ids, { go: false }) },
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
    items.push({ text: 'Go to artist', fn: () => { location.hash = artistHref(one); } });
    if (albumHref(one)) items.push({ text: 'Go to album', fn: () => { location.hash = albumHref(one); } });
    if (one.ytId || one.id.startsWith('yt:')) items.push({ text: 'Open on YouTube', fn: () => window.open(`https://www.youtube.com/watch?v=${one.ytId || one.id.slice(3)}`, '_blank', 'noopener') });
    if (!isOnline(one.id)) items.push({ text: 'Show file info', fn: () => toast(`${one.codec || ''}${one.bitrate ? ' · ' + one.bitrate + ' kbps' : ''} · ${fmt(one.duration)}${one.year ? ' · ' + one.year : ''}`) });
    items.push(...(window.vybeTrackMenuExtra?.(one) || []));
  } else {
    items.push({ text: `Like all ${ids.length}`, fn: () => ids.forEach((id) => toggleLike(id, true)) });
  }
  items.push(...(window.vybeDownloadMenu?.(ids) || [])); // Download / Remove download
  openMenu(x, y, items);
}
function collectionMenu(ids, x, y, extra = []) {
  openMenu(x, y, [
    { text: 'Add to queue', fn: () => addToQueue(ids) },
    { text: 'Play next', fn: () => playNext(ids) },
    { text: 'Shuffle play', fn: () => playList(ids, -1, null, { forceShuffle: true }) },
    '-',
    { text: 'Add to playlist', sub: playlistSubmenu(ids) },
    ...(window.vybeDownloadMenu?.(ids) || []),
    ...extra,
  ]);
}

// ---------------------------------------------------------------- toast
let toastTimer;
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------------------------------------------------------------- rendering infrastructure
// Views add post-render hooks with after(); render() runs them once the HTML is in the page.
let afterQ = [];
const after = (fn) => afterQ.push(fn);

const lists = {};
let listSeq = 0;
let selection = { list: null, set: new Set(), anchor: null };

function trackTable(ids, ctx, { album = true, added = null, numbers = 'index', playlist = null, sort = null, playIds = null, offset = 0, art = true } = {}) {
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
  after(() => renderRows(lid, numbers, added, art));
  return `<div class="${cls}" data-list="${lid}" data-sortable="${sort ? 1 : ''}">${head}<div class="rows"></div></div>`;
}
function rowHtml(lid, i, id, numbers, added, art) {
  const t = T(id);
  if (!t) return '';
  const n = numbers === 'track' ? (t.trackNo || '–') : i + 1;
  const liked = D.likes.has(id);
  const addedTxt = added === 'Date added' ? ago(t.addedAt) : added === 'Plays' ? plural(D.plays[id] || 0, 'play') : added === 'From' ? blendFrom.get(id) || '' : '';
  const ah = albumHref(t);
  return `<div class="tr${window.vybeDownloaded?.has(id) ? ' dl' : ''}" draggable="true" data-i="${i}" data-id="${esc(id)}">
    <div class="c-num"><span class="n" data-n="${n}">${n}</span><button class="p">${ico('play')}</button></div>
    <div class="c-title">${art ? artHtml(t.cover) : ''}<div><div class="t">${esc(t.title)}</div><div class="s">${added === 'From' && addedTxt ? `<span class="from-tag">${esc(addedTxt)}</span>` : ''}${explicitTag(t)}${t.video ? `<span class="e-tag yt" title="From YouTube">▶</span>` : ''}<a href="${esc(artistHref(t))}">${esc(t.artist)}</a></div></div></div>
    <div class="c-album">${ah ? `<a href="${esc(ah)}">${esc(t.album)}</a>` : esc(t.video ? 'YouTube' : t.album)}</div>
    <div class="c-added">${esc(addedTxt)}</div>
    <div class="c-dur"><button class="icon-btn like-btn ${liked ? 'on' : ''}" title="Like">${heartIco(liked)}</button><span>${t.duration ? fmt(t.duration) : ''}</span><button class="icon-btn more-btn" title="More">${ico('more')}</button></div>
  </div>`;
}
function renderRows(lid, numbers, added, art) {
  const box = $(`.tracks[data-list="${lid}"] .rows`);
  if (!box) return;
  const ids = lists[lid].ids;
  const CHUNK = 200;
  let shown = 0;
  const more = () => {
    const end = Math.min(ids.length, shown + CHUNK);
    let h = '';
    for (let i = shown; i < end; i++) h += rowHtml(lid, i, ids[i], numbers, added, art);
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
  // A song picked from search results: play it, then songs like it (autoplay fills the
  // queue from it), not whatever else the search happened to find.
  if (L.ctx?.type === 'search') return playList([id], 0, { type: 'radio', id, name: `${T(id)?.title || 'Song'} Radio`, href: null });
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
    // A plain click plays the song; Shift/Ctrl/Cmd-click only selects.
    if (!(e.shiftKey || e.ctrlKey || e.metaKey)) {
      if (P.current === row.dataset.id) { if (audio.paused) audio.play().catch(() => {}); }
      else playRow(row);
    }
    return;
  }
  const bp = e.target.closest('[data-play]');
  if (bp) { e.stopPropagation(); return handlePlayAttr(bp.dataset.play); }
  const go = e.target.closest('[data-href]');
  if (go) location.hash = go.dataset.href;
});
// Start finding a song's audio while the pointer rests on it, so the click plays sooner.
const warmed = new Set();
let hoverTimer = null;
function warm(id) {
  if (!id || !isOnline(id) || warmed.has(id) || id === P.current) return;
  warmed.add(id);
  api(withCountry(`/api/prepare/${encodeURIComponent(id)}`), { method: 'POST' }).catch(() => warmed.delete(id));
}
view.addEventListener('pointerover', (e) => {
  const row = e.target.closest('.tr[data-id]');
  clearTimeout(hoverTimer);
  if (row) hoverTimer = setTimeout(() => warm(row.dataset.id), 250);
});
view.addEventListener('pointerdown', (e) => warm(e.target.closest('.tr[data-id]')?.dataset.id));
view.addEventListener('contextmenu', async (e) => {
  const row = e.target.closest('.tr[data-id]');
  if (row) {
    e.preventDefault();
    const { lid, id, L } = rowCtx(row);
    if (!(selection.list === lid && selection.set.has(id))) selectRow(row, {});
    return trackMenu(selectedIds(row), e.clientX, e.clientY, { playlist: L.playlist });
  }
  const card = e.target.closest('[data-menu], [data-play]');
  if (card) {
    e.preventDefault();
    const { clientX: x, clientY: y } = e;
    const ids = await idsForPlayAttr(card.dataset.menu || card.dataset.play).catch(() => []);
    if (ids.length) collectionMenu(ids, x, y);
  }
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
  if (!row || !dragFrom?.L.playlist || rowCtx(row).lid !== dragFrom.lid) return;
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

// ---------------------------------------------------------------- online data loaders
const getAlbum = (id) => cachedApi(`/api/album/${encodeURIComponent(id)}`).then((r) => { register(r.tracks); return r; });
const getArtist = (id) => cachedApi(`/api/artist/${encodeURIComponent(id)}`).then((r) => { register(r.popular); return r; });
const getCharts = () => cachedApi('/api/charts', 30 * 60 * 1000).then((r) => { register(r.songs); lastChart = r.songs.map((s) => s.id); return r; });
let lastChart = [];
let chartsFailed = null; // { e, at }: so Home doesn't keep retrying a failing chart request

// [data-play] buttons on cards, headers, etc.  Format: "type|id"
const splitAttr = (v) => { const [type, ...rest] = v.split('|'); return [type, rest.join('|')]; };
async function idsForPlayAttr(v) {
  const [type, id] = splitAttr(v);
  if (type === 'album') return isOnline(id) ? (await getAlbum(id)).tracks.map((t) => t.id) : D.albums.get(id)?.tracks || [];
  if (type === 'artist') return isOnline(id) ? (await getArtist(id)).popular.map((t) => t.id) : localArtistTracks(id);
  if (type === 'playlist') return D.playlists.find((p) => p.id === id)?.tracks || [];
  if (type === 'liked') return D.likesOrder.filter((x) => D.byId.has(x));
  if (type === 'genre') return D.genres.get(id)?.tracks || [];
  if (type === 'songs') return sortedSongs();
  if (type === 'charts') return (await getCharts()).songs.map((t) => t.id);
  if (type === 'track') return [id];
  if (type === 'blend') return (await getBlend(id)).tracks.map((t) => t.id);
  if (type === 'downloads') return window.vybeDownloadIds?.() || [];
  return [];
}
function ctxFor(type, id) {
  if (type === 'album') { const name = D.albums.get(id)?.name || albumNames.get(id) || 'Album'; return { type, id, name, href: `#/album/${encodeURIComponent(id)}` }; }
  if (type === 'artist') return { type, id, name: artistNames.get(id) || id, href: `#/artist/${encodeURIComponent(id)}` };
  if (type === 'playlist') { const p = D.playlists.find((x) => x.id === id); return { type, id, name: p?.name, href: `#/playlist/${id}` }; }
  if (type === 'liked') return { type, id: 'liked', name: 'Liked Songs', href: '#/liked' };
  if (type === 'genre') return { type, id, name: id, href: `#/genre/${encodeURIComponent(id)}` };
  if (type === 'songs') return { type, id: 'all', name: 'Local files', href: '#/songs' };
  if (type === 'charts') return { type, id: country, name: `Top songs · ${COUNTRIES[country]}`, href: '#/charts' };
  if (type === 'downloads') return { type, id: 'downloads', name: 'Downloads', href: '#/downloads' };
  if (type === 'blend') { const b = D.blends.find((x) => x.id === id); return { type, id, name: b ? blendName(b) : 'Blend', href: `#/blend/${id}` }; }
  return null;
}
const albumNames = new Map(), artistNames = new Map();
async function handlePlayAttr(v) {
  const [type, id] = splitAttr(v);
  if (type === 'track') {
    const t = T(id);
    if (t && !isOnline(id) && D.albums.get(t.albumId)) { const a = D.albums.get(t.albumId); return playList(a.tracks, a.tracks.indexOf(id), ctxFor('album', t.albumId)); }
    return playList([id], 0, null);
  }
  if (isCtxActive(type, id)) return togglePlay();
  try {
    const ids = await idsForPlayAttr(v);
    playList(ids, P.shuffle ? -1 : 0, ctxFor(type, id));
  } catch (e) { toast('Could not load: ' + e.message); }
}

// ---------------------------------------------------------------- view building blocks
function setHero(url, fallbackColor) {
  const hero = $('.hero', view);
  if (!hero) return;
  if (fallbackColor) { hero.style.setProperty('--hero', fallbackColor); $('#topbar').style.setProperty('--topbar-bg', fallbackColor); }
  if (!url) return;
  dominantColor(url).then((c) => {
    if (!c || !hero.isConnected) return;
    hero.style.setProperty('--hero', c);
    $('#topbar').style.setProperty('--topbar-bg', c);
  });
}
function card({ title, sub, art, href, play, round }) {
  const [pt, pid] = play ? splitAttr(play) : [];
  return `<div class="card ${round ? 'round' : ''}" data-href="${esc(href)}" ${play ? `data-menu="${esc(play)}"` : ''}>
    <div class="art-wrap">${art}${play ? `<button class="big-play card-play" data-play="${esc(play)}" data-ctx="${esc(play)}">${ico(isCtxPlaying(pt, pid) ? 'pause' : 'play')}</button>` : ''}</div>
    <div class="t">${esc(title)}</div><div class="s">${sub}</div></div>`;
}
const albumCard = (a) => { albumNames.set(a.id, a.name); return card({ title: a.name, sub: `${a.year ? a.year + ' • ' : ''}${esc(a.artist)}`, art: artHtml(a.cover, '', 'album'), href: `#/album/${encodeURIComponent(a.id)}`, play: `album|${a.id}` }); };
const artistCard = (ar) => {
  const id = ar.id || ar.name;
  artistNames.set(id, ar.name);
  return card({ title: ar.name, sub: 'Artist', art: artHtml(ar.cover, '', 'person', artistImg(id)), href: `#/artist/${encodeURIComponent(id)}`, play: `artist|${id}`, round: true });
};
const playlistCard = (pl) => card({ title: pl.name, sub: esc(pl.description || plural(pl.tracks.length, 'song')), art: playlistArt(pl), href: `#/playlist/${pl.id}`, play: `playlist|${pl.id}` });
const songCard = (t) => card({ title: t.title, sub: esc(t.artist), art: artHtml(t.cover), href: albumHref(t) || artistHref(t), play: `track|${t.id}` });

function actionBar(playAttr, { shuffle = true, more = true, extra = '' } = {}) {
  const [type, id] = splitAttr(playAttr);
  return `<div class="action-bar">
    <button class="big-play" data-play="${esc(playAttr)}" data-ctx="${esc(playAttr)}">${ico(isCtxPlaying(type, id) ? 'pause' : 'play')}</button>
    ${shuffle ? `<button class="icon-btn ${P.shuffle ? 'on' : ''}" id="heroShuffle" title="Shuffle">${ico('shuffle')}</button>` : ''}
    ${extra}
    ${more ? `<button class="icon-btn" id="heroMore" title="More options">${ico('more')}</button>` : ''}
  </div>`;
}
function bindActionBar(ids, extraMenu = []) {
  after(() => {
    const sh = $('#heroShuffle');
    if (sh) sh.onclick = () => { setShuffle(!P.shuffle); sh.classList.toggle('on', P.shuffle); };
    const mo = $('#heroMore');
    if (mo) mo.onclick = () => { const r = mo.getBoundingClientRect(); collectionMenu(ids(), r.left, r.bottom + 4, extraMenu); };
  });
}
function likeAllBtn(ids) {
  const all = ids.length && ids.every((id) => D.likes.has(id));
  after(() => { const b = $('#likeAll'); if (b) b.onclick = () => { ids.forEach((id) => toggleLike(id, !all)); render(); }; });
  return `<button class="icon-btn like-btn ${all ? 'on' : ''}" id="likeAll" title="${all ? 'Remove all from Liked Songs' : 'Like all songs'}">${heartIco(all)}</button>`;
}
const loadingHtml = () => '<div class="loading-view"><div class="spinner"></div></div>';
const errorHtml = (e) => `<div class="empty">${ico('wifiOff')}<h3>Couldn't load this</h3><p>${esc(e.message)}</p><p>Vybe needs an internet connection for search and streaming.</p><p><button class="pill-btn" onclick="render()">Try again</button></p></div>`;
function notFound() { return `<div class="empty"><h3>Not found</h3><p>This page doesn't exist.</p><p><a class="pill-btn" href="#/">Go home</a></p></div>`; }
function countrySelect() {
  after(() => { const s = $('#countrySel'); if (s) s.onchange = () => { country = s.value; store.set('country', country); netCache.clear(); render(); }; });
  return `<select id="countrySel" class="select" title="Region for charts and search">${Object.entries(COUNTRIES).map(([c, n]) => `<option value="${c}" ${c === country ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
}
function recentAlbumsFromHistory(max) {
  const seen = new Set(); const out = [];
  for (const h of D.history) {
    const t = T(h.id);
    if (!t || !t.albumId || seen.has(t.albumId)) continue;
    seen.add(t.albumId);
    out.push(D.albums.get(t.albumId) || { id: t.albumId, name: t.album, artist: t.albumArtist || t.artist, cover: t.cover, year: t.year });
    if (out.length >= max) break;
  }
  return out;
}
function recentTracks(max) {
  const seen = new Set(); const out = [];
  for (const h of D.history) { if (!seen.has(h.id) && D.byId.has(h.id)) { seen.add(h.id); out.push(h.id); } if (out.length >= max) break; }
  return out;
}

// ---------------------------------------------------------------- views
// A view is either a function returning HTML, or { load: async () => data, html: (data) => HTML }.
const route = { name: 'home' };
function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, ...rest] = raw.split('/');
  const arg = decodeURIComponent(rest.join('/'));
  Object.assign(route, { name: decodeURIComponent(name) || 'home', id: arg, q: arg });
}
window.addEventListener('hashchange', () => { parseRoute(); render(true); });
// Search tab: open search with the cursor in the search bar
$('#tabbar')?.addEventListener('click', (e) => { if (e.target.closest('[data-tab="search"]')) setTimeout(() => $('#searchInput').focus(), 50); });

// Coming back to Vybe (after a song in the background, another app, or hours away): make sure
// the page is alive and current. A page that was loading or showing an error, or one left for
// more than 10 minutes, is drawn again with fresh data.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  const away = hiddenAt ? Date.now() - hiddenAt : 0;
  const stuck = !!$('#view .loading-view') || /Couldn't load this|Charts unavailable/.test($('#view').textContent);
  if (away > 10 * 60 * 1000) { netCache.clear(); chartsFailed = null; }
  if (stuck || away > 10 * 60 * 1000) render(); // (dialogs sit outside the page, so they stay put)
});

const views = {
  home: {
    // Home never waits long: if the charts are slow, show everything else now and add the
    // charts when they arrive.
    load: () => (chartsFailed && Date.now() - chartsFailed.at < 60000 ? Promise.resolve({ error: chartsFailed.e }) : Promise.race([
      getCharts().then((r) => { chartsFailed = null; return r; }, (e) => { chartsFailed = { e, at: Date.now() }; return { error: e }; }),
      new Promise((r) => setTimeout(() => r({ pending: true }), 2500)),
    ])),
    html(ch) {
      const hr = new Date().getHours();
      const greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
      const quick = [`<div class="quick-item" data-href="#/liked">${likedArt()}<span class="t">Liked Songs</span><button class="big-play" data-play="liked|liked" data-ctx="liked|liked">${ico('play')}</button></div>`];
      const recentAlbums = recentAlbumsFromHistory(12);
      const dlTile = window.vybeDownloadsTile?.(); // shown once something is downloaded
      if (dlTile) quick.push(dlTile);
      for (const pl of D.playlists.slice(-4).reverse()) quick.push(`<div class="quick-item" data-href="#/playlist/${pl.id}">${playlistArt(pl)}<span class="t">${esc(pl.name)}</span><button class="big-play" data-play="playlist|${pl.id}" data-ctx="playlist|${pl.id}">${ico('play')}</button></div>`);
      for (const a of recentAlbums) {
        if (quick.length >= 8) break;
        albumNames.set(a.id, a.name);
        quick.push(`<div class="quick-item" data-href="#/album/${encodeURIComponent(a.id)}">${artHtml(a.cover, '', 'album')}<span class="t">${esc(a.name)}</span><button class="big-play" data-play="album|${esc(a.id)}" data-ctx="album|${esc(a.id)}">${ico('play')}</button></div>`);
      }
      let h = `<div class="home-head"><h1 class="greeting">${greet}</h1>${countrySelect()}</div>
        <div class="quick">${quick.join('')}</div>
        <div id="vibeHome"></div>`;
      after(() => window.renderVibeHome?.());
      const recent = recentTracks(12);
      if (recent.length) h += `<h2 class="section">Recently played</h2><div class="grid row">${recent.map((id) => songCard(T(id))).join('')}</div>`;
      if (ch.pending) {
        h += `<h2 class="section">Top songs</h2><div class="vibe-loading"><div class="spinner"></div><span>Loading the charts…</span></div>`;
        // draw them in as soon as they're here (if you're still on Home)
        const at = location.hash;
        const again = () => { if (location.hash === at && route.name === 'home') render(); };
        getCharts().then(() => { chartsFailed = null; again(); }, (e) => { chartsFailed = { e, at: Date.now() }; again(); });
      } else if (ch.error) h += `<div class="empty small">${ico('wifiOff')}<h3>Charts unavailable</h3><p>${esc(ch.error.message)}</p><p><button class="pill-btn small" onclick="chartsFailed = null; netCache.clear(); render()">Try again</button></p></div>`;
      else {
        if (ch.songs.length) h += `<h2 class="section">Top songs · ${esc(COUNTRIES[ch.country] || ch.country)} <a href="#/charts">Show all</a></h2>${trackTable(ch.songs.slice(0, 10).map((s) => s.id), ctxFor('charts'), { added: null, playIds: ch.songs.map((s) => s.id) })}`;
        if (ch.albums.length) h += `<h2 class="section">Popular albums</h2><div class="grid row">${ch.albums.map(albumCard).join('')}</div>`;
        const artists = []; const seenA = new Set();
        for (const s of ch.songs) if (s.artistId && !seenA.has(s.artistId)) { seenA.add(s.artistId); artists.push({ id: s.artistId, name: s.artist, cover: s.cover }); }
        if (artists.length) h += `<h2 class="section">Popular artists</h2><div class="grid row">${artists.slice(0, 12).map(artistCard).join('')}</div>`;
      }
      const top = Object.entries(D.plays).filter(([id]) => D.byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id]) => id);
      if (top.length) h += `<h2 class="section">Your top tracks</h2>${trackTable(top, null, { added: 'Plays' })}`;
      if (D.playlists.length) h += `<h2 class="section">Your playlists</h2><div class="grid row">${D.playlists.map(playlistCard).join('')}</div>`;
      if (D.tracks.length) {
        const newest = [...D.albums.values()].sort((a, b) => b.addedAt - a.addedAt).slice(0, 12);
        h += `<h2 class="section">From your files <a href="#/songs">Show all</a></h2><div class="grid row">${newest.map(albumCard).join('')}</div>`;
      }
      return h;
    },
  },

  charts: {
    load: getCharts,
    html(ch) {
      const ids = ch.songs.map((s) => s.id);
      bindActionBar(() => ids);
      after(() => setHero(null, '#8d1f3a'));
      return `<div class="hero"><div class="art" style="background:linear-gradient(135deg,#e8115b,#5038a0);color:#fff">${ico('chart')}</div><div class="hero-meta">
        <div class="hero-type">Chart</div><h1 class="long">Top Songs · ${esc(COUNTRIES[ch.country] || ch.country)}</h1>
        <div class="hero-sub">The most-played songs right now • ${plural(ids.length, 'song')} • ${countrySelect()}</div></div></div>
        ${actionBar('charts|' + country)}${trackTable(ids, ctxFor('charts'))}`;
    },
  },

  search: {
    load: async () => {
      const q = (route.q || '').trim();
      after(() => { const i = $('#searchInput'); if (document.activeElement !== i) { i.value = q; if (!q) i.focus(); } $('#searchClear').hidden = !i.value; });
      if (!q) return { q };
      try { const r = await cachedApi(`/api/search?q=${encodeURIComponent(q)}`); register(r.songs); return { q, ...r }; }
      catch (e) { return { q, error: e, songs: [], albums: [], artists: [] }; }
    },
    html(r) {
      const { q } = r;
      if (!q) return browseHtml();
      const match = fuzzyMatcher([q, r.corrected].filter(Boolean));
      const localSongs = D.tracks.filter((t) => match(`${t.title} ${t.artist} ${t.album}`)).map((t) => t.id);
      const pls = D.playlists.filter((p) => match(p.name));
      const songs = r.songs.map((s) => s.id);
      const ctx = { type: 'search', id: q, name: `Search “${q}”`, href: location.hash };
      let h = '';
      if (r.error) h += `<div class="empty small">${ico('wifiOff')}<h3>Online search failed</h3><p>${esc(r.error.message)}</p></div>`;
      if (r.corrected) h += `<p class="did-you-mean">Showing results for <b>${esc(r.corrected)}</b>. <a href="#/search/${encodeURIComponent(`"${q}"`)}">Search for “${esc(q)}” instead</a></p>`;
      const ql = (r.corrected || q).toLowerCase();
      const artistWins = r.artists[0] && r.artists[0].name.toLowerCase().includes(ql) && !(r.songs[0] && r.songs[0].title.toLowerCase().includes(ql));
      const top = artistWins ? 'artist' : r.songs[0] ? 'song' : r.artists[0] ? 'artist' : null;
      if (top) {
        let topHtml;
        if (top === 'artist') { const a = r.artists[0]; artistNames.set(a.id, a.name); topHtml = `<div class="top-result round" data-href="#/artist/${encodeURIComponent(a.id)}">${artHtml(a.cover, '', 'person', artistImg(a.id))}<div class="t">${esc(a.name)}</div><div class="s"><span class="tag">Artist</span></div><button class="big-play" data-play="artist|${esc(a.id)}" data-ctx="artist|${esc(a.id)}">${ico('play')}</button></div>`; }
        else { const s = r.songs[0]; topHtml = `<div class="top-result" data-play="track|${esc(s.id)}">${artHtml(s.cover)}<div class="t">${esc(s.title)}</div><div class="s">${esc(s.artist)}<span class="tag">Song</span></div><button class="big-play" data-play="track|${esc(s.id)}">${ico('play')}</button></div>`; }
        h += `<div class="search-top"><div><h2 class="section">Top result</h2>${topHtml}</div>
          <div><h2 class="section">Songs</h2>${trackTable(songs.slice(0, 4), ctx, { album: false, playIds: songs })}</div></div>`;
      }
      if (localSongs.length) h += `<h2 class="section">In your files</h2>${trackTable(localSongs.slice(0, 50), { ...ctx, id: q + '#local' })}`;
      if (r.artists.length) h += `<h2 class="section">Artists</h2><div class="grid row">${r.artists.map(artistCard).join('')}</div>`;
      if (r.albums.length) h += `<h2 class="section">Albums</h2><div class="grid row">${r.albums.map(albumCard).join('')}</div>`;
      if (songs.length > 4) h += `<h2 class="section">More songs</h2>${trackTable(songs.slice(4), ctx, { playIds: songs, offset: 4 })}`;
      if (pls.length) h += `<h2 class="section">Your playlists</h2><div class="grid row">${pls.map(playlistCard).join('')}</div>`;
      h += `<h2 class="section">From YouTube</h2><div id="ytResults">${loadingHtml()}</div>`;
      after(() => loadYouTube(r.corrected || q));
      return h;
    },
  },

  album: {
    load: async () => (isOnline(route.id) ? getAlbum(route.id) : null),
    html(r) {
      if (!r) return localAlbumView();
      const a = r.album, ids = r.tracks.map((t) => t.id);
      albumNames.set(a.id, a.name);
      if (a.artistId) artistNames.set(a.artistId, a.artist);
      const total = r.tracks.reduce((s, t) => s + (t.duration || 0), 0);
      after(() => setHero(a.cover));
      bindActionBar(() => ids);
      const multiDisc = new Set(r.tracks.map((t) => t.discNo || 1)).size > 1;
      const artistLink = a.artistId ? `#/artist/${encodeURIComponent(a.artistId)}` : `#/search/${encodeURIComponent(a.artist)}`;
      return `<div class="hero">${artHtml(a.cover, '', 'album')}<div class="hero-meta"><div class="hero-type">${a.trackCount > 3 ? 'Album' : a.trackCount === 1 ? 'Single' : 'EP'}</div>
        <h1 class="${a.name.length > 30 ? 'long' : ''}">${esc(a.name)}</h1>
        <div class="hero-sub"><b><a href="${artistLink}">${esc(a.artist)}</a></b>${a.year ? ' • ' + a.year : ''} • ${plural(ids.length, 'song')}, ${fmtLong(total)}</div></div></div>
        ${actionBar(`album|${a.id}`, { extra: likeAllBtn(ids) })}
        ${multiDisc ? discTables(ids, ctxFor('album', a.id)) : trackTable(ids, ctxFor('album', a.id), { album: false, numbers: 'track', art: false })}
        ${a.copyright ? `<p class="fine">${esc(a.copyright)}</p>` : ''}`;
    },
  },

  artist: {
    load: async () => (isOnline(route.id) ? getArtist(route.id) : null),
    html(r) {
      if (!r) return localArtistView();
      const ar = r.artist;
      artistNames.set(ar.id, ar.name);
      const ids = r.popular.map((t) => t.id);
      const img = artistImg(ar.id);
      after(() => setHero(ar.cover));
      bindActionBar(() => ids);
      const localIds = localArtistTracks(ar.name);
      return `<div class="hero round">${artHtml(ar.cover, '', 'person', img)}<div class="hero-meta"><div class="hero-type">Artist</div>
        <h1 class="${ar.name.length > 30 ? 'long' : ''}">${esc(ar.name)}</h1>
        <div class="hero-sub">${ar.genre ? esc(ar.genre) + ' • ' : ''}${plural(r.albums.length, 'album')}${r.singles.length ? ', ' + plural(r.singles.length, 'single') : ''}</div></div></div>
        ${actionBar(`artist|${ar.id}`)}
        <h2 class="section">Popular</h2>${trackTable(ids.slice(0, 10), ctxFor('artist', ar.id), { playIds: ids })}
        ${r.albums.length ? `<h2 class="section">Albums</h2><div class="grid">${r.albums.map(albumCard).join('')}</div>` : ''}
        ${r.singles.length ? `<h2 class="section">Singles &amp; EPs</h2><div class="grid">${r.singles.slice(0, 24).map(albumCard).join('')}</div>` : ''}
        ${localIds.length ? `<h2 class="section">In your files</h2>${trackTable(localIds, { type: 'artist', id: ar.name, name: ar.name, href: location.hash })}` : ''}`;
    },
  },

  songs() {
    if (!D.tracks.length) return emptyLibrary();
    const ids = sortedSongs();
    const total = D.tracks.reduce((s, t) => s + (t.duration || 0), 0);
    bindActionBar(() => sortedSongs());
    after(() => setHero(null, '#1b5e3a'));
    return `<div class="hero"><div class="art" style="background:linear-gradient(135deg,#1db954,#0d4f2a);color:#fff">${ico('folder')}</div><div class="hero-meta">
      <div class="hero-type">Library</div><h1>Local files</h1><div class="hero-sub">${plural(D.tracks.length, 'song')}, ${fmtLong(total)} • <a href="#/albums">Albums</a> • <a href="#/artists">Artists</a></div></div></div>
      ${musicPermissionCard()}
      ${actionBar('songs|all')}${phoneApp() ? '<div class="songs-rescan"><button class="pill-btn small ghost" onclick="rescan()">Rescan</button></div>' : ''}
      ${trackTable(ids, ctxFor('songs'), { added: 'Date added', sort: songSort })}`;
  },

  albums() {
    const sort = store.get('albumSort', 'recent');
    const albums = [...D.albums.values()];
    const sorters = {
      recent: (a, b) => b.addedAt - a.addedAt, name: (a, b) => a.name.localeCompare(b.name),
      artist: (a, b) => a.artist.localeCompare(b.artist) || (a.year || 0) - (b.year || 0), year: (a, b) => (b.year || 0) - (a.year || 0),
    };
    albums.sort(sorters[sort] || sorters.recent);
    after(() => { $('#albumSort').onchange = (e) => { store.set('albumSort', e.target.value); render(); }; });
    return `<h1 class="page-title" style="display:flex;justify-content:space-between;align-items:center">Albums in your files
      <select id="albumSort" class="select">
      ${['recent:Recently added', 'name:Alphabetical', 'artist:Artist', 'year:Release year'].map((o) => { const [v, l] = o.split(':'); return `<option value="${v}" ${v === sort ? 'selected' : ''}>${l}</option>`; }).join('')}
      </select></h1>${albums.length ? `<div class="grid">${albums.map(albumCard).join('')}</div>` : emptyLibrary()}`;
  },

  artists() {
    const artists = [...D.artists.values()].sort((a, b) => a.name.localeCompare(b.name));
    return `<h1 class="page-title">Artists in your files</h1>${artists.length ? `<div class="grid">${artists.map(artistCard).join('')}</div>` : emptyLibrary()}`;
  },

  // Your library: Liked Songs and every playlist, with ways to make or import more.
  playlists() {
    after(() => {
      $('#libNew').onclick = () => newPlaylistModal();
      $('#libImport').onclick = () => importSpotifyModal();
    });
    // everything of yours in one tidy place: big tiles first, then your playlists
    const dlCount = window.vybeDownloadIds?.().length || 0;
    const tile = (href, art, title, sub) => `<a class="hub-tile" href="${href}">${art}<span><b>${title}</b><small>${sub}</small></span></a>`;
    const icoArt = (cls, name) => `<div class="art hub-art ${cls}">${ico(name)}</div>`;
    const people = 'M9 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zm7.5 1a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM9 13c3.9 0 7 1.8 7 4.2V20H2v-2.8C2 14.8 5.1 13 9 13zm7.6.1c2.5.4 4.4 1.8 4.4 3.6V20h-3v-2.8c0-1.6-.6-3-1.4-4.1z';
    const waves = 'M3 10h2v4H3zm4-3h2v10H7zm4-4h2v18h-2zm4 4h2v10h-2zm4 3h2v4h-2z';
    return `<h1 class="page-title">Your library</h1>
      <div class="hub">
        ${tile('#/liked', likedArt('hub-art'), 'Liked Songs', plural(D.likes.size, 'song'))}
        ${tile('#/downloads', `<div class="art hub-art dl-art"><svg viewBox="0 0 24 24"><path d="M11 3h2v9.2l3.6-3.6L18 10l-6 6-6-6 1.4-1.4 3.6 3.6zM5 18h14v2H5z"/></svg></div>`, 'Downloads', dlCount ? `${plural(dlCount, 'song')} · offline` : 'Play offline')}
        ${tile('#/songs', icoArt('hub-files', 'folder'), 'Local files', D.tracks.length ? plural(D.tracks.length, 'song') : 'Songs on this device')}
        ${tile('#/charts', icoArt('hub-charts', 'chart'), 'Charts', `Top songs · ${esc(COUNTRIES[country] || country)}`)}
        ${tile('#/blend', `<div class="art hub-art hub-blend"><svg viewBox="0 0 24 24"><path d="${people}"/></svg></div>`, 'Blend', 'Mix your taste with a friend')}
        ${tile('#/together', `<div class="art hub-art hub-together"><svg viewBox="0 0 24 24"><path d="${waves}"/></svg></div>`, 'Listen together', 'Same song, same moment')}
      </div>
      <div class="lib-top"><h2 class="section">Your playlists</h2>
        <div class="lib-actions"><button class="pill-btn small" id="libNew">${ico('plus')} New</button><button class="pill-btn small ghost" id="libImport">Import from Spotify</button></div></div>
      ${D.playlists.length ? `<div class="grid">${D.playlists.slice().reverse().map(playlistCard).join('')}</div>` : '<p class="hint">No playlists yet. Make one, or bring one over from Spotify.</p>'}`;
  },
  library() { return views.playlists(); },

  genre() {
    const g = D.genres.get(route.id);
    if (!g) return notFound();
    const total = g.tracks.reduce((s, id) => s + (T(id).duration || 0), 0);
    after(() => setHero(null, colorFor(g.name)));
    bindActionBar(() => g.tracks);
    return `<div class="hero"><div class="art" style="background:${colorFor(g.name)};color:#fff">${ico('note')}</div><div class="hero-meta"><div class="hero-type">Genre</div>
      <h1>${esc(g.name)}</h1><div class="hero-sub">${plural(g.tracks.length, 'song')}, ${fmtLong(total)}</div></div></div>
      ${actionBar(`genre|${g.name}`)}${trackTable(g.tracks, ctxFor('genre', g.name))}`;
  },

  liked() {
    const ids = D.likesOrder.filter((id) => D.byId.has(id));
    after(() => setHero(null, '#5038a0'));
    bindActionBar(() => ids);
    return `<div class="hero">${likedArt()}<div class="hero-meta"><div class="hero-type">Playlist</div><h1>Liked Songs</h1>
      <div class="hero-sub">${plural(ids.length, 'song')}</div></div></div>
      ${actionBar('liked|liked')}
      ${ids.length ? trackTable(ids, ctxFor('liked')) : `<div class="empty">${heartIco(false)}<h3>Songs you like will appear here</h3><p>Save songs by tapping the heart icon.</p><p><a class="pill-btn" href="#/search">Find songs</a></p></div>`}`;
  },

  playlist() {
    const pl = D.playlists.find((p) => p.id === route.id);
    if (!pl) return notFound();
    const ids = pl.tracks.filter((id) => D.byId.has(id));
    const total = ids.reduce((s, id) => s + (T(id).duration || 0), 0);
    after(() => {
      setHero(ids.map(coverOf).find(Boolean));
      $('.hero h1', view).onclick = () => editPlaylistModal(pl);
      $('.hero .art', view).onclick = () => editPlaylistModal(pl);
    });
    bindActionBar(() => ids, ['-', { text: 'Edit details', fn: () => editPlaylistModal(pl) }, { text: 'Delete', fn: () => deletePlaylist(pl) }]);
    return `<div class="hero">${playlistArt(pl)}<div class="hero-meta"><div class="hero-type">Playlist</div>
      <h1 class="${pl.name.length > 30 ? 'long' : ''}" style="cursor:pointer" title="Edit details">${esc(pl.name)}</h1>
      ${pl.description ? `<div class="hero-desc">${esc(pl.description)}</div>` : ''}
      <div class="hero-sub">${plural(ids.length, 'song')}${ids.length ? ', ' + fmtLong(total) : ''}</div></div></div>
      ${actionBar(`playlist|${pl.id}`)}
      ${ids.length ? trackTable(ids, ctxFor('playlist', pl.id), { playlist: pl }) : `<div class="empty"><h3>Let's find something for your playlist</h3><p>Search for a song, then right-click it (or use the ••• button) → <b>Add to playlist</b>. You can also drag songs onto this playlist in the sidebar.</p><p><a class="pill-btn" href="#/search">Find songs</a></p></div>`}`;
  },
};

function browseHtml() {
  const genres = [...D.genres.values()].sort((a, b) => b.tracks.length - a.tracks.length);
  const moods = ['Bollywood', 'Pop', 'Hip-Hop', 'Lo-fi beats', 'Rock', 'Workout', 'Chill', 'Party', 'Romantic', 'Punjabi', 'K-Pop', 'Jazz', 'Classical', 'EDM', 'Indie', 'Acoustic', 'Latin', 'Sleep'];
  let h = `<h2 class="section">Browse all</h2><div class="genres">`;
  h += `<div class="genre" style="background:#e8115b" data-href="#/charts">Top Songs<span class="count">${esc(COUNTRIES[country])}</span></div>`;
  h += `<div class="genre" style="background:#148a08" data-href="#/liked">Liked Songs<span class="count">${plural(D.likes.size, 'song')}</span></div>`;
  h += moods.map((m) => `<div class="genre" style="background:${colorFor(m)}" data-href="#/search/${encodeURIComponent(m)}">${esc(m)}</div>`).join('');
  if (D.tracks.length) h += `<div class="genre" style="background:#1e3264" data-href="#/songs">Local files<span class="count">${plural(D.tracks.length, 'song')}</span></div>`;
  h += genres.map((g) => `<div class="genre" style="background:${colorFor(g.name)}" data-href="#/genre/${encodeURIComponent(g.name)}">${esc(g.name)}<span class="count">${plural(g.tracks.length, 'local song')}</span></div>`).join('');
  return h + '</div>';
}

// Matches text against what you searched, forgiving a letter or two per word ("chana" finds
// "Channa", "kesriya" finds "Kesariya"). Any of `queries` may match (what you typed, or
// the corrected spelling).
function editDist(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const searchWords = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[\s\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\xbf -⁯]+/).filter(Boolean);
function fuzzyMatcher(queries) {
  const sets = queries.map(searchWords).filter((w) => w.length);
  const near = (w, have) => have.some((h) => h.includes(w) || (w.length >= 4 && Math.abs(h.length - w.length) <= 2 && editDist(h, w) <= (w.length >= 7 ? 2 : 1)));
  return (text) => {
    const have = searchWords(text);
    return sets.some((ws) => ws.every((w) => near(w, have)));
  };
}

async function loadYouTube(q) {
  const box = $('#ytResults');
  try {
    const r = await cachedApi(`/api/search/youtube?q=${encodeURIComponent(q)}`);
    register(r.videos);
    if (!box.isConnected) return;
    const ids = r.videos.map((v) => v.id);
    const prevQ = afterQ; afterQ = [];
    box.innerHTML = ids.length ? trackTable(ids, { type: 'search', id: q + '#yt', name: `YouTube “${q}”`, href: location.hash }, { album: false }) : '<p class="fine">No YouTube results.</p>';
    const hooks = afterQ; afterQ = prevQ; hooks.forEach((f) => f());
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<p class="fine">YouTube search unavailable: ${esc(e.message)}</p>`;
  }
}

function discTables(allIds, ctx) {
  const discs = new Map();
  allIds.forEach((id) => { const d = T(id).discNo || 1; if (!discs.has(d)) discs.set(d, []); discs.get(d).push(id); });
  return [...discs.entries()].map(([d, ids]) =>
    `<h3 class="disc">${ico('album')} Disc ${d}</h3>` +
    trackTable(ids, ctx, { album: false, numbers: 'track', art: false, playIds: allIds, offset: allIds.indexOf(ids[0]) })).join('');
}

// Android app: Vybe needs the "Music and audio" permission to see the songs on the phone.
const phoneApp = () => !!window.VybeAndroid?.requestMusicPermission;
function musicPermissionCard() {
  if (!phoneApp() || !D.needsMusicPermission) return '';
  return `<div class="perm-card">${ico('folder')}<div><b>Show the songs on your phone</b><small>Allow Vybe to see your music, and every song on the phone (Music, Download, WhatsApp Audio…) appears here.</small></div>
    <button class="pill-btn" onclick="window.VybeAndroid.requestMusicPermission()">Allow</button></div>`;
}
// The answer to Android's permission question (settings: it sent you to the app's settings).
window.vybeMusicPermission = (granted, settings) => {
  if (granted) { toast('Looking for songs on your phone…'); rescan(); }
  else if (settings) toast('Turn on "Music and audio" for Vybe in the settings that just opened, then come back and tap Rescan.', 6000);
  else toast("Vybe can't see your songs without that permission", 4000);
};
function emptyLibrary() {
  if (phoneApp()) {
    return `${musicPermissionCard()}<div class="empty">${ico('folder')}<h3>No songs found on your phone</h3>
      <p>${D.needsMusicPermission ? 'Allow Vybe to see your music (above), and your songs appear here.' : 'Songs you keep on the phone (in any folder) show up here. Added some? Tap Rescan.'}</p>
      <p style="margin-top:24px"><button class="pill-btn" onclick="rescan()">Rescan</button></p></div>`;
  }
  return `<div class="empty">${ico('folder')}<h3>No local files</h3>
    <p>Vybe streams songs from the internet — just <a href="#/search"><b>search</b></a>.</p>
    <p>If you also have your own music files, put them into:</p>
    <p>${D.musicDirs.map((d) => `<code>${esc(d)}</code>`).join('<br>')}</p>
    <p>then hit <b>Rescan</b>.</p>
    <p style="margin-top:24px"><button class="pill-btn" onclick="rescan()">Rescan now</button></p></div>`;
}

function localAlbumView() {
  const a = D.albums.get(route.id);
  if (!a) return notFound();
  const total = a.tracks.reduce((s, id) => s + (T(id).duration || 0), 0);
  const multiDisc = new Set(a.tracks.map((id) => T(id).discNo || 1)).size > 1;
  after(() => setHero(a.cover));
  bindActionBar(() => a.tracks);
  const more = [...D.albums.values()].filter((x) => x.artist === a.artist && x.id !== a.id);
  return `<div class="hero">${artHtml(a.cover, '', 'album')}<div class="hero-meta"><div class="hero-type">Album · Local files</div>
    <h1 class="${a.name.length > 30 ? 'long' : ''}">${esc(a.name)}</h1>
    <div class="hero-sub"><b><a href="#/artist/${encodeURIComponent(a.artist)}">${esc(a.artist)}</a></b>${a.year ? ' • ' + a.year : ''} • ${plural(a.tracks.length, 'song')}, ${fmtLong(total)}</div></div></div>
    ${actionBar(`album|${a.id}`, { extra: likeAllBtn(a.tracks) })}
    ${multiDisc ? discTables(a.tracks, ctxFor('album', a.id)) : trackTable(a.tracks, ctxFor('album', a.id), { album: false, numbers: 'track', art: false })}
    ${more.length ? `<h2 class="section">More by ${esc(a.artist)}</h2><div class="grid row">${more.map(albumCard).join('')}</div>` : ''}`;
}
function localArtistView() {
  const name = route.id;
  const ar = D.artists.get(name);
  if (!ar) { location.replace(`#/search/${encodeURIComponent(name)}`); return loadingHtml(); }
  const ids = localArtistTracks(name);
  const popular = ids.slice().sort((a, b) => (D.plays[b] || 0) - (D.plays[a] || 0)).slice(0, 10);
  const albums = [...ar.albums].map((k) => D.albums.get(k)).sort((a, b) => (b.year || 0) - (a.year || 0));
  after(() => setHero(ar.cover));
  bindActionBar(() => ids);
  return `<div class="hero round">${artHtml(ar.cover, '', 'person')}<div class="hero-meta"><div class="hero-type">Artist · Local files</div>
    <h1 class="${name.length > 30 ? 'long' : ''}">${esc(name)}</h1>
    <div class="hero-sub">${plural(ids.length, 'song')} • ${plural(albums.length, 'album')} • <a href="#/search/${encodeURIComponent(name)}">Find more online</a></div></div></div>
    ${actionBar(`artist|${name}`)}
    <h2 class="section">Popular</h2>${trackTable(popular, ctxFor('artist', name))}
    ${albums.length ? `<h2 class="section">Albums</h2><div class="grid">${albums.map(albumCard).join('')}</div>` : ''}`;
}
function localArtistTracks(name) {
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
let renderToken = 0;
async function render(navigated = false) {
  closeMenu();
  const token = ++renderToken;
  const key = location.hash;
  const scroll = $('#main').scrollTop;
  // The search bar stays at the top of every page; it shows your query only on results.
  if (route.name !== 'search' && document.activeElement !== $('#searchInput')) { $('#searchInput').value = ''; $('#searchClear').hidden = true; }
  $$('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === route.name));
  // phones: highlight the tab for this part of Vybe
  const tab = route.name === 'home' ? 'home' : route.name === 'search' ? 'search' : route.name === 'settings' ? 'settings'
    : ['library', 'playlists', 'playlist', 'liked', 'downloads', 'songs', 'albums', 'artists', 'charts', 'blend', 'together'].includes(route.name) ? 'library' : '';
  $$('#tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  $$('.lib-item').forEach((el) => el.classList.toggle('active', el.dataset.href === key));
  const v = views[route.name] || notFound;
  afterQ = [];
  let html;
  try {
    if (typeof v === 'function') html = v();
    else {
      const p = v.load();
      // show a spinner only if loading takes a moment
      const slow = setTimeout(() => { if (token === renderToken) { view.innerHTML = loadingHtml(); } }, 120);
      const pending = afterQ; afterQ = [];
      // a page never spins forever: give up after 45s and offer Try again
      const data = await Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('This is taking too long. Check your connection and try again.')), 45000))]);
      clearTimeout(slow);
      if (token !== renderToken) return;
      afterQ = pending;
      html = v.html(data);
    }
  } catch (e) {
    if (token !== renderToken) return;
    html = errorHtml(e);
  }
  if (token !== renderToken) return;
  for (const k in lists) if (!html.includes(`data-list="${k}"`)) delete lists[k];
  selection = { list: null, set: new Set(), anchor: null };
  $('#topbar').style.removeProperty('--topbar-bg');
  view.innerHTML = html;
  const hooks = afterQ; afterQ = [];
  hooks.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  if (navigated && key !== lastRouteKey && route.name !== 'search') $('#main').scrollTop = 0;
  else $('#main').scrollTop = scroll;
  lastRouteKey = key;
  updatePlayingMarks();
  onScroll();
}
window.render = render;

// sidebar
function renderSidebar() {
  const items = [
    `<div class="lib-item" data-href="#/liked" data-ctx="liked|liked" data-drop="liked">${likedArt()}<div><div class="t">Liked Songs</div><div class="s">Playlist • ${plural(D.likes.size, 'song')}</div></div></div>`,
    ...D.playlists.map((pl) => `<div class="lib-item" data-href="#/playlist/${pl.id}" data-ctx="playlist|${pl.id}" data-drop="${pl.id}">${playlistArt(pl)}<div><div class="t">${esc(pl.name)}</div><div class="s">Playlist • ${plural(pl.tracks.length, 'song')}</div></div></div>`),
    ...D.blends.map((b) => `<div class="lib-item" data-href="#/blend/${b.id}" data-ctx="blend|${b.id}">${blendArt(b)}<div><div class="t">${esc(blendName(b))}</div><div class="s">Blend • ${b.match != null ? b.match + '% match' : plural(b.count, 'song')}</div></div></div>`),
  ];
  for (const a of recentAlbumsFromHistory(15)) {
    albumNames.set(a.id, a.name);
    items.push(`<div class="lib-item" data-href="#/album/${encodeURIComponent(a.id)}" data-ctx="album|${esc(a.id)}">${artHtml(a.cover, '', 'album')}<div><div class="t">${esc(a.name)}</div><div class="s">Album • ${esc(a.artist)}</div></div></div>`);
  }
  $('#libList').innerHTML = items.join('');
  updatePlayingMarks();
  $$('.lib-item').forEach((el) => el.classList.toggle('active', el.dataset.href === location.hash));
}
const libList = $('#libList');
libList.addEventListener('click', (e) => { const it = e.target.closest('.lib-item'); if (it) location.hash = it.dataset.href; });
libList.addEventListener('dblclick', (e) => { const it = e.target.closest('.lib-item'); if (it) handlePlayAttr(it.dataset.ctx); });
libList.addEventListener('contextmenu', async (e) => {
  const it = e.target.closest('.lib-item'); if (!it) return;
  e.preventDefault();
  const { clientX: x, clientY: y } = e;
  const [type, id] = splitAttr(it.dataset.ctx);
  const extra = [];
  if (type === 'playlist') {
    const pl = D.playlists.find((p) => p.id === id);
    extra.push('-', { text: 'Edit details', fn: () => editPlaylistModal(pl) }, { text: 'Delete', fn: () => deletePlaylist(pl) });
  }
  collectionMenu(await idsForPlayAttr(it.dataset.ctx).catch(() => []), x, y, extra);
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
// The search bar is on every page: typing from anywhere opens results (Back returns to
// where you were); typing more updates them in place.
let searchTimer;
$('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  $('#searchClear').hidden = !e.target.value;
  searchTimer = setTimeout(() => {
    const url = '#/search/' + encodeURIComponent(e.target.value);
    if (route.name !== 'search') { location.hash = url; return; }
    history.replaceState(null, '', url); parseRoute(); render();
  }, 350);
});
$('#searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(searchTimer); e.target.blur(); const url = '#/search/' + encodeURIComponent(e.target.value); if (location.hash !== url) location.hash = url; } });
$('#searchClear').onclick = () => { const i = $('#searchInput'); i.value = ''; $('#searchClear').hidden = true; i.focus(); if (route.name === 'search') { history.replaceState(null, '', '#/search/'); parseRoute(); render(); } };

// ---------------------------------------------------------------- keyboard
document.addEventListener('keydown', (e) => {
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key === 'Escape') { closeMenu(); $('#modal').hidden = true; return; }
  const k = e.key.toLowerCase();
  if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowRight' && (e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); next(); }
  else if (e.key === 'ArrowLeft' && (e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); prev(); }
  else if (e.key === 'ArrowRight') { audio.currentTime = Math.min(curDuration(), audio.currentTime + 5); }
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
  D.needsMusicPermission = !!lib.needsMusicPermission;
  indexLibrary(lib.tracks);
  renderScanStatus();
  return lib;
}
async function loadState() {
  const s = await api('/api/state');
  if (!store.get('country', null) && COUNTRIES[s.country]) country = s.country;
  register(s.tracks);
  D.playlists = s.playlists; D.likesOrder = s.likes; D.likes = new Set(s.likes); D.plays = s.plays; D.history = s.history;
  D.profile = s.profile || { name: '' }; D.blends = s.blends || []; D.version = s.version || '';
}
function renderScanStatus() {
  $('#scanStatus').textContent = D.scanning ? `Scanning files… ${D.progress.done}/${D.progress.total}` : '';
}
async function rescan() {
  $('#rescanBtn').disabled = true;
  D.scanning = true; renderScanStatus();
  const poll = setInterval(async () => { const l = await api('/api/library').catch(() => null); if (l) { D.progress = l.progress; renderScanStatus(); } }, 700);
  try {
    const before = D.tracks.length;
    await api('/api/rescan', { method: 'POST', timeout: 180000 }); // a big music collection takes a while
    await loadLibrary();
    const diff = D.tracks.length - before;
    toast(diff > 0 ? `Found ${plural(diff, 'new local song')}` : diff < 0 ? `${plural(-diff, 'local song')} removed` : `Local files up to date (${plural(D.tracks.length, 'song')})`);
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
  if (store.get('queueOpen', false) && innerWidth > 900) toggleQueue(true);
  if (D.scanning) {
    const t = setInterval(async () => {
      const lib = await loadLibrary().catch(() => null);
      if (lib && !lib.scanning) { clearInterval(t); renderSidebar(); if (['songs', 'albums', 'artists'].includes(route.name)) render(); if (!P.current) restorePlayer(); }
    }, 1000);
  }
})();
