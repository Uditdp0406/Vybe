# Vybe

A personal music player that runs on your own computer or your Android phone, with a "night glow" look: frosted-glass panels and a soft background glow that takes its colour from whatever is playing. Search any song, open any artist or album, see what's trending, then press play.

- **Catalog** (search, charts, albums, artists, artwork) comes from Apple's free public iTunes/Apple Music data. When Apple's chart server is slow or down, the top songs come from Spotify's Top 50 for your country instead, and the last charts Vybe got are kept, so Home opens with charts straight away.
- **Audio** is pulled from YouTube on demand: when you press play, the server uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) to find the best-matching upload for that song. It asks YouTube Music for the label's official studio recording first (the same master Spotify and Apple play, at the album's length), rather than a music or lyric video, which often adds intros, dialogue or a film mix; songs found as YouTube videos switch to the studio recording too when there's a sure match. Otherwise it searches YouTube, preferring "Topic" uploads and skipping live, cover and remix versions. It takes YouTube's best audio (Opus, about 130-160 kbps, never the low-bitrate copies) and downloads the whole song (~4 MB) into memory in about a second, then plays it from there, so a shaky connection doesn't make it buffer. The next song in your queue is downloaded ahead of time and starts instantly. If a song does break off, Vybe reconnects and carries on from the same second instead of skipping it.
- Optionally, your own music files are mixed in too (see *Local files* below).

It's for personal use: there's no account, no cloud and nothing to deploy. Note that streaming from YouTube this way is against YouTube's Terms of Service, so keep it to yourself.

## Download

