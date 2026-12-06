// Inside the Android app: tell the app what's playing (for its notification, lock screen and
// headphone buttons), and take its play/pause/next/previous commands. Does nothing in a
// normal browser. Loaded after app.js.

// Commands from the notification / lock screen / headphones.
window.vybeRemote = (cmd) => {
  if (cmd === 'play') { if (P.current) audio.play().catch(() => {}); else togglePlay(); }
  else if (cmd === 'pause') audio.pause();
  else if (cmd === 'next') next();
  else if (cmd === 'prev') prev();
  else if (cmd.startsWith('seekby:')) { const s = Number(cmd.slice(7)); if (isFinite(s) && isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration - 1, audio.currentTime + s)); }
  else if (cmd.startsWith('seek:')) { const s = Number(cmd.slice(5)); if (isFinite(s)) audio.currentTime = s; }
};

if (window.VybeAndroid) {
  let last = '';
  const report = () => {
    const t = T(P.current);
    const info = {
      title: t?.title || '', artist: t?.artist || '',
      cover: t?.cover ? new URL(t.cover, location.href).href : '',
      playing: !audio.paused,
      duration: (isFinite(audio.duration) && audio.duration) || t?.duration || 0,
      position: audio.currentTime || 0,
    };
    // the position changes every second; only resend it with something else, or every 10s
    const key = JSON.stringify({ ...info, position: Math.floor(info.position / 10) });
    if (key === last) return;
    last = key;
    window.VybeAndroid.nowPlaying(JSON.stringify(info));
  };
  ['play', 'pause', 'playing', 'loadedmetadata', 'seeked', 'ended'].forEach((ev) => audio.addEventListener(ev, report));
  audio.addEventListener('timeupdate', report);
  window.addEventListener('vybe:load', () => setTimeout(report, 0));
  document.documentElement.classList.add('in-app');
}
