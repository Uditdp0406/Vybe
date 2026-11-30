// The Now Playing page: big artwork, controls, lyrics that follow the song, and what's next.
// Opens when you tap the song in the player (or the lyrics button / Y). Tap a lyric line to
// jump there; nudge the timing with − / + if an upload's intro throws it off (remembered per
// song). Loaded after app.js and uses its helpers.

const LY = {
  open: false, id: null, data: null, loading: false,
  active: -1, userScrollAt: 0, raf: 0,
  offsets: store.get('lyricsOffsets', {}), // track id -> ms to shift the lyrics by
};
const lyricsCache = new Map(); // id -> promise of lyrics

const panel = document.createElement('section');
panel.className = 'np-page';
panel.id = 'nowPage';
panel.hidden = true;
panel.setAttribute('aria-label', 'Now playing');
panel.innerHTML = '<div class="lyr-bg"></div><div class="np-scroll" id="npScroll"></div>';
$('.app').appendChild(panel);
const page = panel.querySelector('#npScroll');
let npSeek = null;
const lyrBox = () => panel.querySelector('#lyrBox');

function fetchLyrics(id) {
  if (!lyricsCache.has(id)) {
    const p = api(`/api/lyrics/${encodeURIComponent(id)}`).catch((e) => ({ found: false, error: e.message }));
    lyricsCache.set(id, p);
    p.then((v) => { if (v.error) lyricsCache.delete(id); }); // try again later after a network error
  }
  return lyricsCache.get(id);
}
const offsetOf = (id) => LY.offsets[id] || 0;
// The server picks each song's best version (Hindi songs in Hindi, everything else in English
// letters); the switch button shows the other one for that song. Remembered per song.
const flipped = new Set(store.get('lyricsFlipped', []));
const shown = (d) => (d?.alt && flipped.has(LY.id) ? { ...d, ...d.alt, alt: { mark: d.mark } } : d);
function flipScript(id) {
  if (flipped.has(id)) flipped.delete(id); else flipped.add(id);
  store.set('lyricsFlipped', [...flipped].slice(-300));
}
function setOffset(id, ms) {
  LY.offsets[id] = Math.max(-30000, Math.min(30000, ms));
  if (!LY.offsets[id]) delete LY.offsets[id];
  const keys = Object.keys(LY.offsets);
  if (keys.length > 300) delete LY.offsets[keys[0]];
  store.set('lyricsOffsets', LY.offsets);
}

// ---------------------------------------------------------------- what's next
function upNext(max = 6) {
  const out = P.manual.map((id, k) => ({ id, attr: `data-np-manual="${k}"` }));
  P.order.slice(P.pos + 1).forEach((li, k) => out.push({ id: P.list[li], attr: `data-np-up="${k}"` }));
  return out.filter((x) => T(x.id)).slice(0, max);
}

// ---------------------------------------------------------------- rendering
function lyricsHtml(t, d) {
  if (!t) return `<div class="lyr-empty">${ico('note')}<p>Play a song to see its lyrics.</p></div>`;
  if (LY.loading) return `<div class="lyr-empty"><div class="spinner"></div><p>Finding lyrics…</p></div>`;
  if (!d?.found) return `<div class="lyr-empty">${ico('note')}<p>${d?.error ? esc(d.error) : 'No lyrics found for this song.'}</p></div>`;
  if (d.instrumental) return `<div class="lyr-empty">${ico('note')}<p>This one's instrumental. Enjoy the music.</p></div>`;
  if (d.synced.length) {
    return `<div class="lyr-lines" id="lyrLines">${d.synced.map(([ms, text], i) =>
      text ? `<p class="lyr-line" data-i="${i}" data-ms="${ms}">${esc(text)}</p>` : `<p class="lyr-line gap" data-i="${i}" data-ms="${ms}" aria-hidden="true">♪</p>`).join('')}</div>`;
  }
  return `<div class="lyr-lines plain"><p class="lyr-note">These lyrics aren't timed, so they won't follow along.</p>${esc(d.plain || '').split('\n').map((l) => `<p class="lyr-line plain">${l || '&nbsp;'}</p>`).join('')}</div>`;
}

