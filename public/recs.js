// Recommendations: learns from how you listen, shows "your vibe" on Home, keeps playing
// similar songs when the queue ends, and adds Start radio / Not interested to song menus.
// Loaded after app.js and social.js and uses their helpers.

// ---------------------------------------------------------------- learning from listening
// For each song: how many seconds you actually listened, and whether you moved on early.
const L = { id: null, sec: 0, last: 0, dur: 0, ended: false, remote: false, err: false };
function sendListen(body, beacon) {
  const payload = { ...body, meta: metaFor([body.id]) };
  if (beacon && navigator.sendBeacon) navigator.sendBeacon('/api/listen', new Blob([JSON.stringify(payload)], { type: 'application/json' }));
  else api('/api/listen', { method: 'POST', body: payload }).catch(() => {});
}
function finishListen(how) {
  if (!L.id) return;
  const dur = L.dur || T(L.id)?.duration || 0;
  // Reached the end (app.js may already have moved on to the next song by the time we hear it).
  const ended = L.ended || (dur > 0 && L.last >= dur - 2);
  // Skipped = you moved to another song after hearing it for a bit, but before 30s / half of it.
  // Not counted: songs that failed, or that never started (you may just have been impatient).
  const skip = how === 'switch' && !ended && !L.err && !L.remote && L.sec >= 1 && L.sec < Math.min(30, dur * 0.5);
  if (L.sec >= 3 || skip) sendListen({ id: L.id, sec: L.sec, dur, skip, remote: L.remote }, how === 'leave');
  L.id = null;
}
window.addEventListener('vybe:load', (e) => {
  const { id } = e.detail;
  if (id === L.id) return;
  finishListen('switch');
  // A song your friend picked in Listen together isn't your taste.
  Object.assign(L, { id, sec: 0, last: 0, dur: 0, ended: false, err: false, remote: typeof isQuiet === 'function' && !!isQuiet() });
});
audio.addEventListener('timeupdate', () => {
  const t = audio.currentTime, d = t - L.last;
  if (isFinite(audio.duration) && audio.duration) L.dur = audio.duration;
  if (!audio.paused && d > 0 && d < 2) L.sec += d; // seeking ahead doesn't count as listening
  L.last = t;
});
audio.addEventListener('seeked', () => { L.last = audio.currentTime; });
// app.js's own 'ended' handler runs first and usually loads the next song (which already
// recorded this one); only finish here if playback really stopped at the end.
audio.addEventListener('ended', () => { if (!audio.ended) return; L.ended = true; finishListen('ended'); });
audio.addEventListener('error', () => { L.err = true; });
addEventListener('pagehide', () => finishListen('leave'));

// ---------------------------------------------------------------- moods
const MOOD_LIST = [['', 'Auto'], ['chill', 'Chill'], ['party', 'Party'], ['romantic', 'Romantic'], ['sad', 'Sad'], ['workout', 'Workout'], ['focus', 'Focus']];
// Genres combine with moods: Chill + Punjabi = chill Punjabi songs.
const GENRE_LIST = [['', 'Any genre'], ['bollywood', 'Bollywood'], ['punjabi', 'Punjabi'], ['pop', 'English pop'], ['hiphop', 'Hip-hop'], ['desihiphop', 'Desi hip-hop'], ['indie', 'Indie'], ['lofi', 'Lo-fi'], ['sufi', 'Sufi'], ['retro', 'Retro'], ['edm', 'EDM'], ['kpop', 'K-pop'], ['south', 'Tamil & Telugu']];
let mood = store.get('mood', '');
let genre = store.get('genre', '');
const moodName = () => [MOOD_LIST.find(([m]) => m && m === mood)?.[1], GENRE_LIST.find(([g]) => g && g === genre)?.[1]].filter(Boolean).join(' · ');

