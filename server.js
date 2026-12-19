// Vybe — a personal music player server.
// Scans a local folder of audio files, reads their tags, and serves them
// to the web UI in ./public. Meant to run on your own machine only.

import express from 'express';
// music-metadata (for your own music files) is loaded only when files are scanned, so a
// runtime it doesn't support (the Android app's Node 18) can still run everything else.
let mm = null;
const loadMusicMetadata = () => (mm ||= import('music-metadata'));
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createOnline } from './online.js';
import { createRecommender, songKey, artistKeys, normKey } from './recommend.js';
import { tasteVectors, matchScore, inCommon, mixBlend, verdict } from './blend.js';
import { createSearch } from './search.js';
import { createLyrics } from './lyrics.js';
const APP_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------- config ----------
function loadConfig() {
  let file = {};
  const cfgPath = path.join(__dirname, 'config.json');
  if (existsSync(cfgPath)) {
    try { file = JSON.parse(readFileSync(cfgPath, 'utf8')); }
    catch (e) { console.warn('Could not read config.json:', e.message); }
  }
  const expand = (p) => p.replace(/^~(?=$|[\\/])/, process.env.HOME || process.env.USERPROFILE || '~');
  let dirs = process.env.MUSIC_DIR
    ? process.env.MUSIC_DIR.split(path.delimiter)
    : file.musicDirs || (file.musicDir ? [file.musicDir] : [path.join(__dirname, 'music')]);
  dirs = dirs.filter(Boolean).map((d) => path.resolve(__dirname, expand(d)));
  return {
    musicDirs: dirs,
    port: Number(process.env.PORT || file.port || 4848),
    // 127.0.0.1 = only this computer. Use 0.0.0.0 to reach it from your phone on home Wi‑Fi.
    host: process.env.HOST || file.host || '127.0.0.1',
    // Default region for charts/search (the UI can override it).
    country: (process.env.COUNTRY || file.country || 'IN').toUpperCase(), // India unless you choose otherwise
  };
}
const config = loadConfig();

// VYBE_DATA lets a second copy keep its own playlists and likes (e.g. to try Blend locally).
const DATA_DIR = process.env.VYBE_DATA ? path.resolve(process.env.VYBE_DATA) : path.join(__dirname, 'data');
const COVER_DIR = path.join(DATA_DIR, 'covers');
const LIBRARY_FILE = path.join(DATA_DIR, 'library.json');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
await fs.mkdir(COVER_DIR, { recursive: true });

const AUDIO_EXT = new Set(['.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.webm', '.alac', '.aiff', '.aif', '.wma']);
const AUDIO_TYPES = {
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.webm': 'audio/webm', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
};
const IMAGE_NAMES = ['cover', 'folder', 'front', 'album', 'artwork'];
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp'];

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

// ---------- persistence helpers ----------
async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; }
}
let writeQueue = Promise.resolve();
function writeJson(file, data) {
  writeQueue = writeQueue.then(async () => {
    const tmp = file + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(data, null, 2));
    await fs.rename(tmp, file);
  }).catch((e) => console.error('Write failed', file, e));
  return writeQueue;
}

// ---------- library ----------
let library = await readJson(LIBRARY_FILE, { tracks: {} }); // id -> track
let scanning = null;
let needsMusicPermission = false; // Android app: allowed to see the songs stored on the phone?
let scanProgress = { done: 0, total: 0 };

async function walk(dir, out = []) {
  let entries;
  try { entries = await fs.readdir(dir, { withFileTypes: true }); }
  catch (e) { console.warn('Cannot read', dir, e.message); return out; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out);
    else if (e.isFile() && AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
  }
  return out;
}

async function findFolderImage(dir) {
  try {
    const files = await fs.readdir(dir);
    const lower = files.map((f) => f.toLowerCase());
    for (const name of IMAGE_NAMES) for (const ext of IMAGE_EXT) {
      const i = lower.indexOf(name + ext);
      if (i !== -1) return path.join(dir, files[i]);
    }
    const anyImg = files.find((f) => IMAGE_EXT.includes(path.extname(f).toLowerCase()));
    return anyImg ? path.join(dir, anyImg) : null;
  } catch { return null; }
}

function guessFromFilename(file) {
  const base = path.basename(file, path.extname(file)).replace(/^\d+[\s._-]+/, '');
  const m = base.split(/\s+-\s+/);
  if (m.length >= 2) return { artist: m[0].trim(), title: m.slice(1).join(' - ').trim() };
  return { artist: null, title: base.trim() };
}