function renderNow() {
  if (!LY.open) return;
  const t = T(LY.id);
  const d = shown(LY.data);
  panel.style.setProperty('--lyr-cover', t?.cover ? `url("${t.cover}")` : 'none');
  const off = offsetOf(LY.id);
  // A YouTube upload much longer than the album version usually has an intro, so the lyrics run early.
  const len = (isFinite(audio.duration) && audio.duration) || t?.duration || 0;
  const drift = d?.synced?.length && d.duration && len ? Math.round(len - d.duration) : 0;
  const syncTools = d?.synced?.length ? `<div class="lyr-sync" title="If the words are early or late, nudge them">
      <button class="icon-btn" data-lyr-shift="-500" aria-label="Lyrics earlier">−</button>
      <span>${off ? `${off > 0 ? '+' : ''}${(off / 1000).toFixed(1)}s` : 'In sync'}</span>
      <button class="icon-btn" data-lyr-shift="500" aria-label="Lyrics later">+</button></div>` : '';
  const next = upNext();
  const liked = t && D.likes.has(t.id);

  page.innerHTML = `
    <header class="np-top">
      <button class="icon-btn np-close" id="npClose" title="Close (Esc)" aria-label="Close">${ico('chevronDown')}</button>
      <div class="np-from"><span>Now playing</span>${P.ctx?.name ? `<b>${esc(P.ctx.name)}</b>` : ''}</div>
      <button class="icon-btn" id="npMore" title="More" aria-label="More options">${ico('more')}</button>
    </header>
    <div class="np-main">
      <div class="np-left">
        ${t ? artHtml(t.cover, 'np-art') : `<div class="art np-art">${ico('note')}</div>`}
        <div class="np-meta">
          <div class="np-titles">
            <div class="np-title">${esc(t?.title || 'Nothing playing')}</div>
            ${t ? `<a class="np-artist" href="${esc(artistHref(t))}">${esc(t.artist)}</a>` : ''}
          </div>
          ${window.vybeDownloadBtn?.(t) || ''}
          ${t ? `<button class="icon-btn like-btn ${liked ? 'on' : ''}" id="npLike" title="${liked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}">${heartIco(liked)}</button>` : ''}
        </div>
        <div class="np-seek">
          <div class="slider" id="npSeek"><div class="slider-fill"></div><div class="slider-thumb"></div></div>
          <div class="np-times"><span id="npCur">0:00</span><span id="npDur">0:00</span></div>
        </div>
        <div class="np-ctrls">
          <button class="icon-btn" id="npShuffle" title="Shuffle">${ico('shuffle')}</button>
          <button class="icon-btn" id="npPrev" title="Previous">${ico('prev')}</button>
          <button class="play-btn np-play" id="npPlay" title="Play"></button>
          <button class="icon-btn" id="npNext" title="Next">${ico('next')}</button>
          <button class="icon-btn" id="npRepeat" title="Repeat"></button>
        </div>
      </div>
      <div class="np-right">
        <section class="np-card np-lyrics">
          <div class="np-card-head"><h3>Lyrics</h3>${syncTools}
            ${d?.alt ? `<button class="lyr-script" data-lyr-script title="${d.alt.mark === 'Aa' ? 'Show in English letters' : 'Show in the song\'s own script'}">${esc(d.mark || 'Aa')} → ${esc(d.alt.mark || 'Aa')}</button>` : ''}</div>
          ${Math.abs(drift) >= 5 && !off ? `<p class="lyr-hint">This upload is ${Math.abs(drift)}s ${drift > 0 ? 'longer' : 'shorter'} than the album version, so the words may run ${drift > 0 ? 'early' : 'late'}. Use − / + to line them up.</p>` : ''}
          <div class="lyr-box" id="lyrBox">${lyricsHtml(t, d)}</div>
          ${d?.found ? `<p class="lyr-credit">Lyrics from <a href="https://lrclib.net" target="_blank" rel="noopener">LRCLIB</a>${d.romanized ? ', spelled out in English letters by Vybe' : ''}</p>` : ''}
        </section>
        ${next.length ? `<section class="np-card"><div class="np-card-head"><h3>Up next</h3></div>
          ${next.map((x) => { const n = T(x.id); return `<div class="q-item" ${x.attr}>${artHtml(n.cover)}<div><div class="t">${esc(n.title)}</div><div class="s">${esc(n.artist)}</div></div></div>`; }).join('')}
        </section>` : ''}
      </div>
    </div>`;
  npSeek = makeSlider($('#npSeek', page), {
    onInput: (f) => { $('#npCur', page).textContent = fmt(f * curDuration()); },
    onCommit: (f) => { if (curDuration()) audio.currentTime = f * curDuration(); },
  });
  updateNowControls();
  LY.active = -1;
  tick(true);
}

