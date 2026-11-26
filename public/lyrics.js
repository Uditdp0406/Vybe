// Lyrics that follow the song: the current line lights up and the text scrolls along.
// Tap a line to jump there. If an upload's timing is off, nudge it with the − / + buttons
// (remembered per song). Loaded after app.js and uses its helpers.

const LY = {
  open: false, id: null, data: null, loading: false,
  active: -1, userScrollAt: 0, raf: 0,
  offsets: store.get('lyricsOffsets', {}), // track id -> ms to shift the lyrics by
};
const lyricsCache = new Map(); // id -> promise of lyrics

const panel = document.createElement('section');
panel.className = 'lyrics-panel';
panel.id = 'lyricsPanel';
panel.hidden = true;
panel.setAttribute('aria-label', 'Lyrics');
panel.innerHTML = '<div class="lyr-bg"></div><div class="lyr-scroll" id="lyrScroll"></div>';
$('.app').appendChild(panel);
const scroller = panel.querySelector('#lyrScroll');

function fetchLyrics(id) {
  if (!lyricsCache.has(id)) {
    const p = api(`/api/lyrics/${encodeURIComponent(id)}`).catch((e) => ({ found: false, error: e.message }));
    lyricsCache.set(id, p);
    p.then((v) => { if (v.error) lyricsCache.delete(id); }); // try again later after a network error
  }
  return lyricsCache.get(id);
}
const offsetOf = (id) => LY.offsets[id] || 0;
// Songs in Hindi, Punjabi… may have lyrics in their own script and in English letters.
let scriptPref = store.get('lyricsScript', 'latin');
// Your preferred script, unless only the other version is timed to the music.
const shown = (d) => {
  if (!d?.alt) return d;
  const other = { ...d, ...d.alt };
  const [want, notWanted] = d.script === scriptPref ? [d, other] : [other, d];
  return want.synced.length || !notWanted.synced.length ? want : notWanted;
};
function setOffset(id, ms) {
  LY.offsets[id] = Math.max(-30000, Math.min(30000, ms));
  if (!LY.offsets[id]) delete LY.offsets[id];
  const keys = Object.keys(LY.offsets);
  if (keys.length > 300) delete LY.offsets[keys[0]];
  store.set('lyricsOffsets', LY.offsets);
}

// ---------------------------------------------------------------- rendering
function renderLyrics() {
  if (!LY.open) return;
  const t = T(LY.id);
  const d = shown(LY.data);
  panel.style.setProperty('--lyr-cover', t?.cover ? `url("${t.cover}")` : 'none');
  let body;
  if (!t) body = `<div class="lyr-empty">${ico('note')}<p>Play a song to see its lyrics.</p></div>`;
  else if (LY.loading) body = `<div class="lyr-empty"><div class="spinner"></div><p>Finding lyrics…</p></div>`;
  else if (!d?.found) body = `<div class="lyr-empty">${ico('note')}<p>${d?.error ? esc(d.error) : 'No lyrics found for this song.'}</p></div>`;
  else if (d.instrumental) body = `<div class="lyr-empty">${ico('note')}<p>This one's instrumental. Enjoy the music.</p></div>`;
  else if (d.synced.length) {
    body = `<div class="lyr-lines" id="lyrLines">${d.synced.map(([ms, text], i) =>
      text ? `<p class="lyr-line" data-i="${i}" data-ms="${ms}">${esc(text)}</p>` : `<p class="lyr-line gap" data-i="${i}" data-ms="${ms}" aria-hidden="true">♪</p>`).join('')}</div>`;
  } else body = `<div class="lyr-lines plain"><p class="lyr-note">These lyrics aren't timed, so they won't follow along.</p>${esc(d.plain || '').split('\n').map((l) => `<p class="lyr-line plain">${l || '&nbsp;'}</p>`).join('')}</div>`;

  const off = offsetOf(LY.id);
  // A YouTube upload much longer than the album version usually has an intro, so the lyrics run early.
  const len = (isFinite(audio.duration) && audio.duration) || t?.duration || 0;
  const drift = d?.synced?.length && d.duration && len ? Math.round(len - d.duration) : 0;
  const syncTools = d?.synced?.length ? `<div class="lyr-sync" title="If the words are early or late, nudge them">
      <button class="icon-btn" data-lyr-shift="-500" aria-label="Lyrics earlier">−</button>
      <span>${off ? `${off > 0 ? '+' : ''}${(off / 1000).toFixed(1)}s` : 'In sync'}</span>
      <button class="icon-btn" data-lyr-shift="500" aria-label="Lyrics later">+</button></div>` : '';
  scroller.innerHTML = `<header class="lyr-head">
      ${t ? `${artHtml(t.cover, 'lyr-art')}<div class="lyr-meta"><div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist)}</div></div>` : '<div></div>'}
      ${syncTools}
      ${d?.alt ? `<button class="lyr-script" data-lyr-script title="Switch between English letters and the song's own script">${d.script === 'latin' ? 'Aa → अ' : 'अ → Aa'}</button>` : ''}
      <button class="icon-btn lyr-close" id="lyrClose" title="Close (Esc)">${ico('close')}</button>
    </header>
    ${Math.abs(drift) >= 5 && !off ? `<p class="lyr-hint">This upload is ${Math.abs(drift)}s ${drift > 0 ? 'longer' : 'shorter'} than the album version, so the words may run ${drift > 0 ? 'early' : 'late'}. Use − / + to line them up.</p>` : ''}
    ${body}
    ${d?.found ? `<p class="lyr-credit">Lyrics from <a href="https://lrclib.net" target="_blank" rel="noopener">LRCLIB</a></p>` : ''}`;
  LY.active = -1;
  tick(true);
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
  const box = $('#lyrLines');
  if (!box) return;
  $$('.lyr-line', box).forEach((el) => {
    const k = +el.dataset.i;
    el.classList.toggle('active', k === i);
    el.classList.toggle('past', k < i);
  });
  const el = i >= 0 ? box.querySelector(`[data-i="${i}"]`) : null;
  // Keep the current line in view, unless you've just scrolled yourself.
  if (Date.now() - LY.userScrollAt > 3500) {
    const top = el ? el.offsetTop - scroller.clientHeight * 0.38 : 0;
    scroller.scrollTo({ top: Math.max(0, top), behavior: force ? 'auto' : 'smooth' });
  }
}
function loop() {
  cancelAnimationFrame(LY.raf);
  if (!LY.open) return;
  tick();
  LY.raf = requestAnimationFrame(() => setTimeout(loop, 120)); // ~8 checks a second, only while open
}