async function readTrack(file, stat) {
  const id = hash(file);
  const guess = guessFromFilename(file);
  const folderName = path.basename(path.dirname(file));
  let common = {}, format = {};
  let cover = null;
  try {
    const { parseFile, selectCover } = await loadMusicMetadata();
    const meta = await parseFile(file, { duration: true, skipCovers: false });
    common = meta.common; format = meta.format;
    const pic = selectCover(common.picture);
    if (pic) {
      const ext = pic.format?.includes('png') ? '.png' : '.jpg';
      const coverId = hash(pic.data.subarray(0, 4096).toString('base64') + pic.data.length);
      const coverPath = path.join(COVER_DIR, coverId + ext);
      if (!existsSync(coverPath)) await fs.writeFile(coverPath, pic.data);
      cover = coverId + ext;
    }
  } catch (e) {
    console.warn('Could not read tags:', path.basename(file), '-', e.message);
  }
  if (!cover) {
    const img = await findFolderImage(path.dirname(file));
    if (img) cover = 'file:' + img;
  }
  const artist = common.artist || (common.artists && common.artists.join(', ')) || guess.artist || 'Unknown Artist';
  const albumArtist = common.albumartist || artist;
  return {
    id,
    path: file,
    mtime: stat.mtimeMs,
    addedAt: library.tracks[id]?.addedAt || Math.min(Date.now(), stat.birthtimeMs || stat.mtimeMs || Date.now()),
    title: common.title || guess.title,
    artist,
    albumArtist,
    album: common.album || folderName || 'Unknown Album',
    year: common.year || null,
    genre: (common.genre && common.genre[0]) || null,
    trackNo: common.track?.no || null,
    discNo: common.disk?.no || null,
    duration: format.duration || 0,
    codec: format.codec || path.extname(file).slice(1).toUpperCase(),
    bitrate: format.bitrate ? Math.round(format.bitrate / 1000) : null,
    cover,
  };
}

async function scanLibrary() {
  if (scanning) return scanning;
  scanning = (async () => {
    const t0 = Date.now();
    const files = [];
    for (const d of config.musicDirs) await walk(d, files);
    // In the Android app, also every song stored on the phone (any folder), from Android's
    // media library. It needs the "Music and audio" permission; until then the app asks.
    needsMusicPermission = false;
    if (process.env.VYBE_EXTRACTOR) {
      try {
        const r = await fetch(`${process.env.VYBE_EXTRACTOR}/media`, { signal: AbortSignal.timeout(20000) });
        const j = await r.json();
        if (j.permission === false) needsMusicPermission = true;
        for (const f of j.files || []) if (typeof f === 'string' && AUDIO_TYPES[path.extname(f).toLowerCase()] && !files.includes(f)) files.push(f);
      } catch (e) { console.warn('Could not list the phone\'s songs:', e.message); }
    }
    scanProgress = { done: 0, total: files.length };
    const next = {};
    let changed = 0;
    // Parse in small parallel batches.
    const queue = [...files];
    const worker = async () => {
      while (queue.length) {
        const file = queue.shift();
        try {
          const stat = await fs.stat(file);
          const id = hash(file);
          const old = library.tracks[id];
          if (old && old.mtime === stat.mtimeMs) next[id] = old;
          else { next[id] = await readTrack(file, stat); changed++; }
        } catch (e) { console.warn('Skip', file, e.message); }
        scanProgress.done++;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    const removed = Object.keys(library.tracks).filter((id) => !next[id]).length;
    library = { tracks: next, scannedAt: Date.now() };
    await writeJson(LIBRARY_FILE, library);
    console.log(`Scan finished: ${files.length} tracks (${changed} new/updated, ${removed} removed) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return library;
  })().finally(() => { scanning = null; });
  return scanning;
}

// ---------- user state (playlists, likes, history) ----------
let state = await readJson(STATE_FILE, {});
state.playlists ||= [];
state.likes ||= [];          // track ids
state.plays ||= {};          // id -> count
state.history ||= [];        // [{id, at}] most recent first
state.profile ||= { id: crypto.randomBytes(6).toString('hex'), name: '' }; // who you are in a Blend
state.blends ||= [];         // [{id, friendId, friendName, friendTracks, createdAt, updatedAt}]
const online = createOnline({ dataDir: DATA_DIR, binDir: path.join(__dirname, 'bin'), defaultCountry: config.country });
await online.loadCatalog();
for (const b of state.blends) for (const t of [...b.friendTracks, ...(b.discover?.tracks || [])]) online.remember(t);
let downloaded = {}; // downloaded songs (see "downloads" below)
const referencedIds = () => new Set([...state.likes, ...state.playlists.flatMap((p) => p.tracks), ...state.history.slice(0, 200).map((h) => h.id), ...recs.referenced(), ...Object.keys(downloaded)].filter(online.isOnlineId));
const saveState = () => { online.saveCatalog(referencedIds); return writeJson(STATE_FILE, state); };
const recs = createRecommender({ online, state, save: () => saveState() });
const finder = createSearch({ online });
const lyrics = createLyrics({ dataDir: DATA_DIR });
await lyrics.load();
// The client sends metadata for online tracks it references so we can show them after a restart.
function absorb(body) {
  for (const t of Array.isArray(body?.meta) ? body.meta.slice(0, 2000) : []) {
    if (t && typeof t.id === 'string' && online.isOnlineId(t.id) && typeof t.title === 'string') online.remember({ ...t, online: true });
  }
}
const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req, res)); }
  catch (e) { if (!res.headersSent) res.status(e.status || 502).json({ error: e.message }); }
};

// ---------- http ----------
const app = express();
const smallJson = express.json({ limit: '1mb' });
// (a restore can be bigger; it reads its own body)
app.use((req, res, next) => (req.path === '/api/restore' ? next() : smallJson(req, res, next)));
// no-cache = the browser re-checks each file (cheap: unchanged files aren't re-sent), so
// phones pick up a new version of the app without needing a hard refresh.
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

const publicTrack = ({ path: _p, mtime: _m, ...t }) => ({ ...t, cover: t.cover ? `/api/cover/${t.id}` : null });

// The newest release, read from GitHub's release page. The Android app asks here when GitHub's
// API refuses (it allows 60 requests an hour per network address, shared on mobile data).
const RELEASES = 'https://github.com/Uditdp0406/Vybe/releases';
app.get('/api/update', wrap(async () => {
  const r = await fetch(`${RELEASES}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(7000) });
  const version = /\/releases\/tag\/v?([\d.]+)$/.exec(r.headers.get('location') || '')?.[1];
  if (!version) throw new Error(`GitHub answered ${r.status}`);
  const url = `${RELEASES}/download/v${version}/Vybe-${version}.apk`;
  const apk = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(7000) });
  if (!apk.ok) throw new Error(`GitHub answered ${apk.status}`);
  return { version, url, size: Number(apk.headers.get('content-length')) || null, notes: '' };
}));