// Play/pause, shuffle, repeat and the progress bar, without redrawing the page.
function updateNowControls() {
  if (!LY.open || !$('#npPlay', page)) return;
  $('#npPlay', page).innerHTML = ico(audio.paused ? 'play' : 'pause');
  $('#npPlay', page).title = audio.paused ? 'Play' : 'Pause';
  $('#npShuffle', page).classList.toggle('on', P.shuffle);
  $('#npRepeat', page).innerHTML = repeatIco(P.repeat);
  $('#npRepeat', page).classList.toggle('on', P.repeat !== 'off');
  const d = curDuration();
  if (npSeek && !npSeek.dragging) { npSeek.set(d ? audio.currentTime / d : 0); $('#npCur', page).textContent = fmt(audio.currentTime); }
  $('#npDur', page).textContent = fmt(d);
}

// ---------------------------------------------------------------- following the song
function currentIndex() {
  const lines = shown(LY.data)?.synced;
  if (!lines?.length) return -1;
  const now = audio.currentTime * 1000 - offsetOf(LY.id) + 150; // light up a touch early
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid][0] <= now) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}
function tick(force) {
  if (!LY.open || LY.id !== P.current) return;
  const i = currentIndex();
  if (i === LY.active && !force) return;
  LY.active = i;
  const box = $('#lyrLines'), scroller = lyrBox();
  if (!box || !scroller) return;
  $$('.lyr-line', box).forEach((el) => {
    const k = +el.dataset.i;
    el.classList.toggle('active', k === i);
    el.classList.toggle('past', k < i);
  });
  const el = i >= 0 ? box.querySelector(`[data-i="${i}"]`) : null;
  // Keep the current line in the middle of the lyrics card, unless you've just scrolled it.
  if (Date.now() - LY.userScrollAt > 3500) {
    const top = el ? el.offsetTop - scroller.clientHeight * 0.4 : 0;
    scroller.scrollTo({ top: Math.max(0, top), behavior: force ? 'auto' : 'smooth' });
  }
}
function loop() {
  cancelAnimationFrame(LY.raf);
  if (!LY.open) return;
  tick();
  updateNowControls();
  LY.raf = requestAnimationFrame(() => setTimeout(loop, 120)); // ~8 checks a second, only while open
}

async function showNowFor(id) {
  LY.id = id; LY.data = null; LY.loading = !!id;
  renderNow();
  if (!id) return;
  const d = await fetchLyrics(id);
  if (LY.id !== id) return;
  LY.data = d; LY.loading = false;
  renderNow();
  $('#lyricsBtn').classList.toggle('has-lyrics', !!(d.synced?.length || d.alt?.synced?.length));
}

