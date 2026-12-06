// Online catalog + playback.
//
//  • Catalog (search, charts, albums, artists, artwork) comes from Apple's public
//    iTunes Search API and Apple Music RSS charts — free, no key needed.
//  • Audio comes from YouTube: when you press play, yt-dlp finds the best matching
//    upload for that song and the server streams its audio to the player.
//
// Everything here is for personal, local use.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, createWriteStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { versionOf } from './search.js';

const ITUNES = process.env.ITUNES_BASE || 'https://itunes.apple.com';
// Apple moved its chart feed here (the old rss.applemarketingtools.com address redirects to it)
const RSS = process.env.RSS_BASE || 'https://rss.marketingtools.apple.com';
const APPLE_MUSIC = process.env.APPLE_MUSIC_BASE || 'https://music.apple.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

// ------------------------------------------------------------------ small utils
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').toLowerCase()
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/\(.*?\)|\[.*?\]/g, ' ')
  .replace(/feat\.?|ft\.?|featuring/g, ' ')
  .replace(/[^a-z0-9ऀ-ॿ぀-ヿ一-鿿가-힯]+/g, ' ')
  .trim();
const ytThumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const art = (u, size = 600) => (u ? u.replace(/\/\d+x\d+[a-z]*\.(jpg|jpeg|png|webp)$/i, `/${size}x${size}bb.jpg`) : null);

class TTLCache {
  constructor(ttlMs, max = 500) { this.ttl = ttlMs; this.max = max; this.m = new Map(); }
  get(k) { const e = this.m.get(k); if (!e) return undefined; if (Date.now() > e.exp) { this.m.delete(k); return undefined; } return e.v; }
  set(k, v, ttl = this.ttl) { this.m.delete(k); this.m.set(k, { v, exp: Date.now() + ttl }); if (this.m.size > this.max) this.m.delete(this.m.keys().next().value); return v; }
}