app.get('/api/library', (req, res) => {
  res.json({
    tracks: Object.values(library.tracks).map(publicTrack),
    scannedAt: library.scannedAt || null,
    scanning: !!scanning,
    progress: scanProgress,
    musicDirs: config.musicDirs,
    needsMusicPermission,
  });
});

app.post('/api/rescan', async (req, res) => {
  await scanLibrary();
  res.json({ ok: true, count: Object.keys(library.tracks).length });
});

// ---------- downloads (play offline) ----------
// A downloaded song's audio (and artwork) are kept in data/downloads, and it plays from there
// with no internet. data/downloads.json remembers what each file is.
const DOWNLOAD_DIR = path.join(DATA_DIR, 'downloads');
const DOWNLOADS_FILE = path.join(DATA_DIR, 'downloads.json');
downloaded = await readJson(DOWNLOADS_FILE, {}); // track id -> { id, title, artist, album, duration, cover, file, mime, size, at }
const saveDownloads = () => writeJson(DOWNLOADS_FILE, downloaded);
const fileSafe = (id) => id.replace(/[^\w-]/g, '_');
const downloadedPath = (d) => path.join(DOWNLOAD_DIR, d.file);
// "Title - Artist" (for the copy saved to the phone's Music folder)
const niceName = (t) => `${t.title} - ${t.artist}`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Song';
let downloadQueue = Promise.resolve();

async function downloadSong(id, country) {
  if (downloaded[id] && existsSync(downloadedPath(downloaded[id]))) return downloaded[id];
  const { buf, mime, ext, track: t } = await online.fetchSong(id, country);
  await fs.mkdir(DOWNLOAD_DIR, { recursive: true });
  const base = fileSafe(id);
  await fs.writeFile(path.join(DOWNLOAD_DIR, `${base}.${ext}`), buf);
  let coverFile = null;
  if (t.cover && /^https:\/\//.test(t.cover)) { // keep the artwork too, so it shows offline
    try {
      const r = await fetch(t.cover, { signal: AbortSignal.timeout(10000) });
      if (r.ok && /^image\//.test(r.headers.get('content-type') || '')) {
        coverFile = `${base}.jpg`;
        await fs.writeFile(path.join(DOWNLOAD_DIR, coverFile), Buffer.from(await r.arrayBuffer()));
      }
    } catch {}
  }
  downloaded[id] = {
    id, title: t.title, artist: t.artist, album: t.album || '', duration: t.duration || 0, cover: t.cover || null,
    coverFile, file: `${base}.${ext}`, mime, size: buf.length, at: Date.now(), name: `${niceName(t)}.${ext}`,
  };
  await saveDownloads();
  saveState(); // keeps the song's details in the catalog
  return downloaded[id];
}
const publicDownload = (d) => ({ ...d, path: downloadedPath(d) });

app.get('/api/downloads', (req, res) => res.json(Object.values(downloaded).sort((a, b) => b.at - a.at).map(publicDownload)));
app.post('/api/downloads/:id', wrap(async (req) => {
  const id = req.params.id;
  if (!online.isOnlineId(id)) throw Object.assign(new Error('Only online songs can be downloaded'), { status: 400 });
  absorb(req.body);
  // one at a time, so a whole playlist doesn't fight over the connection
  const job = downloadQueue.then(() => downloadSong(id, country(req)));
  downloadQueue = job.catch(() => {});
  return publicDownload(await job);
}));
app.delete('/api/downloads/:id', wrap(async (req) => {
  const d = downloaded[req.params.id];
  if (d) {
    await fs.rm(downloadedPath(d), { force: true });
    if (d.coverFile) await fs.rm(path.join(DOWNLOAD_DIR, d.coverFile), { force: true });
    delete downloaded[req.params.id];
    await saveDownloads();
  }
  return { ok: true };
}));
app.get('/api/downloads/:id/cover', (req, res) => {
  const d = downloaded[req.params.id];
  if (!d?.coverFile) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=604800');
  res.sendFile(path.join(DOWNLOAD_DIR, d.coverFile), (err) => { if (err && !res.headersSent) res.sendStatus(404); });
});

