// Search that forgives spelling mistakes and finds the real song.
//
// Apple's catalog only matches the words you type, so "arjit singh kesriya" or "alfaz" go
// wrong. Google's YouTube suggestions are very good at fixing those ("arijit singh
// kesariya"), so when the suggestion is a close spelling of what you typed, Vybe searches
// for that too and says "Showing results for …".
//
// Apple sometimes has only other versions of a hit (e.g. "Alfaaz - Vocals" and "Alfaaz -
// Acoustic", but not "Alfaaz" itself). Versions (vocals, acoustic, remix, lofi, sped up…)
// are moved below the original, and when a song only has versions on Apple, the original
// is taken from YouTube and put first.
import { normKey, firstArtist } from './recommend.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// ---------------------------------------------------------------- spelling
export function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// Is `fix` a corrected spelling of `q` (not a longer, different search)? Spaces don't count:
// "sidhu mosewala" -> "sidhu moose wala" is a fix, "tum" -> "tum hi ho" is not.
export function isSpellingFix(q, fix) {
  const a = normKey(q).replace(/ /g, ''), b = normKey(fix).replace(/ /g, '');
  if (!a || !b || a === b) return false;
  if (b.length > a.length * 1.6 + 2) return false;
  return editDistance(a, b) <= Math.max(1, Math.round(a.length * 0.3));
}

const suggestCache = new Map();
export async function suggest(q) {
  const key = normKey(q);
  if (suggestCache.has(key)) return suggestCache.get(key);
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=en&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(2000) });
  if (!res.ok) throw new Error('suggest HTTP ' + res.status);
  const j = JSON.parse(await res.text());
  const list = Array.isArray(j?.[1]) ? j[1].filter((s) => typeof s === 'string') : [];
  if (suggestCache.size > 500) suggestCache.clear();
  suggestCache.set(key, list);
  return list;
}

// ---------------------------------------------------------------- versions
// Words that mark another version of a song, when they're in brackets or after " - ".
const VERSION = /\b(vocals?( only)?|acapella|a cappella|acoustic|unplugged|remix(ed)?|lo ?fi|flip|sped up|speed up|slowed|reverb|instrumental|karaoke|dance mix|club mix|mix|synthwave|cover|live|reprise|reprised|8d|mashup|relight|edit|version|female|male|jhankar|dj|extended|piano|guitar|bass boosted|nightcore|tribute)\b/;
export function versionOf(title) {
  const t = String(title || '');
  const bits = [...t.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1]);
  const dash = t.match(/\s[-–]\s(.+)$/);
  if (dash) bits.push(dash[1]);
  for (const b of bits) {
    const k = normKey(b.replace(/[()[\]]/g, ' '));
    // "From "Brahmastra"" and "feat. X" are the original, not a version.
    if (/^(from|feat|ft|featuring|with|original motion picture|ost)\b/.test(k)) continue;
    const m = k.match(VERSION);
    if (m) return m[1];
  }
  // A few words mean "not the original" wherever they are in the title.
  const anywhere = normKey(t).match(/\b(mashup|remix|lo ?fi|slowed|sped up|reverb|karaoke|instrumental|8d audio|nightcore)\b/);
  return anywhere ? anywhere[1] : null;
}
// The song's name without the version or soundtrack bits: "Alfaaz - Vocals" -> "alfaaz".
export const baseTitle = (title) => normKey(String(title || '').replace(/\s[-–]\s.*$/, ''));

// ---------------------------------------------------------------- relevance
const words = (s) => normKey(s).split(' ').filter(Boolean);
// How well a song matches what was searched (0..1), allowing a letter or two off per word.
export function relevance(t, q) {
  const qs = words(q);
  if (!qs.length) return 0;
  const have = words(`${t.title} ${t.artist}`);
  let hit = 0;
  for (const w of qs) {
    if (have.includes(w)) { hit += 1; continue; }
    const tol = w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0;
    if (tol && have.some((h) => Math.abs(h.length - w.length) <= tol && editDistance(h, w) <= tol)) hit += 0.8;
    else if (w.length >= 3 && have.some((h) => h.startsWith(w))) hit += 0.6;
  }
  return hit / qs.length;
}

// Originals before versions (unless you asked for a version), then Apple's own order.
export function rankSongs(songs, q) {
  const wanted = new Set(words(q));
  return songs.map((t, i) => {
    const v = versionOf(t.title);
    const askedFor = v && words(v).every((w) => wanted.has(w));
    const r = relevance(t, q);
    return { t, s: i - 12 * r + (v && !askedFor ? 9 : 0) };
  }).sort((a, b) => a.s - b.s).map((x) => x.t);
}

