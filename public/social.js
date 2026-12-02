// Blend and Listen together. Loaded after app.js and uses its helpers ($, esc, api, views, …).
//
//  • Blend: you and a friend each copy a "taste code" from your own Vybe and send it to the
//    other in any chat app. Pasting a friend's code makes a shared playlist from both tastes.
//  • Listen together: the two browsers connect directly to each other (WebRTC). Setting
//    that up takes two codes: one from the person who starts, one reply from the friend.
//    After that, play/pause/skip/seek on either phone happens on both.

// ---------------------------------------------------------------- shared helpers
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  // navigator.clipboard only works on https or localhost; phones reach Vybe over plain http.
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}
async function copyOrShare(text, btn) {
  if (await copyText(text)) { toast('Copied. Paste it in a chat to your friend.'); if (btn) { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy code'; }, 2000); } }
  else toast('Could not copy. Select the code and copy it by hand.', 3500);
}
// In the Android app, Share opens the phone's share sheet (WhatsApp, Messages…).
const canShare = () => !!(window.VybeAndroid?.share || navigator.share);
const shareBtn = (id) => (canShare() ? `<button class="pill-btn ghost" id="${id}">Share…</button>` : '');
function bindShare(id, getText) {
  const b = $('#' + id);
  if (b) b.onclick = () => (window.VybeAndroid?.share ? window.VybeAndroid.share(getText()) : navigator.share({ text: getText() }).catch(() => {}));
}
const initial = (name) => (String(name || '?').trim()[0] || '?').toUpperCase();
const myName = () => D.profile?.name || '';

// ---------------------------------------------------------------- Blend
const blendFrom = new Map(); // track id -> "You" / friend's name / "Both of you", for the From column
const blendName = (b) => `${b.me || 'You'} + ${b.friend}`;
function blendArt(b, cls = '') {
  return `<div class="art blend-art ${cls}"><span style="background:${colorFor(b.me || 'You')}">${esc(initial(b.me || 'You'))}</span><span style="background:${colorFor(b.friend)}">${esc(initial(b.friend))}</span></div>`;
}
async function getBlend(id) {
  const b = await api(withCountry(`/api/blends/${encodeURIComponent(id)}`));
  register(b.tracks);
  for (const t of b.tracks) blendFrom.set(t.id, t.from === 'both' ? 'Both of you' : t.from === 'new' ? 'New for you both' : t.from === 'me' ? 'You' : b.friend);
  return b;
}
async function refreshBlends() {
  D.blends = await api('/api/blends');
  renderSidebar();
}
async function saveName(name) {
  name = name.trim().slice(0, 40);
  if (name === myName()) return;
  D.profile = await api('/api/profile', { method: 'PUT', body: { name } });
}
async function addFriendCode(code) {
  const b = await api(withCountry('/api/blends'), { method: 'POST', body: { code }, timeout: 45000 });
  await refreshBlends();
  return b;
}
function pasteCodeModal(title, hint, onCode) {
  const m = $('#modal');
  m.innerHTML = `<form class="modal"><h3>${esc(title)}</h3><p class="hint">${esc(hint)}</p>
    <textarea name="code" class="code-box" rows="4" placeholder="Paste the code here" required></textarea>
    <div class="row"><button type="button" class="pill-btn ghost" data-close>Cancel</button><button class="pill-btn">Continue</button></div></form>`;
  m.hidden = false;
  const f = $('form', m);
  f.code.focus();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await onCode(f.code.value); m.hidden = true; } catch (err) { toast(err.message, 4000); }
  };
  $('[data-close]', m).onclick = () => { m.hidden = true; };
}

views.blend = {
  load: () => (route.id ? getBlend(route.id) : api('/api/taste-code').then(async (mine) => ({ mine, blends: await api('/api/blends') }))),
  html(data) {
    return route.id ? blendPage(data) : blendHome(data);
  },
};