async function getJson(url, { timeout = 12000, headers = {} } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

export function createOnline({ dataDir, binDir, defaultCountry = 'US', log = console }) {
  const CATALOG_FILE = path.join(dataDir, 'catalog.json');
  const catalog = new Map();       // id -> track metadata (online tracks we've seen)
  const apiCache = new TTLCache(30 * 60 * 1000);
  const streamCache = new TTLCache(5 * 60 * 60 * 1000, 300); // ytId -> { url, headers, mime, size }
  const inflight = new Map();

  // ---------------------------------------------------------------- catalog persistence
  async function loadCatalog() {
    try {
      const obj = JSON.parse(await fs.readFile(CATALOG_FILE, 'utf8'));
      for (const t of obj.tracks || []) catalog.set(t.id, t);
    } catch {}
    try {
      const now = Date.now();
      for (const [k, e] of Object.entries(JSON.parse(await fs.readFile(MIXES_FILE, 'utf8')))) {
        if (!(e.exp > now && Array.isArray(e.v))) continue;
        if (k.startsWith('pls:') || k.startsWith('plraw:')) apiCache.m.set(k, e); // playlists / raw videos, not songs
        else if (k.startsWith('mix:')) apiCache.m.set(k, { v: e.v.map((t) => remember(t)), exp: e.exp });
      }
    } catch {}
    try {
      for (const [k, v] of Object.entries(JSON.parse(await fs.readFile(RESOLVED_FILE, 'utf8')))) {
        if (v === '') resolvedIds.set(k, '');
        else if (v && typeof v.id === 'string' && typeof v.title === 'string') resolvedIds.set(k, remember({ ...v, online: true }));
      }
    } catch {}
    try {
      const obj = JSON.parse(await fs.readFile(STREAMS_FILE, 'utf8'));
      const now = Date.now();
      for (const [k, e] of Object.entries(obj)) if (e.exp > now) streamCache.m.set(k, e);
    } catch {}
  }
  // Audio links last a few hours; keeping them on disk lets recently played songs start
  // instantly after a restart.
  const STREAMS_FILE = path.join(dataDir, 'streams.json');
  let streamsTimer = null;
  function saveStreams() {
    clearTimeout(streamsTimer);
    streamsTimer = setTimeout(async () => {
      const now = Date.now(), out = {};
      for (const [k, e] of streamCache.m) if (e.exp > now) out[k] = e;
      try { await fs.writeFile(STREAMS_FILE + '.tmp', JSON.stringify(out)); await fs.rename(STREAMS_FILE + '.tmp', STREAMS_FILE); } catch {}
    }, 1000);
  }
  let saveTimer = null;
  let lastRefs = () => []; // which songs are still used (playlists, likes, history), from the server
  function saveCatalog(referencedIds = lastRefs) {
    lastRefs = referencedIds;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const keep = [];
      for (const id of referencedIds()) { const t = catalog.get(id); if (t) keep.push(t); }
      const tmp = CATALOG_FILE + '.tmp';
      await fs.writeFile(tmp, JSON.stringify({ tracks: keep }));
      await fs.rename(tmp, CATALOG_FILE);
    }, 500);
  }
  // (Keeps a song's studio upload once found: another video of it doesn't replace it.)
  const remember = (t) => {
    if (t?.id) {
      const old = catalog.get(t.id);
      const keep = old?.studio && !t.studio ? { ytId: old.ytId, studio: true } : { ytId: t.ytId || old?.ytId };
      catalog.set(t.id, old ? { ...old, ...t, ...keep } : t);
    }
    return t;
  };
  // it: Apple catalog songs, yt: YouTube uploads, sp: songs imported from a Spotify playlist
  const isOnlineId = (id) => /^(it|yt|sp):/.test(id);

  // ---------------------------------------------------------------- iTunes mapping
  function mapSong(r) {
    return remember({
      id: 'it:' + r.trackId,
      online: true,
      title: r.trackName,
      artist: r.artistName,
      artistId: r.artistId ? 'it:' + r.artistId : null,
      albumArtist: r.collectionArtistName || r.artistName,
      album: r.collectionName || r.trackName,
      albumId: r.collectionId ? 'it:' + r.collectionId : null,
      year: r.releaseDate ? Number(r.releaseDate.slice(0, 4)) : null,
      genre: r.primaryGenreName || null,
      trackNo: r.trackNumber || null,
      discNo: r.discNumber || null,
      duration: (r.trackTimeMillis || 0) / 1000,
      cover: art(r.artworkUrl100),
      explicit: r.trackExplicitness === 'explicit',
    });
  }
  const mapAlbum = (r) => ({
    id: 'it:' + r.collectionId,
    name: r.collectionName,
    artist: r.artistName,
    artistId: r.artistId ? 'it:' + r.artistId : null,
    year: r.releaseDate ? Number(r.releaseDate.slice(0, 4)) : null,
    releaseDate: r.releaseDate || null,
    cover: art(r.artworkUrl100),
    trackCount: r.trackCount || 0,
    genre: r.primaryGenreName || null,
    explicit: r.collectionExplicitness === 'explicit',
  });
  const mapArtist = (r) => ({ id: 'it:' + r.artistId, name: r.artistName, genre: r.primaryGenreName || null });

  async function itunes(endpoint, params, ttl) {
    const qs = new URLSearchParams(params).toString();
    const key = endpoint + '?' + qs;
    const hit = apiCache.get(key);
    if (hit) return hit;
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return apiCache.set(key, await getJson(`${ITUNES}/${endpoint}?${qs}`), ttl); }
      catch (e) { lastErr = e; if (!/HTTP (403|429|5\d\d)/.test(e.message)) break; await sleep(700 * (attempt + 1)); }
    }
    throw lastErr;
  }
  const cc = (c) => (/^[a-z]{2}$/i.test(c || '') ? c.toUpperCase() : defaultCountry);

  // de-duplicate clean/explicit twins and remasters with identical names
  function dedupeAlbums(albums) {
    const seen = new Map();
    for (const a of albums) {
      const k = norm(a.name) + '|' + norm(a.artist);
      const prev = seen.get(k);
      if (!prev || (a.explicit && !prev.explicit)) seen.set(k, a);
    }
    return [...seen.values()];
  }
  function dedupeSongs(songs) {
    const seen = new Map();
    for (const s of songs) {
      const k = norm(s.title) + '|' + norm(s.artist);
      const prev = seen.get(k);
      if (!prev || (s.explicit && !prev.explicit && norm(prev.album) === norm(s.album))) seen.set(k, s);
    }
    return [...seen.values()];
  }

  // ---------------------------------------------------------------- catalog API
  async function search(q, country) {
    const c = cc(country);
    const base = { term: q, media: 'music', country: c };
    const [songs, albums, artists] = await Promise.allSettled([
      itunes('search', { ...base, entity: 'song', limit: 40 }),
      itunes('search', { ...base, entity: 'album', limit: 20 }),
      itunes('search', { ...base, entity: 'musicArtist', limit: 8 }),
    ]);
    if (songs.status === 'rejected' && albums.status === 'rejected') throw songs.reason;
    const S = songs.status === 'fulfilled' ? dedupeSongs(songs.value.results.filter((r) => r.kind === 'song').map(mapSong)) : [];
    const A = albums.status === 'fulfilled' ? dedupeAlbums(albums.value.results.map(mapAlbum)) : [];
    const R = artists.status === 'fulfilled' ? artists.value.results.map(mapArtist) : [];
    // give artists a picture: their own image (scraped lazily by the client) with album art as fallback
    for (const ar of R) ar.cover = (A.find((a) => a.artistId === ar.id) || S.find((s) => s.artistId === ar.id))?.cover || null;
    return { songs: S, albums: A, artists: R };
  }

  async function lookupTracks(ids, country) {
    const out = new Map();
    const numeric = ids.map((id) => String(id).replace(/^it:/, '')).filter((x) => /^\d+$/.test(x));
    for (let i = 0; i < numeric.length; i += 50) {
      const chunk = numeric.slice(i, i + 50);
      const r = await itunes('lookup', { id: chunk.join(','), country: cc(country), entity: 'song' }, 6 * 3600 * 1000);
      for (const x of r.results) if (x.wrapperType === 'track') out.set('it:' + x.trackId, mapSong(x));
    }
    return out;
  }

  async function album(id, country) {
    const num = String(id).replace(/^it:/, '');
    const r = await itunes('lookup', { id: num, entity: 'song', country: cc(country), limit: 200 }, 6 * 3600 * 1000);
    const head = r.results.find((x) => x.wrapperType === 'collection');
    if (!head) throw Object.assign(new Error('Album not found'), { status: 404 });
    const tracks = r.results.filter((x) => x.wrapperType === 'track' && x.kind === 'song').map(mapSong)
      .sort((a, b) => (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 0) - (b.trackNo || 0));
    return { album: { ...mapAlbum(head), copyright: head.copyright || null }, tracks };
  }

  async function artist(id, country) {
    const num = String(id).replace(/^it:/, '');
    const c = cc(country);
    const [albumsRes, songsRes] = await Promise.all([
      itunes('lookup', { id: num, entity: 'album', country: c, limit: 200 }, 6 * 3600 * 1000),
      itunes('lookup', { id: num, entity: 'song', country: c, limit: 200 }, 6 * 3600 * 1000),
    ]);
    const head = albumsRes.results.find((x) => x.wrapperType === 'artist') || songsRes.results.find((x) => x.wrapperType === 'artist');
    if (!head) throw Object.assign(new Error('Artist not found'), { status: 404 });
    const info = mapArtist(head);
    const albums = dedupeAlbums(albumsRes.results.filter((x) => x.wrapperType === 'collection').map(mapAlbum))
      .sort((a, b) => String(b.releaseDate).localeCompare(String(a.releaseDate)));
    // "Popular": search by artist name ranks by popularity; keep only this artist's songs.
    let popular = [];
    try {
      const s = await itunes('search', { term: info.name, entity: 'song', attribute: 'artistTerm', media: 'music', country: c, limit: 60 });
      popular = dedupeSongs(s.results.filter((x) => String(x.artistId) === num).map(mapSong));
    } catch {}
    if (popular.length < 5) popular = dedupeSongs([...popular, ...songsRes.results.filter((x) => x.wrapperType === 'track').map(mapSong)]);
    info.cover = albums[0]?.cover || popular[0]?.cover || null;
    return {
      artist: info,
      popular: popular.slice(0, 20),
      albums: albums.filter((a) => a.trackCount > 3 || /album/i.test(a.name)),
      singles: albums.filter((a) => !(a.trackCount > 3 || /album/i.test(a.name))),
    };
  }

  async function artistImage(id, country) {
    const num = String(id).replace(/^it:/, '');
    const key = 'artistimg:' + num;
    const hit = apiCache.get(key);
    if (hit !== undefined) return hit;
    try {
      const res = await fetch(`${APPLE_MUSIC}/${cc(country).toLowerCase()}/artist/${num}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
      const html = await res.text();
      const m = html.match(/<meta\s+property="og:image"\s+content="([^"]+)"/i);
      let url = m ? m[1] : null;
      if (url && /\/image\/thumb\//.test(url) && !/\/gen\//.test(url)) url = url.replace(/\/\d+x\d+[a-z]*\.(png|jpg|jpeg|webp)$/i, '/600x600cc.jpg');
      else url = null;
      return apiCache.set(key, url, 24 * 3600 * 1000);
    } catch { return apiCache.set(key, null, 10 * 60 * 1000); }
  }

  // ---------------------------------------------------------------- charts
  // Top songs and albums come from Apple's chart feed. Apple's chart server is unreliable
  // (it sometimes hangs or errors for a while), so: ask it twice with a short wait; if it's
  // still down, use Spotify's Top 50 for the country; and keep the last good charts on disk,
  // shown when both are down, so Home always has charts once it has had them.
  const SPOTIFY_TOP50 = {
    GLOBAL: '37i9dQZEVXbMDoHDwVN2tF', US: '37i9dQZEVXbLRQDuF5jeBp', IN: '37i9dQZEVXbLZ52XmnySJg', GB: '37i9dQZEVXbLnolsZ8PSNw',
    CA: '37i9dQZEVXbKj23U1GF4IR', AU: '37i9dQZEVXbJPcfkRz0wJ0', DE: '37i9dQZEVXbJiZcmkrIHGU', FR: '37i9dQZEVXbIPWwFssbupI',
    ES: '37i9dQZEVXbNFJfN1Vw8d9', IT: '37i9dQZEVXbIQnj7RRhdSX', BR: '37i9dQZEVXbMXbN3EUUhlg', MX: '37i9dQZEVXbO3qyFxbkOE1',
    JP: '37i9dQZEVXbKXQ4mDTEBXq', KR: '37i9dQZEVXbNxXF4SkHj9F',
  };
  const CHARTS_FILE = path.join(dataDir, 'charts.json');
  let savedCharts = null; // country -> { at, v }
  async function loadSavedCharts() {
    if (!savedCharts) savedCharts = JSON.parse(await fs.readFile(CHARTS_FILE, 'utf8').catch(() => '{}'));
    return savedCharts;
  }
  async function saveCharts(c, v) {
    const all = await loadSavedCharts();
    all[c] = { at: Date.now(), v };
    try { await fs.writeFile(CHARTS_FILE + '.tmp', JSON.stringify(all)); await fs.rename(CHARTS_FILE + '.tmp', CHARTS_FILE); } catch {}
  }

  // One quick retry after an error answer (502…); none after a hang, which only wastes time.
  async function appleFeed(c, kind, n) {
    const url = `${RSS}/api/v2/${c.toLowerCase()}/music/most-played/${n}/${kind}.json`;
    try { return (await getJson(url, { timeout: 6000 })).feed.results; }
    catch (e) {
      if (/abort|timeout/i.test(e.message)) throw e;
      await sleep(300);
      return (await getJson(url, { timeout: 4000 })).feed.results;
    }
  }

  async function spotifyChart(c) {
    const id = SPOTIFY_TOP50[c] || SPOTIFY_TOP50.GLOBAL;
    const e = await spotifyEmbed('playlist', id);
    const tracks = spotifySongs(e, 'playlist');
    // the chart looks bare without artwork: wait a few seconds for it
    await Promise.race([fillSpotifyCovers(tracks.filter((t) => !t.cover).map((t) => t.id)), sleep(6000)]);
    return tracks.map((t) => catalog.get(t.id) || t);
  }

  // Charts we already have are shown straight away (and freshened in the background when
  // they're over an hour old); only the very first load for a country waits.
  const refreshing = new Map(); // country -> promise
  async function charts(country) {
    const c = cc(country);
    const key = 'charts:' + c;
    const hit = apiCache.get(key);
    if (hit) return hit;
    const saved = (await loadSavedCharts())[c];
    if (saved?.v?.songs?.length) {
      if (Date.now() - saved.at > 60 * 60 * 1000) freshCharts(c).catch(() => {});
      for (const t of saved.v.songs) remember(t);
      return apiCache.set(key, saved.v, 10 * 60 * 1000);
    }
    return freshCharts(c);
  }

  function freshCharts(c) {
    if (refreshing.has(c)) return refreshing.get(c);
    const p = (async () => {
      // Ask Apple and Spotify at once; Apple's chart (with albums) wins if it answers.
      // (Spotify only gets asked when Apple hasn't answered within a couple of seconds.)
      let appleAnswered = false;
      const spotify = sleep(2500).then(() => (appleAnswered ? null : spotifyChart(c)))
        .catch((e) => { log.warn('  Spotify chart failed:', e.message); return null; });
      let result;
      try { result = await appleCharts(c); appleAnswered = true; }
      catch (appleErr) {
        log.warn(`  Apple charts unavailable (${appleErr.message}); using Spotify's Top 50.`);
        const songs = await spotify;
        const old = (await loadSavedCharts())[c]?.v;
        if (!songs?.length) {
          if (old) return old; // the last charts we had
          throw appleErr;
        }
        result = { country: c, songs, albums: appleErr.albums?.length ? appleErr.albums : old?.albums || [], source: 'spotify' };
      }
      await saveCharts(c, result);
      apiCache.set('charts:' + c, result, (result.source === 'spotify' ? 20 : 60) * 60 * 1000);
      return result;
    })().finally(() => refreshing.delete(c));
    refreshing.set(c, p);
    return p;
  }

  async function appleCharts(c) {
    const [songFeed, albumFeed] = await Promise.allSettled([appleFeed(c, 'songs', 50), appleFeed(c, 'albums', 25)]);
    let songs = [];
    if (songFeed.status === 'fulfilled') {
      const ids = songFeed.value.map((r) => r.id);
      let full = new Map();
      try { full = await lookupTracks(ids, c); } catch {}
      songs = songFeed.value.map((r) => full.get('it:' + r.id) || remember({
        id: 'it:' + r.id, online: true, title: r.name, artist: r.artistName, artistId: r.artistId ? 'it:' + r.artistId : null,
        albumArtist: r.artistName, album: r.name, albumId: null, year: r.releaseDate ? Number(r.releaseDate.slice(0, 4)) : null,
        genre: r.genres?.[0]?.name || null, duration: 0, cover: art(r.artworkUrl100),
      }));
    }
    const albums = albumFeed.status === 'fulfilled' ? albumFeed.value.map((r) => ({
      id: 'it:' + r.id, name: r.name, artist: r.artistName, artistId: r.artistId ? 'it:' + r.artistId : null,
      year: r.releaseDate ? Number(r.releaseDate.slice(0, 4)) : null, cover: art(r.artworkUrl100),
    })) : [];
    // no top songs: let Spotify's chart stand in, keeping any albums Apple did send
    if (!songs.length) throw Object.assign(songFeed.reason || new Error('Charts unavailable'), { albums });
    return { country: c, songs, albums };
  }

  async function getTrack(id, country) {
    if (catalog.has(id)) return catalog.get(id);
    if (id.startsWith('it:')) {
      const m = await lookupTracks([id], country);
      if (m.has(id)) return m.get(id);
    }
    if (id.startsWith('yt:')) {
      const info = EXTRACTOR ? await extractor('video', { id: id.slice(3) })
        : await ytJson([`https://www.youtube.com/watch?v=${id.slice(3)}`, '--skip-download', '--no-playlist']);
      return remember(mapVideo(info));
    }
    if (id.startsWith('sp:')) return remember(await spotifyTrack(id.slice(3)));
    throw Object.assign(new Error('Unknown track'), { status: 404 });
  }

  // ---------------------------------------------------------------- Spotify playlists
  // Spotify's public embed pages (the ones sites use to show a playlist) list a playlist's
  // songs without any account or key: up to 100 songs each. The songs come into Vybe as
  // "sp:" tracks with their title, artists and length, and play like any other song: Vybe
  // finds them on YouTube when you press play.
  const SP_ID = /^[A-Za-z0-9]{22}$/;
  function spotifyRef(link) {
    const s = String(link || '').trim();
    let m = /^spotify:(playlist|album|track):([A-Za-z0-9]{22})$/.exec(s);
    if (m) return { kind: m[1], id: m[2] };
    let u;
    try { u = new URL(s); } catch { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.hostname === 'spotify.link' || u.hostname.endsWith('.app.link')) return { short: u.href };
    if (u.hostname !== 'open.spotify.com' && u.hostname !== 'play.spotify.com') return null;
    m = /\/(playlist|album|track)\/([A-Za-z0-9]{22})/.exec(u.pathname);
    return m ? { kind: m[1], id: m[2] } : null;
  }
  async function spotifyEmbed(kind, id) {
    if (!SP_ID.test(id) || !['playlist', 'album', 'track'].includes(kind)) throw new Error('Not a Spotify link');
    const res = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(15000) });
    if (res.status === 404) throw Object.assign(new Error("Spotify says that playlist doesn't exist, or it's private"), { status: 404 });
    if (!res.ok) throw new Error('Spotify HTTP ' + res.status);
    const html = await res.text();
    const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    const entity = m && JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
    if (!entity) {
      // a missing or private playlist gives an empty page; a page with no data at all means Spotify changed it
      if (m || /Page not found|not available/i.test(html)) throw Object.assign(new Error("Couldn't open that playlist. Check the link, and that the playlist is public."), { status: 404 });
      throw new Error("Couldn't read that Spotify page; Spotify may have changed it");
    }
    return entity;
  }
  const bestImage = (list) => (Array.isArray(list) ? [...list].sort((a, b) => (b.maxWidth || b.width || 0) - (a.maxWidth || a.width || 0))[0]?.url : null) || null;
  async function spotifyTrack(id) {
    const e = await spotifyEmbed('track', id);
    return {
      id: 'sp:' + id, online: true, title: e.name || e.title,
      artist: (e.artists || []).map((a) => a.name).join(', ') || e.subtitle || '',
      album: '', duration: e.duration ? e.duration / 1000 : 0, explicit: !!e.isExplicit,
      cover: bestImage(e.visualIdentity?.image || e.coverArt?.sources),
    };
  }
  async function spotifyPlaylist(link) {
    let ref = spotifyRef(link);
    if (ref?.short) { // spotify.link/… short links: follow them to the real address
      const r = await fetch(ref.short, { redirect: 'follow', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) }).catch(() => null);
      ref = r ? spotifyRef(r.url) : null;
    }
    if (!ref) throw Object.assign(new Error('Paste a Spotify playlist link, like https://open.spotify.com/playlist/…'), { status: 400 });
    if (ref.kind === 'track') throw Object.assign(new Error("That's a link to one song. Paste a playlist (or album) link."), { status: 400 });
    const e = await spotifyEmbed(ref.kind, ref.id);
    const cover = bestImage(e.coverArt?.sources || e.visualIdentity?.image);
    const tracks = spotifySongs(e, ref.kind, cover);
    if (!tracks.length) throw Object.assign(new Error('That playlist has no songs Vybe can import'), { status: 422 });
    // (the server saves the catalog when it saves the new playlist)
    if (ref.kind === 'playlist') fillSpotifyCovers(tracks.filter((t) => !t.cover).map((t) => t.id));
    return { kind: ref.kind, name: e.name || e.title || 'Spotify playlist', description: ref.kind === 'album' ? e.subtitle || '' : '', cover, tracks, maybeMore: tracks.length >= 100 };
  }
  // The songs of a Spotify embed page, as Vybe tracks.
  function spotifySongs(e, kind, cover) {
    const tracks = [];
    for (const x of e.trackList || []) {
      const tid = /spotify:track:([A-Za-z0-9]{22})/.exec(x.uri || '')?.[1];
      if (!tid || !x.title) continue; // podcasts episodes and local files have no track id
      tracks.push(remember({
        id: 'sp:' + tid, online: true, title: x.title, artist: x.subtitle || '',
        album: kind === 'album' ? e.name || '' : '', duration: x.duration ? x.duration / 1000 : 0,
        explicit: !!x.isExplicit, cover: catalog.get('sp:' + tid)?.cover || (kind === 'album' ? cover : null),
      }));
    }
    return tracks;
  }
  // Each song's own artwork, fetched in the background a few at a time after the import.
  // Resolves when every queued song has been looked at.
  const coverQueue = [];
  let coverWorkers = 0;
  let coverDone = [];
  function fillSpotifyCovers(ids) {
    coverQueue.push(...ids.filter((id) => !coverQueue.includes(id)));
    const done = new Promise((r) => coverDone.push(r));
    while (coverWorkers < 4 && coverQueue.length) {
      coverWorkers++;
      (async () => {
        while (coverQueue.length) {
          const id = coverQueue.shift();
          try {
            const t = await spotifyTrack(id.slice(3));
            const have = catalog.get(id);
            if (have && t.cover) { have.cover = t.cover; saveCatalog(); }
          } catch {}
        }
        if (--coverWorkers === 0) { const w = coverDone; coverDone = []; w.forEach((r) => r()); }
      })();
    }
    if (!coverWorkers) { const w = coverDone; coverDone = []; w.forEach((r) => r()); }
    return done;
  }

  // ---------------------------------------------------------------- yt-dlp
  const ASSET = process.platform === 'win32' ? 'yt-dlp.exe'
    : process.platform === 'darwin' ? 'yt-dlp_macos'
    : process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  const LOCAL_BIN = path.join(binDir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  let ytdlpReady = null;
  let jsRuntimeFlag = true;
  let ytBin = null; // the yt-dlp program to run right now

  // ---- folder build of yt-dlp
  // The single-file yt-dlp unpacks itself on every run, which costs ~2s each time a song
  // is played. The "folder" build is already unpacked and starts in about a second.
  // It can't update itself, so Vybe installs each new release into bin/ytdlp-<version>/.
  const FOLDER_ASSET = {
    win32: { x64: 'yt-dlp_win.zip', arm64: 'yt-dlp_win_arm64.zip', ia32: 'yt-dlp_win_x86.zip' },
    darwin: { x64: 'yt-dlp_macos.zip', arm64: 'yt-dlp_macos.zip' },
    linux: { x64: 'yt-dlp_linux.zip', arm64: 'yt-dlp_linux_aarch64.zip' },
  }[process.platform]?.[process.arch];
  const FOLDER_RE = /^ytdlp-(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)$/;

  async function findExe(dir) {
    for (const sub of ['', ...(await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name)]) {
      const names = await fs.readdir(path.join(dir, sub)).catch(() => []);
      const exe = names.find((n) => /^yt-dlp(_[a-z0-9]+)*(\.exe)?$/i.test(n));
      if (exe) return path.join(dir, sub, exe);
    }
    return null;
  }
  async function installedFolderBuilds() {
    const names = (await fs.readdir(binDir).catch(() => [])).filter((n) => FOLDER_RE.test(n));
    return names.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }
  async function latestTag() {
    const res = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest', { redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const tag = (res.headers.get('location') || '').match(/\/tag\/([^/?#]+)$/)?.[1];
    if (!tag || !FOLDER_RE.test('ytdlp-' + tag)) throw new Error('could not find the latest yt-dlp version');
    return tag;
  }
  function unzip(zip, dest) {
    if (process.platform === 'win32') return run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', dest], 300000);
    if (process.platform === 'darwin') return run('ditto', ['-x', '-k', zip, dest], 300000);
    return run('unzip', ['-q', '-o', zip, '-d', dest], 300000);
  }
  async function installFolderBuild(tag) {
    const dest = path.join(binDir, 'ytdlp-' + tag);
    const tmp = dest + '.part';
    const zip = path.join(binDir, FOLDER_ASSET + '.download');
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.mkdir(tmp, { recursive: true });
    try {
      const url = `https://github.com/yt-dlp/yt-dlp/releases/download/${tag}/${FOLDER_ASSET}`;
      log.log(`  Downloading yt-dlp ${tag} (faster-starting folder build) …`);
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(300000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(zip));
      const x = await unzip(zip, tmp);
      if (x.code !== 0) throw new Error('could not unpack: ' + (x.err.trim().split('\n').pop() || 'exit ' + x.code));
      const exe = await findExe(tmp);
      if (!exe) throw new Error('no yt-dlp program in the download');
      if (process.platform !== 'win32') await fs.chmod(exe, 0o755);
      const v = await run(exe, ['--version'], 120000);
      if (v.code !== 0) throw new Error('the new yt-dlp would not start');
      await fs.rename(tmp, dest);
      log.log(`  yt-dlp ${tag} ready.`);
      return path.join(dest, path.relative(tmp, exe));
    } catch (e) {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
      throw e;
    } finally {
      await fs.rm(zip, { force: true }).catch(() => {});
    }
  }
  // Use the newest installed folder build; remove older ones and the single-file copy.
  async function useFolderBuild() {
    const [newest, ...old] = await installedFolderBuilds();
    const exe = newest && await findExe(path.join(binDir, newest));
    if (!exe) return null;
    for (const n of old) fs.rm(path.join(binDir, n), { recursive: true, force: true }).catch(() => {});
    fs.rm(LOCAL_BIN, { force: true }).catch(() => {});
    return exe;
  }
  // Once a day, install a newer release if there is one. Songs keep playing on the
  // current copy meanwhile; the new one is used from the next song on.
  async function updateFolderBuild({ force = false } = {}) {
    const stamp = path.join(binDir, '.last-update');
    let last = 0;
    try { last = Number(await fs.readFile(stamp, 'utf8')) || 0; } catch {}
    if (!force && Date.now() - last < 24 * 3600 * 1000) return null;
    await fs.writeFile(stamp, String(Date.now())).catch(() => {});
    const tag = await latestTag();
    if ((await installedFolderBuilds()).includes('ytdlp-' + tag)) return null;
    return installFolderBuild(tag);
  }

  // ---- extractor (Android app)
  // Phones can't run yt-dlp. The Android app runs NewPipe's extractor and tells Vybe where
  // it listens (VYBE_EXTRACTOR, a local http address). It answers the same four questions
  // yt-dlp answers here: an audio link, a video's details, a search, and a Mix.
  const EXTRACTOR = process.env.VYBE_EXTRACTOR || null;
  async function extractor(what, params, timeout = 30000) {
    const res = await fetch(`${EXTRACTOR}/${what}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(timeout) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `extractor HTTP ${res.status}`);
    return j;
  }

  function ensureYtdlp() {
    if (EXTRACTOR) return Promise.resolve(null);
    if (process.env.YTDLP_PATH) return Promise.resolve(ytBin = process.env.YTDLP_PATH);
    if (ytdlpReady) return ytdlpReady;
    ytdlpReady = (async () => {
      await fs.mkdir(binDir, { recursive: true });
      if (FOLDER_ASSET) {
        ytBin = await useFolderBuild();
        if (ytBin) {
          updateFolderBuild().then((exe) => { if (exe) ytBin = exe; }).catch((e) => log.warn('  yt-dlp update check failed:', e.message));
          return ytBin;
        }
        // No folder build yet. If the older single-file copy is here, play with it while
        // the folder build downloads; otherwise wait for the download.
        const install = updateFolderBuild({ force: true }).then((exe) => { if (exe) ytBin = exe; return exe; });
        if (existsSync(LOCAL_BIN)) {
          install.catch((e) => log.warn(`  Could not get the faster yt-dlp (${e.message}); keeping the current one.`));
          return (ytBin = LOCAL_BIN);
        }
        try { if (await install) return ytBin; }
        catch (e) { log.warn(`  Could not get the faster yt-dlp (${e.message}); trying the single-file version.`); }
      }
      if (existsSync(LOCAL_BIN)) { selfUpdate(); return (ytBin = LOCAL_BIN); }
      await fs.mkdir(binDir, { recursive: true });
      const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ASSET}`;
      log.log(`  Downloading yt-dlp (one-time) from ${url} …`);
      try {
        const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const tmp = LOCAL_BIN + '.download';
        await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
        await fs.chmod(tmp, 0o755);
        await fs.rename(tmp, LOCAL_BIN);
        await fs.writeFile(path.join(binDir, '.last-update'), String(Date.now()));
        log.log('  yt-dlp ready.');
        return (ytBin = LOCAL_BIN);
      } catch (e) {
        log.warn(`  Could not download yt-dlp (${e.message}). Trying "yt-dlp" from your PATH.`);
        ytdlpReady = null;
        return (ytBin = 'yt-dlp');
      }
    })();
    return ytdlpReady;
  }

  // YouTube changes often; keep yt-dlp fresh (at most once a day).
  async function selfUpdate() {
    const stamp = path.join(binDir, '.last-update');
    let last = 0;
    try { last = Number(await fs.readFile(stamp, 'utf8')) || 0; } catch {}
    if (Date.now() - last < 24 * 3600 * 1000) return;
    await fs.writeFile(stamp, String(Date.now())).catch(() => {});
    const p = spawn(LOCAL_BIN, ['-U'], { stdio: 'ignore' });
    p.on('error', () => {});
  }

  function run(bin, args, timeout) {
    return new Promise((resolve, reject) => {
      const p = spawn(bin, args, { windowsHide: true });
      let out = '', err = '';
      const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('yt-dlp timed out')); }, timeout);
      p.stdout.on('data', (d) => { out += d; });
      p.stderr.on('data', (d) => { err += d; });
      p.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error('yt-dlp is not installed and could not be downloaded') : e); });
      p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    });
  }

  async function ytJson(args, timeout = 45000) {
    const bin = (await ensureYtdlp(), ytBin) || 'yt-dlp'; // ytBin can switch to a newer copy later
    const common = ['-J', '--no-warnings', '--no-progress'];
    // Newer yt-dlp needs a JavaScript runtime for YouTube; Node is right here.
    const js = jsRuntimeFlag ? ['--js-runtimes', `node:${process.execPath}`] : [];
    let r = await run(bin, [...common, ...js, ...args], timeout);
    if (r.code !== 0 && jsRuntimeFlag && /no such option|unrecognized arguments/i.test(r.err)) {
      jsRuntimeFlag = false;
      r = await run(bin, [...common, ...args], timeout);
    }
    if (r.code !== 0) {
      const msg = (r.err.split('\n').find((l) => l.startsWith('ERROR')) || r.err.trim().split('\n').pop() || 'yt-dlp failed').replace(/^ERROR:\s*/, '');
      throw new Error(msg.slice(0, 300));
    }
    return JSON.parse(r.out);
  }

  const LABEL = /(t-?series|zee music|sony ?music|saregama|\byrf\b|yash raj|tips (official|music|films)|speed records|white hill|desi music factory|eros now|venus (movies|music)|times music|shemaroo|universal music|warner music|aditya music|lahari|think music|7clouds|trap nation|proximity|chill nation|mrsuicidesheep|vibe guide|vevo|\blyrics?\b|\blyrical\b|\brecords\b|\bmovies\b|\bfilms\b)/i;
  const FILM_LABEL = /(t-?series|zee music|sony ?music|saregama|\byrf\b|yash raj|tips (official|music|films)|speed records|white hill|eros now|venus|times music|shemaroo|aditya music|lahari|think music|excel movies)/i;
  const cleanChannel = (s) => String(s || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').replace(/\s+official$/i, '').trim();

  // Artists Vybe already knows (from the catalog), to tell "Artist - Song" from "Song - Movie".
  let known = { size: -1, set: new Set() };
  function knownArtists() {
    if (known.size !== catalog.size) {
      const s = new Set();
      for (const t of catalog.values()) if (!t.video) for (const a of String(t.artist || '').split(/,|&/)) { const k = norm(a); if (k.length > 2) s.add(k); }
      known = { size: catalog.size, set: s };
    }
    return known.set;
  }
  const isArtist = (s) => String(s || '').split(/,|&| x /i).some((a) => knownArtists().has(norm(a)));

  // Turn YouTube titles like 'Dunki: O Maahi (Full Video) | Shah Rukh Khan | Pritam | Arijit Singh'
  // or 'LYRICAL: Kaise Hua | Kabir Singh' into a song title, artist and (sometimes) album.
  const NOISE = /\b(official|full|lyric(al|s)?|audio|video|song|music video|visuali[sz]er|hd|4k|hq|with lyrics|title track|from)\b/i;
  const NOISE_TAIL = /(\s+(full|official|lyric(al|s)?|video|audio|song|songs|hd|4k|8k|hq|with|lyrics|music|visuali[sz]er|mv|m\/v)|["“”']+)+\s*$/i;
  function parseVideoTitle(raw, channel) {
    let t = String(raw || '').replace(/[“”]/g, '"')
      // the same noise in Hindi script: "(पूरा वीडियो गाना)" = full video song, "एचडी" = HD
      .replace(/[([]?\s*(पूरा|पूर्ण)\s*(वीडियो)?\s*(गाना|सांग)\s*[)\]]?|एचडी|लिरिकल/g, ' ').replace(/।+/g, ' | ');
    t = t.replace(/\s*[([]([^)\]]*)[)\]]/g, (m, inner) => (NOISE.test(inner) ? ' ' : m));
    // emoji (as ranges: the Android app's Node 18 rejects \p{Extended_Pictographic})
    t = t.replace(/[\u{1F000}-\u{1FAFF}☀-➿⬀-⯿️‍]/gu, '').replace(/^((lyrical|lyrics|full video|full song|video song|video|audio|lyric video|\d+k(\/\d+k)?|hd)\s*[:\-–|｜]\s*)+/i, '');
    const parts = t.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
    let head = (parts[0] || t).replace(NOISE_TAIL, '').replace(/[\s\-–—:]+$/, '').trim();
    head = head.replace(/^"([^"]+)"\s*/, '$1 ').replace(NOISE_TAIL, '').trim();
    let title = head, artist = null, album = null;
    const ch = cleanChannel(channel);
    const dash = head.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (dash) {
      // Film labels (T-Series, Zee, Sony…) write "Song - Movie | Actors | Singer";
      // most other uploads write "Artist - Song".
      const [l, r] = [dash[1].trim(), dash[2].trim()];
      const filmStyle = FILM_LABEL.test(ch) || parts.length > 2;
      if ((isArtist(l) && !isArtist(r)) || (/,|&/.test(l) && !/,|&/.test(r))) { artist = l; title = r; }
      else if (isArtist(r) && !isArtist(l)) { artist = r; title = l; }
      else if (filmStyle) { title = l; album = r; }
      else { artist = l; title = r; }
    } else {
      const colon = head.match(/^([^:]{2,40}):\s+(.+)$/);
      if (colon) { album = colon[1].trim(); title = colon[2].trim(); }
    }
    title = title.replace(/[([]\s*[)\]]/g, '').replace(/\s*['"]+\s*$/, '').replace(/^\s*['"]+/, '').replace(/^"([^"]+)"$/, '$1').replace(/\s+(ft|feat|featuring)\.?\s.+$/i, '')
      .replace(NOISE_TAIL, '').replace(/[\s\-–—:]+$/, '').replace(/\s{2,}/g, ' ').trim(); // "Zinda Lyric Video" -> "Zinda"
    if (!artist) artist = parts.slice(1).flatMap((p) => p.split(/,|&/)).map((s) => s.trim()).find(isArtist) || ch;
    // "Softly Karan Aujla": a known singer's name stuck on the end of the title is the artist.
    // (Two-word names or longer, so a title ending in an ordinary word isn't cut.)
    const words = title.split(' ');
    for (let k = Math.min(3, words.length - 1); k >= 2; k--) {
      const tail = words.slice(-k).join(' ');
      // a known singer, or the uploader's own name ("Asla Mankirt Aulakh" by Mankirt Aulakh)
      if (!isArtist(tail) && !(ch && norm(tail) === norm(ch))) continue;
      title = words.slice(0, -k).join(' ');
      if (!artist || LABEL.test(artist) || !isArtist(artist)) artist = tail;
      break;
    }
    return { title: title || String(raw || 'Unknown'), artist, album };
  }

  function mapVideo(e) {
    let title = e.title || 'Unknown', artistName = cleanChannel(e.channel || e.uploader), album = null;
    if (e.track && e.artist) { title = e.track; artistName = e.artist.split(',')[0]; }
    else ({ title, artist: artistName, album } = parseVideoTitle(e.title, e.channel || e.uploader));
    return {
      id: 'yt:' + e.id, online: true, video: true,
      // A record label or curator channel isn't the artist; don't learn taste from it.
      ...(LABEL.test(artistName) ? { label: true } : {}),
      title, artist: artistName, artistId: null, albumArtist: artistName,
      album: album || 'YouTube', albumId: null, year: e.upload_date ? Number(String(e.upload_date).slice(0, 4)) : null,
      genre: null, duration: e.duration || 0, cover: ytThumb(e.id), ytId: e.id,
      channel: e.channel || e.uploader || null, views: e.view_count || null,
    };
  }

  // Search YouTube by reading its results page directly. About 1s, versus 4-5s for
  // starting yt-dlp, which matters because this runs every time a new song is played.
  // Returns entries shaped like yt-dlp's flat-playlist output; null if the page changed.
  const hms = (s) => String(s || '').split(':').reduce((a, x) => a * 60 + (Number(x) || 0), 0) || null;
  async function ytSearchPage(q) {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D&hl=en`;
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'SOCS=CAI; PREF=hl=en&gl=US' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error('YouTube search HTTP ' + res.status);
    const html = await res.text();
    const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!m) return null;
    const found = [];
    (function walk(o) {
      if (!o || typeof o !== 'object') return;
      if (o.videoRenderer) { found.push(o.videoRenderer); return; }
      for (const k in o) walk(o[k]);
    })(JSON.parse(m[1]));
    return found.filter((v) => v.videoId && v.lengthText).map((v) => ({
      id: v.videoId,
      title: (v.title?.runs || []).map((r) => r.text).join(''),
      channel: v.ownerText?.runs?.[0]?.text || null,
      duration: hms(v.lengthText.simpleText),
      view_count: Number(String(v.viewCountText?.simpleText || '').replace(/\D/g, '')) || null,
    }));
  }
  async function ytSearch(q, n) {
    try {
      const r = await ytSearchPage(q);
      if (r?.length) return r.slice(0, n);
    } catch (e) { log.warn('  YouTube page search failed, using the extractor:', e.message); }
    const j = EXTRACTOR ? await extractor('search', { q, n }) : await ytJson(['--flat-playlist', `ytsearch${n}:${q}`], 30000);
    return (j.entries || []).filter((e) => e.id);
  }

  // YouTube's "Mix" for a video: ~25 songs people play together with it. This is where
  // Vybe's sense of a song's vibe comes from. About 1 second, cached for half a day.
  const mixUrl = (id) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}&list=RD${encodeURIComponent(id)}&hl=en`;
  // Fast way: read the Mix from the watch page (~1s).
  async function mixFromPage(videoId) {
    const res = await fetch(mixUrl(videoId), {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'SOCS=CAI; PREF=hl=en&gl=US' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('YouTube mix HTTP ' + res.status);
    const m = (await res.text()).match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!m) throw new Error('YouTube mix page changed');
    const items = JSON.parse(m[1]).contents?.twoColumnWatchNextResults?.playlist?.playlist?.contents || [];
    const vids = items.map((x) => x.playlistPanelVideoRenderer).filter((v) => v?.videoId).map((v) => ({
      id: v.videoId,
      title: v.title?.simpleText || (v.title?.runs || []).map((r) => r.text).join(''),
      channel: v.longBylineText?.runs?.[0]?.text || v.shortBylineText?.runs?.[0]?.text || null,
      duration: hms(v.lengthText?.simpleText),
    }));
    if (!vids.length) throw new Error('YouTube mix page changed');
    return vids;
  }
  // Fallback when YouTube changes that page: yt-dlp reads Mixes too (slower, ~3-5s), and
  // it is updated daily for exactly these changes.
  async function mixFromYtdlp(videoId) {
    const j = EXTRACTOR ? await extractor('mix', { id: videoId }, 45000) : await ytJson(['--flat-playlist', '--playlist-end', '26', mixUrl(videoId)], 45000);
    return (j.entries || []).filter((e) => e.id).map((e) => ({ id: e.id, title: e.title, channel: e.channel || e.uploader || null, duration: e.duration || null }));
  }
  // ---- YouTube upload -> catalog song
  // Film labels (T-Series, Zee, Sony…) upload songs under their own name, so the artist
  // shows as "T-Series". Look the song up in Apple's catalog to get the singers, album and
  // artwork. Each video is looked up once and remembered (data/resolved.json); lookups are
  // limited to 15 a minute because Apple rate-limits searches.
  const RESOLVED_FILE = path.join(dataDir, 'resolved.json');
  const resolvedIds = new Map(); // ytId -> the catalog song, or '' when there's no match
  let resolvedTimer = null;
  function saveResolved() {
    clearTimeout(resolvedTimer);
    resolvedTimer = setTimeout(async () => {
      try { await fs.writeFile(RESOLVED_FILE + '.tmp', JSON.stringify(Object.fromEntries(resolvedIds))); await fs.rename(RESOLVED_FILE + '.tmp', RESOLVED_FILE); } catch {}
    }, 1000);
  }
  const lookups = [];
  const ytIdOf = (t) => t.ytId || (String(t.id).startsWith('yt:') ? t.id.slice(3) : null);
  // Already looked up? Returns the catalog song (or null) without waiting.
  function resolvedTrack(t) {
    const v = resolvedIds.get(ytIdOf(t));
    return v ? catalog.get(v.id) || v : null;
  }
  async function resolveVideo(t, country) {
    const yt = ytIdOf(t);
    if (!yt) return null;
    if (resolvedIds.has(yt)) return resolvedTrack(t);
    // Apple's catalog uses Latin titles; a Hindi-script title won't be found there.
    if (!/[a-z]/i.test(t.title) || /[ऀ-෿]/.test(t.title)) { resolvedIds.set(yt, ''); saveResolved(); return null; }
    const now = Date.now();
    while (lookups.length && now - lookups[0] > 60000) lookups.shift();
    if (lookups.length >= 15) return undefined; // over budget; try again next time
    lookups.push(now);
    const album = t.album && t.album !== 'YouTube' ? t.album : '';
    let r;
    try { r = await itunes('search', { term: `${t.title} ${album}`.trim(), entity: 'song', media: 'music', country: cc(country), limit: 8 }, 24 * 3600 * 1000); }
    catch { return undefined; }
    const want = norm(t.title);
    let best = null, bestScore = 0;
    for (const x of r.results || []) {
      if (x.kind !== 'song') continue;
      const n = norm(x.trackName);
      if (!(n === want || n.startsWith(want + ' ') || want.startsWith(n + ' '))) continue;
      if (versionOf(x.trackName) !== versionOf(t.title)) continue; // a remix or reprise isn't the song itself
      let s = 1;
      if (t.duration && x.trackTimeMillis) { const d = Math.abs(x.trackTimeMillis / 1000 - t.duration); s += d <= 15 ? 1 : d <= 45 ? 0.3 : -1; }
      if (album && norm(x.collectionName).includes(norm(album))) s += 1;
      if (s > bestScore) { bestScore = s; best = x; }
    }
    // Needs the title plus a close length or the right film/album, to avoid wrong matches.
    const song = best && bestScore >= 1.3 ? mapSong(best) : null;
    if (song) remember({ ...song, ytId: yt }); // play the same upload we already found
    resolvedIds.set(yt, song ? catalog.get(song.id) : '');
    saveResolved();
    return song ? catalog.get(song.id) : null;
  }

  let mixPageBroken = 0; // when the page failed last; skip straight to yt-dlp for a while
  async function ytMix(videoId) {
    const key = 'mix:' + videoId;
    const hit = apiCache.get(key);
    if (hit) return hit;
    let vids;
    if (Date.now() - mixPageBroken > 30 * 60 * 1000) {
      try { vids = await mixFromPage(videoId); }
      catch (e) { mixPageBroken = Date.now(); log.warn('  YouTube mix page failed, using yt-dlp:', e.message); }
    }
    vids ||= await mixFromYtdlp(videoId);
    vids = vids.filter((e) => e.id !== videoId && e.duration && e.duration >= 90 && e.duration <= 12 * 60);
    apiCache.set(key, vids.map((e) => remember(mapVideo(e))), 12 * 3600 * 1000);
    saveMixes();
    return apiCache.get(key);
  }
  // Keep Mixes on disk too, so recommendations are quick right after a restart.
  const MIXES_FILE = path.join(dataDir, 'mixes.json');
  let mixesTimer = null;
  function saveMixes() {
    clearTimeout(mixesTimer);
    mixesTimer = setTimeout(async () => {
      const now = Date.now(), out = {};
      for (const [k, e] of apiCache.m) if (/^(mix|plraw|pls):/.test(k) && e.exp > now) out[k] = e;
      try { await fs.writeFile(MIXES_FILE + '.tmp', JSON.stringify(out)); await fs.rename(MIXES_FILE + '.tmp', MIXES_FILE); } catch {}
    }, 2000);
  }

  // ---- curated playlists (for moods and genres)
  // People's playlists like "chill punjabi songs" hold dozens of artists that fit one mood,
  // which makes a far better source for a mood than searching song titles.
  const ytHeaders = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'SOCS=CAI; PREF=hl=en&gl=IN' };
  async function ytData(url) {
    const res = await fetch(url, { headers: ytHeaders, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('YouTube HTTP ' + res.status);
    const m = (await res.text()).match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!m) throw new Error('YouTube page changed');
    return JSON.parse(m[1]);
  }
  function walkData(o, fn) {
    if (!o || typeof o !== 'object') return;
    fn(o);
    for (const k in o) walkData(o[k], fn);
  }
  /** Playlists matching a search: [{ id, title }]. */
  async function ytPlaylistSearch(q) {
    const key = 'pls:' + q.toLowerCase();
    const hit = apiCache.get(key);
    if (hit) return hit;
    const d = await ytData(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAw%253D%253D&hl=en`);
    const out = [];
    walkData(d, (o) => {
      const l = o.lockupViewModel;
      if (l?.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' && l.contentId) out.push({ id: l.contentId, title: l.metadata?.lockupMetadataViewModel?.title?.content || '' });
      if (o.playlistRenderer?.playlistId) out.push({ id: o.playlistRenderer.playlistId, title: o.playlistRenderer.title?.simpleText || '' });
    });
    const lists = out.filter((p) => /^(PL|OLAK)/.test(p.id));
    apiCache.set(key, lists, 24 * 3600 * 1000);
    saveMixes();
    return lists;
  }
  /** The songs in a playlist (first page, up to ~100). */
  // Cached as YouTube gave it (raw titles), and turned into songs on each use, so better
  // title cleaning applies straight away instead of after the cache expires.
  async function ytPlaylist(id) {
    const key = 'plraw:' + id;
    const hit = apiCache.get(key);
    if (hit) return hit.map((v) => remember(mapVideo(v)));
    const d = await ytData(`https://www.youtube.com/playlist?list=${encodeURIComponent(id)}&hl=en`);
    const vids = [];
    walkData(d, (o) => {
      const l = o.lockupViewModel;
      if (l?.contentId && /^[A-Za-z0-9_-]{11}$/.test(l.contentId) && l.contentType !== 'LOCKUP_CONTENT_TYPE_PLAYLIST') {
        let duration = null;
        walkData(l.contentImage, (x) => { const t = x.thumbnailBadgeViewModel?.text; if (!duration && /^\d+:\d\d(:\d\d)?$/.test(t || '')) duration = hms(t); });
        const meta = l.metadata?.lockupMetadataViewModel;
        vids.push({ id: l.contentId, title: meta?.title?.content || '', channel: meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || null, duration });
      }
      const v = o.playlistVideoRenderer; // older page layout
      if (v?.videoId) vids.push({ id: v.videoId, title: v.title?.runs?.[0]?.text || '', channel: v.shortBylineText?.runs?.[0]?.text || null, duration: Number(v.lengthSeconds) || null });
    });
    const seen = new Set();
    const raw = vids.filter((v) => v.title && v.duration >= 90 && v.duration <= 9 * 60 && !seen.has(v.id) && seen.add(v.id));
    apiCache.set(key, raw, 24 * 3600 * 1000);
    saveMixes();
    return raw.map((v) => remember(mapVideo(v)));
  }

  async function searchYouTube(q) {
    const key = 'yts:' + q.toLowerCase();
    const hit = apiCache.get(key);
    if (hit) return hit;
    const entries = await ytSearch(q, 15);
    const vids = entries.filter((e) => e.duration && e.duration < 20 * 60).map((e) => remember(mapVideo(e)));
    return apiCache.set(key, vids);
  }

  const BAD = ['live', 'cover', 'karaoke', 'instrumental', 'remix', '8d', 'slowed', 'sped up', 'reverb', 'nightcore', 'reaction', 'tutorial', 'piano', 'guitar', 'bass boosted', 'mashup', 'lesson', 'loop', '1 hour', 'extended'];
  function scoreVideo(e, t) {
    let s = 0;
    const vt = norm(e.title), ch = norm(e.channel || e.uploader), title = norm(t.title);
    if (t.duration && e.duration) {
      const d = Math.abs(e.duration - t.duration);
      s += d <= 3 ? 45 : d <= 8 ? 30 : d <= 20 ? 8 : d <= 45 ? -15 : -45;
    }
    if (title && vt.includes(title)) s += 30; else s -= 25;
    const firstArtist = norm(String(t.artist).split(/,|&| x | and /i)[0]);
    if (firstArtist && (ch.includes(firstArtist) || vt.includes(firstArtist))) s += 20;
    // Official "Artist - Topic" uploads carry the studio audio; music videos often add intros,
    // dialogue or a lower-quality mix.
    if (/ - topic$/i.test(e.channel || e.uploader || '')) s += 28;
    if (/vevo/i.test(e.channel || '')) s += 8;
    if (/official (audio|video|music video)|audio/i.test(e.title || '')) s += 6;
    const orig = norm(`${t.title} ${t.album}`);
    for (const w of BAD) if (vt.includes(w) && !orig.includes(w)) s -= 35;
    if (e.view_count) s += Math.min(12, Math.log10(e.view_count + 1) * 1.5);
    return s;
  }

  // ---- The studio recording
  // YouTube Music's "songs" are the labels' official studio audio (the "Artist - Topic"
  // uploads): the same recording Spotify and Apple play, at the album's length. Music and
  // lyric videos often add intros, dialogue, sound effects or a film mix, and plain YouTube
  // search can't find the studio upload, so Vybe asks YouTube Music for it first.
  const YTM_SONGS = 'EgWKAQIIAWoQEAMQBBAJEAoQBRAREBAQFQ%3D%3D'; // the "Songs" filter
  const ytmVersion = () => { const d = new Date(Date.now() - 45 * 86400e3); return `1.${d.toISOString().slice(0, 10).replace(/-/g, '')}.01.00`; };
  async function ytMusicSongs(q) {
    const key = 'ytm:' + q.toLowerCase();
    const hit = apiCache.get(key);
    if (hit) return hit;
    const res = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Origin: 'https://music.youtube.com', 'Accept-Language': 'en-US,en;q=0.9' },
      body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion: ytmVersion(), hl: 'en', gl: cc(defaultCountry) } }, query: q, params: YTM_SONGS }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error('YouTube Music search HTTP ' + res.status);
    const songs = [];
    walkData(await res.json(), (o) => {
      const r = o.musicResponsiveListItemRenderer;
      if (!r) return;
      const cols = (r.flexColumns || []).map((c) => c.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []);
      const watch = r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint;
      const id = r.playlistItemData?.videoId || watch?.videoId;
      const type = watch?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
      if (!id || type !== 'MUSIC_VIDEO_TYPE_ATV') return; // studio audio only, not music videos
      const info = (cols[1] || []).map((x) => x.text).join('').split(' • ');
      const time = info.find((s) => /^\d+:\d\d(:\d\d)?$/.test(s.trim()));
      songs.push({ id, title: (cols[0] || []).map((x) => x.text).join(''), artists: info[0] || '', duration: time ? hms(time.trim()) : null });
    });
    return apiCache.set(key, songs, 7 * 24 * 3600 * 1000);
  }
  const artistsOf = (s) => String(s || '').split(/\s*(?:,|&|\bx\b|\band\b|\bfeat\.?|\bft\.?)\s*/i).map(norm).filter((a) => a.length > 1);
  // Same song and same version: "Kesariya (From "Brahmastra")" = "Kesariya", but
  // "Saiyaara Reprise - Female" is not "Saiyaara".
  const sameSong = (a, b) => norm(a) === norm(b) && versionOf(a) === versionOf(b);
  // The studio upload of a song, or null when YouTube Music has no clear match.
  // loose: for a YouTube video, whose length may include an intro.
  async function findStudio(t, { loose = false } = {}) {
    const mine = artistsOf(t.artist);
    if (!t.title || !mine.length) return null;
    const songs = await ytMusicSongs(`${mine[0]} ${t.title.replace(/\s*[([].*?[)\]]/g, '')}`);
    let best = null, bestD = Infinity;
    for (const s of songs) {
      if (!sameSong(t.title, s.title)) continue;
      const theirs = norm(s.artists);
      const artistOk = mine.some((a) => theirs.includes(a));
      const d = t.duration && s.duration ? Math.abs(s.duration - t.duration) : null;
      const ok = loose ? artistOk && d != null && d <= 30
        : (artistOk && (d == null || d <= 6)) || (d != null && d <= 2);
      if (ok && (d ?? 99) < bestD) { best = s; bestD = d ?? 99; }
    }
    return best?.id || null;
  }

  async function findVideoId(t) {
    // t.studio: whether this pick is the studio upload (undefined: chosen before Vybe looked for one)
    if (t.ytId && t.studio != null) return t.ytId;
    let id = null, looked = false;
    try { id = await findStudio(t); looked = true; } catch (e) { log.warn('  YouTube Music lookup failed:', e.message); }
    if (id) { t.ytId = id; t.studio = true; remember(t); return id; }
    if (!t.ytId) {
      const q = `${String(t.artist).split(',')[0]} - ${t.title}`;
      const entries = await ytSearch(`${q} audio`, 8);
      if (!entries.length) throw new Error('No YouTube match found');
      entries.sort((a, b) => scoreVideo(b, t) - scoreVideo(a, t));
      t.ytId = entries[0].id;
    }
    if (looked) t.studio = false;
    remember(t);
    return t.ytId;
  }

  // Which upload to play for a track id. A YouTube video plays from its song's studio
  // upload when there's a sure match (same song, same singer, length within 30s).
  async function audioId(id, t) {
    if (!id.startsWith('yt:')) return findVideoId(t);
    const vid = id.slice(3);
    const song = resolvedTrack(t);
    if (song && song.id !== t.id) return findVideoId(song).catch(() => vid);
    if (t.studio != null) return t.audioId || vid;
    // Live, cover and other versions aren't on the studio album; a label's channel isn't the singer.
    if (t.label || versionOf(t.title) || /\b(live|cover|unplugged|concert)\b/i.test(`${t.title} ${t.album}`)) return vid;
    try {
      const sid = await findStudio(t, { loose: true });
      t.studio = !!sid;
      if (sid && sid !== vid) t.audioId = sid;
      remember(t);
      return sid || vid;
    } catch { return vid; }
  }

  // Best sound first: YouTube's Opus audio (~130-160 kbps) sounds clearer than its AAC at the
  // same size. Never the low-bitrate copies (48-70 kbps) when a better one exists, and never
  // the volume-squashed "DRC" copies.
  const AUDIO_FORMAT = [
    'bestaudio[acodec=opus][abr>=96][format_id!*=drc]',
    'bestaudio[ext=m4a][abr>=96][format_id!*=drc]',
    'bestaudio[format_id!*=drc]',
    'bestaudio/best',
  ].join('/');

  // m4a: AAC instead of Opus (for downloads: every music app and Android's Music folder take it)
  async function streamInfo(ytId, { m4a = false } = {}) {
    const key = m4a ? ytId + ':m4a' : ytId;
    const hit = streamCache.get(key);
    if (hit) return hit;
    // Links from YouTube's TV client are often refused (403) when streamed, while the
    // visionOS client's links play reliably. Ask for that one first; fall back to yt-dlp's defaults.
    let info;
    if (EXTRACTOR) {
      // The extractor answers in this same shape: { url, headers, mime, size, duration }.
      const x = await extractor('stream', m4a ? { id: ytId, format: 'm4a' } : { id: ytId });
      if (!x?.url) throw new Error('No playable audio stream');
      info = { url: x.url, headers: x.headers || {}, mime: x.mime || 'audio/mp4', size: x.size || null, duration: x.duration || null };
    } else {
      const args = ['-f', m4a ? 'bestaudio[ext=m4a][format_id!*=drc]/bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/' + AUDIO_FORMAT : AUDIO_FORMAT, '--no-playlist', `https://www.youtube.com/watch?v=${ytId}`];
      let j;
      try { j = await ytJson(['--extractor-args', 'youtube:player_client=visionos', ...args]); }
      catch { j = await ytJson(args); }
      const f = j.url ? j : (j.requested_formats || [])[0];
      if (!f?.url) throw new Error('No playable audio stream');
      const ext = f.ext || j.ext;
      info = {
        url: f.url,
        headers: f.http_headers || j.http_headers || {},
        mime: ext === 'm4a' || ext === 'mp4' ? 'audio/mp4' : ext === 'webm' ? 'audio/webm' : ext === 'mp3' ? 'audio/mpeg' : 'application/octet-stream',
        size: f.filesize || f.filesize_approx || null,
        duration: j.duration || null,
      };
    }
    const f = info;
    // googlevideo URLs carry an expiry; refresh a little early
    let ttl = 5 * 3600 * 1000;
    const exp = Number(new URL(f.url).searchParams.get('expire'));
    if (exp) ttl = Math.max(60000, exp * 1000 - Date.now() - 10 * 60 * 1000);
    streamCache.set(key, info, ttl);
    saveStreams();
    return info;
  }

  // Resolve a track id to a playable stream (deduped, so prefetch + play share work).
  function resolve(id, country) {
    if (inflight.has(id)) return inflight.get(id);
    const p = (async () => {
      const t = await getTrack(id, country);
      const ytId = await audioId(id, t);
      return { track: t, ytId, stream: await streamInfo(ytId) };
    })().finally(() => inflight.delete(id));
    inflight.set(id, p);
    return p;
  }

  // ---------------------------------------------------------------- streaming proxy
  const CHUNK = Number(process.env.STREAM_CHUNK) || 8 * 1024 * 1024; // YouTube throttles huge single range requests; fetch in chunks.

  async function pipeStream(req, res, s) {
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    const start = m && m[1] ? Number(m[1]) : 0;
    const wantEnd = m && m[2] ? Number(m[2]) : null;
    const ac = new AbortController();
    res.on('close', () => ac.abort());

    const get = (a, b) => fetch(s.url, { headers: { ...s.headers, 'User-Agent': s.headers['User-Agent'] || UA, Range: `bytes=${a}-${b}` }, signal: ac.signal });
    let firstEnd = start + CHUNK - 1;
    if (wantEnd != null) firstEnd = Math.min(firstEnd, wantEnd);
    const up = await get(start, firstEnd);
    if (up.status === 403 || up.status === 410 || up.status === 404) { up.body?.cancel(); const e = new Error('stream expired'); e.expired = true; throw e; }
    if (up.status !== 206 && up.status !== 200) { up.body?.cancel(); throw new Error('Upstream HTTP ' + up.status); }

    if (up.status === 200) { // server ignored range — just pass it through
      res.status(200).set({ 'Content-Type': s.mime, 'Accept-Ranges': 'none', 'Cache-Control': 'no-store' });
      if (up.headers.get('content-length')) res.set('Content-Length', up.headers.get('content-length'));
      return pipeline(Readable.fromWeb(up.body), res).catch(() => {});
    }
    const total = Number((up.headers.get('content-range') || '').split('/')[1]) || s.size;
    const end = wantEnd != null ? Math.min(wantEnd, total - 1) : total - 1;
    res.status(m ? 206 : 200).set({
      'Content-Type': s.mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Length': String(end - start + 1),
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}),
    });
    try {
      for await (const c of Readable.fromWeb(up.body)) if (!res.write(c)) await new Promise((r) => res.once('drain', r));
      let pos = firstEnd + 1;
      while (pos <= end && !res.destroyed) {
        const b = Math.min(end, pos + CHUNK - 1);
        const r = await get(pos, b);
        if (!r.ok) throw new Error('Upstream HTTP ' + r.status);
        for await (const c of Readable.fromWeb(r.body)) if (!res.write(c)) await new Promise((r2) => res.once('drain', r2));
        pos = b + 1;
      }
      res.end();
    } catch { res.destroy(); }
  }

  // ---------------------------------------------------------------- whole-song downloads
  // A song is only ~4 MB and YouTube sends it in about a second, so instead of streaming it
  // from YouTube while it plays (where every hiccup in the connection stalls the music), Vybe
  // downloads the whole song into memory as soon as it starts and plays it from there. The
  // next song in the queue is downloaded ahead of time, so it starts instantly too.
  const MAX_SONG_BYTES = 40 * 1024 * 1024; // longer things (hour-long mixes) are streamed as before
  const KEEP_SONGS = Number(process.env.VYBE_AUDIO_CACHE) || 6; // songs kept in memory
  const downloads = new Map(); // ytId -> Download, oldest first
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  class Download {
    // refresh: how to get a fresh link when this one expires
    constructor(ytId, s, refresh = () => streamInfo(ytId)) {
      this.ytId = ytId; this.s = s; this.refresh = refresh;
      this.buf = null; this.have = 0; this.total = 0;
      this.done = false; this.error = null; this.waiters = [];
      this.ac = new AbortController();
      this.started = this.run();
    }
    wake() { const w = this.waiters; this.waiters = []; for (const f of w) f(); }
    more() { return new Promise((r) => this.waiters.push(r)); }
    get(a, b) {
      return fetch(this.s.url, { headers: { ...this.s.headers, 'User-Agent': this.s.headers['User-Agent'] || UA, Range: `bytes=${a}-${b}` }, signal: this.ac.signal });
    }
    async run() {
      let fails = 0;
      while (!this.done) {
        try {
          const end = this.total ? Math.min(this.total - 1, this.have + CHUNK - 1) : this.have + CHUNK - 1;
          const r = await this.get(this.have, end);
          if (r.status === 403 || r.status === 410) {
            // the link expired: get a fresh one; it must be the same file to carry on
            r.body?.cancel();
            streamCache.m.delete(this.ytId);
            const fresh = await this.refresh();
            if (this.total && fresh.size && fresh.size !== this.total) throw Object.assign(new Error('the audio changed'), { fatal: true });
            this.s = fresh;
            if (++fails > 3) throw new Error('stream expired');
            continue;
          }
          if (r.status !== 206) { r.body?.cancel(); throw new Error('Upstream HTTP ' + r.status); }
          if (!this.buf) {
            this.total = Number((r.headers.get('content-range') || '').split('/')[1]) || this.s.size || 0;
            if (!this.total || this.total > MAX_SONG_BYTES) { r.body?.cancel(); throw Object.assign(new Error('too big to keep'), { fatal: true, tooBig: true }); }
            this.buf = Buffer.allocUnsafe(this.total);
          }
          for await (const c of Readable.fromWeb(r.body)) {
            const n = Math.min(c.length, this.total - this.have);
            c.copy(this.buf, this.have, 0, n);
            this.have += n;
            this.wake();
          }
          if (this.have >= this.total) this.done = true;
          fails = 0;
        } catch (e) {
          if (this.ac.signal.aborted) return;
          if (e.fatal || ++fails > 4) { this.error = e; this.wake(); startPending(); return; }
          await sleep(400 * fails); // a blip in the connection: try again from where we got to
        }
      }
      this.wake();
      startPending();
    }
    stop() { this.ac.abort(); this.wake(); }
  }

  // Keep the most recent songs; forget the oldest.
  function track(dl) {
    downloads.delete(dl.ytId);
    downloads.set(dl.ytId, dl);
    while (downloads.size > KEEP_SONGS) {
      const [oldest] = downloads.keys();
      downloads.get(oldest).stop();
      downloads.delete(oldest);
    }
  }
  function download(ytId, s, refresh) {
    let dl = downloads.get(ytId);
    if (!dl || (dl.error && !dl.error.tooBig)) dl = new Download(ytId, s, refresh); // a too-long one stays streamed
    track(dl);
    return dl;
  }

  // Getting the next song ready waits for the current one to finish downloading, so they
  // don't fight over the connection.
  let pending = null;
  function startPending() {
    if (!pending || [...downloads.values()].some((d) => !d.done && !d.error)) return;
    const { ytId, s } = pending;
    pending = null;
    download(ytId, s);
  }
  function warm(ytId, s) {
    if (downloads.get(ytId) && !downloads.get(ytId).error) return;
    pending = { ytId, s };
    startPending();
  }

  // Wait until the player has taken what we sent (or has gone away).
  const drained = (res) => new Promise((r) => {
    const done = () => { res.off('drain', done); res.off('close', done); r(); };
    res.on('drain', done); res.on('close', done);
  });

  // Answer the player's (range) request from the download, waiting for bytes as they arrive.
  async function serveDownload(req, res, dl) {
    while (!dl.buf && !dl.error) await dl.more();
    if (dl.error) throw dl.error;
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    const start = m && m[1] ? Number(m[1]) : 0;
    const end = Math.min(dl.total - 1, m && m[2] ? Number(m[2]) : dl.total - 1);
    if (start >= dl.total) { res.status(416).set('Content-Range', `bytes */${dl.total}`).end(); return; }
    res.status(m ? 206 : 200).set({
      'Content-Type': dl.s.mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Length': String(end - start + 1),
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${dl.total}` } : {}),
    });
    let pos = start;
    while (pos <= end && !res.destroyed) {
      if (pos < dl.have) {
        const upto = Math.min(dl.have, end + 1);
        if (!res.write(dl.buf.subarray(pos, upto))) await drained(res);
        pos = upto;
      } else if (dl.error) { res.destroy(); return; }
      else await dl.more();
    }
    res.end();
  }

  // A whole song's audio, for saving it to play offline: { buf, mime, ext, track }.
  async function fetchSong(id, country) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const track = await getTrack(id, country);
      const ytId = await audioId(id, track);
      const key = ytId + ':m4a';
      const s = await streamInfo(ytId, { m4a: true });
      const dl = download(key, s, () => streamInfo(ytId, { m4a: true }));
      while (!dl.done && !dl.error) await dl.more();
      if (dl.error?.tooBig) throw Object.assign(new Error('This one is too long to download (over 40 MB)'), { status: 413 });
      if (dl.error) {
        if (attempt === 0) { streamCache.m.delete(key); downloads.delete(key); continue; }
        throw dl.error;
      }
      const mime = dl.s.mime || 'audio/mp4';
      return { buf: dl.buf, mime, ext: mime === 'audio/webm' ? 'webm' : mime === 'audio/mpeg' ? 'mp3' : 'm4a', track };
    }
  }

  async function stream(req, res, id, country) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { ytId, stream: s } = await resolve(id, country);
      try {
        const dl = download(ytId, s);
        const m = /bytes=(\d*)-/.exec(req.headers.range || '');
        const start = m && m[1] ? Number(m[1]) : 0;
        // A jump far past what's downloaded yet (a seek in the first second): fetch that part directly.
        const farAhead = dl.buf && !dl.done && start > dl.have + 2 * 1024 * 1024;
        if (!farAhead) {
          try { return await serveDownload(req, res, dl); }
          catch (e) { if (!e.tooBig || res.headersSent) throw e; } // too long to keep: stream it instead
        }
        return await pipeStream(req, res, s);
      } catch (e) {
        if (res.headersSent) return;
        if ((e.expired || /expired/.test(e.message)) && attempt === 0) { streamCache.m.delete(ytId); downloads.delete(ytId); continue; }
        throw e;
      }
    }
  }

  return {
    loadCatalog, saveCatalog, remember, isOnlineId, catalog,
    search, searchYouTube, album, artist, artistImage, charts, getTrack, lookupTracks,
    resolve, stream, warm, fetchSong, spotifyPlaylist, ensureYtdlp, ytMix, ytPlaylistSearch, ytPlaylist, findVideoId, BAD, resolveVideo, resolvedTrack, isArtist,
  };
}
