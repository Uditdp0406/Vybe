// Recommendations that follow your vibe.
//
// What Vybe learns from (all stored locally in data/state.json):
//   • songs you play to the end (good sign) and songs you skip early (bad sign)
//   • likes, and "Not interested"
//   • what time of day you play what (night / morning / afternoon / evening)
//   • what you've been playing in the last hour or so (your vibe right now)
// Recent listening counts more than old listening.
//
// Where new songs come from:
//   • YouTube Mixes: ~25 songs people play together with a given song. This carries the
//     mood/energy of a song far better than genre tags do.
//   • your favourite artists' popular songs (Apple's catalog)
//   • for a chosen mood: searches like "<artist you like> chill songs", plus their Mixes

const DAY = 864e5;

// Spaces, punctuation and symbols: everything that isn't a letter or digit, in any script.
// Written as explicit ranges because the Android app's Node 18 rejects \p{L} / \p{N} patterns.
export const SEPARATORS = /[\s\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\xbf।॥ -⁯₠-⃏℀-⯿　-〿︐-﹯＀-／：-＠［-｀｛-･\u{1F000}-\u{1FAFF}]+/gu;
export const normKey = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s(ft|feat|featuring)\.?\s.*$/, ' ').replace(SEPARATORS, ' ').trim();
export const firstArtist = (a) => String(a || '').split(/,|&| x | and | feat\.? /i)[0];
export const songKey = (t) => normKey(t.title) + '|' + normKey(firstArtist(t.artist));
// Uploads by record labels or lyric channels don't say who the artist is; learn nothing from them.
export const artistKey = (t) => (t.label ? '' : normKey(firstArtist(t.artist)));
// Every credited artist ("Pritam & Arijit Singh" counts for both).
export const artistKeys = (t) => (t.label ? [] : [...new Set(String(t.artist || '').split(/,|&| x | and | feat.? /i).map(normKey).filter((k) => k.length > 1))]);
const genreKey = (t) => (t.genre ? normKey(t.genre) : '');
const best = (m, keys) => keys.reduce((mx, k) => Math.max(mx, m.get(k) || 0), keys.length ? -Infinity : 0) || 0;

export const BUCKETS = ['night', 'morning', 'afternoon', 'evening'];
export const bucketOf = (ms = Date.now()) => { const h = new Date(ms).getHours(); return h < 5 ? 0 : h < 12 ? 1 : h < 17 ? 2 : 3; };

// Moods steer the search terms and favour songs whose titles/genres fit.
export const MOODS = {
  chill: { label: 'Chill', q: 'chill', words: ['chill', 'lofi', 'lo fi', 'acoustic', 'unplugged', 'calm', 'relax', 'slow', 'soft'] },
  party: { label: 'Party', q: 'party', words: ['party', 'dance', 'club', 'remix', 'dj', 'bhangra', 'disco'] },
  sad: { label: 'Sad', q: 'sad', words: ['sad', 'broken', 'heartbreak', 'alone', 'tanha', 'dard', 'judaai', 'emotional', 'bewafa', 'cry'] },
  romantic: { label: 'Romantic', q: 'romantic', words: ['love', 'romantic', 'pyaar', 'pyar', 'ishq', 'mohabbat', 'dil', 'jaan', 'sanam'] },
  workout: { label: 'Workout', q: 'workout', words: ['workout', 'gym', 'power', 'beast', 'pump', 'energy', 'run'] },
  focus: { label: 'Focus', q: 'focus instrumental', words: ['instrumental', 'piano', 'study', 'focus', 'ambient', 'lofi', 'lo fi'] },
};

const squash = (x) => Math.tanh(x / 3);
const uniq = (a) => [...new Set(a.filter(Boolean))];