**Android:** get the latest `Vybe-x.y.apk` from the [Releases page](https://github.com/Uditdp0406/Vybe/releases), open it on your phone, and allow installing from that app when Android asks. Each release lists what's new. See *Android app* below for how it works.

**Computer:** follow the quick start below.

## Quick start

You need [Node.js](https://nodejs.org) 18 or newer and an internet connection.

```bash
npm install
npm start
```

Open **http://localhost:4848**.

On first start Vybe downloads the `yt-dlp` program into `bin/` (one time, about 25 MB to download, 40 MB unpacked) and checks daily for a newer version, because YouTube changes often. It uses yt-dlp's unpacked "folder" build, which starts about 2 seconds faster per song than the single-file version. On platforms without one, it falls back to the single file. If you'd rather use your own copy, set `YTDLP_PATH=/path/to/yt-dlp`.

Pick your country with the dropdown on Home: it controls the charts and which catalog you search. You can also set a default with `"country": "IN"` in `config.json` (copy `config.example.json`).

### If a song won't play

- The first play of a song takes about 4 seconds while it's matched on YouTube. Resting the pointer on a song starts this early. After that it's cached (also across restarts, for a few hours), and the next song in the queue is prepared in advance.
- If it keeps failing, yt-dlp is probably out of date: delete the `bin/` folder and restart Vybe to fetch the latest version.
- Wrong version of a song? Right-click it and choose **Open on YouTube** to see what was matched. The *From YouTube* section of search lets you play an exact upload.

## Local files (optional)

You can also play your own files (MP3, FLAC, M4A/AAC, OGG/Opus, WAV, AIFF, WebM). Put them in the `music/` folder, or point `musicDirs` in `config.json` at existing folders, then click **Rescan files**. They show up under **Local files** and in search.

## Features

- Home with top songs and popular albums for your country, recently played, your top tracks and playlists
- Search across songs, artists and albums (plus raw YouTube results) from the full-width bar at the top of every page, with browse categories. Spelling mistakes are fixed for you ("arjit singh kesriya" shows *Showing results for arijit singh kesariya*; put words in "quotes" to search exactly what you typed). The original song comes before its remixes, lofi, sped-up and vocals-only versions, and when Apple only has other versions of a song (like Alfaaz), the original is taken from YouTube and shown first
- Artist pages (popular songs, albums, singles and EPs) and album pages
- Liked Songs, plus local Songs, Albums and Artists views
- **Your library** (the Library chip, or Playlists in the sidebar): Liked Songs and all your playlists in one place
- Playlists: create (you name it first), rename, describe, delete, drag songs onto them in the sidebar, drag to reorder
- **Download songs** to play them offline: **Download** in a song's ••• menu or on the Now Playing page, or **Download all** in a playlist or album's ••• menu. Downloaded songs (AAC .m4a with artwork, in `data/downloads`) play from the saved file with no internet, have a small green mark, and are listed under **Downloads** (a chip and a tile on Home, the sidebar, and Your library)
- **Import from Spotify**: paste a public Spotify playlist (or album) link in Your library and it becomes a Vybe playlist, up to 100 songs. Each song plays like any other: Vybe finds it on YouTube when you press play
- Queue panel, *Play next* and *Add to queue*, shuffle, repeat all / repeat one
- Remembers your queue, position, volume, shuffle and repeat between sessions
- OS media keys and lock-screen controls (Media Session API)
- Multi-select rows (Shift/Ctrl/Cmd-click, Ctrl/Cmd+A), right-click menus
- Fits any screen: small and large phones (also sideways and with big system fonts), tablets and wide monitors. On phones a tab bar at the bottom (Home · Search · Library · Settings) takes you anywhere, and **Your library** gathers Liked Songs, Downloads, Local files, Charts, Blend, Listen together and your playlists
- Lyrics that follow the song, in English letters or the song's own script
- Recommendations from your listening, steerable by mood; autoplay and song radio
- Blend: a shared playlist mixed from your taste and a friend's
- Listen together: play in sync with a friend, phone to phone

### Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play / pause |
| ← / → | Seek 5s |
| Shift + ← / → | Previous / next track |
| ↑ / ↓ | Volume |
| S / R / M | Shuffle / repeat / mute |
| L | Like the current song |
| Q | Toggle the queue |
| Y | Show or hide lyrics |
| / or Ctrl+K | Search |

## Listening on your phone (optional)

By default Vybe only listens on `127.0.0.1`, so only your computer can reach it. To play from your phone on the **same home Wi‑Fi**, set `"host": "0.0.0.0"` in `config.json` (or run `HOST=0.0.0.0 npm start`). Then open `http://<your-computer's-LAN-IP>:4848` on the phone. There's no login, so don't do this on public networks.

## Now Playing and lyrics

Tap the song in the player (on a phone, anywhere on the player) to open **Now Playing**: big artwork, the controls, the lyrics following the song, and what's up next. The lyrics button (or **Y**) opens it at the lyrics. In the lyrics, the current line lights up and the text scrolls along; tap any line to jump there. On Android, Back closes the page.

- Lyrics come from [LRCLIB](https://lrclib.net), a free, open lyrics database. A dot on the lyrics button means the song has timed lyrics.
- **Which script you see:** Hindi songs show in Hindi (Devanagari), or in English letters if no Hindi version exists. English songs show in English. Songs in every other language (Punjabi, Tamil, Telugu, Bengali, Kannada, Malayalam, Korean, Japanese kana…) show in English letters: a version someone wrote if LRCLIB has one, otherwise Vybe spells them out itself. Hindi film songs that mix Hindi and Punjabi lines read fully in Hindi.
- The **अ → Aa** button switches a song to its other version; Vybe remembers it for that song. Lyrics in Chinese characters, Japanese kanji, Urdu/Arabic or Thai can't be spelled out reliably, so they stay as they are.
- Each song plays from a YouTube upload, and some uploads have an intro the album version doesn't, so the words can run early. Nudge them with **−** / **+**; Vybe remembers the fix for that song.
- Songs without timed lyrics show the plain text if there is any.

## Recommendations that follow your vibe

Home shows **Your vibe right now** (or *Your evening vibe*, etc.), **Because you played …** and **Discover something new**. Tap a **mood** (Chill, Party, Romantic, Sad, Workout, Focus) and/or a **genre** (Bollywood, Punjabi, English pop, Hip-hop, Desi hip-hop, Indie, Lo-fi, Sufi, Retro, EDM, K-pop, Tamil & Telugu) to steer them; they combine, so Chill + Punjabi gives chill Punjabi songs. **Auto** goes by your listening alone.

What Vybe learns from, all kept in `data/state.json` on your computer:

- songs you play to the end (it likes those) and songs you skip within the first 30 seconds (it learns from those too)
- likes, and **Not interested** in a song's ••• menu (it won't suggest that song again, and goes easier on that artist)
- what you play at different times of day (night, morning, afternoon, evening)
- what you've played in the last hour or so, so suggestions follow your current mood

Recent listening counts more than old listening. Songs your friend picks during *Listen together* don't count as your taste.

For your own vibe, new songs come from YouTube Mixes (songs people play together, which captures mood and energy much better than genre tags) started from favourites by *different* artists, plus your favourite artists' popular songs. For a mood or genre, they come from playlists people made for it (like "chill punjabi songs", in the languages you listen to); a song found in several of those playlists ranks higher, and your taste only nudges the picks. Every list has at most two songs per artist (counting every credited artist, producers included) and only a share from artists you already play, so one favourite can't take over. Compilations, live versions, covers and remixes are filtered out unless your mood asks for them. Uploads by film labels (T-Series, Zee, Sony…) are matched to the catalog song so you see the real singers; uploads with Hindi-script titles can't be matched and keep the label's name. If YouTube changes its Mix page, Vybe falls back to yt-dlp (a few seconds slower).

Your **Blend** taste code uses the same learning, so skipped and "Not interested" songs stay out of it.

**Autoplay:** when your queue runs out, Vybe keeps playing similar songs. It follows the song playing now: start an English song in the middle of a Hindi session and what comes next switches to English too. Turn it off with the switch in the Queue panel. You can also start a **radio** from any song's ••• menu.

## Blend with a friend

Mix your taste with a friend's into one shared playlist. You each run your own Vybe; there's no shared server.

1. Open **Blend**, add your name, tap **Copy code** and send the code (it starts with `VYBE-TASTE-`) to your friend in any chat app.
2. Paste the code your friend sends you and tap **Create Blend**.

**The match score** compares four things, each from 0 to 100%: the artists you both play (counts most), songs you both love, genres, and the languages you listen in (Hindi and Punjabi count as close, so do Korean and Japanese). It shows the breakdown, the artists you share and a one-line verdict, and you both see the same number. With only a few songs on either side it says so and stays near the middle until there's more to go on.

**The playlist** starts with songs you both love, then takes fair turns between your favourites and theirs, picking first the ones the other person is most likely to enjoy. Every few songs there's one **new for you both**: songs that go with what you both play that neither of you has played yet (tap **New picks** for fresh ones). No artist takes over, and songs you marked "Not interested" stay out. On phones each song shows whose it is.

It's built from your likes and what you play most, and it updates as *you* listen; to pick up changes in your friend's taste, ask them for a new code (**•••** → *Update their taste*). Codes from older Vybe versions still work, and older versions can read new codes.

## Listen together

Play the same songs at the same moment as a friend, each on your own Vybe. Whoever plays, pauses, skips or seeks, it happens on both phones.

1. One of you opens **Listen together**, taps **Start** and sends the invite code (`VYBE-LIVE-…`) to the other.
2. The other taps **Join**, pastes it, and sends back the reply code it shows.
3. The first person pastes the reply and taps **Connect**.

The two browsers connect directly to each other (WebRTC). Free public STUN servers from Google and Cloudflare are used only to help the phones find a route to each other; no music, codes or messages pass through them. A few things to know:

- Each phone still plays through its own Vybe, so each of you needs your phone on the same Wi-Fi as your own Vybe computer (see *Listening on your phone* below).
- Some networks block direct connections. If it won't connect, try again on a different Wi-Fi.
- Keep the Vybe page open; reloading it ends the session.
- Songs from your own music files can't be shared, since your friend's Vybe doesn't have them.

To try both features on one computer, run a second copy with its own data: `PORT=4849 VYBE_DATA=./data-friend npm start`.

## Android app (no computer needed)

`android/` builds Vybe as a standalone Android app: the phone runs everything itself.

- **Vybe's own server** runs inside the app on Node.js for Android ([nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile)), so search, recommendations, Blend, Listen together and lyrics all work the same.
- **yt-dlp is replaced by [NewPipeExtractor](https://github.com/TeamNewPipe/NewPipeExtractor)** (the library behind the NewPipe app), which finds the audio for each song. `online.js` uses it whenever `VYBE_EXTRACTOR` is set.
- **The same UI** runs full screen, with play/pause/next/previous in the notification, on the lock screen and on headphones, and keeps playing with the screen off. Earbud and headset buttons work too: press once to play or pause, twice for the next song, three times for the previous one (earbuds with their own next/previous gestures work as they are).
- **Updates from inside the app:** Vybe checks GitHub Releases when it opens and when you come back to it (at most every 20 minutes). When there's a newer version it shows a banner (and a notification); **Update** downloads the APK, checks it's a newer Vybe, and opens Android's installer. The first time, Android asks you to allow Vybe to install apps. You can also check from **Settings → Check for updates**.
- **Downloads** are also copied to the phone's **Music/Vybe** folder (Android 10+), so other music apps can play them. Turn that off in Settings.
- **Songs already on the phone** show up in **Local files**: tap **Allow** there once (Android's "Music and audio" permission) and Vybe lists every song stored on the phone, in any folder (Music, Download, WhatsApp Audio…), from Android's media library. Ringtones and notification sounds are left out. **Rescan** picks up songs you add later.

To install, copy the latest `dist/Vybe-*.apk` to your phone, open it, and allow installing from that app when Android asks. Your likes, playlists and listening history on the phone are separate from the ones on your computer.

To build it yourself you need JDK 17, the Android SDK (platform 35, build-tools 35, NDK 27.2.12479018, CMake 3.31.4) and [nodejs-mobile-v18.20.4-android.zip](https://github.com/nodejs-mobile/nodejs-mobile/releases/tag/v18.20.4) unpacked to `%LOCALAPPDATA%\vybe-build\libnode` (or set `VYBE_LIBNODE`). Run `npm install` in the repo first, then:

```bash
cd android
gradle :app:assembleRelease
```

The extractor can also run on a computer for testing: `gradle :extractor:run --args="4900"`, then start Vybe with `VYBE_EXTRACTOR=http://127.0.0.1:4900`.

Every release must be signed with the same key, or phones refuse the update. The build uses this computer's Android debug key (`%USERPROFILE%\.android\debug.keystore`, backed up outside the repo); on another computer pass `-Pvybe.keystore=path\to\the.keystore`. Never put the key in the repo.

## Where your data lives

Playlists, likes, play history, info about songs you've saved, and the local library cache are stored in `data/` as plain JSON.

**Backups.** *Settings → Backup* saves a backup file (likes, playlists, listening history, Not interested, Blends and your name) and restores one; restoring adds to what you have, so nothing is lost and restoring twice is harmless. On a phone, Vybe also:
- keeps a copy in **Downloads/Vybe/Vybe backup.json**, updated when you open or leave Vybe if anything changed. Files there stay when the app is uninstalled, so after reinstalling, the welcome card's **Used Vybe before?** opens it.
- lets Android back it up to your Google account (only that data, not downloaded songs, so it stays under Android's 25 MB limit). Reinstalling then brings it back on its own, if backup is on in your phone's settings.

Downloaded songs aren't in backups (they're big); download them again after reinstalling. Deleting `data/library.json` forces a full rescan. `data/mixes.json`, `streams.json`, `resolved.json` and `lyrics.json` are only caches (YouTube Mixes, audio links, which YouTube upload is which catalog song, and lyrics); deleting them is safe.

## Usage info (what's shared)

On first launch Vybe asks what to call you and explains what it shares. If you leave sharing on, the app sends Vybe's developer one small check-in a day (and when you change your name) with: your name if you gave one, a random ID made for this install, the app version, your phone's brand, model and Android version (or your computer's OS), and the country you picked in Vybe. That's how the developer counts how many people use the app. It never sends what you play, search, like or save.

You can change your name or turn sharing off at any time in **Settings**. Turning it off also deletes what was shared. The counter lives in [`stats-server/`](stats-server/) if you want to see exactly what it stores.