app.get('/api/stream/:id', async (req, res) => {
  // Downloaded: play the saved file (works offline).
  const d = downloaded[req.params.id];
  if (d && existsSync(downloadedPath(d))) {
    res.type(d.mime);
    return res.sendFile(downloadedPath(d), { acceptRanges: true, dotfiles: 'allow' }, (err) => { if (err && !res.headersSent) res.sendStatus(404); });
  }
  if (online.isOnlineId(req.params.id)) {
    try { await online.stream(req, res, req.params.id, req.query.country); }
    catch (e) {
      console.warn('Stream failed for', req.params.id, '-', e.message);
      if (!res.headersSent) res.status(502).json({ error: e.message });
    }
    return;
  }
  const t = library.tracks[req.params.id];
  if (!t) return res.sendStatus(404);
  const type = AUDIO_TYPES[path.extname(t.path).toLowerCase()];
  if (type) res.type(type);
  res.sendFile(t.path, { acceptRanges: true, dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.sendStatus(404);
  });
});

app.get('/api/cover/:id', (req, res) => {
  const t = library.tracks[req.params.id];
  if (!t || !t.cover) return res.sendStatus(404);
  const p = t.cover.startsWith('file:') ? t.cover.slice(5) : path.join(COVER_DIR, t.cover);
  res.set('Cache-Control', 'public, max-age=86400');
  res.sendFile(p, { dotfiles: 'allow' }, (err) => { if (err && !res.headersSent) res.sendStatus(404); });
});

app.get('/api/state', (req, res) => {
  const tracks = [...referencedIds()].map((id) => online.catalog.get(id)).filter(Boolean);
  // Region from config.json / COUNTRY, if set; the app uses it until you pick one yourself.
  const configuredCountry = config.country; // India by default; the app uses it until you pick another
  res.json({
    playlists: state.playlists, likes: state.likes, plays: state.plays, history: state.history.slice(0, 100), tracks, country: configuredCountry,
    profile: state.profile, blends: state.blends.map(blendSummary), version: APP_VERSION,
    downloads: Object.values(downloaded).map(publicDownload),
  });
});

// ---- online catalog
const country = (req) => req.query.country;
app.get('/api/search', wrap(async (req) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  if (!q) return { songs: [], albums: [], artists: [] };
  return finder.smartSearch(q, country(req));
}));
app.get('/api/search/youtube', wrap(async (req) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  return q ? { videos: await online.searchYouTube(q) } : { videos: [] };
}));
app.get('/api/charts', wrap((req) => online.charts(country(req))));
app.get('/api/album/:id', wrap((req) => online.album(req.params.id, country(req))));
app.get('/api/artist/:id', wrap((req) => online.artist(req.params.id, country(req))));
app.get('/api/artist/:id/image', async (req, res) => {
  const url = await online.artistImage(req.params.id, country(req));
  if (!url) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=86400').redirect(url);
});
app.get('/api/track/:id', wrap((req) => online.getTrack(req.params.id, country(req))));
// Find and download the next song ahead of time so it starts instantly.
app.post('/api/prepare/:id', wrap(async (req) => {
  if (!online.isOnlineId(req.params.id)) return { ok: true };
  // Answer straight away (unless asked to wait): a page holding this request open for the
  // seconds a YouTube lookup takes used up the few connections it has, so pages stalled.
  if (!req.query.wait) {
    online.resolve(req.params.id, country(req)).then((r) => online.warm(r.ytId, r.stream)).catch(() => {});
    return { ok: true, started: true };
  }
  const r = await online.resolve(req.params.id, country(req));
  online.warm(r.ytId, r.stream); // and download it, once the current song has finished downloading
  return { ok: true, ytId: r.ytId };
}));

app.put('/api/likes/:id', (req, res) => {
  const { id } = req.params;
  absorb(req.body);
  const liked = !!req.body?.liked;
  state.likes = state.likes.filter((x) => x !== id);
  if (liked) state.likes.unshift(id);
  saveState();
  res.json({ likes: state.likes });
});

app.post('/api/played/:id', (req, res) => {
  const { id } = req.params;
  absorb(req.body);
  if (!library.tracks[id] && !online.catalog.has(id)) return res.sendStatus(404);
  state.plays[id] = (state.plays[id] || 0) + 1;
  state.history.unshift({ id, at: Date.now() });
  state.history = state.history.slice(0, 500);
  saveState();
  res.json({ ok: true });
});

app.post('/api/playlists', (req, res) => {
  absorb(req.body);
  const pl = {
    id: crypto.randomUUID(),
    name: String(req.body?.name || 'My Playlist').slice(0, 120),
    description: String(req.body?.description || '').slice(0, 500),
    tracks: Array.isArray(req.body?.tracks) ? req.body.tracks.map(String) : [],
    createdAt: Date.now(),
  };
  state.playlists.push(pl);
  saveState();
  res.json(pl);
});

// Import a Spotify playlist (or album) from its link, as a new Vybe playlist.
app.post('/api/import/spotify', wrap(async (req) => {
  const sp = await online.spotifyPlaylist(req.body?.url);
  const name = String(req.body?.name || '').trim() || sp.name;
  const pl = {
    id: crypto.randomUUID(),
    name: name.slice(0, 120),
    description: (sp.description || `Imported from Spotify`).slice(0, 500),
    tracks: [...new Set(sp.tracks.map((t) => t.id))],
    cover: sp.cover || null,
    source: 'spotify',
    createdAt: Date.now(),
  };
  state.playlists.push(pl);
  saveState();
  return { playlist: pl, tracks: sp.tracks, maybeMore: sp.maybeMore };
}));