function blendHome({ mine, blends }) {
  D.blends = blends;
  after(() => {
    const name = $('#myName');
    const code = () => $('#myCode').value;
    name.onchange = async () => {
      await saveName(name.value);
      $('#myCode').value = (await api('/api/taste-code')).code; // the code carries your name
    };
    $('#copyMy').onclick = async (e) => { if (!myName() && !name.value.trim()) { name.focus(); return toast('Add your name first, so your friend knows whose code it is.'); } await name.onchange(); copyOrShare(code(), e.currentTarget); };
    bindShare('shareMy', code);
    $('#myCode').onfocus = (e) => e.target.select();
    $('#makeBlend').onclick = async () => {
      const v = $('#friendCode').value;
      if (!v.trim()) return toast("Paste your friend's code first.");
      const btn = $('#makeBlend'); btn.disabled = true; btn.textContent = 'Blending…';
      try {
        if (!myName() && name.value.trim()) await saveName(name.value);
        const b = await addFriendCode(v);
        location.hash = `#/blend/${b.id}`;
      } catch (e) { toast(e.message, 4500); btn.disabled = false; btn.textContent = 'Create Blend'; }
    };
  });
  const enough = mine.count >= 5;
  return `<h1 class="page-title">Blend</h1>
    <p class="lead">Mix your taste with a friend's into one playlist. Nothing goes through a server: you swap codes in any chat app.</p>
    <div class="blend-steps">
      <section class="box">
        <h3><span class="step">1</span>Send your taste code</h3>
        <label class="field">Your name<input id="myName" class="input" maxlength="40" placeholder="So your friend knows it's you" value="${esc(myName())}"></label>
        <textarea id="myCode" class="code-box" rows="3" readonly>${esc(mine.code)}</textarea>
        <div class="row-btns"><button class="pill-btn" id="copyMy">Copy code</button>${shareBtn('shareMy')}</div>
        <p class="hint">${enough ? `Made from your top ${plural(mine.count, 'song')}: what you like and play to the end, recent listening first. Songs you skip or mark Not interested are left out.` : `It only has ${plural(mine.count, 'song')} so far. Like or play a few more songs for a better Blend.`}</p>
      </section>
      <section class="box">
        <h3><span class="step">2</span>Paste your friend's code</h3>
        <p class="hint">Ask your friend to open Blend in their Vybe, copy their code and send it to you.</p>
        <textarea id="friendCode" class="code-box" rows="3" placeholder="Paste the code that starts with VYBE-TASTE-"></textarea>
        <div class="row-btns"><button class="pill-btn" id="makeBlend">Create Blend</button></div>
      </section>
    </div>
    ${blends.length ? `<h2 class="section">Your Blends</h2><div class="grid">${blends.map((b) => card({
      title: blendName(b), sub: esc(b.match != null ? `${b.match}% match · ${b.verdict}` : plural(b.count, 'song')),
      art: blendArt(b), href: `#/blend/${b.id}`, play: `blend|${b.id}`,
    })).join('')}</div>` : ''}`;
}

// The match score as a ring, what it's made of, and what you have in common.
const PART_LABELS = { artists: 'Artists', songs: 'Songs', genres: 'Genres', languages: 'Languages' };
function blendScore(b) {
  if (b.match == null) return '';
  const r = 34, c = 2 * Math.PI * r;
  const bars = Object.entries(PART_LABELS).filter(([k]) => b.parts?.[k] != null)
    .map(([k, label]) => `<div class="bs-part"><span>${label}</span><i><b style="width:${b.parts[k]}%"></b></i><em>${b.parts[k]}%</em></div>`).join('');
  const common = b.inCommon || {};
  const into = [...(common.genres || []), ...(common.languages || []).filter((l) => !(common.genres || []).includes(l))];
  const chips = (title, list) => (list?.length ? `<div class="bs-common"><span>${title}</span>${list.map((x) => `<em>${esc(x)}</em>`).join('')}</div>` : '');
  return `<section class="blend-score box">
      <div class="bs-ring"><svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="${r}" class="bs-track"/>
        <circle cx="40" cy="40" r="${r}" class="bs-fill" stroke-dasharray="${(c * b.match) / 100} ${c}"/></svg>
        <div><b>${b.match}%</b><small>match</small></div></div>
      <div class="bs-info">
        <h3>${esc(b.verdict)}</h3>
        <div class="bs-parts">${bars}</div>
        ${chips('You both play', common.artists)}${chips('Both into', into)}
        ${b.early ? '<p class="hint">Early days: one of you has only a few songs so far, so this gets more accurate as you both listen.</p>' : ''}
      </div>
    </section>`;
}

