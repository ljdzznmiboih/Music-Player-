/* Glass Player — Offline MP3 Player PWA (Zero external dependencies) */
(() => {
  'use strict';

  // ---- Constants ----
  const DB_NAME = 'glass_mp3_db_v1';
  const DB_STORE = 'tracks';
  const KEYS = {
    glass: 'glass_player_liquid_glass',
    themeMode: 'glass_player_theme_mode',
    palette: 'glass_player_palette',
    accent: 'glass_player_accent',
    favorites: 'glass_player_favorites',
    recents: 'glass_player_recents',
    playlists: 'glass_player_playlists',
    crossfade: 'glass_player_crossfade',
    speed: 'glass_player_speed',
    volume: 'glass_player_volume',
    eqPreset: 'glass_player_eq_preset',
    eqGains: 'glass_player_eq_gains',
  };

  const PALETTES = [
    { id: 'midnight', name: 'Midnight', swatch: 'linear-gradient(135deg,#0a84ff,#bf5af2)' },
    { id: 'emerald', name: 'Emerald', swatch: 'linear-gradient(135deg,#30d158,#00c7be)' },
    { id: 'violet', name: 'Violet', swatch: 'linear-gradient(135deg,#bf5af2,#ff375f)' },
    { id: 'rose', name: 'Rose', swatch: 'linear-gradient(135deg,#ff375f,#ff9f0a)' },
    { id: 'amber', name: 'Amber', swatch: 'linear-gradient(135deg,#ff9f0a,#ffd60a)' },
    { id: 'slate', name: 'Slate', swatch: 'linear-gradient(135deg,#64d2ff,#5e5ce6)' },
  ];

  const ACCENT_SWATCHES = ['#5ac8fa', '#0a84ff', '#30d158', '#00c7be', '#bf5af2', '#ff375f', '#ff9f0a', '#ffd60a'];

  const EQ_FREQS = [60, 230, 910, 3600, 14000];
  const EQ_LABELS = ['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'];
  const EQ_PRESETS = {
    Flat: [0, 0, 0, 0, 0],
    'Bass Boost': [6, 4, 0, -1, 0],
    Vocal: [-2, 0, 4, 3, -1],
    Electronic: [5, 2, -1, 3, 5],
    Acoustic: [3, 2, 1, 2, 3],
    'Late Night': [-3, -1, 2, 1, -2],
  };

  // ---- State ----
  const state = {
    tracks: [],          // metadata from IndexedDB (without heavy audio blob in memory)
    favorites: new Set(readJSON(KEYS.favorites, [])),
    recents: readJSON(KEYS.recents, []),
    playlists: readJSON(KEYS.playlists, []),
    queue: [],           // track IDs
    currentIndex: -1,
    filter: 'all',
    search: '',
    shuffle: false,
    repeat: 'off',       // off | all | one
    activePlaylistId: null,
    pickerTrackId: null,
    currentObjectUrl: null,
    nextObjectUrl: null,
    volume: parseFloat(localStorage.getItem(KEYS.volume) ?? '1'),
    preMuteVolume: 1,
    speed: parseFloat(localStorage.getItem(KEYS.speed) ?? '1'),
    crossfade: parseFloat(localStorage.getItem(KEYS.crossfade) ?? '0'),
    eqPreset: localStorage.getItem(KEYS.eqPreset) || 'Flat',
    eqGains: readJSON(KEYS.eqGains, [0, 0, 0, 0, 0]),
    liquidGlass: localStorage.getItem(KEYS.glass) !== 'false',
    themeMode: localStorage.getItem(KEYS.themeMode) || 'dark',
    palette: localStorage.getItem(KEYS.palette) || 'midnight',
    accent: localStorage.getItem(KEYS.accent) || '#5ac8fa',
  };

  // ---- Audio Engine ----
  const audio = new Audio();
  audio.preload = 'auto';
  let audioCtx = null;
  let sourceNode = null;
  let eqNodes = [];
  let gainNode = null;
  let fadingOutForNext = false;

  function ensureAudioGraph() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audioCtx = new AC();
    sourceNode = audioCtx.createMediaElementSource(audio);
    eqNodes = EQ_FREQS.map((freq, idx) => {
      const f = audioCtx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.1;
      f.gain.value = state.eqGains[idx] || 0;
      return f;
    });
    gainNode = audioCtx.createGain();
    gainNode.gain.value = state.volume;

    let prev = sourceNode;
    for (const node of eqNodes) {
      prev.connect(node);
      prev = node;
    }
    prev.connect(gainNode);
    gainNode.connect(audioCtx.destination);
  }

  // ---- Helpers ----
  function readJSON(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  }
  function saveJSON(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }
  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return '90, 200, 250';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `${r}, ${g}, ${b}`;
  }
  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }
  function $(id) { return document.getElementById(id); }

  // ---- IndexedDB ----
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPutTrack(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbDeleteTrack(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbLoadAllMeta() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const list = [];
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const { id, title, artist, album, duration, artworkDataUrl, addedAt } = cursor.value;
          list.push({ id, title, artist, album, duration, artworkDataUrl, addedAt });
          cursor.continue();
        } else {
          list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
          resolve(list);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function dbGetBlob(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).get(id);
      req.onsuccess = () => resolve(req.result ? req.result.blob : null);
      req.onerror = () => reject(req.error);
    });
  }

  // ---- Lightweight Pure-JS ID3v2 Metadata & Cover Art Parser ----
  function decodeTextFrame(bytes) {
    if (!bytes.length) return '';
    const enc = bytes[0];
    const data = bytes.subarray(1);
    try {
      if (enc === 1 || enc === 2) return new TextDecoder('utf-16').decode(data).replace(/\0/g, '').trim();
      if (enc === 3) return new TextDecoder('utf-8').decode(data).replace(/\0/g, '').trim();
      return new TextDecoder('iso-8859-1').decode(data).replace(/\0/g, '').trim();
    } catch {
      return '';
    }
  }

  function parseApicFrame(bytes) {
    if (bytes.length < 10) return null;
    let i = 1;
    let mime = '';
    while (i < bytes.length && bytes[i] !== 0) mime += String.fromCharCode(bytes[i++]);
    i += 2; // skip null + picture type
    const enc = bytes[0];
    if (enc === 1 || enc === 2) {
      while (i + 1 < bytes.length && !(bytes[i] === 0 && bytes[i + 1] === 0)) i += 2;
      i += 2;
    } else {
      while (i < bytes.length && bytes[i] !== 0) i++;
      i++;
    }
    const imgBytes = bytes.subarray(i);
    if (!imgBytes.length) return null;
    const blob = new Blob([imgBytes], { type: mime || 'image/jpeg' });
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  }

  async function parseID3(file) {
    const fallbackTitle = file.name.replace(/\.[^.]+$/, '');
    const meta = { title: fallbackTitle, artist: 'Unknown Artist', album: 'Local Files', artworkDataUrl: null };
    try {
      const buf = await file.slice(0, 512 * 1024).arrayBuffer();
      const view = new DataView(buf);
      if (view.byteLength < 10) return meta;
      if (String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2)) !== 'ID3') return meta;
      const major = view.getUint8(3);
      const tagSize = ((view.getUint8(6) & 0x7f) << 21) | ((view.getUint8(7) & 0x7f) << 14) |
                      ((view.getUint8(8) & 0x7f) << 7) | (view.getUint8(9) & 0x7f);
      let offset = 10;
      const limit = Math.min(tagSize + 10, view.byteLength);
      while (offset + 10 <= limit) {
        const frameId = String.fromCharCode(
          view.getUint8(offset), view.getUint8(offset + 1),
          view.getUint8(offset + 2), view.getUint8(offset + 3)
        );
        if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
        const size = major === 4
          ? ((view.getUint8(offset + 4) & 0x7f) << 21) | ((view.getUint8(offset + 5) & 0x7f) << 14) |
            ((view.getUint8(offset + 6) & 0x7f) << 7) | (view.getUint8(offset + 7) & 0x7f)
          : view.getUint32(offset + 4);
        offset += 10;
        if (size <= 0 || offset + size > limit) break;
        const frameBytes = new Uint8Array(buf, offset, size);
        if (frameId === 'TIT2') meta.title = decodeTextFrame(frameBytes) || meta.title;
        else if (frameId === 'TPE1') meta.artist = decodeTextFrame(frameBytes) || meta.artist;
        else if (frameId === 'TALB') meta.album = decodeTextFrame(frameBytes) || meta.album;
        else if (frameId === 'APIC' && !meta.artworkDataUrl) {
          meta.artworkDataUrl = await parseApicFrame(frameBytes);
        }
        offset += size;
      }
    } catch { /* ignore malformed tags */ }
    return meta;
  }

  function probeDuration(file) {
    return new Promise((resolve) => {
      const tmp = new Audio();
      const url = URL.createObjectURL(file);
      tmp.src = url;
      const done = (d) => { URL.revokeObjectURL(url); resolve(Number.isFinite(d) ? d : 0); };
      tmp.onloadedmetadata = () => done(tmp.duration);
      tmp.onerror = () => done(0);
    });
  }

  // ---- Import ----
  async function handleImportFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    showToast(`Importing ${files.length} file(s)...`);
    let added = 0;
    for (const file of files) {
      const id = `trk_${file.name}_${file.size}`;
      if (state.tracks.some((t) => t.id === id)) continue;
      const [meta, duration] = await Promise.all([parseID3(file), probeDuration(file)]);
      const record = {
        id,
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        duration,
        artworkDataUrl: meta.artworkDataUrl,
        blob: file,
        addedAt: Date.now(),
      };
      await dbPutTrack(record);
      state.tracks.push({ id, title: meta.title, artist: meta.artist, album: meta.album, duration, artworkDataUrl: meta.artworkDataUrl, addedAt: record.addedAt });
      added++;
    }
    state.tracks.sort((a, b) => a.title.localeCompare(b.title));
    renderAll();
    showToast(added ? `Imported ${added} song(s) offline` : 'Songs already in library');
  }

  // ---- Theme & Appearance ----
  function applyAppearance() {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isLight = state.themeMode === 'light' || (state.themeMode === 'system' && !prefersDark);
    document.body.classList.toggle('theme-light', isLight);
    document.body.classList.toggle('theme-dark', !isLight);
    document.body.classList.toggle('glass-on', state.liquidGlass);
    document.body.setAttribute('data-palette', state.palette);
    document.documentElement.style.setProperty('--accent', state.accent);
    document.documentElement.style.setProperty('--accent-rgb', hexToRgb(state.accent));
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isLight ? '#f0f4fa' : '#010308');

    $('toggleGlass').checked = state.liquidGlass;
    $('customAccentInput').value = state.accent;
    document.querySelectorAll('#themeModeGroup button').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === state.themeMode);
    });
    document.querySelectorAll('.palette-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.palette === state.palette);
    });
    document.querySelectorAll('.swatch').forEach((b) => {
      b.classList.toggle('active', b.dataset.color.toLowerCase() === state.accent.toLowerCase());
    });
  }

  // ---- Playback ----
  function currentTrack() {
    if (state.currentIndex < 0 || state.currentIndex >= state.queue.length) return null;
    const id = state.queue[state.currentIndex];
    return state.tracks.find((t) => t.id === id) || null;
  }

  async function playFromList(trackList, startIndex) {
    if (!trackList.length) return;
    state.queue = trackList.map((t) => t.id);
    if (state.shuffle && state.queue.length > 1) {
      const picked = state.queue[startIndex];
      const rest = state.queue.filter((_, i) => i !== startIndex);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      state.queue = [picked, ...rest];
      state.currentIndex = 0;
    } else {
      state.currentIndex = startIndex;
    }
    await loadAndPlayCurrent();
  }

  async function loadAndPlayCurrent() {
    const track = currentTrack();
    if (!track) return;
    ensureAudioGraph();
    const blob = await dbGetBlob(track.id);
    if (!blob) {
      showToast('Audio file missing');
      return;
    }
    if (state.currentObjectUrl) URL.revokeObjectURL(state.currentObjectUrl);
    state.currentObjectUrl = URL.createObjectURL(blob);
    audio.src = state.currentObjectUrl;
    audio.playbackRate = state.speed;
    fadingOutForNext = false;
    if (gainNode) gainNode.gain.value = state.crossfade > 0 ? 0.05 : state.volume;
    audio.volume = state.volume;

    try {
      await audio.play();
    } catch {
      showToast('Tap Play to start audio');
    }

    // Record recent
    state.recents = [track.id, ...state.recents.filter((id) => id !== track.id)].slice(0, 50);
    saveJSON(KEYS.recents, state.recents);
    updateMediaSession(track);
    renderPlaybackUI();
    renderTrackList();
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: track.artworkDataUrl ? [{ src: track.artworkDataUrl, sizes: '512x512' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => togglePlayPause());
      navigator.mediaSession.setActionHandler('pause', () => togglePlayPause());
      navigator.mediaSession.setActionHandler('previoustrack', () => skipPrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => skipNext());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (details.seekTime != null) audio.currentTime = details.seekTime;
      });
    } catch { /* ignore unsupported action */ }
  }

  async function togglePlayPause() {
    if (!currentTrack()) {
      if (state.tracks.length) await playFromList(getFilteredTracks(), 0);
      return;
    }
    ensureAudioGraph();
    if (audio.paused) {
      await audio.play().catch(() => {});
    } else {
      audio.pause();
    }
    renderPlaybackUI();
  }

  async function skipNext() {
    if (!state.queue.length) return;
    if (state.currentIndex + 1 < state.queue.length) {
      state.currentIndex++;
      await loadAndPlayCurrent();
    } else if (state.repeat === 'all') {
      state.currentIndex = 0;
      await loadAndPlayCurrent();
    } else {
      audio.pause();
      renderPlaybackUI();
    }
  }

  async function skipPrev() {
    if (!state.queue.length) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    if (state.currentIndex > 0) {
      state.currentIndex--;
      await loadAndPlayCurrent();
    } else {
      audio.currentTime = 0;
    }
  }

  function seekRelative(deltaSec) {
    if (!Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + deltaSec));
  }

  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    renderPlaybackUI();
    showToast(state.shuffle ? 'Shuffle On' : 'Shuffle Off');
  }

  function cycleRepeat() {
    state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
    renderPlaybackUI();
    showToast(`Repeat: ${state.repeat === 'off' ? 'Off' : state.repeat === 'all' ? 'All' : 'One'}`);
  }

  function toggleMute() {
    if (state.volume > 0) {
      state.preMuteVolume = state.volume;
      setVolume(0);
    } else {
      setVolume(state.preMuteVolume > 0 ? state.preMuteVolume : 1);
    }
  }

  function setVolume(val) {
    state.volume = Math.max(0, Math.min(1, val));
    audio.volume = state.volume;
    if (gainNode) gainNode.gain.value = state.volume;
    localStorage.setItem(KEYS.volume, String(state.volume));
    $('volumeSlider').value = String(state.volume);
    $('volumeVal').textContent = `${Math.round(state.volume * 100)}%`;
  }

  function setEqGain(index, value) {
    state.eqGains[index] = value;
    state.eqPreset = 'Custom';
    if (eqNodes[index]) eqNodes[index].gain.value = value;
    localStorage.setItem(KEYS.eqPreset, 'Custom');
    saveJSON(KEYS.eqGains, state.eqGains);
    renderEq();
    renderPlaybackUI();
  }

  function selectEqPreset(name) {
    const gains = EQ_PRESETS[name];
    if (!gains) return;
    state.eqPreset = name;
    state.eqGains = [...gains];
    eqNodes.forEach((n, i) => { n.gain.value = gains[i]; });
    localStorage.setItem(KEYS.eqPreset, name);
    saveJSON(KEYS.eqGains, state.eqGains);
    renderEq();
    renderPlaybackUI();
  }

  // ---- Audio Events (incl. Crossfade) ----
  audio.addEventListener('timeupdate', () => {
    const dur = audio.duration || 0;
    const pos = audio.currentTime || 0;
    const pct = dur > 0 ? (pos / dur) * 100 : 0;
    $('miniProgressFill').style.width = `${pct}%`;
    if (document.activeElement !== $('npSeek')) {
      $('npSeek').value = dur > 0 ? String(Math.round((pos / dur) * 1000)) : '0';
    }
    $('npCurrentTime').textContent = fmtTime(pos);
    $('npDuration').textContent = fmtTime(dur);

    // Smooth crossfade volume ramp
    if (state.crossfade > 0 && gainNode && dur > 5 && !audio.paused) {
      const remaining = dur - pos;
      if (remaining <= state.crossfade && remaining > 0) {
        const ratio = Math.max(0.02, remaining / state.crossfade);
        gainNode.gain.value = state.volume * ratio;
        if (remaining < 0.25 && !fadingOutForNext && state.repeat !== 'one') {
          fadingOutForNext = true;
          skipNext();
        }
      } else if (pos < state.crossfade) {
        const ratio = Math.max(0.05, pos / state.crossfade);
        gainNode.gain.value = state.volume * ratio;
      } else {
        gainNode.gain.value = state.volume;
      }
    }
  });

  audio.addEventListener('ended', () => {
    if (state.repeat === 'one') {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else {
      skipNext();
    }
  });

  audio.addEventListener('play', renderPlaybackUI);
  audio.addEventListener('pause', renderPlaybackUI);

  // ---- Library & Playlists ----
  function getFilteredTracks() {
    let list = state.tracks;
    if (state.filter === 'favorites') {
      list = list.filter((t) => state.favorites.has(t.id));
    } else if (state.filter === 'recent') {
      const map = new Map(state.tracks.map((t) => [t.id, t]));
      list = state.recents.map((id) => map.get(id)).filter(Boolean);
    }
    const q = state.search.trim().toLowerCase();
    if (q) {
      list = list.filter((t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
      );
    }
    return list;
  }

  function toggleFavorite(id) {
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    saveJSON(KEYS.favorites, Array.from(state.favorites));
    renderTrackList();
    renderPlaybackUI();
  }

  async function deleteTrack(id) {
    await dbDeleteTrack(id);
    state.tracks = state.tracks.filter((t) => t.id !== id);
    state.favorites.delete(id);
    state.recents = state.recents.filter((r) => r !== id);
    state.playlists.forEach((p) => { p.trackIds = p.trackIds.filter((tid) => tid !== id); });
    saveJSON(KEYS.favorites, Array.from(state.favorites));
    saveJSON(KEYS.recents, state.recents);
    saveJSON(KEYS.playlists, state.playlists);
    renderAll();
    showToast('Removed track');
  }

  function createPlaylist(name) {
    const trimmed = (name || '').trim();
    if (!trimmed) return null;
    const pl = { id: `pl_${Date.now()}`, name: trimmed, trackIds: [] };
    state.playlists.unshift(pl);
    saveJSON(KEYS.playlists, state.playlists);
    renderPlaylists();
    return pl;
  }

  // ---- Rendering ----
  function renderArt(el, track) {
    if (track && track.artworkDataUrl) {
      el.innerHTML = `<img src="${track.artworkDataUrl}" alt="" />`;
    } else {
      el.textContent = '♪';
    }
  }

  function buildTrackElement(track, list, index, opts = {}) {
    const cur = currentTrack();
    const isPlaying = cur && cur.id === track.id;
    const isFav = state.favorites.has(track.id);
    const div = document.createElement('div');
    div.className = `track-item glass-card${isPlaying ? ' playing' : ''}`;
    div.innerHTML = `
      <div class="track-art">${track.artworkDataUrl ? `<img src="${track.artworkDataUrl}" alt="" />` : '♪'}</div>
      <div class="track-info">
        <div class="track-title">${escapeHtml(track.title)}</div>
        <div class="track-sub">${escapeHtml(track.artist)} • ${fmtTime(track.duration)}</div>
      </div>
      <div class="track-actions">
        <button class="icon-plain fav-btn ${isFav ? 'fav-active' : ''}" title="Favorite">
          <svg viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
        </button>
        <button class="icon-plain add-pl-btn" title="Add to playlist">+</button>
        <button class="icon-plain del-btn" title="${opts.removeFromPlaylist ? 'Remove from playlist' : 'Delete song'}">×</button>
      </div>
    `;
    div.addEventListener('click', (e) => {
      if (e.target.closest('.track-actions')) return;
      playFromList(list, index);
    });
    div.querySelector('.fav-btn').addEventListener('click', () => toggleFavorite(track.id));
    div.querySelector('.add-pl-btn').addEventListener('click', () => openPlaylistPicker(track.id));
    div.querySelector('.del-btn').addEventListener('click', () => {
      if (opts.removeFromPlaylist) opts.removeFromPlaylist();
      else deleteTrack(track.id);
    });
    return div;
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function renderTrackList() {
    const list = getFilteredTracks();
    const wrap = $('trackList');
    wrap.innerHTML = '';
    $('countAll').textContent = String(state.tracks.length);
    $('countFav').textContent = String(state.tracks.filter((t) => state.favorites.has(t.id)).length);
    $('storageSummary').textContent = `${state.tracks.length} track(s) saved offline`;
    $('emptyLibrary').classList.toggle('hidden', state.tracks.length > 0);

    list.forEach((track, i) => wrap.appendChild(buildTrackElement(track, list, i)));
  }

  function renderPlaylists() {
    const grid = $('playlistGrid');
    const detailHead = $('playlistDetailHeader');
    const detailTracks = $('playlistTracks');

    if (state.activePlaylistId) {
      const pl = state.playlists.find((p) => p.id === state.activePlaylistId);
      if (!pl) { state.activePlaylistId = null; return renderPlaylists(); }
      grid.classList.add('hidden');
      detailHead.classList.remove('hidden');
      detailTracks.classList.remove('hidden');
      const map = new Map(state.tracks.map((t) => [t.id, t]));
      const tracks = pl.trackIds.map((id) => map.get(id)).filter(Boolean);
      $('plDetailName').textContent = pl.name;
      $('plDetailCount').textContent = `${tracks.length} track(s)`;
      detailTracks.innerHTML = '';
      tracks.forEach((t, i) => {
        detailTracks.appendChild(buildTrackElement(t, tracks, i, {
          removeFromPlaylist: () => {
            pl.trackIds = pl.trackIds.filter((id) => id !== t.id);
            saveJSON(KEYS.playlists, state.playlists);
            renderPlaylists();
          },
        }));
      });
      $('btnPlayPlaylist').onclick = () => playFromList(tracks, 0);
      return;
    }

    grid.classList.remove('hidden');
    detailHead.classList.add('hidden');
    detailTracks.classList.add('hidden');
    grid.innerHTML = '';
    if (!state.playlists.length) {
      grid.innerHTML = '<div class="glass-card empty-state" style="grid-column:1/-1"><p>No playlists yet. Tap <strong>+ New Playlist</strong> to create one.</p></div>';
      return;
    }
    state.playlists.forEach((pl) => {
      const count = pl.trackIds.filter((id) => state.tracks.some((t) => t.id === id)).length;
      const card = document.createElement('div');
      card.className = 'glass-card pl-card';
      card.innerHTML = `
        <div class="pl-card-top">
          <span class="pl-icon">♫</span>
          <button class="icon-plain pl-del" title="Delete playlist">×</button>
        </div>
        <h3>${escapeHtml(pl.name)}</h3>
        <span class="muted small">${count} track(s)</span>
      `;
      card.addEventListener('click', (e) => {
        if (e.target.closest('.pl-del')) return;
        state.activePlaylistId = pl.id;
        renderPlaylists();
      });
      card.querySelector('.pl-del').addEventListener('click', () => {
        state.playlists = state.playlists.filter((p) => p.id !== pl.id);
        saveJSON(KEYS.playlists, state.playlists);
        renderPlaylists();
      });
      grid.appendChild(card);
    });
  }

  function renderPlaybackUI() {
    const track = currentTrack();
    const mini = $('miniPlayer');
    mini.classList.toggle('hidden', !track);
    if (!track) return;

    $('miniTitle').textContent = track.title;
    $('miniArtist').textContent = track.artist;
    renderArt($('miniArt'), track);
    $('npTitle').textContent = track.title;
    $('npArtist').textContent = `${track.artist} • ${track.album}`;
    renderArt($('npArt'), track);

    const playing = !audio.paused;
    const playSvg = playing
      ? '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>'
      : '<path d="M8 5v14l11-7z"/>';
    $('miniPlayIcon').innerHTML = playSvg;
    $('npPlayIcon').innerHTML = playSvg;

    const fav = state.favorites.has(track.id);
    $('npFavBtn').classList.toggle('fav-active', fav);
    $('npFavBtn').querySelector('svg').setAttribute('fill', fav ? 'currentColor' : 'none');

    $('npShuffle').classList.toggle('active', state.shuffle);
    $('npRepeat').classList.toggle('active', state.repeat !== 'off');
    $('npAudioBadge').textContent = `${state.speed.toFixed(2)}× • ${state.eqPreset}${state.crossfade > 0 ? ` • ${state.crossfade}s fade` : ''}`;
  }

  function renderEq() {
    const presetsWrap = $('eqPresets');
    presetsWrap.innerHTML = '';
    Object.keys(EQ_PRESETS).forEach((name) => {
      const btn = document.createElement('button');
      btn.className = `chip${state.eqPreset === name ? ' active' : ''}`;
      btn.textContent = name;
      btn.onclick = () => selectEqPreset(name);
      presetsWrap.appendChild(btn);
    });
    const slidersWrap = $('eqSliders');
    slidersWrap.innerHTML = '';
    EQ_LABELS.forEach((label, i) => {
      const col = document.createElement('div');
      col.className = 'eq-band';
      const val = state.eqGains[i] || 0;
      col.innerHTML = `
        <span class="small muted">${val > 0 ? '+' : ''}${Math.round(val)}</span>
        <input type="range" min="-12" max="12" step="1" value="${val}" aria-label="${label}" />
        <span class="small muted">${label}</span>
      `;
      col.querySelector('input').addEventListener('input', (e) => {
        setEqGain(i, parseFloat(e.target.value));
      });
      slidersWrap.appendChild(col);
    });
    $('speedSlider').value = String(state.speed);
    $('speedVal').textContent = `${state.speed.toFixed(2)}×`;
    $('crossfadeSlider').value = String(state.crossfade);
    $('crossfadeVal').textContent = state.crossfade === 0 ? 'Off' : `${state.crossfade}s`;
    $('volumeSlider').value = String(state.volume);
    $('volumeVal').textContent = `${Math.round(state.volume * 100)}%`;
  }

  function renderThemePickers() {
    const pg = $('paletteGrid');
    pg.innerHTML = '';
    PALETTES.forEach((p) => {
      const btn = document.createElement('button');
      btn.className = 'palette-btn';
      btn.dataset.palette = p.id;
      btn.innerHTML = `<span class="palette-dot" style="background:${p.swatch}"></span><span>${p.name}</span>`;
      btn.onclick = () => {
        state.palette = p.id;
        localStorage.setItem(KEYS.palette, p.id);
        applyAppearance();
      };
      pg.appendChild(btn);
    });

    const sw = $('accentSwatches');
    sw.innerHTML = '';
    ACCENT_SWATCHES.forEach((hex) => {
      const btn = document.createElement('button');
      btn.className = 'swatch';
      btn.dataset.color = hex;
      btn.style.background = hex;
      btn.title = hex;
      btn.onclick = () => {
        state.accent = hex;
        localStorage.setItem(KEYS.accent, hex);
        applyAppearance();
      };
      sw.appendChild(btn);
    });
  }

  function openPlaylistPicker(trackId) {
    state.pickerTrackId = trackId;
    const list = $('plPickerList');
    list.innerHTML = '';
    state.playlists.forEach((pl) => {
      const btn = document.createElement('button');
      btn.className = 'picker-item';
      btn.textContent = pl.name;
      btn.onclick = () => {
        if (!pl.trackIds.includes(trackId)) pl.trackIds.push(trackId);
        saveJSON(KEYS.playlists, state.playlists);
        $('plPickerModal').classList.add('hidden');
        renderPlaylists();
        showToast(`Added to ${pl.name}`);
      };
      list.appendChild(btn);
    });
    $('plPickerModal').classList.remove('hidden');
  }

  function renderQueueSheet() {
    const wrap = $('queueList');
    wrap.innerHTML = '';
    const map = new Map(state.tracks.map((t) => [t.id, t]));
    state.queue.forEach((id, i) => {
      const t = map.get(id);
      if (!t) return;
      const item = document.createElement('div');
      item.className = `track-item glass-card${i === state.currentIndex ? ' playing' : ''}`;
      item.innerHTML = `
        <div class="track-info">
          <div class="track-title">${escapeHtml(t.title)}</div>
          <div class="track-sub">${escapeHtml(t.artist)}</div>
        </div>
      `;
      item.onclick = () => {
        state.currentIndex = i;
        loadAndPlayCurrent();
        $('queueModal').classList.add('hidden');
      };
      wrap.appendChild(item);
    });
  }

  function renderAll() {
    renderTrackList();
    renderPlaylists();
    renderPlaybackUI();
    renderEq();
  }

  // ---- Wire Events ----
  function wireEvents() {
    // Navigation
    const titles = { library: 'Library', playlists: 'Playlists', settings: 'Settings' };
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.onclick = () => {
        const v = btn.dataset.view;
        document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.view').forEach((s) => s.classList.remove('active'));
        $(`view${v[0].toUpperCase()}${v.slice(1)}`).classList.add('active');
        $('pageTitle').textContent = titles[v];
      };
    });

    // Import triggers
    const openImport = () => $('fileInput').click();
    $('btnImportTop').onclick = openImport;
    $('btnImportEmpty').onclick = openImport;
    $('btnImportSettings').onclick = openImport;
    $('fileInput').onchange = (e) => {
      handleImportFiles(e.target.files);
      e.target.value = '';
    };

    // Search & Filters
    $('searchInput').oninput = (e) => { state.search = e.target.value; renderTrackList(); };
    document.querySelectorAll('.filter-pill').forEach((pill) => {
      pill.onclick = () => {
        state.filter = pill.dataset.filter;
        document.querySelectorAll('.filter-pill').forEach((p) => p.classList.toggle('active', p === pill));
        renderTrackList();
      };
    });

    // Playlists
    $('btnNewPlaylist').onclick = () => {
      const name = prompt('New playlist name:');
      if (name) { createPlaylist(name); showToast('Playlist created'); }
    };
    $('btnBackPlaylists').onclick = () => { state.activePlaylistId = null; renderPlaylists(); };
    $('plPickerClose').onclick = () => $('plPickerModal').classList.add('hidden');
    $('plPickerCreate').onclick = () => {
      const name = prompt('New playlist name:');
      const pl = createPlaylist(name);
      if (pl && state.pickerTrackId) {
        pl.trackIds.push(state.pickerTrackId);
        saveJSON(KEYS.playlists, state.playlists);
        $('plPickerModal').classList.add('hidden');
        renderPlaylists();
        showToast(`Created & added to ${pl.name}`);
      }
    };

    // Mini Player & Now Playing
    $('miniPlayer').onclick = (e) => {
      if (e.target.closest('button')) return;
      $('nowPlayingModal').classList.remove('hidden');
    };
    $('miniPrev').onclick = skipPrev;
    $('miniPlay').onclick = togglePlayPause;
    $('miniNext').onclick = skipNext;

    $('npClose').onclick = () => $('nowPlayingModal').classList.add('hidden');
    $('npPrev').onclick = skipPrev;
    $('npPlay').onclick = togglePlayPause;
    $('npNext').onclick = skipNext;
    $('npShuffle').onclick = toggleShuffle;
    $('npRepeat').onclick = cycleRepeat;
    $('npFavBtn').onclick = () => { const t = currentTrack(); if (t) toggleFavorite(t.id); };
    $('npSeek').oninput = (e) => {
      if (!Number.isFinite(audio.duration)) return;
      audio.currentTime = (parseFloat(e.target.value) / 1000) * audio.duration;
    };

    // Equalizer & Queue sheets
    const openEq = () => { renderEq(); $('eqModal').classList.remove('hidden'); };
    $('btnOpenEqTop').onclick = openEq;
    $('btnOpenEqSettings').onclick = openEq;
    $('npEqBtn').onclick = openEq;
    $('eqClose').onclick = () => $('eqModal').classList.add('hidden');
    $('eqModal').onclick = (e) => { if (e.target === $('eqModal')) $('eqModal').classList.add('hidden'); };

    $('npQueueBtn').onclick = () => { renderQueueSheet(); $('queueModal').classList.remove('hidden'); };
    $('queueClose').onclick = () => $('queueModal').classList.add('hidden');
    $('queueModal').onclick = (e) => { if (e.target === $('queueModal')) $('queueModal').classList.add('hidden'); };

    $('speedSlider').oninput = (e) => {
      state.speed = parseFloat(e.target.value);
      audio.playbackRate = state.speed;
      localStorage.setItem(KEYS.speed, String(state.speed));
      $('speedVal').textContent = `${state.speed.toFixed(2)}×`;
      renderPlaybackUI();
    };
    $('crossfadeSlider').oninput = (e) => {
      state.crossfade = parseFloat(e.target.value);
      localStorage.setItem(KEYS.crossfade, String(state.crossfade));
      $('crossfadeVal').textContent = state.crossfade === 0 ? 'Off' : `${state.crossfade}s`;
      renderPlaybackUI();
    };
    $('volumeSlider').oninput = (e) => setVolume(parseFloat(e.target.value));

    // Settings: Liquid Glass, Theme Mode, Custom Accent
    $('toggleGlass').onchange = (e) => {
      state.liquidGlass = e.target.checked;
      localStorage.setItem(KEYS.glass, String(state.liquidGlass));
      applyAppearance();
    };
    document.querySelectorAll('#themeModeGroup button').forEach((btn) => {
      btn.onclick = () => {
        state.themeMode = btn.dataset.mode;
        localStorage.setItem(KEYS.themeMode, state.themeMode);
        applyAppearance();
      };
    });
    $('customAccentInput').oninput = (e) => {
      state.accent = e.target.value;
      localStorage.setItem(KEYS.accent, state.accent);
      applyAppearance();
    };

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.code === 'Space') { e.preventDefault(); togglePlayPause(); }
      else if (e.key === 'ArrowRight' && e.shiftKey) seekRelative(10);
      else if (e.key === 'ArrowLeft' && e.shiftKey) seekRelative(-10);
      else if (e.key === 'ArrowRight') skipNext();
      else if (e.key === 'ArrowLeft') skipPrev();
      else if (e.key.toLowerCase() === 's') toggleShuffle();
      else if (e.key.toLowerCase() === 'r') cycleRepeat();
      else if (e.key.toLowerCase() === 'm') toggleMute();
      else if (e.key.toLowerCase() === 'f') { const t = currentTrack(); if (t) toggleFavorite(t.id); }
      else if (e.key === '/') { e.preventDefault(); $('searchInput').focus(); }
    });
  }

  // ---- Init ----
  async function init() {
    renderThemePickers();
    applyAppearance();
    wireEvents();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    try {
      state.tracks = await dbLoadAllMeta();
    } catch {
      state.tracks = [];
    }
    renderAll();
  }

  init();
})();
