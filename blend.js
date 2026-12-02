// Blend: how alike two people's tastes are, and one playlist for both of them.
//
// A taste is { songs: [{...track, w}], artists: [[key, name, w]], genres: [[genre, w]] }:
// the same learned weights recommendations use (full listens, likes, skips, recency).
//
// The match score looks at four things, like the big streaming apps do:
//   • artists you both play (counts most)    • songs you both love
//   • the kinds of music (genres)            • the languages you listen in
// Each is a cosine similarity (0 = nothing in common, 1 = the same), and the score is a
// weighted mix of them. Things neither code can tell (e.g. genres for YouTube-only
// listeners) are left out instead of counting as "nothing in common".
//
// The playlist: songs you both love, then fair turns between each person's favourites
// (picking the ones the other person is most likely to enjoy too), and every few songs a
// new one for both of you: songs that go with what you both like that neither has played.
import { normKey, songKey, artistKeys } from './recommend.js';
import { scriptCounts } from './romanize.js';

// ---------------------------------------------------------------- languages
const HINDI_WORDS = new Set(('dil tera tere teri mera mere meri tujhe mujhe tum tumhe hum humko main mein hai hain hoon ho '
  + 'pyaar pyar ishq mohabbat sanam jaana jaan yaara yaaran yaadein yaad zindagi duniya raat din saath sang bina aankhein '
  + 'kya kyun kaise kahin nahi nahin naina tujh kabhi phir ek baar sajna sajni mahiya mahi chal chalo aaja aaj kal kuch '
  + 'tanha dard judaai bewafa khuda rabba rab ve soniye sohneya dilbar jaanam hawa baarish chand sitare saiyaan piya tu').split(' '));
const PUNJABI_WORDS = new Set(('jatt jatti kudi munda mundeya yaar yaaran naal tenu menu sanu vich gallan gal pind ghar '
  + 'sohni sohniye nachna nach bhangra gabru chann ve soneya jind dil di da de te ni lagdi lagda pagg munde mutiyar jattan putt sardar').split(' '));
// Genres that really are Western. Plain "Pop", "Dance", "Hip-Hop" and "Worldwide" are not on
// this list: Apple files lots of Hindi and Punjabi music under them.
const WESTERN = /^(rock|alternative|r b|soul|electronic|edm|house|country|indie rock|metal|jazz|blues|singer songwriter|folk|reggae|punk|funk|christian)/;
const ENGLISH_WORDS = new Set(('the you me my your i im a an of to in on it is are be all we us our love baby heart night '
  + 'girl boy feel like know want need never ever always time life world way go got get let make take one more do dont '
  + 'cant wont what when where who why how this that with for from up down out back over down tonight stay home again').split(' '));

// The language a song is most likely in: from its genre, the script of its title, or
// common Hindi/Punjabi words in a title typed in English letters. '' when it can't tell.
export function langOf(t) {
  const g = normKey(t.genre || '');
  if (/punjabi/.test(g)) return 'punjabi';
  if (/tamil|telugu|malayalam|kannada/.test(g)) return 'south indian';
  if (/k pop|korean/.test(g)) return 'korean';
  if (/j pop|japan|anime/.test(g)) return 'japanese';
  if (/latin|reggaeton|latino|sertanejo|brazil|mpb/.test(g)) return 'spanish';
  if (/arab|khaleeji/.test(g)) return 'arabic';
  const text = `${t.title || ''} ${t.artist || ''}`;
  const n = scriptCounts(text);
  const top = Object.entries(n).filter(([s]) => s !== 'latin').sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 2) {
    const s = top[0];
    if (s === 'devanagari') return 'hindi';
    if (s === 'gurmukhi') return 'punjabi';
    if (/tamil|telugu|kannada|malayalam/.test(s)) return 'south indian';
    if (s === 'hangul') return 'korean';
    if (s === 'kana' || s === 'han') return 'japanese';
    if (s === 'arabic') return 'urdu/arabic';
    if (s === 'bengali') return 'bengali';
    if (s === 'cyrillic') return 'russian';
  }
  const words = normKey(t.title).split(' ');
  const pa = words.filter((w) => PUNJABI_WORDS.has(w)).length, hi = words.filter((w) => HINDI_WORDS.has(w)).length;
  if (/bollywood|indian|hindi|filmi|desi|sufi|ghazal|devotional/.test(g)) return pa > hi ? 'punjabi' : 'hindi';
  if (pa >= 2 || (pa && pa >= hi)) return 'punjabi';
  if (hi >= 1) return 'hindi';
  if (WESTERN.test(g)) return 'english';
  // Mostly everyday English words: probably English (unless the artist sings in another
  // language elsewhere; tasteVectors checks that).
  const en = words.filter((w) => ENGLISH_WORDS.has(w)).length;
  if (en && en >= words.length / 2) return 'english';
  return '';
}