app.put('/api/playlists/:id', (req, res) => {
  const pl = state.playlists.find((p) => p.id === req.params.id);
  if (!pl) return res.sendStatus(404);
  const b = req.body || {};
  absorb(b);
  if (typeof b.name === 'string') pl.name = b.name.slice(0, 120);
  if (typeof b.description === 'string') pl.description = b.description.slice(0, 500);
  if (Array.isArray(b.tracks)) pl.tracks = b.tracks.map(String);
  saveState();
  res.json(pl);
});

app.delete('/api/playlists/:id', (req, res) => {
  state.playlists = state.playlists.filter((p) => p.id !== req.params.id);
  saveState();
  res.json({ ok: true });
});

// ---------- lyrics ----------
// Time-synced lyrics for a song (online or one of your files), from LRCLIB.
app.get('/api/lyrics/:id', wrap(async (req) => {
  const id = req.params.id;
  const t = online.catalog.get(id) || library.tracks[id];
  if (!t) throw Object.assign(new Error('Unknown song'), { status: 404 });
  return lyrics.get(id, t);
}));

// ---------- recommendations ----------
// How long you listened to a song, and whether you skipped it. Sent when a song ends or
// you move on. This is what Vybe learns your vibe from.
app.post('/api/listen', (req, res) => {
  absorb(req.body);
  recs.recordListen(req.body);
  res.json({ ok: true });
});
app.put('/api/dislikes/:id', (req, res) => {
  absorb(req.body);
  recs.setDislike(req.params.id, !!req.body?.on);
  res.json({ ok: true });
});
app.get('/api/recs/home', wrap((req) => recs.home({ country: country(req), mood: req.query.mood, genre: req.query.genre, current: req.query.current || null })));
app.get('/api/recs/moods', (req, res) => res.json({ moods: recs.moods, genres: recs.genres }));
// Songs to keep playing after a song: for Start radio and autoplay when the queue runs out.
app.post('/api/recs/radio', wrap(async (req) => {
  const b = req.body || {};
  absorb(b);
  const exclude = Array.isArray(b.exclude) ? b.exclude.slice(0, 500).map(String) : [];
  return { tracks: await recs.radio({ seed: String(b.seed || ''), country: country(req), exclude }) };
}));

// ---------- Blend: mix your taste with a friend's ----------
// There's no shared server: each of you copies a "taste code" from your own Vybe and sends
// it to the other (WhatsApp, anything). The code is your top songs, compressed.
const TASTE = 'VYBE-TASTE-';
const LIVE = 'VYBE-LIVE-';
const pack = (prefix, obj) => prefix + zlib.deflateRawSync(Buffer.from(JSON.stringify(obj)), { level: 9 }).toString('base64url');
function unpack(prefix, text, what) {
  const m = String(text || '').match(new RegExp(prefix + '([A-Za-z0-9_-]+)'));
  if (!m) throw Object.assign(new Error(`That isn't a ${what} code. It should start with ${prefix}`), { status: 400 });
  try { return JSON.parse(zlib.inflateRawSync(Buffer.from(m[1], 'base64url'), { maxOutputLength: 256 * 1024 })); }
  catch { throw Object.assign(new Error(`That ${what} code is incomplete. Copy the whole code and try again.`), { status: 400 }); }
}
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

// Same learned taste as recommendations: full listens, skips, likes, Not interested, recency.
const myTaste = (max = 60) => recs.topTaste(max);

// Your side of a Blend. When the friend's code is from an older Vybe (songs only), your
// artists and genres come from your songs too, so both sides are measured the same way.
function myBlendTaste(friendHasProfile) {
  const sum = recs.tasteSummary();
  return { songs: myTaste(), ...(friendHasProfile ? { artists: sum.artists, genres: sum.genres } : {}), dislikedKeys: sum.dislikedKeys };
}
const friendTaste = (b) => ({ songs: b.friendTracks, artists: b.friendArtists, genres: b.friendGenres });

function computeBlend(b, size = 50) {
  const theirs = friendTaste(b);
  const hasProfile = !!(theirs.artists?.length);
  const me = myBlendTaste(hasProfile);
  const A = tasteVectors(me, { useProfile: hasProfile }), B = tasteVectors(theirs, { useProfile: hasProfile });
  const score = me.songs.length && theirs.songs.length ? matchScore(A, B) : { match: null, parts: {} };
  const together = inCommon(A, B);
  const mineKeys = new Set(me.songs.map(songKey));
  const shared = theirs.songs.filter((t) => mineKeys.has(songKey(t))).length;
  const disliked = new Set(state.dislikes);
  const skip = (t) => disliked.has(t.id) || me.dislikedKeys.has(songKey(t));
  const known = new Set([...mineKeys, ...theirs.songs.map(songKey)]), titles = new Set([...me.songs, ...theirs.songs].map((t) => normKey(t.title)));
  const discover = (b.discover?.tracks || []).filter((t) => !known.has(songKey(t)) && !titles.has(normKey(t.title)));
  const tracks = mixBlend({ mine: me.songs, theirs: theirs.songs, A, B, discover, size, skip });
  return {
    id: b.id, me: state.profile.name || 'You', friend: b.friendName, match: score.match, verdict: verdict(score.match),
    parts: score.parts, early: !!score.early, shared, inCommon: together,
    updatedAt: b.updatedAt, discoverAt: b.discover?.at || null, mineCount: me.songs.length, theirCount: theirs.songs.length,
    tracks: tracks.map(({ w, ...t }) => t),
  };
}
function blendSummary(b) {
  const { tracks, parts, inCommon: _, ...rest } = computeBlend(b);
  return { ...rest, count: tracks.length, covers: tracks.map((t) => t.cover).filter(Boolean).slice(0, 4) };
}

