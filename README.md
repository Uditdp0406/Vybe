# Vybe

A personal, Spotify-style music player for **your own music files**. It runs on your computer only: there's no account, no cloud and nothing to deploy.

## Quick start

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

Open **http://localhost:4848**.

## Adding music

Copy your files (MP3, FLAC, M4A/AAC, OGG/Opus, WAV, AIFF, WebM) into the `music/` folder, then click **Rescan**. Any folder layout works. `Artist/Album/01 Song.mp3` gives the nicest result.

To use a folder you already have (like `~/Music`) instead of copying:

```bash
cp config.example.json config.json   # then edit "musicDirs"
```

or set it for one run: `MUSIC_DIR=~/Music npm start` (separate several folders with `:` on macOS/Linux, `;` on Windows).

- Titles, artists, albums, track numbers and genres come from the files' tags. Untagged files fall back to the file name (`Artist - Title.mp3`) and folder name.
- Album art comes from the embedded cover, or from `cover.jpg` / `folder.jpg` in the album folder.
- Rescans are incremental, so only new or changed files are read again.

## Features

- Home with recently played, top tracks, recently added, favourite artists and Rediscover
- Album, artist, genre, Songs (sortable) and Liked Songs pages
- Search across songs, artists, albums and playlists, plus browse-by-genre
- Playlists: create, rename, describe, delete, drag songs onto them in the sidebar, drag to reorder
- Queue panel, *Play next* and *Add to queue*, shuffle, repeat all / repeat one
- Remembers your queue, position, volume, shuffle and repeat between sessions
- OS media keys and lock-screen controls (Media Session API)
- Multi-select rows (Shift/Ctrl/Cmd-click, Ctrl/Cmd+A), right-click menus
- Works on a phone-sized screen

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
| / or Ctrl+K | Search |

## Listening on your phone (optional)

By default Vybe only listens on `127.0.0.1`, so only your computer can reach it. To play from your phone on the **same home Wi‑Fi**, set `"host": "0.0.0.0"` in `config.json` (or run `HOST=0.0.0.0 npm start`). Then open `http://<your-computer's-LAN-IP>:4848` on the phone. There's no login, so don't do this on public networks.

## Where your data lives

Playlists, likes, play counts and the library cache are stored in `data/` as plain JSON. Back that folder up if you care about your playlists. Deleting `data/library.json` forces a full rescan.