function blendPage(b) {
  const ids = b.tracks.map((t) => t.id);
  const total = b.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  const counts = {};
  for (const t of b.tracks) counts[t.from] = (counts[t.from] || 0) + 1;
  const updateFriend = () => pasteCodeModal(`Update ${b.friend}'s taste`, `Ask ${b.friend} for a new taste code from their Vybe and paste it here.`, async (code) => {
    const nb = await addFriendCode(code);
    if (nb.id !== b.id) location.hash = `#/blend/${nb.id}`; else render();
    toast('Blend updated');
  });
  const refresh = async (btn) => {
    if (btn) { btn.disabled = true; btn.textContent = 'Finding songs…'; }
    try { await api(`/api/blends/${b.id}/refresh`, { method: 'POST', timeout: 45000 }); toast('New songs for you both'); render(); }
    catch (e) { toast(e.message, 4000); if (btn) { btn.disabled = false; btn.textContent = 'New picks'; } }
  };
  after(() => {
    setHero(null, colorFor(b.friend));
    $('#blendLive').onclick = () => { location.hash = '#/together'; };
    $('#blendRefresh').onclick = (e) => refresh(e.currentTarget);
  });
  bindActionBar(() => ids, ['-',
    { text: 'New picks for both of you', fn: () => refresh() },
    { text: `Update ${b.friend}'s taste`, fn: updateFriend },
    { text: 'Save as playlist', fn: () => createPlaylist(blendName(b), ids) },
    { text: 'Delete Blend', fn: async () => { await api(`/api/blends/${b.id}`, { method: 'DELETE' }); await refreshBlends(); location.hash = '#/blend'; } },
  ]);
  const mineOnly = b.mineCount < 5 ? `<p class="hint">You've liked or played only ${plural(b.mineCount, 'song')}, so this is mostly ${esc(b.friend)}'s taste for now. It updates as you listen.</p>` : '';
  const made = [counts.both && `${plural(counts.both, 'song')} you both love`, (counts.me || counts.friend) && 'turns between your favourites', counts.new && `${counts.new} new for you both`].filter(Boolean).join(', ');
  return `<div class="hero">${blendArt(b)}<div class="hero-meta"><div class="hero-type">Blend</div>
      <h1 class="${blendName(b).length > 24 ? 'long' : ''}">${esc(blendName(b))}</h1>
      <div class="hero-desc">${made ? esc(made[0].toUpperCase() + made.slice(1)) + '. ' : ''}Updates as you listen.</div>
      <div class="hero-sub">${plural(ids.length, 'song')}${ids.length ? ', ' + fmtLong(total) : ''} • ${esc(b.friend)}'s taste from ${ago(b.updatedAt)}</div></div></div>
    ${actionBar(`blend|${b.id}`, { extra: '<button class="pill-btn ghost" id="blendRefresh">New picks</button><button class="pill-btn ghost" id="blendLive">Listen together</button>' })}
    ${blendScore(b)}
    ${mineOnly}
    ${ids.length ? trackTable(ids, ctxFor('blend', b.id), { added: 'From' }) : `<div class="empty"><h3>Nothing to blend yet</h3><p>Like or play a few songs, and ask ${esc(b.friend)} to send a new code.</p></div>`}`;
}