// "New for both of you": songs that go with what you both play (the YouTube Mixes of your
// shared songs and of each person's songs the other would like), that neither has played.
// Kept for a day; refreshed in the background when you open the Blend.
const discovering = new Map();
function refreshDiscover(b, country, { force = false } = {}) {
  if (!force && b.discover && Date.now() - b.discover.at < DAY_MS) return Promise.resolve();
  if (discovering.has(b.id)) return discovering.get(b.id);
  const job = (async () => {
    const theirs = friendTaste(b);
    const hasProfile = !!(theirs.artists?.length);
    const me = myBlendTaste(hasProfile);
    const A = tasteVectors(me, { useProfile: hasProfile }), B = tasteVectors(theirs, { useProfile: hasProfile });
    const mineKeys = new Set(me.songs.map(songKey)), theirKeys = new Set(theirs.songs.map(songKey));
    // Seeds: a song you both love, then the songs from each side that suit the other best.
    const both = me.songs.filter((t) => theirKeys.has(songKey(t)));
    const bridge = (list, V) => list.map((t) => ({ t, s: t.w * (1 + 2 * artistKeys(t).reduce((m, k) => Math.max(m, V.artists.get(k) || 0), 0)) }))
      .sort((x, y) => y.s - x.s).map((x) => x.t);
    const mineB = bridge(me.songs.filter((t) => !theirKeys.has(songKey(t))), B), theirsB = bridge(theirs.songs.filter((t) => !mineKeys.has(songKey(t))), A);
    // Three lists, so both sides get a say: from what you share, from your songs that suit
    // your friend, and from theirs that suit you.
    const groups = [both.slice(0, 2), mineB.slice(0, 2), theirsB.slice(0, 2)].map((g) => g.map((t) => t.id)).filter((g) => g.length);
    if (!groups.length) return;
    const exclude = [...me.songs, ...theirs.songs].map((t) => t.id);
    const results = await Promise.race([
      Promise.allSettled(groups.map((seeds) => recs.mixFor({ seeds, country, exclude, size: 20 }))),
      new Promise((_, no) => setTimeout(() => no(new Error('slow')), 20000)),
    ]);
    // Not a song either of you has, nor another version of one (a remix, a lofi cover).
    const known = new Set([...mineKeys, ...theirKeys]), titles = new Set([...me.songs, ...theirs.songs].map((t) => normKey(t.title)));
    const likes = (V, t) => artistKeys(t).some((k) => V.artists.has(k));
    // Within each list, songs by artists you both like first; then take turns between the lists.
    const lists = results.filter((r) => r.status === 'fulfilled').map((r) => r.value
      .filter((t) => !known.has(songKey(t)) && !titles.has(normKey(t.title)) && !me.dislikedKeys.has(songKey(t)))
      .map((t, i) => { const x = likes(A, t), y = likes(B, t); return { t, s: (x && y ? 1.3 : x || y ? 0.3 : 0) - i * 0.02 }; })
      .sort((p, q) => q.s - p.s).map((p) => p.t));
    const tracks = [], seen = new Set();
    for (let i = 0; tracks.length < 12 && lists.some((l) => i < l.length); i++) {
      for (const l of lists) {
        const t = l[i];
        if (t && !seen.has(songKey(t)) && tracks.length < 12) { seen.add(songKey(t)); tracks.push(t); }
      }
    }
    if (!tracks.length) return;
    for (const t of tracks) online.remember(t);
    b.discover = { at: Date.now(), tracks };
    saveState();
  })().catch((e) => console.warn('Blend picks:', e.message)).finally(() => discovering.delete(b.id));
  discovering.set(b.id, job);
  return job;
}
const DAY_MS = 864e5;

