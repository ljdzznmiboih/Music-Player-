# Glass Player — Offline MP3 Player (PWA)

Works just like your Study Tracker app: zero Flutter or Android Studio needed. Host it on **GitHub Pages**, open it on your phone, tap **Add to Home Screen** (or wrap it in an `.apk`), and it works **100% offline**.

## Deploy in 1 Minute
1. Create a new public GitHub repo (e.g. `Glass-Player`).
2. Upload all 6 files (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon.svg`) and tap **Commit changes**.
3. Go to **Settings → Pages → Source: Deploy from branch (`main` / root) → Save**.
4. Open your GitHub Pages link on your phone and tap **Add to Home Screen**.

## Features Included
- **100% Offline Storage:** Import `.mp3`, `.m4a`, `.wav`, or `.flac` files once—they are saved persistently in IndexedDB on your device.
- **Built-in ID3v2 Reader:** Extracts song title, artist, album, and embedded cover art offline with zero external libraries.
- **iOS 26 Liquid Glass UI:** Tuned to deep navy (`#010308`), subtle orbs (`0.05` opacity, `52px` blur), `7px` glass blur with `brightness(1.5)`, and crisp `0.5px` hairline borders—with an on/off toggle in Settings.
- **Theme Mode, Color Themes & Accent Picker:** Switch between Dark, Light, or System; pick from 6 color theme palettes; and choose preset or custom accent colors. Everything persists across refreshes.
- **Playlists, Favorites & Recently Played** + instant search.
- **5-Band Equalizer** (Web Audio API), **Playback Speed** (`0.5×–2.0×`), **Volume/Mute**, and **Crossfade** (`0–12s`).
- **Shuffle, Repeat (Off / All / One), and Up Next Queue**.
- **Lock Screen & Headphone Controls** via the Media Session API.
- **Keyboard Shortcuts:** `Space` Play/Pause, `←/→` Prev/Next, `Shift+←/→` Seek ±10s, `S` Shuffle, `R` Repeat, `F` Favorite, `M` Mute, `/` Search.