// Close relatives count a bit toward each other: a Hindi film fan and a Punjabi pop fan have
// more in common than either has with K-pop.
const LANG_KIN = { hindi: { punjabi: 0.5, 'urdu/arabic': 0.4 }, punjabi: { hindi: 0.5 }, 'urdu/arabic': { hindi: 0.4 }, 'south indian': { hindi: 0.2 }, korean: { japanese: 0.2 }, japanese: { korean: 0.2 } };
const FAMILIES = [
  ['indian', /bollywood|indian|hindi|filmi|punjabi|desi|sufi|ghazal|devotional|tamil|telugu|malayalam|kannada|bhangra/],
  ['western', /^(rock|alternative|r b|soul|electronic|edm|house|country|indie rock|metal|jazz|blues|singer songwriter|folk|reggae|punk|funk)/],
  ['asian pop', /k pop|korean|j pop|japan|anime|c pop|mandopop|cantopop/],
  ['latin', /latin|reggaeton|latino|sertanejo|brazil|mpb|salsa/],
];
function withKin(m) {
  const out = new Map(m);
  for (const [k, v] of m) for (const [o, f] of Object.entries(LANG_KIN[k] || {})) out.set(o, (out.get(o) || 0) + v * f);
  return out;
}
function withFamilies(m) {
  const out = new Map(m);
  for (const [g, v] of m) { const f = FAMILIES.find(([, re]) => re.test(g)); if (f) out.set('family:' + f[0], (out.get('family:' + f[0]) || 0) + v * 0.7); }
  return out;
}

const BROAD = /^(pop|worldwide|music|dance|soundtrack|vocal)$/;

// ---------------------------------------------------------------- vectors
const add = (m, k, v) => { if (k && v > 0) m.set(k, (m.get(k) || 0) + v); };
// Square roots, so one artist you've played 300 times can't drown out everyone else.
const soften = (m) => new Map([...m].map(([k, v]) => [k, Math.sqrt(v)]));
export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [k, v] of a) { na += v * v; const o = b.get(k); if (o) dot += v * o; }
  for (const v of b.values()) nb += v * v;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
const total = (m) => [...m.values()].reduce((s, v) => s + v, 0);
const capitalize = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

// Everything Blend needs to know about one person's taste.
// `useProfile` false builds artists/genres from the songs alone (for an older friend's code,
// so both sides are measured the same way).
export function tasteVectors(taste, { useProfile = true } = {}) {
  const songs = new Map(), artists = new Map(), genres = new Map(), langs = new Map(), names = new Map();
  for (const t of taste.songs) {
    add(songs, songKey(t), t.w);
    if (!t.label) for (const part of String(t.artist || '').split(/,|&| x | and | feat.? /i)) { const k = normKey(part); if (k.length > 1 && !names.has(k)) names.set(k, part.trim()); }
  }
  const songLang = new Map(taste.songs.map((t) => [t, langOf(t)]));
  const artistLang = new Map();
  for (const [t, l] of songLang) {
    if (!l) continue;
    for (const k of artistKeys(t)) {
      const cur = artistLang.get(k);
      if (!cur || (cur === 'english' && l !== 'english')) artistLang.set(k, l);
    }
  }
  for (const [t, l] of songLang) {
    const fromArtist = artistKeys(t).map((k) => artistLang.get(k)).find((x) => x && x !== 'english');
    add(langs, l && l !== 'english' ? l : fromArtist || l || artistKeys(t).map((k) => artistLang.get(k)).find(Boolean) || 'other', t.w);
  }
  if (useProfile && taste.artists?.length) {
    for (const [k, name, w] of taste.artists) { add(artists, normKey(k), w); if (name) names.set(normKey(k), name); }
  } else {
    for (const t of taste.songs) for (const k of artistKeys(t)) add(artists, k, t.w);
  }
  const gw = (g) => (BROAD.test(g) ? 0.35 : 1);
  if (useProfile && taste.genres?.length) for (const [g, w] of taste.genres) add(genres, normKey(g), w * gw(normKey(g)));
  else for (const t of taste.songs) { const g = normKey(t.genre || ''); add(genres, g, t.w * gw(g)); }
  return { songs, artists: soften(artists), genres: soften(genres), langs, names, count: taste.songs.length };
}

