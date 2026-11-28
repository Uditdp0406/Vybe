// Time-synced lyrics from LRCLIB (https://lrclib.net): a free, open lyrics database with
// no API key. Lyrics are fetched when you open them for a song, cached in data/lyrics.json,
// and only shown in your own player.

import fs from 'node:fs/promises';
import path from 'node:path';
import { SEPARATORS } from './recommend.js';
import { mainScript, canRomanize, romanizeLine, romanizeText, scriptShare, gurmukhiToDevanagari } from './romanize.js';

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

// A character that stands for each script on the switch button ("अ → Aa").
const MARKS = { latin: 'Aa', devanagari: 'अ', gurmukhi: 'ਅ', bengali: 'অ', gujarati: 'અ', oriya: 'ଅ', tamil: 'அ', telugu: 'అ', kannada: 'ಅ', malayalam: 'അ', hangul: '가', japanese: 'あ', han: '字', arabic: 'ع', cyrillic: 'Я', greek: 'Ω', thai: 'ก' };

// One version of a song's lyrics as the player wants it.
function version(y, { romanize = false, devanagari = false } = {}) {
  const script = romanize ? 'latin' : devanagari ? 'devanagari' : mainScript(y.syncedLyrics || y.plainLyrics);
  let synced = y.syncedLyrics ? parseLrc(y.syncedLyrics) : [];
  if (devanagari) { synced = synced.map(([ms, text]) => [ms, gurmukhiToDevanagari(text)]); y = { ...y, plainLyrics: y.plainLyrics && gurmukhiToDevanagari(y.plainLyrics) }; }
  return {
    script: script === 'latin' ? 'latin' : 'native',
    mark: MARKS[script] || 'Aa',
    romanized: romanize || undefined, // spelled out by Vybe, not by a person
    synced: romanize ? synced.map(([ms, text]) => [ms, romanizeLine(text)]) : synced,
    plain: y.plainLyrics ? (romanize ? romanizeText(y.plainLyrics) : y.plainLyrics) : null,
    duration: y.duration || null,
  };
}

// Which lyrics to show first, and which to offer on the switch button:
// - Hindi songs: in Hindi (Devanagari) if we have it, else in English letters.
// - English songs: in English.
// - Every other language: in English letters: a version someone wrote if LRCLIB has one,
//   otherwise spelled out by Vybe. The song's own script stays one tap away.
// Lyrics that follow the music beat lyrics that don't, whatever the script.
export function chooseVersions(found) {
  const withScript = found.map((y) => ({ y, script: mainScript(y.syncedLyrics || y.plainLyrics) }));
  const timed = (c) => !!c?.y.syncedLyrics;
  // Hindi: mostly Devanagari, or a film song mixing Hindi lines with Punjabi (Gurmukhi) ones
  const hindi = withScript.find((c) => c.script === 'devanagari' || scriptShare(c.y.syncedLyrics || c.y.plainLyrics, 'devanagari') >= 0.1);
  const inHindi = (c) => version(c.y, { devanagari: true });
  const latin = withScript.find((c) => c.script === 'latin');
  const other = withScript.find((c) => c.script !== 'latin' && c !== hindi);
  const spelled = (c) => (canRomanize(c.y.syncedLyrics || c.y.plainLyrics) ? version(c.y, { romanize: true }) : null);

  if (hindi) {
    if (latin && timed(latin) && !timed(hindi)) return { main: version(latin.y), alt: inHindi(hindi) };
    return { main: inHindi(hindi), alt: latin ? version(latin.y) : spelled(hindi) };
  }
  if (latin) {
    if (other && timed(other) && !timed(latin)) return { main: spelled(other) || version(latin.y), alt: version(other.y) };
    // English-letters lyrics sometimes carry a few words in their own script; spell those out too
    const main = /[^\u0000-ɏḀ-ỿ -⁯\s]/.test(latin.y.syncedLyrics || latin.y.plainLyrics || '') && canRomanize(latin.y.syncedLyrics || latin.y.plainLyrics)
      ? version(latin.y, { romanize: true }) : version(latin.y);
    return { main, alt: other ? version(other.y) : null };
  }
  const only = other || withScript[0];
  const roman = spelled(only);
  return roman ? { main: roman, alt: version(only.y) } : { main: version(only.y), alt: null };
}

