// Time-synced lyrics from LRCLIB (https://lrclib.net): a free, open lyrics database with
// no API key. Lyrics are fetched when you open them for a song, cached in data/lyrics.json,
// and only shown in your own player.

import fs from 'node:fs/promises';
import path from 'node:path';
import { SEPARATORS } from './recommend.js';

const LRCLIB = process.env.LRCLIB_BASE || 'https://lrclib.net';
const UA = 'Vybe (personal music player)';

// "Kesariya (From \"Brahmastra\")" -> "Kesariya"; drops "[Remastered]", "- From ...", "feat. ..."
const cleanTitle = (s) => String(s || '').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+(from|remaster|live).*$/i, '').replace(/\s+(feat|ft)\.?\s.*$/i, '').trim();
const artistsOf = (s) => String(s || '').split(/,|&| x | and | feat\.? /i).map((a) => a.trim()).filter(Boolean);
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(SEPARATORS, ' ').trim();

// "[01:23.45] line" -> [[83450, "line"], ...]; a line can carry several time tags.
export function parseLrc(lrc) {
  const out = [];
  for (const raw of String(lrc || '').split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    if (!tags.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const m of tags) {
      const frac = m[3] ? Number(m[3].padEnd(3, '0')) : 0;
      out.push([(Number(m[1]) * 60 + Number(m[2])) * 1000 + frac, text]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

export function createLyrics({ dataDir, log = console }) {
  const FILE = path.join(dataDir, 'lyrics.json');
  const cache = new Map(); // track id -> { at, v }
  const MAX = 400;
  const VER = 3; // bump when the cached shape or matching rules change
  let saveTimer = null;

  async function load() {
    try { for (const [k, e] of Object.entries(JSON.parse(await fs.readFile(FILE, 'utf8')))) cache.set(k, e); } catch {}
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      while (cache.size > MAX) cache.delete(cache.keys().next().value);
      try { await fs.writeFile(FILE + '.tmp', JSON.stringify(Object.fromEntries(cache))); await fs.rename(FILE + '.tmp', FILE); } catch {}
    }, 1500);
  }

  async function call(endpoint, params) {
    const res = await fetch(`${LRCLIB}/api/${endpoint}?${new URLSearchParams(params)}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('LRCLIB HTTP ' + res.status);
    return res.json();
  }

  // Hindi, Punjabi, Tamil… songs often exist in LRCLIB twice: in their own script and in
  // English letters. Find the other one, so the player can switch between them.
  const isLatin = (text) => {
    const letters = [...String(text || '').replace(SEPARATORS, '').replace(/[0-9]/g, '')];
    return letters.length > 0 && letters.filter((c) => /[a-zÀ-ɏ]/i.test(c)).length / letters.length > 0.8;
  };
  async function otherScript(t, main) {
    const mainLatin = isLatin(main.syncedLyrics || main.plainLyrics);
    const title = cleanTitle(t.title), artists = artistsOf(t.artist);
    const dur = Math.round(main.duration || t.duration || 0);
    const results = (await call('search', { track_name: title, artist_name: artists[0] || '' }).catch(() => null)) || [];
    return results.find((x) => x.id !== main.id && x.syncedLyrics && isLatin(x.syncedLyrics) !== mainLatin
      && norm(x.trackName).startsWith(norm(title)) && (!dur || !x.duration || Math.abs(x.duration - dur) <= 4)) || null;
  }

  // Try an exact match (title + artist + album + length), then each credited artist, then a search.
  async function find(t) {
    const title = cleanTitle(t.title);
    const dur = Math.round(t.duration || 0);
    const artists = artistsOf(t.artist);
    const album = t.album && t.album !== 'YouTube' ? cleanTitle(t.album) : '';
    const tries = [t.artist, ...artists].filter((a, i, all) => a && all.indexOf(a) === i).slice(0, 3);
    // An entry marked "instrumental" is only believable if the song says so; LRCLIB has
    // some wrongly-marked duplicates of songs with words.
    const reallyInstrumental = /instrumental|karaoke/i.test(`${t.title} ${t.album || ''}`);
    let untimed = null, instrumental = null;
    for (const a of tries) {
      const p = { track_name: title, artist_name: a };
      if (album) p.album_name = album;
      if (dur) p.duration = dur;
      const hit = await call('get', p).catch(() => null);
      if (!hit) continue;
      if (hit.syncedLyrics) return hit; // timed lyrics: the best result
      if (hit.plainLyrics) untimed ||= hit;
      else if (hit.instrumental) instrumental ||= hit;
    }
    // Search: same title, an artist in common, length within a few seconds; timed lyrics first.
    const results = (await call('search', { track_name: title, artist_name: artists[0] || '' }).catch(() => null)) || (await call('search', { q: `${title} ${artists[0] || ''}`.trim() }).catch(() => null)) || [];
    const wantTitle = norm(title), wantArtists = artists.map(norm);
    const score = (x) => {
      if (norm(x.trackName) !== wantTitle && !norm(x.trackName).startsWith(wantTitle + ' ')) return -1;
      let s = 0;
      if (wantArtists.some((a) => norm(x.artistName).includes(a))) s += 2;
      if (dur && x.duration) { const d = Math.abs(x.duration - dur); s += d <= 3 ? 2 : d <= 10 ? 1 : d <= 30 ? 0 : -2; }
      if (x.syncedLyrics) s += 2;
      else if (x.plainLyrics) s += 0.5;
      if (x.instrumental && !reallyInstrumental) s -= 5;
      return s;
    };
    const best = results.map((x) => [score(x), x]).filter(([s]) => s >= 2).sort((a, b) => b[0] - a[0])[0]?.[1];
    if (best?.syncedLyrics) return best;
    return untimed || best || (reallyInstrumental ? instrumental : null);
  }

  async function get(id, t) {
    const hit = cache.get(id);
    // Found lyrics stay cached; "not found" is re-checked after a day (LRCLIB grows).
    if (hit && hit.ver === VER && (hit.v.found || Date.now() - hit.at < 864e5)) return hit.v;
    let v;
    try {
      const x = await find(t);
      const alt = x && !x.instrumental && (x.syncedLyrics || x.plainLyrics) ? await otherScript(t, x).catch(() => null) : null;
      // "latin" = written in English letters; "native" = the song's own script (Devanagari, Gurmukhi…)
      const pack = (y) => ({ script: isLatin(y.syncedLyrics || y.plainLyrics) ? 'latin' : 'native', synced: y.syncedLyrics ? parseLrc(y.syncedLyrics) : [], plain: y.plainLyrics || null, duration: y.duration || null });
      v = x ? {
        found: true,
        instrumental: !!x.instrumental,
        ...pack(x),
        alt: alt ? pack(alt) : null,
        source: 'LRCLIB',
      } : { found: false };
    } catch (e) {
      log.warn('  Lyrics lookup failed:', e.message);
      return { found: false, error: 'Lyrics are unavailable right now' }; // don't cache network trouble
    }
    cache.delete(id); cache.set(id, { at: Date.now(), ver: VER, v });
    save();
    return v;
  }

  return { load, get };
}