// ---------------------------------------------------------------- the score
const PARTS = [
  // key, weight, curve. Artist and song overlaps are naturally small numbers (two people who
  // share a third of their artists already have a lot in common), so they get a square root.
  ['artists', 0.40, Math.sqrt],
  ['songs', 0.20, Math.sqrt],
  ['genres', 0.15, (x) => x],
  ['languages', 0.25, (x) => x],
];
const known = (m) => total(m) > 0;
export function matchScore(A, B) {
  const sims = {
    artists: known(A.artists) && known(B.artists) ? cosine(A.artists, B.artists) : null,
    songs: A.songs.size && B.songs.size ? cosine(soften(A.songs), soften(B.songs)) : null,
    genres: A.genres.size >= 1 && B.genres.size >= 1 && total(A.genres) > 1 && total(B.genres) > 1 ? cosine(withFamilies(A.genres), withFamilies(B.genres)) : null,
    // Songs whose language can't be told count as "other" (mostly international music).
    languages: A.langs.size && B.langs.size ? cosine(withKin(A.langs), withKin(B.langs)) : null,
  };
  let sum = 0, weight = 0;
  const parts = {};
  for (const [k, w, curve] of PARTS) {
    if (sims[k] == null) { parts[k] = null; continue; }
    const v = Math.min(1, curve(sims[k]));
    parts[k] = Math.round(100 * v);
    sum += w * v; weight += w;
  }
  if (!weight) return { match: null, parts };
  let match = sum / weight;
  // With only a handful of songs on either side the overlap is mostly luck: pull it toward
  // the middle a little until there's more to go on.
  const fewest = Math.min(A.count, B.count);
  if (fewest < 10) { const f = 0.5 * (1 - fewest / 10); match = match * (1 - f) + 0.4 * f; }
  return { match: Math.max(1, Math.min(100, Math.round(100 * match))), parts, early: fewest < 10 };
}

export function verdict(match) {
  if (match == null) return '';
  if (match >= 85) return 'Practically the same taste';
  if (match >= 70) return 'Very alike';
  if (match >= 50) return 'Lots in common';
  if (match >= 30) return 'Some common ground';
  if (match >= 15) return 'Different tastes, plenty to swap';
  return 'Opposite ends of the playlist';
}

// What you have in common, for the Blend page.
export function inCommon(A, B) {
  const shareOf = (m) => { const s = total(m) || 1; return (k) => (m.get(k) || 0) / s; };
  const a = shareOf(A.artists), b = shareOf(B.artists);
  const artists = [...A.artists.keys()].filter((k) => B.artists.has(k))
    .sort((x, y) => Math.min(b(y), a(y)) - Math.min(b(x), a(x))).slice(0, 8)
    .map((k) => A.names.get(k) || B.names.get(k) || k);
  const ga = shareOf(A.genres), gb = shareOf(B.genres);
  const genres = [...A.genres.keys()].filter((k) => B.genres.has(k))
    .filter((k) => !/^(worldwide|music|vocal)$/.test(k))
    .sort((x, y) => Math.min(gb(y), ga(y)) - Math.min(gb(x), ga(x))).slice(0, 4).map(capitalize);
  const la = shareOf(A.langs), lb = shareOf(B.langs);
  const languages = [...A.langs.keys()].filter((k) => k !== 'other' && B.langs.has(k) && la(k) >= 0.1 && lb(k) >= 0.1)
    .sort((x, y) => Math.min(lb(y), la(y)) - Math.min(lb(x), la(x))).map(capitalize);
  return { artists, genres, languages };
}