// ---------- Backup: everything you'd miss after reinstalling ----------
// Likes, playlists, what you played (for recommendations), Not interested, Blends, your
// name, plus the song details they need. Not downloaded songs (too big) or caches.
function makeBackup() {
  const catalog = [...referencedIds()].map((id) => online.catalog.get(id)).filter(Boolean);
  for (const b of state.blends) for (const t of b.friendTracks) catalog.push(t);
  const counts = { likes: state.likes.length, playlists: state.playlists.length, plays: (state.listens || []).length + state.history.length, blends: state.blends.length };
  counts.total = counts.likes + counts.playlists + counts.plays + counts.blends;
  return { app: 'vybe', kind: 'backup', v: 1, at: Date.now(), version: APP_VERSION, counts, state, catalog };
}
app.get('/api/backup', (req, res) => {
  const b = makeBackup();
  if (req.query.download) res.set('Content-Disposition', `attachment; filename="Vybe backup ${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(b);
});

// Add a backup to what's here: nothing you have now is lost, and restoring twice is harmless.
const isId = (x) => typeof x === 'string' && x.length > 0 && x.length <= 300;
const isEvent = (x) => x && isId(x.id) && Number.isFinite(x.at);
function mergeBackup(b) {
  const s = b.state || {};
  const before = { likes: state.likes.length, playlists: state.playlists.length };
  const fresh = !state.likes.length && !state.playlists.length && !state.history.length && !(state.listens || []).length;
  const union = (a, more) => [...new Set([...a, ...(Array.isArray(more) ? more.filter(isId) : [])])];
  // Song details first, so everything below can be shown.
  for (const t of Array.isArray(b.catalog) ? b.catalog.slice(0, 50000) : []) {
    if (t && online.isOnlineId(t.id) && typeof t.title === 'string') online.remember({ ...t, online: true });
  }
  state.likes = union(state.likes, s.likes);
  state.dislikes = union(state.dislikes || [], s.dislikes).slice(0, 1000);
  for (const p of Array.isArray(s.playlists) ? s.playlists : []) {
    if (!p || !isId(p.id) || typeof p.name !== 'string') continue;
    const tracks = Array.isArray(p.tracks) ? p.tracks.filter(isId) : [];
    const mine = state.playlists.find((x) => x.id === p.id);
    if (mine) mine.tracks = union(mine.tracks, tracks);
    else state.playlists.push({ ...p, tracks });
  }
  const events = (a, more, max) => {
    const seen = new Set(a.map((e) => `${e.id}|${e.at}`));
    const add = (Array.isArray(more) ? more : []).filter((e) => isEvent(e) && !seen.has(`${e.id}|${e.at}`));
    return [...a, ...add].sort((x, y) => y.at - x.at).slice(0, max);
  };
  state.history = events(state.history, s.history, 500);
  state.listens = events(state.listens || [], s.listens, 3000);
  if (s.plays && typeof s.plays === 'object') {
    for (const [id, n] of Object.entries(s.plays)) if (isId(id) && Number.isFinite(n)) state.plays[id] = Math.max(state.plays[id] || 0, n);
  }
  for (const bl of Array.isArray(s.blends) ? s.blends : []) {
    if (!bl || !isId(bl.id) || !isId(bl.friendId) || !Array.isArray(bl.friendTracks)) continue;
    for (const t of bl.friendTracks) if (t && online.isOnlineId(t.id)) online.remember(t);
    const i = state.blends.findIndex((x) => x.friendId === bl.friendId);
    if (i < 0) state.blends.push(bl);
    else if ((bl.updatedAt || 0) > (state.blends[i].updatedAt || 0)) state.blends[i] = { ...bl, id: state.blends[i].id };
  }
  // A fresh install takes back who you were (so friends' Blends still know you).
  if (s.profile && isId(s.profile.id)) {
    if (fresh) state.profile = { id: s.profile.id, name: String(s.profile.name || '').slice(0, 40) };
    else if (!state.profile.name && s.profile.name) state.profile.name = String(s.profile.name).slice(0, 40);
  }
  saveState();
  recs.refresh(); // recommendations learn from the restored listening
  return { ok: true, added: { likes: state.likes.length - before.likes, playlists: state.playlists.length - before.playlists }, counts: makeBackup().counts };
}
app.post('/api/restore', express.json({ limit: '40mb' }), wrap((req) => {
  const b = req.body?.backup;
  if (!b || b.app !== 'vybe' || b.kind !== 'backup' || !b.state) throw bad("That isn't a Vybe backup file.");
  if (b.v > 1) throw bad('This backup is from a newer Vybe. Update Vybe first, then restore it.');
  return mergeBackup(b);
}));

app.get('/api/profile', (req, res) => res.json(state.profile));
app.put('/api/profile', (req, res) => {
  if (typeof req.body?.name === 'string') state.profile.name = req.body.name.trim().slice(0, 40);
  saveState();
  res.json(state.profile);
});

app.get('/api/taste-code', (req, res) => {
  const top = myTaste();
  const t = top.map((x) => [x.id, x.title, x.artist, x.artistId || '', x.albumId || '', Math.round(x.duration || 0), x.w]);
  const { artists, genres } = recs.tasteSummary();
  // v stays 1 so older Vybe versions still read it; they ignore the artists (a) and genres (g).
  res.json({ code: pack(TASTE, { v: 1, p: state.profile.id, n: state.profile.name || 'A friend', at: Date.now(), t, a: artists, g: genres }), count: top.length });
});

app.get('/api/blends', (req, res) => res.json(state.blends.map(blendSummary)));

// Add a friend's taste code (or update it, if you already have a Blend with them).
app.post('/api/blends', wrap(async (req) => {
  const d = unpack(TASTE, req.body?.code, 'taste');
  if (d.v !== 1 || !Array.isArray(d.t) || typeof d.p !== 'string') throw bad("This taste code is from a different version of Vybe.");
  if (d.p === state.profile.id) throw bad("That's your own taste code. Paste the one your friend sent you.");
  const rows = d.t.slice(0, 100).filter((r) => Array.isArray(r) && typeof r[0] === 'string' && /^(it|yt|sp):[\w-]{1,40}$/.test(r[0]) && typeof r[1] === 'string');
  if (!rows.length) throw bad('Your friend needs to like or play a few songs first, then send a new code.');
  // Fill in artwork and album names from the catalog; keep what the code says if a song isn't found here.
  let full = new Map();
  try { full = await online.lookupTracks(rows.filter((r) => r[0].startsWith('it:')).map((r) => r[0]), country(req)); } catch {}
  const friendTracks = rows.map(([id, title, artist, artistId, albumId, duration, w]) => {
    const yt = id.startsWith('yt:') ? id.slice(3) : null;
    const base = full.get(id) || {
      id, online: true, title: String(title).slice(0, 200), artist: String(artist || '').slice(0, 200),
      artistId: /^it:\d+$/.test(artistId) ? artistId : null, albumArtist: String(artist || '').slice(0, 200),
      album: yt ? 'YouTube' : '', albumId: /^it:\d+$/.test(albumId) ? albumId : null, duration: Number(duration) || 0,
      cover: yt ? `https://i.ytimg.com/vi/${yt}/hqdefault.jpg` : null, ...(yt ? { video: true, ytId: yt } : {}),
    };
    online.remember(base);
    return { ...base, w: Math.max(0, Math.min(100, Number(w) || 1)) };
  });
  const friendName = String(d.n || 'Friend').trim().slice(0, 40) || 'Friend';
  const num = (x) => Math.max(0, Math.min(100000, Number(x) || 0));
  const str = (x) => String(x || '').slice(0, 120);
  const friendArtists = Array.isArray(d.a) ? d.a.slice(0, 60).filter((r) => Array.isArray(r) && typeof r[0] === 'string' && r[0]).map((r) => [str(r[0]), str(r[1]), num(r[2])]) : [];
  const friendGenres = Array.isArray(d.g) ? d.g.slice(0, 20).filter((r) => Array.isArray(r) && typeof r[0] === 'string' && r[0]).map((r) => [str(r[0]), num(r[1])]) : [];
  let b = state.blends.find((x) => x.friendId === d.p);
  if (b) Object.assign(b, { friendName, friendTracks, friendArtists, friendGenres, updatedAt: Date.now() });
  else state.blends.push(b = { id: crypto.randomUUID(), friendId: d.p, friendName, friendTracks, friendArtists, friendGenres, createdAt: Date.now(), updatedAt: Date.now() });
  saveState();
  // New songs for both of you: wait a little for them, the rest arrive next time.
  await Promise.race([refreshDiscover(b, country(req), { force: true }), new Promise((r) => setTimeout(r, 15000))]);
  return computeBlend(b);
}));