// ---------------------------------------------------------------- Listen together
// One person starts and gets an invite code; the friend pastes it and gets a reply code;
// the first person pastes the reply. Then the two browsers talk directly.
// Free public STUN servers only help the phones find a route to each other; no music,
// codes or messages pass through them.
const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const LIVE = {
  pc: null, ch: null, role: null, status: 'idle', // idle | inviting | replying | connecting | connected
  invite: '', reply: '', friend: '', leader: false,
  quietUntil: 0, awaiting: null, target: null, rtt: 0, timers: [],
};
const liveConnected = () => LIVE.status === 'connected' && LIVE.ch?.readyState === 'open';
window.vybeFollowing = () => liveConnected() && !LIVE.leader;

async function packCode(data) { return (await api('/api/live/pack', { method: 'POST', body: { data } })).code; }
async function unpackCode(code) { return (await api('/api/live/unpack', { method: 'POST', body: { code } })).data; }
function gathered(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, 5000); // use whatever routes were found by then
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); resolve(); } });
  });
}
function liveReset(reason) {
  const was = LIVE.status === 'connected';
  LIVE.timers.forEach(clearInterval); LIVE.timers = [];
  try { LIVE.ch?.close(); } catch {}
  try { LIVE.pc?.close(); } catch {}
  Object.assign(LIVE, { pc: null, ch: null, role: null, status: 'idle', invite: '', reply: '', leader: false, awaiting: null, holding: false, target: null });
  if (was && reason) toast(reason, 3500);
  liveUi();
}
function newPeer() {
  liveReset();
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  pc.onconnectionstatechange = () => {
    if (pc !== LIVE.pc || pc.connectionState !== 'failed') return;
    const wasConnected = LIVE.status === 'connected';
    liveReset(`Lost the connection to ${LIVE.friend || 'your friend'}`);
    if (!wasConnected) toast("Couldn't connect. Some mobile networks block this; try again with both phones on Wi-Fi.", 5000);
  };
  LIVE.pc = pc;
  return pc;
}
async function liveStart() {
  const pc = newPeer();
  LIVE.role = 'host'; LIVE.status = 'inviting'; liveUi();
  setupChannel(pc.createDataChannel('vybe', { ordered: true }));
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  LIVE.invite = await packCode({ t: 'offer', sdp: pc.localDescription.sdp, n: myName() || 'Your friend' });
  liveUi();
}
async function liveFinish(code) {
  const d = await unpackCode(code);
  if (d.t !== 'answer') throw new Error("That's an invite code. Paste the reply code your friend sent back.");
  LIVE.friend = String(d.n || 'Friend').slice(0, 40);
  LIVE.status = 'connecting'; liveUi();
  await LIVE.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
}
async function liveJoin(code) {
  const d = await unpackCode(code);
  if (d.t !== 'offer') throw new Error("That's a reply code. Paste the invite code your friend sent you.");
  const pc = newPeer();
  LIVE.role = 'guest'; LIVE.friend = String(d.n || 'Friend').slice(0, 40); LIVE.status = 'replying'; liveUi();
  pc.ondatachannel = (e) => setupChannel(e.channel);
  await pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  LIVE.reply = await packCode({ t: 'answer', sdp: pc.localDescription.sdp, n: myName() || 'Your friend' });
  liveUi();
}

// Phone browsers only allow sound that starts from a tap. Songs your friend starts arrive
// without one, so "unlock" the player while the user is tapping Start or Join.
const SILENT_WAV = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
function unlockAudio() {
  if (P.current) return; // something is already loaded; it has played from a tap before
  const a = audio;
  a.src = SILENT_WAV;
  a.play().then(() => { a.pause(); a.removeAttribute('src'); a.load(); }).catch(() => {});
}