function toggleNow(force, { lyrics = false } = {}) {
  LY.open = force ?? !LY.open;
  panel.hidden = !LY.open;
  document.body.classList.toggle('np-open', LY.open);
  $('#lyricsBtn').classList.toggle('on', LY.open);
  if (LY.open) {
    if (LY.id !== P.current || !LY.data) showNowFor(P.current); else renderNow();
    page.scrollTop = 0;
    if (lyrics) setTimeout(() => panel.querySelector('.np-lyrics')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
    loop();
  } else cancelAnimationFrame(LY.raf);
}
window.toggleNow = toggleNow;

// ---------------------------------------------------------------- events
$('#lyricsBtn').onclick = () => toggleNow(undefined, { lyrics: true });
// Tapping the song in the player opens this page (buttons and sliders keep working as before).
$('#player').addEventListener('click', (e) => {
  if (!P.current) return;
  if (e.target.closest('button, .slider, input, select')) return;
  const onSong = e.target.closest('.now');
  const phone = matchMedia('(max-width: 900px)').matches; // on phones, anywhere on the player
  if (!onSong && !phone) return;
  e.preventDefault();
  e.stopPropagation();
  toggleNow(true);
}, true);

panel.addEventListener('click', (e) => {
  if (e.target.closest('#npClose')) return toggleNow(false);
  if (e.target.closest('#npPlay')) return togglePlay();
  if (e.target.closest('#npPrev')) return prev();
  if (e.target.closest('#npNext')) return next();
  if (e.target.closest('#npShuffle')) { setShuffle(!P.shuffle); return renderNow(); }
  if (e.target.closest('#npRepeat')) { cycleRepeat(); return updateNowControls(); }
  if (e.target.closest('#npLike')) { toggleLike(LY.id).then(renderNow); return; }
  if (e.target.closest('#npMore')) { const r = e.target.closest('#npMore').getBoundingClientRect(); if (LY.id) trackMenu([LY.id], r.left - 180, r.bottom + 4); return; }
  if (e.target.closest('.np-artist')) { toggleNow(false); return; } // the link navigates
  if (e.target.closest('[data-lyr-script]')) { flipScript(LY.id); renderNow(); return; }
  const sh = e.target.closest('[data-lyr-shift]');
  if (sh) { setOffset(LY.id, offsetOf(LY.id) + Number(sh.dataset.lyrShift)); renderNow(); return; }
  const m = e.target.closest('[data-np-manual]');
  if (m) { const [id] = P.manual.splice(+m.dataset.npManual, 1); P.fromManual = true; load(id); return; }
  const u = e.target.closest('[data-np-up]');
  if (u) { P.pos += 1 + Number(u.dataset.npUp); P.fromManual = false; load(P.list[P.order[P.pos]]); return; }
  const line = e.target.closest('.lyr-line[data-ms]');
  if (line && LY.id === P.current) {
    // jump to this line
    audio.currentTime = Math.max(0, (Number(line.dataset.ms) + offsetOf(LY.id)) / 1000);
    if (audio.paused) audio.play().catch(() => {});
    LY.userScrollAt = 0;
  }
});
panel.addEventListener('wheel', (e) => { if (e.target.closest('#lyrBox')) LY.userScrollAt = Date.now(); }, { passive: true });
panel.addEventListener('touchmove', (e) => { if (e.target.closest('#lyrBox')) LY.userScrollAt = Date.now(); }, { passive: true });
window.addEventListener('vybe:load', (e) => {
  const { id } = e.detail;
  $('#lyricsBtn').classList.remove('has-lyrics');
  if (LY.open) showNowFor(id);
  else if (isOnline(id) || T(id)) fetchLyrics(id).then((d) => { if (P.current === id) $('#lyricsBtn').classList.toggle('has-lyrics', !!(d.synced?.length || d.alt?.synced?.length)); });
});
['play', 'pause'].forEach((ev) => audio.addEventListener(ev, updateNowControls));
audio.addEventListener('seeked', () => tick(true));
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && LY.open) toggleNow(false);
  else if (e.key === 'y' || e.key === 'Y') toggleNow(undefined, { lyrics: true });
});
// Opening another page closes this one so you can see it.
addEventListener('hashchange', () => { if (LY.open) toggleNow(false); });
// Phone back button / gesture closes the page first (the app calls this before going back).
window.vybeBack = () => { if (LY.open) { toggleNow(false); return true; } return false; };