export function createLyrics({ dataDir, log = console }) {
  const FILE = path.join(dataDir, 'lyrics.json');
  const cache = new Map(); // track id -> { at, v }
  const MAX = 400;
  const VER = 4; // bump when the cached shape or matching rules change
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
  // English letters. Find the other one, so the player can offer both.
  const textOf = (y) => y.syncedLyrics || y.plainLyrics || '';
  async function otherScript(t, main) {
    const have = mainScript(textOf(main));
    const title = cleanTitle(t.title), artists = artistsOf(t.artist);
    const dur = Math.round(main.duration || t.duration || 0);
    const results = (await call('search', { track_name: title, artist_name: artists[0] || '' }).catch(() => null)) || [];
    const fits = (x) => x.id !== main.id && textOf(x) && !x.instrumental && norm(x.trackName).startsWith(norm(title)) && (!dur || !x.duration || Math.abs(x.duration - dur) <= 4);
    // Timed lyrics first, and for songs not in English letters, the English-letters version.
    const other = results.filter((x) => fits(x) && mainScript(textOf(x)) !== have);
    return other.sort((p, q) => (q.syncedLyrics ? 2 : 0) + (mainScript(textOf(q)) === 'latin') - ((p.syncedLyrics ? 2 : 0) + (mainScript(textOf(p)) === 'latin')))[0] || null;
  }

  // Try an exact match (title + artist + album + length), then each credited artist, then a search.
  async function find(t) {
    // YouTube uploads are often titled "Artist - Song" and credited to a label ("Sony Music India")
    let rawTitle = t.title, artistLine = t.artist;
    const fromYouTube = t.album === 'YouTube';
    const parts = String(t.title || '').split(/\s+[-–—|]\s+/);
    if (fromYouTube && parts.length === 2) { artistLine = `${parts[0]}, ${t.artist}`; rawTitle = parts[1]; }
    const title = cleanTitle(rawTitle);
    const dur = Math.round(t.duration || 0);
    const artists = artistsOf(artistLine);
    const album = t.album && t.album !== 'YouTube' ? cleanTitle(t.album) : '';
    const tries = [artistLine, ...artists].filter((a, i, all) => a && all.indexOf(a) === i).slice(0, 3);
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
    let results = (await call('search', { track_name: title, artist_name: artists[0] || '' }).catch(() => null)) || [];
    // Nothing under that artist (a label's upload, a different spelling): look by title alone.
    if (!results.some((x) => x.syncedLyrics)) results = results.concat((await call('search', { track_name: title }).catch(() => null)) || []);
    const wantTitle = norm(title), wantArtists = artists.map(norm);
    const score = (x) => {
      if (norm(x.trackName) !== wantTitle && !norm(x.trackName).startsWith(wantTitle + ' ')) return -1;
      const artistMatch = wantArtists.some((a) => norm(x.artistName).includes(a) || norm(a).includes(norm(x.artistName)));
      // A stranger's song with the same name only counts if it's the same length, to the second or so.
      if (!artistMatch && (!dur || !x.duration || Math.abs(x.duration - dur) > 3)) return -1;
      let s = 0;
      if (artistMatch) s += 2;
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
      if (!x) v = { found: false };
      else if (x.instrumental || !textOf(x)) v = { found: true, instrumental: true, script: 'latin', mark: 'Aa', synced: [], plain: null, alt: null, source: 'LRCLIB' };
      else {
        const other = await otherScript(t, x).catch(() => null);
        const { main, alt } = chooseVersions([x, other].filter(Boolean));
        v = { found: true, instrumental: false, ...main, alt, source: 'LRCLIB' };
      }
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