function send(m) { if (liveConnected()) LIVE.ch.send(JSON.stringify(m)); }
const pickMeta = (t) => t && ({
  id: t.id, title: t.title, artist: t.artist, artistId: t.artistId || null, album: t.album || '', albumId: t.albumId || null,
  duration: t.duration || 0, cover: t.cover || null, video: !!t.video, ytId: t.ytId || null, explicit: !!t.explicit, online: true,
});
function sendState(kind = 'state') {
  if (!P.current) return;
  if (!isOnline(P.current)) { send({ k: 'local', title: T(P.current)?.title || '' }); return; }
  // buf: still loading here, so the position isn't moving yet
  send({ k: kind, id: P.current, meta: pickMeta(T(P.current)), pos: audio.currentTime || 0, playing: !audio.paused, buf: audio.readyState < 3 });
}
// Changes on this phone: take control and tell the friend. Changes we're making because
// the friend asked are ignored here, so they don't bounce back.
const quiet = (ms = 1200) => { LIVE.quietUntil = Date.now() + ms; };
const isQuiet = () => Date.now() < LIVE.quietUntil || LIVE.awaiting;
function localChange() {
  if (!liveConnected() || isQuiet()) return;
  LIVE.leader = true;
  sendState();
}
window.addEventListener('vybe:load', (e) => {
  const { id } = e.detail;
  if (!liveConnected()) return;
  // Picking a different song here while the friend's choice is still loading: yours wins.
  if (LIVE.awaiting && id !== LIVE.awaiting) { LIVE.awaiting = null; LIVE.holding = false; LIVE.quietUntil = 0; }
  if (!isQuiet()) setTimeout(localChange, 0);
});
audio.addEventListener('error', () => { LIVE.awaiting = null; });
audio.addEventListener('play', localChange);
audio.addEventListener('pause', () => { if (!audio.ended) localChange(); });
audio.addEventListener('seeked', localChange);
const targetPos = (t) => t.pos + (t.playing && !t.buf ? (Date.now() - t.at) / 1000 : 0);
audio.addEventListener('playing', () => {
  // In control: tell the friend the song has actually started here.
  if (liveConnected() && LIVE.leader && !isQuiet()) { sendState('tick'); return; }
  // A song the friend chose has finished loading here.
  if (LIVE.awaiting && LIVE.awaiting === P.current && LIVE.target) {
    const t = LIVE.target;
    quiet();
    // Still loading on their side: wait here at the same spot until it starts there.
    if (t.buf) { LIVE.holding = true; audio.pause(); return; }
    const pos = targetPos(t);
    if (Math.abs(audio.currentTime - pos) > 1) audio.currentTime = pos;
    if (!t.playing) audio.pause();
  }
  LIVE.awaiting = null;
});

async function applyState(m) {
  if (typeof m.id !== 'string' || !isOnline(m.id)) return;
  LIVE.leader = false;
  const pos = Math.max(0, Number(m.pos) || 0) + (m.playing && !m.buf ? LIVE.rtt / 2000 : 0);
  if (m.id !== P.current) {
    const meta = pickMeta(m.meta);
    if (!meta || meta.id !== m.id || typeof meta.title !== 'string') return;
    register([meta]);
    await api('/api/remember', { method: 'POST', body: { meta: [meta] } }).catch(() => {});
    // While it loads, ignore this phone's own play/seek events (they're ours, not the user's).
    LIVE.awaiting = m.playing ? m.id : null;
    LIVE.holding = false;
    LIVE.target = { pos, playing: !!m.playing, buf: !!m.buf, at: Date.now() };
    quiet();
    P.list = [m.id]; P.order = [0]; P.pos = 0; P.ctx = { type: 'live', id: 'live', name: `Listening with ${LIVE.friend}`, href: '#/together' };
    load(m.id, !!m.playing, pos);
    renderQueue();
    if (m.playing) setTimeout(() => { if (P.current === m.id && audio.paused && !audio.error) toast(`${LIVE.friend} is playing a song. Tap ▶ to listen along.`, 5000); }, 15000);
    clearTimeout(LIVE.awaitTimer);
    // If their side never starts (e.g. the song failed there), stop waiting and just play.
    LIVE.awaitTimer = setTimeout(() => {
      if (LIVE.awaiting !== m.id) return;
      LIVE.awaiting = null;
      if (LIVE.holding) { LIVE.holding = false; quiet(); audio.play().catch(() => {}); }
    }, 30000);
    return;
  }
  if (LIVE.awaiting === m.id) {
    LIVE.target = { pos, playing: !!m.playing, buf: !!m.buf, at: Date.now() };
    // We were waiting for them to start: go together.
    if (LIVE.holding && !m.buf) {
      LIVE.holding = false; LIVE.awaiting = null;
      quiet();
      audio.currentTime = pos;
      if (m.playing) audio.play().catch(() => {});
    }
    return;
  }
  if (m.buf) return; // their position isn't moving yet
  quiet();
  if (Math.abs((audio.currentTime || 0) - pos) > 2) audio.currentTime = pos;
  if (m.playing && audio.paused) audio.play().catch(() => {});
  if (!m.playing && !audio.paused) audio.pause();
}

