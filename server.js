// Vybe — a personal music player server.
// Scans a local folder of audio files, reads their tags, and serves them
// to the web UI in ./public. Meant to run on your own machine only.

import express from 'express';
import { parseFile, selectCover } from 'music-metadata';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOnline } from './online.js';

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
    country: (process.env.COUNTRY || file.country || 'US').toUpperCase(),
  };
}
const config = loadConfig();

const DATA_DIR = path.join(__dirname, 'data');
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
const online = createOnline({ dataDir: DATA_DIR, binDir: path.join(__dirname, 'bin'), defaultCountry: config.country });
await online.loadCatalog();
const referencedIds = () => new Set([...state.likes, ...state.playlists.flatMap((p) => p.tracks), ...state.history.slice(0, 200).map((h) => h.id)].filter(online.isOnlineId));
const saveState = () => { online.saveCatalog(referencedIds); return writeJson(STATE_FILE, state); };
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
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const publicTrack = ({ path: _p, mtime: _m, ...t }) => ({ ...t, cover: t.cover ? `/api/cover/${t.id}` : null });

app.get('/api/library', (req, res) => {
  res.json({
    tracks: Object.values(library.tracks).map(publicTrack),
    scannedAt: library.scannedAt || null,
    scanning: !!scanning,
    progress: scanProgress,
    musicDirs: config.musicDirs,
  });
});

app.post('/api/rescan', async (req, res) => {
  await scanLibrary();
  res.json({ ok: true, count: Object.keys(library.tracks).length });
});

app.get('/api/stream/:id', async (req, res) => {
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
  const configuredCountry = (process.env.COUNTRY || existsSync(path.join(__dirname, 'config.json'))) ? config.country : null;
  res.json({ playlists: state.playlists, likes: state.likes, plays: state.plays, history: state.history.slice(0, 100), tracks, country: configuredCountry });
});

// ---- online catalog
const country = (req) => req.query.country;
app.get('/api/search', wrap(async (req) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  if (!q) return { songs: [], albums: [], artists: [] };
  return online.search(q, country(req));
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
// Resolve ahead of time so the next song starts instantly.
app.post('/api/prepare/:id', wrap(async (req) => {
  if (!online.isOnlineId(req.params.id)) return { ok: true };
  const r = await online.resolve(req.params.id, country(req));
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

app.listen(config.port, config.host, () => {
  const shown = config.host === '0.0.0.0' ? 'localhost' : config.host;
  console.log(`\n  Vybe is playing at http://${shown}:${config.port}\n`);
  console.log('  Music folders:');
  for (const d of config.musicDirs) console.log('   •', d, existsSync(d) ? '' : '(not found!)');
  console.log(`  Region: ${config.country}  (change in the app, or "country" in config.json)\n`);
  scanLibrary();
  online.ensureYtdlp().catch(() => {});
});