// ---------------------------------------------------------------- the playlist
// How much `V` would probably like song `t` (0..1): their artists count most, then
// language and genre.
function fit(V, t) {
  const top = Math.max(0, ...V.artists.values()) || 1;
  const art = Math.max(0, ...artistKeys(t).map((k) => (V.artists.get(k) || 0) / top));
  const lt = total(V.langs), gt = total(V.genres);
  const lang = lt ? (V.langs.get(langOf(t)) || 0) / lt : 0;
  const gen = gt && t.genre ? (V.genres.get(normKey(t.genre)) || 0) / Math.max(...V.genres.values()) : 0;
  return Math.min(1, 0.6 * Math.sqrt(art) + 0.25 * Math.min(1, lang * 1.5) + 0.15 * gen);
}

// mine/theirs: [{...track, w}]. discover: tracks for both (already filtered). Returns tracks
// with `from`: 'both' (you both love it), 'me', 'friend' or 'new' (for both of you).
export function mixBlend({ mine, theirs, A, B, discover = [], size = 50, skip = () => false }) {
  const out = [], used = new Set(), perArtist = new Map();
  const artistCap = Math.max(4, Math.ceil(size * 0.12));
  const ok = (t) => !used.has(songKey(t)) && !skip(t);
  const push = (t, from) => {
    const k = songKey(t);
    if (out.length >= size || used.has(k)) return false;
    used.add(k);
    const a = artistKeys(t)[0];
    if (a) perArtist.set(a, (perArtist.get(a) || 0) + 1);
    out.push({ ...t, from });
    return true;
  };
  const theirsByKey = new Map(theirs.map((t) => [songKey(t), t]));
  const maxW = (list) => Math.max(1e-9, ...list.map((t) => t.w));
  const mw = maxW(mine), tw = maxW(theirs);
  const shared = mine.filter((t) => theirsByKey.has(songKey(t)) && !skip(t))
    .map((t) => ({ t, s: t.w / mw + theirsByKey.get(songKey(t)).w / tw }))
    .sort((x, y) => y.s - x.s).map((x) => x.t);
  // Each person's songs, best first: what they love most, nudged toward what the other
  // person would enjoy too.
  const rank = (list, max, other) => list.filter((t) => !skip(t))
    .map((t) => ({ t, s: (t.w / max) * (0.5 + 0.5 * fit(other, t)) }))
    .sort((x, y) => y.s - x.s).map((x) => x.t);
  const queues = { both: shared, me: rank(mine, mw, B), friend: rank(theirs, tw, A), new: [...discover] };
  // No artist more than ~6 times in 50, and not twice in a row when there's another choice.
  const take = (name) => {
    const q = queues[name];
    const lastArtist = out.length ? artistKeys(out[out.length - 1])[0] : null;
    let pick = -1, fallback = -1;
    for (let i = 0; i < q.length; i++) {
      const t = q[i];
      if (!ok(t)) continue;
      const a = artistKeys(t)[0];
      if (a && (perArtist.get(a) || 0) >= artistCap) continue;
      if (a && a === lastArtist) { if (fallback < 0) fallback = i; continue; }
      pick = i; break;
    }
    if (pick < 0) pick = fallback;
    if (pick < 0) { queues[name] = []; return false; }
    const [t] = q.splice(pick, 1);
    return push(t, name);
  };
  // Start with up to three songs you both love, then: you, friend, (both), you, friend, (new).
  for (let i = 0; i < 3; i++) take('both');
  const pattern = ['me', 'friend', 'both', 'me', 'friend', 'new'];
  for (let i = 0, stall = 0; out.length < size && stall < pattern.length * 2; i++) {
    const name = pattern[i % pattern.length];
    if (take(name)) { stall = 0; continue; }
    // That turn's list ran out: give the turn to whoever still has songs, fairly.
    const backup = name === 'me' ? 'friend' : name === 'friend' ? 'me' : null;
    if (backup && take(backup)) { stall = 0; continue; }
    stall++;
  }
  return out;
}
