// Backup and restore, so reinstalling Vybe doesn't lose your likes, playlists and history.
//  • Phone: Vybe keeps a copy in Downloads/Vybe ("Vybe backup.json"), refreshed when you
//    open or leave Vybe if anything changed. After reinstalling, Vybe offers to restore it (Android asks you
//    to pick the file). Android's own backup to your Google account also brings it back.
//  • Anywhere: Settings → Save a backup / Restore from a backup.
const backup = {
  phone: () => !!window.VybeAndroid?.saveBackup,
  // Nothing worth restoring here yet (a fresh install).
  empty: () => !D.likes.size && !D.playlists.length && !(D.history || []).length,
  async auto(force = false) {
    if (!backup.phone()) return;
    if (!force && Date.now() - store.get('backup.at', 0) < 60e3) return;
    try {
      const b = await api('/api/backup', { timeout: 30000 });
      if (!b.counts?.total) return; // never replace a good backup with an empty one
      // Only when something changed since the last copy.
      const s = b.state || {};
      const sig = [JSON.stringify(b.counts), s.history?.[0]?.at, s.listens?.[0]?.at, (s.playlists || []).map((p) => `${p.name}:${p.tracks.length}`).join(), (s.likes || []).slice(0, 3).join(), s.profile?.name].join('|');
      if (!force && sig === store.get('backup.sig', '')) return;
      if (VybeAndroid.saveBackup(JSON.stringify(b))) { store.set('backup.at', Date.now()); store.set('backup.sig', sig); }
    } catch {}
  },
  async save() {
    if (backup.phone()) {
      const b = await api('/api/backup', { timeout: 30000 });
      // Android asks where to keep it (Google Drive, Downloads…).
      VybeAndroid.exportBackup(JSON.stringify(b), `Vybe backup ${new Date().toISOString().slice(0, 10)}.json`);
      backup.auto(true);
    } else {
      const a = document.createElement('a');
      a.href = '/api/backup?download=1';
      a.download = '';
      document.body.appendChild(a); a.click(); a.remove();
    }
  },
  pick() {
    if (window.VybeAndroid?.pickBackup) return VybeAndroid.pickBackup();
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = async () => { const f = input.files[0]; if (f) window.vybeRestoreFile(await f.text()); };
    input.click();
  },
};

const fmtDay = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

// The picked file's text (from the phone app or the file input): show what's in it, then add it.
window.vybeRestoreFile = (text) => {
  let b;
  try { b = JSON.parse(text); } catch { return toast("That file isn't a Vybe backup."); }
  if (b?.app !== 'vybe' || b.kind !== 'backup') return toast("That file isn't a Vybe backup.");
  const c = b.counts || {};
  const m = $('#modal');
  m.innerHTML = `<form class="modal"><h3>Restore this backup?</h3>
    <p class="hint">From ${esc(fmtDay(b.at || Date.now()))}: ${plural(c.likes || 0, 'liked song')}, ${plural(c.playlists || 0, 'playlist')}, ${plural(c.plays || 0, 'play')}${c.blends ? `, ${plural(c.blends, 'Blend')}` : ''}.</p>
    <p class="fine">It's added to what you have now, so nothing here is lost.</p>
    <div class="row"><button type="button" class="pill-btn ghost" data-close>Cancel</button><button class="pill-btn">Restore</button></div></form>`;
  m.hidden = false;
  const f = $('form', m);
  $('[data-close]', m).onclick = () => { m.hidden = true; };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button:not([data-close])', f); btn.disabled = true; btn.textContent = 'Restoring…';
    try {
      const r = await api('/api/restore', { method: 'POST', body: { backup: b }, timeout: 60000 });
      store.set('backup.restored', true);
      m.hidden = true;
      toast(`Restored: ${plural(r.counts.likes, 'liked song')}, ${plural(r.counts.playlists, 'playlist')}`, 4000);
      setTimeout(() => location.reload(), 1200);
    } catch (err) { toast(err.message, 4500); btn.disabled = false; btn.textContent = 'Restore'; }
  };
};
window.vybeBackupSaved = (ok, where) => toast(ok ? `Backup saved${where ? ' to ' + where : ''}` : "Couldn't save the backup", 3500);

// In Settings.
window.vybeBackupSetting = () => {
  after(() => {
    $('#backupSave').onclick = () => backup.save().catch((e) => toast(e.message, 4000));
    $('#backupPick').onclick = () => backup.pick();
  });
  const last = store.get('backup.at', 0);
  const auto = backup.phone() ? ` Vybe also keeps a copy in <b>Downloads/Vybe</b> on your phone${last ? ` (updated ${esc(ago(last))})` : ''}, so reinstalling brings everything back.` : '';
  return `<div class="set-row"><span><b>Backup</b><small>Your likes, playlists, listening history and Blends.${auto}</small></span>
    <span class="set-btns"><button class="pill-btn ghost small" id="backupSave">Save a backup</button><button class="pill-btn ghost small" id="backupPick">Restore</button></span></div>`;
};

// On a fresh install: offer to bring back what you had (in the welcome card).
window.vybeRestoreOffer = () => (backup.empty() && !store.get('backup.restored', false)
  ? `<button type="button" class="restore-offer" data-restore>${ico('folder')}<span><b>Used Vybe before?</b><small>Restore your likes and playlists from a backup</small></span></button>`
  : '');
document.addEventListener('click', (e) => {
  if (e.target.closest?.('[data-restore]')) backup.pick();
});

// Keep the phone's copy fresh: when Vybe opens and when you switch away from it.
(function startBackup() {
  if (!D.profile) return setTimeout(startBackup, 500);
  setTimeout(() => backup.auto(), 15000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) backup.auto(); });
})();