async function showLyricsFor(id) {
  LY.id = id; LY.data = null; LY.loading = !!id;
  renderLyrics();
  if (!id) return;
  const d = await fetchLyrics(id);
  if (LY.id !== id) return;
  LY.data = d; LY.loading = false;
  renderLyrics();
  $('#lyricsBtn').classList.toggle('has-lyrics', !!(d.synced?.length || d.alt?.synced?.length));
}

function toggleLyrics(force) {
  LY.open = force ?? !LY.open;
  panel.hidden = !LY.open;
  $('#lyricsBtn').classList.toggle('on', LY.open);
  if (LY.open) { if (LY.id !== P.current || !LY.data) showLyricsFor(P.current); else renderLyrics(); loop(); }
  else cancelAnimationFrame(LY.raf);
}

// ---------------------------------------------------------------- events
$('#lyricsBtn').onclick = () => toggleLyrics();
panel.addEventListener('click', (e) => {
  if (e.target.closest('#lyrClose')) return toggleLyrics(false);
  if (e.target.closest('[data-lyr-script]')) { scriptPref = scriptPref === 'latin' ? 'native' : 'latin'; store.set('lyricsScript', scriptPref); renderLyrics(); return; }
  const sh = e.target.closest('[data-lyr-shift]');
  if (sh) { setOffset(LY.id, offsetOf(LY.id) + Number(sh.dataset.lyrShift)); renderLyrics(); return; }
  const line = e.target.closest('.lyr-line[data-ms]');
  if (line && LY.id === P.current) {
    // jump to this line
    audio.currentTime = Math.max(0, (Number(line.dataset.ms) + offsetOf(LY.id)) / 1000);
    if (audio.paused) audio.play().catch(() => {});
    LY.userScrollAt = 0;
  }
});
scroller.addEventListener('wheel', () => { LY.userScrollAt = Date.now(); }, { passive: true });
scroller.addEventListener('touchmove', () => { LY.userScrollAt = Date.now(); }, { passive: true });
window.addEventListener('vybe:load', (e) => {
  const { id } = e.detail;
  $('#lyricsBtn').classList.remove('has-lyrics');
  if (LY.open) showLyricsFor(id);
  else if (isOnline(id) || T(id)) fetchLyrics(id).then((d) => { if (P.current === id) $('#lyricsBtn').classList.toggle('has-lyrics', !!(d.synced?.length || d.alt?.synced?.length)); });
});
audio.addEventListener('seeked', () => tick(true));
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && LY.open) toggleLyrics(false);
  else if (e.key === 'y' || e.key === 'Y') toggleLyrics();
});
// Opening another page closes the lyrics so you can see it.
addEventListener('hashchange', () => { if (LY.open) toggleLyrics(false); });