// ---------------------------------------------------------------- the missing original
// Songs whose results on Apple are all versions, among the best matches: [{title, artist, duration}].
export function missingOriginals(songs, q) {
  const groups = new Map();
  const clean = songs.filter((t) => !versionOf(t.title));
  for (const t of songs.slice(0, 8)) {
    if (!versionOf(t.title)) continue;
    const base = baseTitle(t.title).replace(/ (from|feat|ft) .*$/, '');
    const artist = normKey(firstArtist(t.artist));
    // The original is there if any plain version of this title credits this artist anywhere
    // ("Kesariya" by "Pritam, Arijit Singh & …" is the original of Arijit's remixes).
    if (clean.some((c) => baseTitle(c.title).startsWith(base) && normKey(c.artist).includes(artist))) continue;
    const key = base + '|' + artist;
    if (!groups.has(key)) {
      groups.set(key, {
        title: String(t.title).replace(/\s[-–]\s.*$/, '').replace(/\s*[([].*$/, '').trim(),
        artist: firstArtist(t.artist).trim(),
        duration: t.duration,
      });
    }
  }
  return [...groups.values()].filter((g) => relevance({ title: g.title, artist: g.artist }, q) >= 0.5).slice(0, 2);
}

// The original on YouTube: the right name and artist, no "cover/remix/live…", a normal song
// length, the most-watched first.
export function pickOriginal(videos, want, bad) {
  const title = normKey(want.title), artist = normKey(want.artist);
  const ok = videos.filter((v) => {
    const vt = normKey(`${v.title} ${v.artist} ${v.channel || ''}`);
    if (!normKey(v.title).includes(title) && !vt.includes(title)) return false;
    if (artist && !vt.includes(artist.split(' ')[0])) return false;
    if (versionOf(v.title)) return false;
    const vtitle = ` ${normKey(v.title)} `;
    if (bad.some((w) => vtitle.includes(` ${w} `))) return false;
    return v.duration >= 90 && v.duration <= 8 * 60;
  });
  const score = (v) => Math.log10((v.views || 0) + 1) + (/ - topic$|official/i.test(v.channel || '') ? 1 : 0);
  ok.sort((a, b) => score(b) - score(a));
  return ok[0] || null;
}

// ---------------------------------------------------------------- all together
export function createSearch({ online, log = console }) {
  // When Apple's catalog won't answer (it limits how often you can ask), YouTube's songs.
  async function youtubeOnly(q, err) {
    const vids = await online.searchYouTube(q).catch(() => { throw err; });
    const vt = (v) => ` ${normKey(v.title)} `;
    const songs = vids.filter((v) => !versionOf(v.title) && !online.BAD.some((w) => vt(v).includes(` ${w} `)) && v.duration >= 90 && v.duration <= 9 * 60);
    return { songs: songs.length ? songs : vids, albums: [], artists: [] };
  }

  // q in "quotes" searches exactly what you typed, without fixing the spelling.
  async function smartSearch(q, country) {
    const exact = /^".+"$/.test(q.trim());
    if (exact) q = q.trim().slice(1, -1).trim();
    // Waits at most 1.2s for a spelling fix, so a slow answer never holds up search.
    const fix = exact ? null : await Promise.race([
      suggest(q).then((list) => list.find((s) => isSpellingFix(q, s)) || null).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 1200)),
    ]);
    const asked = fix || q;
    let res;
    try { res = await online.search(asked, country); }
    catch (e) { log.warn?.('  Catalog search failed, using YouTube:', e.message); res = await youtubeOnly(asked, e); }

    let songs = rankSongs(res.songs, asked);
    // Apple has only versions of a song: get the original from YouTube (waits at most ~4s).
    const missing = missingOriginals(songs, asked);
    if (missing.length) {
      try {
        const vids = await Promise.race([online.searchYouTube(asked), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))]);
        // Named the way Apple names the song (YouTube titles are often "Artist | Song").
        const add = missing.map((m) => { const v = pickOriginal(vids, m, online.BAD); return v && online.remember({ ...v, title: m.title, artist: m.artist, albumArtist: m.artist, label: undefined }); }).filter(Boolean);
        if (add.length) {
          const seen = new Set(add.map((v) => v.id));
          songs = [...add.map((v) => ({ ...v, original: true })), ...songs.filter((t) => !seen.has(t.id))];
        }
      } catch (e) { log.warn?.('  Original from YouTube:', e.message); }
    }
    return { ...res, songs, corrected: fix, query: q };
  }
  return { smartSearch };
}