export function createRecommender({ online, state, save, log = console }) {
  state.listens ||= [];   // [{id, at, sec, dur, skip, remote, b}] newest first
  state.dislikes ||= [];  // track ids marked "Not interested"
  const cat = (id) => online.catalog.get(id);
  let version = 0;
  const touch = () => { version++; };

  // ---------------------------------------------------------------- learning
  function recordListen(b) {
    const id = String(b?.id || '');
    if (!id || id.length > 80) return;
    const sec = Math.max(0, Math.min(36000, Number(b.sec) || 0));
    const dur = Math.max(0, Math.min(36000, Number(b.dur) || 0));
    const at = Date.now();
    state.listens.unshift({ id, at, sec: Math.round(sec), dur: Math.round(dur), skip: !!b.skip, ...(b.remote ? { remote: true } : {}), b: bucketOf(at) });
    if (state.listens.length > 3000) state.listens.length = 3000;
    touch(); save();
  }
  function setDislike(id, on) {
    state.dislikes = state.dislikes.filter((x) => x !== id);
    if (on) state.dislikes.unshift(id);
    if (state.dislikes.length > 1000) state.dislikes.length = 1000;
    touch(); save();
  }

  let prof = null, profKey = '';
  function profile() {
    const key = `${version}|${state.likes.length}|${Math.floor(Date.now() / 600000)}`;
    if (prof && profKey === key) return prof;
    const now = Date.now();
    const decay = (at) => Math.exp(-(now - at) / (45 * DAY));
    const A = new Map(), G = new Map(), H = BUCKETS.map(() => new Map()), HS = BUCKETS.map(() => new Map());
    const songs = new Map(), names = new Map(), skipped = new Map();
    const add = (m, k, v) => { if (k) m.set(k, (m.get(k) || 0) + v); };
    const noteName = (t) => { const parts = t.label ? [] : String(t.artist || '').split(/,|&| x | and | feat.? /i); for (const p of parts) { const k = normKey(p); if (k.length > 1 && !names.has(k)) names.set(k, p.trim()); } };
    const addArtists = (m, t, v) => { for (const k of artistKeys(t)) add(m, k, v); };

    for (const l of state.listens) {
      if (l.remote) continue; // your friend's choices in Listen together aren't your taste
      const t = cat(l.id);
      if (!t) continue;
      const frac = l.dur > 0 ? Math.min(1, l.sec / l.dur) : 0;
      const v = l.skip ? -1 : frac >= 0.7 ? 1 : frac >= 0.35 ? 0.4 : 0;
      if (l.skip && now - l.at < 14 * DAY) add(skipped, songKey(t), 1);
      if (!v) continue;
      const w = v * decay(l.at), b = l.b ?? bucketOf(l.at);
      noteName(t);
      addArtists(A, t, w); add(G, genreKey(t), w * 0.5); addArtists(H[b], t, w);
      add(songs, l.id, w); add(HS[b], l.id, w);
    }
    state.likes.forEach((id, i) => {
      const t = cat(id); if (!t) return;
      const w = 2.5 * (i < 50 ? 1 : 0.6);
      noteName(t); addArtists(A, t, w); add(G, genreKey(t), w * 0.4); add(songs, id, 3);
    });
    // play counts from before listens were recorded
    for (const [id, n] of Object.entries(state.plays)) {
      const t = cat(id); if (!t) continue;
      noteName(t); addArtists(A, t, Math.min(n, 10) * 0.3); add(songs, id, Math.min(n, 10) * 0.5);
    }
    const dislikedKeys = new Set();
    for (const id of state.dislikes) {
      const t = cat(id); if (!t) continue;
      dislikedKeys.add(songKey(t)); addArtists(A, t, -2); songs.set(id, -10);
    }
    const recent = new Set();
    for (const h of state.history) { if (now - h.at > 3 * DAY) break; const t = cat(h.id); if (t) recent.add(songKey(t)); }
    const known = new Set([...A].filter(([, v]) => v > 0.5).map(([k]) => k));
    prof = { A, G, H, HS, songs, names, skipped, dislikedKeys, recent, known };
    profKey = key;
    return prof;
  }

  // Your top songs (optionally for one time of day), best first.
  const topSongs = (m, n) => [...m].filter(([id, v]) => v > 0 && cat(id)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => id);
  // What you've been enjoying in roughly the last 90 minutes, newest first.
  function sessionSeeds(n = 3) {
    const out = [], cutoff = Date.now() - 90 * 60 * 1000;
    for (const l of state.listens) {
      if (l.at < cutoff) break;
      if (l.remote || l.skip || !cat(l.id) || (l.dur && l.sec / l.dur < 0.5)) continue;
      if (!out.includes(l.id)) out.push(l.id);
      if (out.length >= n) break;
    }
    return out;
  }
  function lastEnjoyed() {
    for (const l of state.listens) if (!l.remote && !l.skip && cat(l.id) && (!l.dur || l.sec / l.dur >= 0.7)) return l.id;
    return null;
  }

  // ---------------------------------------------------------------- finding candidates
  // Pool of candidate songs, de-duplicated by title+artist. Songs found from several
  // seeds score higher.
  function newPool() {
    const m = new Map();
    return {
      m,
      add(t, src, via) {
        if (!t?.id) return;
        const k = songKey(t);
        const e = m.get(k);
        if (!e) m.set(k, { t, src, n: 1, via: new Set([via]) });
        else { e.src = Math.max(e.src, src); e.n++; e.via.add(via); if (e.t.video && !t.video) e.t = t; }
      },
    };
  }
  // Prefer the catalog (Apple) version of a song over a YouTube upload: better artwork and names.
  let byKey = { size: -1, m: new Map() };
  function upgrade(t) {
    if (!t.video) return t;
    const r = online.resolvedTrack(t);
    if (r) return r;
    if (byKey.size !== online.catalog.size) {
      const m = new Map();
      for (const x of online.catalog.values()) if (!x.video) m.set(songKey(x), x);
      byKey = { size: online.catalog.size, m };
    }
    return byKey.m.get(songKey(t)) || t;
  }
  async function videoOf(t) {
    if (t.id.startsWith('yt:')) return t.id.slice(3);
    return t.ytId || online.findVideoId(t);
  }
  async function addMixes(pool, seeds) {
    await Promise.allSettled(seeds.map(async (id, si) => {
      const t = cat(id); if (!t) return;
      const mix = await online.ytMix(await videoOf(t));
      mix.forEach((x, i) => pool.add(x, 1 - si * 0.12 - i * 0.02, 'mix'));
    }));
  }
  async function addArtist(pool, id, country) {
    const t = cat(id);
    if (!t?.artistId?.startsWith('it:')) return;
    try {
      // Apple can be slow when it rate-limits; don't hold up the whole list for it.
      const a = await Promise.race([online.artist(t.artistId, country), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 2500))]);
      a.popular.slice(0, 10).forEach((x, i) => pool.add(x, 0.55 - i * 0.02, 'artist'));
    } catch {}
  }
  function langHint(P) {
    const g = [...P.G].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    return /punjabi/.test(g) ? 'punjabi' : /bollywood|indian|hindi/.test(g) ? 'hindi' : /tamil/.test(g) ? 'tamil' : /telugu/.test(g) ? 'telugu' : '';
  }
  async function addMood(pool, mood, P) {
    const M = MOODS[mood];
    const artists = [...P.A].filter(([k, v]) => v > 0 && P.names.has(k)).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => P.names.get(k));
    const queries = [...artists.map((a) => `${a} ${M.q} songs`), `${M.q} songs ${langHint(P)}`.trim()];
    await Promise.allSettled(queries.map(async (q, qi) => {
      const vids = await online.searchYouTube(q);
      vids.slice(0, 8).forEach((x, i) => pool.add(x, 0.85 - qi * 0.05 - i * 0.03, 'mood'));
      if (vids[0]) {
        const mix = await online.ytMix(vids[0].ytId || vids[0].id.slice(3)).catch(() => []);
        mix.forEach((x, i) => pool.add(x, 0.6 - i * 0.015, 'mood-mix'));
      }
    }));
  }

  // ---------------------------------------------------------------- scoring
  // Compilations and playlists posing as songs ("Chill Songs Playlist", "Nonstop Jukebox").
  const COMPILATION = /\b(playlist|jukebox|non ?stop|mashup|compilation|back to back|top \d+|\d+ songs|songs)\b|#/i;
  function isBad(t, mood, seedText) {
    if (t.video && (t.duration > 9 * 60 || COMPILATION.test(t.title))) return true;
    const s = ` ${normKey(`${t.title} ${t.album || ''}`)} `;
    const ok = ` ${(MOODS[mood]?.words || []).join(' ')} ${seedText} `;
    return online.BAD.some((w) => s.includes(` ${w} `) && !ok.includes(` ${w} `));
  }
  function pick(pool, P, { size, exclude = [], seeds = [], mood, discover = false, cap = 2 }) {
    const b = bucketOf();
    const ex = new Set(uniq([...exclude, ...seeds]).map((id) => (cat(id) ? songKey(cat(id)) : id)));
    const seedText = normKey(seeds.map((id) => cat(id)?.title || '').join(' '));
    const words = MOODS[mood]?.words || [];
    const scored = [];
    for (const c of pool.m.values()) {
      const t = upgrade(c.t), k = songKey(t), keys = artistKeys(t), a = keys[0] || '';
      if (ex.has(k) || P.dislikedKeys.has(k) || isBad(t, mood, seedText)) continue;
      if (discover && (!keys.length || keys.some((x) => P.known.has(x)))) continue;
      let s = c.src + (c.n - 1) * 0.15;
      s += 0.9 * squash(best(P.A, keys)) + 0.3 * squash(P.G.get(genreKey(t)) || 0) + 0.4 * squash(best(P.H[b], keys));
      if (mood) {
        const text = normKey(`${t.title} ${t.album || ''} ${t.genre || ''}`);
        // In a mood, songs found by the mood search lead; your usual favourites only if they fit.
        if (words.some((w) => ` ${text} `.includes(` ${w} `))) s += 0.35;
        s += c.via.has('mood') ? 0.6 : c.via.has('mood-mix') ? 0.3 : -0.4;
      }
      const sk = P.skipped.get(k) || 0;
      s -= sk >= 2 ? 2 : sk * 0.8;
      if (P.recent.has(k)) s -= 0.5;
      if (/[ऀ-෿]/.test(t.title)) s -= 0.25; // prefer an upload with a readable (Latin) title
      scored.push({ t, s, a });
    }
    scored.sort((x, y) => y.s - x.s);
    const out = [], per = new Map(), titles = new Set();
    for (const x of scored) {
      const n = per.get(x.a) || 0;
      if (x.a && n >= cap) continue;
      const tk = normKey(x.t.title); // the same song uploaded by two channels
      if (titles.has(tk)) continue;
      titles.add(tk);
      per.set(x.a, n + 1);
      out.push(x.t);
      if (out.length >= size) break;
    }
    return out;
  }

  async function vibeList({ seeds, mood, country, size, exclude, cap, discover, artist = true }) {
    const P = profile();
    const pool = newPool();
    await Promise.all([
      addMixes(pool, seeds),
      artist && !mood && seeds[0] ? addArtist(pool, seeds[0], country) : null,
      mood ? addMood(pool, mood, P) : null,
    ]);
    return polish(pick(pool, P, { size, exclude, seeds, mood, cap, discover }), country);
  }
  // Label uploads ("T-Series") don't name the singer: look them up in Apple's catalog.
  // Waits up to 2.5s; lookups still running finish in the background for next time.
  async function polish(list, country) {
    const todo = list.filter((t) => t.video && t.label && !online.resolvedTrack(t));
    if (todo.length) await Promise.race([Promise.allSettled(todo.map((t) => online.resolveVideo(t, country))), new Promise((r) => setTimeout(r, 2500))]);
    const seen = new Set();
    return list.map((t) => (t.video ? online.resolvedTrack(t) || t : t)).filter((t) => { const k = songKey(t); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  // ---------------------------------------------------------------- public
  const label = (id) => { const t = cat(id); return t ? `${t.title}` : ''; };
  async function home({ country, mood, current }) {
    const P = profile();
    const b = bucketOf();
    mood = MOODS[mood] ? mood : null;
    const session = sessionSeeds();
    const nowSeeds = uniq([current, ...session, ...topSongs(P.HS[b], 3), ...topSongs(P.songs, 3)]).filter(cat).slice(0, 3);
    if (!nowSeeds.length && !mood) return { sections: [], learning: true };
    const last = lastEnjoyed();
    const tops = topSongs(P.songs, 4);
    const [now, more0, disc0] = await Promise.all([
      vibeList({ seeds: nowSeeds, mood, country, size: 20, exclude: [current] }),
      last && !nowSeeds.slice(0, 1).includes(last) ? vibeList({ seeds: [last], country, size: 24, exclude: [current], artist: false }) : [],
      tops.length ? vibeList({ seeds: tops.slice(0, 3), country, size: 24, exclude: [current], discover: true, artist: false }) : [],
    ]);
    // don't show the same song in two sections
    const seen = new Set(now.map(songKey));
    const fresh = (list) => list.filter((t) => { const k = songKey(t); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12);
    const more = fresh(more0), disc = fresh(disc0);
    const based = uniq(nowSeeds).slice(0, 2).map(label).filter(Boolean);
    const sections = [{
      id: 'now',
      title: mood ? `${MOODS[mood].label} for you` : `Your ${BUCKETS[b]} vibe`,
      sub: mood ? `${MOODS[mood].label} songs from artists and sounds you like` : session.length || current ? `Based on ${based.join(' and ')}, what you've played just now` : `What you usually enjoy in the ${BUCKETS[b]}`,
      tracks: now,
    }];
    if (more.length) sections.push({ id: 'more', title: `Because you played ${label(last)}`, sub: 'Songs people play with it', tracks: more });
    if (disc.length) sections.push({ id: 'discover', title: 'Discover something new', sub: "Artists you haven't played yet, close to your taste", tracks: disc });
    return { sections, bucket: BUCKETS[b] };
  }
  // Songs to keep playing after `seed`: its Mix, your last few songs, and its artist.
  async function radio({ seed, mood, country, exclude = [] }) {
    const t = cat(seed);
    if (!t) throw Object.assign(new Error('Unknown song'), { status: 404 });
    const seeds = uniq([seed, ...sessionSeeds(2).filter((x) => x !== seed)]).slice(0, 3);
    return vibeList({ seeds, mood: MOODS[mood] ? mood : null, country, size: 25, exclude, cap: 3 });
  }
  const referenced = () => [...state.listens.slice(0, 1500).map((l) => l.id), ...state.dislikes];

  // Your top songs with a weight each, for Blend's taste code: the same learning as
  // recommendations (full listens, skips, likes, Not interested, recency).
  function topTaste(max = 60) {
    const P = profile();
    const m = new Map(P.songs), now = Date.now();
    for (const h of state.history) {
      const days = (now - h.at) / DAY;
      if (days >= 30) break;
      if (cat(h.id)) m.set(h.id, (m.get(h.id) || 0) + 0.5 * (1 - days / 30));
    }
    for (const id of state.dislikes) m.delete(id);
    return [...m].filter(([id, w]) => w > 0.3 && cat(id) && /^(it|yt):/.test(id))
      .sort((a, b) => b[1] - a[1]).slice(0, max)
      .map(([id, w]) => ({ ...cat(id), w: Math.round(w * 10) / 10 }));
  }

  return { recordListen, setDislike, home, radio, referenced, topTaste, moods: Object.entries(MOODS).map(([id, m]) => ({ id, label: m.label })) };
}