// ---------------------------------------------------------------- Home: your vibe
const recLists = new Map(); // section id -> { ids, title }
// The last recommendations for each mood/genre/country, kept (also across restarts) so Home
// shows them at once and refreshes them quietly, instead of a spinner every time.
const homeKey = () => `${mood}|${genre}|${P.current || ''}|${country}`;
const baseKey = () => `${mood}|${genre}|${country}`;
const homeCaches = new Map(Object.entries(store.get('homeRecs', {}))); // baseKey -> { key, at, data }
function keepHome(entry) {
  homeCaches.set(baseKey(), entry);
  // keep just a few, small
  const recent = [...homeCaches.entries()].sort((a, b) => b[1].at - a[1].at).slice(0, 4);
  store.set('homeRecs', Object.fromEntries(recent));
}
const cachedHome = () => homeCaches.get(baseKey()) || null;
async function getHomeRecs(force) {
  const key = homeKey();
  const hit = cachedHome();
  if (!force && hit && hit.key === key && Date.now() - hit.at < 5 * 60 * 1000) return hit.data;
  const q = new URLSearchParams({ mood, genre });
  if (P.current && isOnline(P.current)) q.set('current', P.current);
  const data = await api(withCountry(`/api/recs/home?${q}`), { timeout: 30000 });
  for (const s of data.sections) register(s.tracks);
  keepHome({ key, at: Date.now(), data });
  return data;
}
// songs in kept recommendations need registering after a restart
for (const e of homeCaches.values()) for (const s of e.data?.sections || []) register(s.tracks);
function recCard(sec, t, i) {
  return `<div class="card rec-card" data-rec="${esc(sec)}" data-i="${i}" data-id="${esc(t.id)}" title="Play ${esc(t.title)}">
    <div class="art-wrap">${artHtml(t.cover)}<button class="big-play card-play" tabindex="-1">${ico('play')}</button></div>
    <div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist)}</div></div>`;
}
function vibeSectionsHtml(data) {
  if (data.learning) {
    return `<div class="vibe-learning">${ico('note')}<div><b>Vybe is learning your vibe.</b> Play a few songs (or pick a mood above) and recommendations will show up here. Songs you play to the end, skip, like or mark "Not interested" all teach it.</div></div>`;
  }
  return data.sections.filter((s) => s.tracks.length).map((s) => {
    recLists.set(s.id, { ids: s.tracks.map((t) => t.id), title: s.title });
    return `<h2 class="section"><span>${esc(s.title)}</span><button class="pill-btn small" data-rec-play="${esc(s.id)}">${ico('play')} Play</button></h2>
      ${s.sub ? `<p class="sec-sub">${esc(s.sub)}</p>` : ''}
      <div class="grid row">${s.tracks.map((t, i) => recCard(s.id, t, i)).join('')}</div>`;
  }).join('');
}
let vibeSeq = 0; // only the newest request may draw (tapping two chips quickly)
async function renderVibeHome(force) {
  const box = $('#vibeHome');
  if (!box) return;
  const seq = ++vibeSeq;
  const chips = (list, cur, attr, name) => `<div class="vibe-moods" role="radiogroup" aria-label="${name}"><span class="chips-label">${name}</span>${list.map(([v, label]) =>
    `<button class="chip ${v === cur ? 'active' : ''}" ${attr}="${v}" role="radio" aria-checked="${v === cur}">${label}</button>`).join('')}</div>`;
  // What we had before for this mood/genre shows straight away; fresh picks replace it when ready.
  const old = cachedHome();
  // One row of moods, and genre as a single compact picker (13 genres made a second long row).
  const genrePick = `<label class="genre-pick${genre ? ' on' : ''}"><span>Genre</span><select data-genre-select aria-label="Genre">${GENRE_LIST.map(([v, label]) =>
    `<option value="${v}" ${v === genre ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
  box.innerHTML = `<div class="vibe-bar">${chips(MOOD_LIST, mood, 'data-mood', 'Mood')}${genrePick}</div>
    <div id="vibeSections">${old ? vibeSectionsHtml(old.data) : `<h2 class="section">${moodName() ? esc(moodName()) : 'Your vibe'}</h2><div class="vibe-loading"><div class="spinner"></div><span>Finding songs for your vibe…</span></div>`}</div>`;
  if (old) updatePlayingMarks();
  try {
    const data = await getHomeRecs(force);
    if (seq !== vibeSeq) return;
    const el = $('#vibeSections');
    if (el && data !== old?.data) { el.innerHTML = vibeSectionsHtml(data); updatePlayingMarks(); }
  } catch (e) {
    if (seq !== vibeSeq || old) return; // keep showing the last picks
    const el = $('#vibeSections');
    if (el) el.innerHTML = `<p class="sec-sub">Couldn't load recommendations: ${esc(e.message)} <button class="pill-btn small" data-vibe-retry>Try again</button></p>`;
  }
}
view.addEventListener('click', (e) => { if (e.target.closest('[data-vibe-retry]')) renderVibeHome(true); });
view.addEventListener('change', (e) => {
  if (!e.target.matches?.('[data-genre-select]')) return;
  genre = e.target.value; store.set('genre', genre); renderVibeHome();
});
window.renderVibeHome = renderVibeHome;

const recCtx = (sec) => ({ type: 'vibe', id: sec, name: recLists.get(sec)?.title || 'Your vibe', href: '#/' });
view.addEventListener('click', (e) => {
  const m = e.target.closest('[data-mood]');
  if (m) { mood = m.dataset.mood; store.set('mood', mood); return renderVibeHome(); }
  const g = e.target.closest('[data-genre]');
  if (g) { genre = g.dataset.genre; store.set('genre', genre); return renderVibeHome(); }
  const sp = e.target.closest('[data-rec-play]');
  if (sp) { const l = recLists.get(sp.dataset.recPlay); if (l) playList(l.ids, P.shuffle ? -1 : 0, recCtx(sp.dataset.recPlay)); return; }
  const c = e.target.closest('.rec-card');
  if (c) {
    const l = recLists.get(c.dataset.rec);
    if (!l) return;
    if (P.current === c.dataset.id) { if (audio.paused) audio.play().catch(() => {}); return; }
    playList(l.ids, +c.dataset.i, recCtx(c.dataset.rec));
  }
});
view.addEventListener('contextmenu', (e) => {
  const c = e.target.closest('.rec-card');
  if (!c) return;
  e.preventDefault();
  trackMenu([c.dataset.id], e.clientX, e.clientY);
});
let recHover = null;
view.addEventListener('pointerover', (e) => {
  const c = e.target.closest('.rec-card');
  clearTimeout(recHover);
  if (c) recHover = setTimeout(() => warm(c.dataset.id), 250);
});

// ---------------------------------------------------------------- autoplay & radio
let autoplayOn = store.get('autoplay', true);
let extending = null;
function radioSeed() {
  if (P.current && isOnline(P.current)) return P.current;
  for (let i = P.pos; i >= 0; i--) { const id = P.list[P.order[i]]; if (isOnline(id)) return id; }
  return D.history.find((h) => isOnline(h.id))?.id || null;
}
async function fetchRadio(seed, exclude) {
  const r = await api(withCountry('/api/recs/radio'), { method: 'POST', body: { seed, exclude, meta: metaFor([seed]) }, timeout: 45000 });
  register(r.tracks);
  return r.tracks.map((t) => t.id);
}
// Add similar songs to the end of the queue (once the last song in it is playing).
function extendQueue() {
  if (extending) return extending;
  const seed = radioSeed();
  if (!seed) return Promise.resolve(false);
  const exclude = [...new Set([...P.list, ...P.manual, ...D.history.slice(0, 60).map((h) => h.id)])];
  extending = fetchRadio(seed, exclude).then((ids) => {
    ids = ids.filter((id) => !P.list.includes(id));
    if (!ids.length) return false;
    const start = P.list.length;
    P.list.push(...ids);
    P.order.push(...ids.map((_, k) => start + k));
    P.ctx = { type: 'autoplay', id: seed, name: `Autoplay · songs like ${T(seed)?.title || 'this'}`, href: null };
    renderQueue(); savePlayer();
    if (!audio.paused) prefetchNext();
    return true;
  }).catch(() => false).finally(() => { extending = null; });
  return extending;
}
const shouldExtend = () => autoplayOn && P.repeat === 'off' && P.current && !upcomingId() && !window.vybeFollowing?.();
audio.addEventListener('playing', () => { if (shouldExtend()) extendQueue(); });

// You picked a song yourself (Play next / Add to queue) while automatic songs were playing
// (autoplay, a radio, a recommended list): follow it. The automatic songs still to come are
// swapped for songs like this one. An album or playlist you chose keeps going as it was.
const AUTO_CTX = new Set(['autoplay', 'radio', 'vibe']);
window.addEventListener('vybe:load', (e) => {
  const id = e.detail.id;
  if (!autoplayOn || !P.fromManual || !AUTO_CTX.has(P.ctx?.type) || window.vybeFollowing?.() || !isOnline(id)) return;
  if (P.manual.length) return; // more of your own picks are queued: decide after the last one
  P.order = P.order.slice(0, P.pos + 1); // drop the automatic songs still to come
  renderQueue();
  extendQueue();
});
// Called by next() when nothing is left to play.
window.vybeAutoplay = () => {
  if (!autoplayOn || window.vybeFollowing?.() || !radioSeed()) return false;
  setLoading(true);
  extendQueue().then((added) => {
    setLoading(false);
    if (added && upcomingId()) next();
    else { audio.pause(); toast('Nothing more to autoplay right now'); }
  });
  return true;
};

async function startRadio(id) {
  const t = T(id);
  toast(`Starting ${t?.title || 'song'} radio…`);
  try {
    const ids = await fetchRadio(id, D.history.slice(0, 30).map((h) => h.id));
    const ctx = { type: 'radio', id, name: `${t?.title || 'Song'} Radio`, href: null };
    if (P.current === id) {
      // keep the song playing; replace what comes after it
      P.list = [id, ...ids]; P.order = P.list.map((_, i) => i); P.pos = 0; P.ctx = ctx; P.fromManual = false;
      renderQueue(); savePlayer(); prefetchNext();
    } else playList([id, ...ids], 0, ctx);
  } catch (e) { toast("Couldn't start radio: " + e.message, 3500); }
}
async function notInterested(t) {
  await api(`/api/dislikes/${encodeURIComponent(t.id)}`, { method: 'PUT', body: { on: true, meta: metaFor([t.id]) } }).catch(() => {});
  toast(`Got it. Vybe won't suggest "${t.title}" again.`);
  // drop it from the remembered recommendations too, and fetch fresh ones next time
  for (const e of homeCaches.values()) {
    e.at = 0;
    for (const s of e.data?.sections || []) s.tracks = s.tracks.filter((x) => x.id !== t.id);
  }
  store.set('homeRecs', Object.fromEntries(homeCaches));
  if (P.current === t.id) next();
  else {
    // drop it from what's coming up
    const at = P.list.indexOf(t.id);
    if (at > -1) { const k = P.order.indexOf(at); if (k > P.pos) P.order.splice(k, 1); }
    P.manual = P.manual.filter((x) => x !== t.id);
    renderQueue();
  }
  $$(`.rec-card[data-id="${CSS.escape(t.id)}"]`).forEach((c) => c.remove());
}
window.vybeTrackMenuExtra = (t) => (isOnline(t.id) ? ['-', { text: 'Start radio', fn: () => startRadio(t.id) }, { text: 'Not interested', fn: () => notInterested(t) }] : []);

// Autoplay switch in the queue panel
const apToggle = document.createElement('label');
apToggle.className = 'ap-toggle';
apToggle.title = 'When your queue ends, keep playing similar songs';
apToggle.innerHTML = `<span>Autoplay</span><input type="checkbox" id="autoplayToggle" ${autoplayOn ? 'checked' : ''}><span class="switch"></span>`;
$('.queue-head').insertBefore(apToggle, $('#closeQueue'));
$('#autoplayToggle').onchange = (e) => {
  autoplayOn = e.target.checked; store.set('autoplay', autoplayOn);
  toast(autoplayOn ? 'Autoplay on: similar songs play when your queue ends' : 'Autoplay off');
  if (shouldExtend() && !audio.paused) extendQueue();
};