function setupChannel(ch) {
  LIVE.ch = ch;
  ch.onopen = () => {
    LIVE.status = 'connected';
    LIVE.leader = false;
    send({ k: 'hello', n: myName() || 'Your friend', playing: !!P.current && !audio.paused });
    // Keep in step: whoever is in control sends their position every few seconds.
    LIVE.timers.push(setInterval(() => { if (LIVE.leader) sendState('tick'); }, 4000));
    LIVE.timers.push(setInterval(() => send({ k: 'ping', at: Date.now() }), 10000));
    toast(`Connected with ${LIVE.friend || 'your friend'}`);
    liveUi();
  };
  ch.onclose = () => { if (LIVE.ch === ch) liveReset(`${LIVE.friend || 'Your friend'} left the session`); };
  ch.onmessage = (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.k === 'hello') {
      LIVE.friend = String(m.n || LIVE.friend || 'Friend').slice(0, 40);
      // Whoever is already playing goes first; if both are, the person who started does.
      const mine = !!P.current && !audio.paused;
      if (mine && (LIVE.role === 'host' || !m.playing)) { LIVE.leader = true; sendState(); }
      liveUi();
    } else if (m.k === 'state' || m.k === 'tick') applyState(m);
    else if (m.k === 'local') { LIVE.leader = false; quiet(); audio.pause(); toast(`${LIVE.friend} is playing "${String(m.title).slice(0, 60)}" from their own files, which can't play here.`, 4000); }
    else if (m.k === 'ping') send({ k: 'pong', at: m.at });
    else if (m.k === 'pong' && typeof m.at === 'number') LIVE.rtt = Math.min(5000, Math.max(0, Date.now() - m.at));
  };
  if (ch.readyState === 'open') ch.onopen();
}

// Small "Listening with …" badge in the player bar
const badge = document.createElement('button');
badge.className = 'live-badge'; badge.hidden = true; badge.title = 'Listen together';
badge.onclick = () => { location.hash = '#/together'; };
$('.extras').prepend(badge);
function liveUi() {
  badge.hidden = LIVE.status !== 'connected';
  badge.innerHTML = `<span class="dot"></span>${esc(LIVE.friend || 'Friend')}`;
  if (route.name === 'together') render();
}