const findBlend = (id) => {
  const b = state.blends.find((x) => x.id === id);
  if (!b) throw Object.assign(new Error('Blend not found'), { status: 404 });
  return b;
};
app.get('/api/blends/:id', wrap((req) => {
  const b = findBlend(req.params.id);
  refreshDiscover(b, country(req)); // in the background, if it's been a day
  return computeBlend(b);
}));
// Fresh "new for both of you" songs now.
app.post('/api/blends/:id/refresh', wrap(async (req) => {
  const b = findBlend(req.params.id);
  await refreshDiscover(b, country(req), { force: true });
  return computeBlend(b);
}));

app.delete('/api/blends/:id', (req, res) => {
  state.blends = state.blends.filter((x) => x.id !== req.params.id);
  saveState();
  res.json({ ok: true });
});

// Song details a friend sent during Listen together, so this server can find and stream it.
app.post('/api/remember', (req, res) => { absorb(req.body); res.json({ ok: true }); });

// ---------- Listen together: pack/unpack the connection codes ----------
// The phones connect to each other directly (WebRTC). To set that up, each side shows a
// code the other pastes in. These two calls just make those codes shorter.
app.post('/api/live/pack', (req, res) => {
  const d = req.body?.data;
  if (!d || typeof d !== 'object' || JSON.stringify(d).length > 20000) return res.status(400).json({ error: 'Nothing to pack' });
  res.json({ code: pack(LIVE, d) });
});
app.post('/api/live/unpack', wrap((req) => ({ data: unpack(LIVE, req.body?.code, 'Listen together') })));

// If the port is still held for a moment (the engine that just stopped), try again a few times.
let listenTries = 0;
const server = app.listen(config.port, config.host);
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE' || ++listenTries > 10) { console.error(`Can't start Vybe on port ${config.port}: ${e.message}`); process.exit(1); }
  console.warn(`Port ${config.port} is busy, trying again…`);
  setTimeout(() => server.listen(config.port, config.host), 1000);
});
server.once('listening', () => {
  const shown = config.host === '0.0.0.0' ? 'localhost' : config.host;
  console.log(`\n  Vybe is playing at http://${shown}:${config.port}\n`);
  console.log('  Music folders:');
  for (const d of config.musicDirs) console.log('   •', d, existsSync(d) ? '' : '(not found!)');
  console.log(`  Region: ${config.country}  (change in the app, or "country" in config.json)\n`);
  scanLibrary();
  online.ensureYtdlp().catch(() => {});
});