views.together = function () {
  const s = LIVE.status;
  after(() => {
    const on = (id, fn) => { const el = $('#' + id); if (el) el.onclick = fn; };
    on('liveStart', () => { unlockAudio(); liveStart().catch((e) => { toast(e.message, 4000); liveReset(); }); });
    on('liveJoinBtn', async () => {
      const v = $('#liveInvite').value;
      if (!v.trim()) return toast("Paste your friend's invite code first.");
      unlockAudio();
      try { await liveJoin(v); } catch (e) { toast(e.message, 4000); liveReset(); }
    });
    on('liveConnect', async () => {
      const v = $('#liveReply').value;
      if (!v.trim()) return toast("Paste your friend's reply code first.");
      try { await liveFinish(v); } catch (e) { toast(e.message, 4000); }
    });
    on('copyInvite', (e) => copyOrShare(LIVE.invite, e.currentTarget));
    on('copyReply', (e) => copyOrShare(LIVE.reply, e.currentTarget));
    bindShare('shareInvite', () => LIVE.invite);
    bindShare('shareReply', () => LIVE.reply);
    on('liveCancel', () => liveReset());
    on('liveLeave', () => liveReset());
    const n = $('#liveName');
    if (n) n.onchange = () => saveName(n.value);
    $$('.code-box[readonly]', view).forEach((t) => { t.onfocus = () => t.select(); });
  });
  const nameField = `<label class="field">Your name<input id="liveName" class="input" maxlength="40" placeholder="So your friend knows it's you" value="${esc(myName())}"></label>`;
  let body;
  if (s === 'connected') {
    const t = T(P.current);
    body = `<section class="box live-on"><h3><span class="dot"></span>Listening with ${esc(LIVE.friend)}</h3>
      <p>Whatever either of you plays, pauses, skips or seeks happens on both phones.${t ? ` Now: <b>${esc(t.title)}</b> by ${esc(t.artist)}.` : ' Pick a song to start.'}</p>
      <p class="hint">Each phone streams the song from its own Vybe, so you may be a second or two apart.</p>
      <div class="row-btns"><a class="pill-btn" href="#/search">Find a song</a><button class="pill-btn ghost" id="liveLeave">Leave</button></div></section>`;
  } else if (s === 'inviting' || (s === 'connecting' && LIVE.role === 'host')) {
    body = `<section class="box"><h3><span class="step">1</span>Send this invite code to your friend</h3>
        ${LIVE.invite ? `<textarea class="code-box" rows="3" readonly>${esc(LIVE.invite)}</textarea>
        <div class="row-btns"><button class="pill-btn" id="copyInvite">Copy code</button>${shareBtn('shareInvite')}</div>` : '<p class="hint">Making your code…</p>'}
        <p class="hint">They open <b>Listen together</b> in their Vybe, choose <b>Join</b> and paste it. Keep this page open.</p></section>
      <section class="box"><h3><span class="step">2</span>Paste the reply code they send back</h3>
        <textarea id="liveReply" class="code-box" rows="3" placeholder="Paste the reply code (starts with VYBE-LIVE-)"></textarea>
        <div class="row-btns"><button class="pill-btn" id="liveConnect">${s === 'connecting' ? 'Connecting…' : 'Connect'}</button><button class="pill-btn ghost" id="liveCancel">Cancel</button></div></section>`;
  } else if (s === 'replying' || (s === 'connecting' && LIVE.role === 'guest')) {
    body = `<section class="box"><h3><span class="step">2</span>Send this reply code back to ${esc(LIVE.friend)}</h3>
      ${LIVE.reply ? `<textarea class="code-box" rows="3" readonly>${esc(LIVE.reply)}</textarea>
      <div class="row-btns"><button class="pill-btn" id="copyReply">Copy code</button>${shareBtn('shareReply')}<button class="pill-btn ghost" id="liveCancel">Cancel</button></div>
      <p class="hint">You'll connect as soon as ${esc(LIVE.friend)} pastes it. Keep this page open.</p>` : '<p class="hint">Making your reply code…</p>'}</section>`;
  } else {
    body = `<div class="blend-steps">
      <section class="box"><h3>Start a session</h3>
        <p class="hint">You get an invite code to send your friend. They send a reply code back.</p>
        ${nameField}
        <div class="row-btns"><button class="pill-btn" id="liveStart">Start</button></div></section>
      <section class="box"><h3>Join a friend</h3>
        <p class="hint">Paste the invite code your friend sent you.</p>
        <textarea id="liveInvite" class="code-box" rows="3" placeholder="Paste the invite code (starts with VYBE-LIVE-)"></textarea>
        <div class="row-btns"><button class="pill-btn" id="liveJoinBtn">Join</button></div></section></div>`;
  }
  return `<h1 class="page-title">Listen together</h1>
    <p class="lead">Play the same songs at the same time with a friend, each on your own Vybe. Your phones connect directly; you swap two codes in any chat app to set it up.</p>
    ${body}
    <p class="hint small">Works best on Wi-Fi. Some mobile networks block direct connections between phones; if it can't connect, try again on Wi-Fi. Free public STUN servers (Google, Cloudflare) are used only to find a route between the phones.</p>`;
};
