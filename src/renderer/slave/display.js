const el = (id) => document.getElementById(id);

let deviceName = '';
let connState = 'connecting'; // connecting | pending | approved | connected | blocked | offline
let playlist = [];
let idx = 0;
let timer = null;
const preloaded = new Map(); // url -> Image, keeps decoded frames in memory

// Warm every image in the playlist so the first pass through a long loop is as
// smooth as the ones after it, and drop images that left the playlist.
function preloadImages(list) {
  const urls = new Set(list.filter((i) => i.type === 'image' && i.url).map((i) => i.url));
  for (const url of preloaded.keys()) {
    if (!urls.has(url)) preloaded.delete(url);
  }
  urls.forEach((url) => {
    if (preloaded.has(url)) return;
    const img = new Image();
    img.src = url;
    preloaded.set(url, img);
  });
}

function showItem(item) {
  const layer = el('content-layer');
  const shownIdx = idx;
  let newEl;
  if (item.type === 'image') {
    newEl = document.createElement('img');
    // A broken image would otherwise sit on screen as a blank frame for its
    // full duration - move on to the next slide instead. Only the slide that
    // is actually current may skip, and it cancels its own timer first so the
    // playlist doesn't advance twice.
    newEl.addEventListener('error', () => {
      if (playlist.length < 2 || idx !== shownIdx) return;
      clearTimeout(timer);
      advance();
    });
    newEl.src = item.url;
  } else {
    newEl = document.createElement('webview');
    newEl.setAttribute('src', item.url);
    newEl.setAttribute('allowpopups', 'false');
  }
  layer.appendChild(newEl);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => newEl.classList.add('visible'));
  });

  const stale = Array.from(layer.children).filter((c) => c !== newEl);
  setTimeout(() => stale.forEach((n) => n.remove()), 650);
}

function advance() {
  idx = (idx + 1) % playlist.length;
  playCurrent();
}

function playCurrent() {
  if (!playlist.length) return;
  const item = playlist[idx];
  showItem(item);
  clearTimeout(timer);
  const durMs = Math.max(3, Number(item.duration) || 10) * 1000;
  if (playlist.length > 1) {
    timer = setTimeout(advance, durMs);
  }
}

function setPlaylist(list) {
  playlist = Array.isArray(list) ? list : [];
  idx = 0;
  clearTimeout(timer);
  preloadImages(playlist);
  if (playlist.length) {
    playCurrent();
  } else {
    el('content-layer').innerHTML = '';
  }
  updateStatusVisibility();
}

function showStatus(title, sub) {
  el('status-title').textContent = title;
  el('status-sub').textContent = sub;
  el('status-screen').hidden = false;
}
function hideStatus() {
  el('status-screen').hidden = true;
}

function updateStatusVisibility() {
  if (connState === 'blocked') {
    showStatus('Display blocked', 'This display has been blocked by the control center.');
    return;
  }
  if (connState === 'pending') {
    showStatus('Waiting for approval', `Ask the control center operator to approve "${deviceName}" in DigiSign.`);
    return;
  }
  if (playlist.length === 0) {
    if (connState === 'connected' || connState === 'approved') {
      showStatus('No content assigned', 'Assign a playlist to this display from the DigiSign control center.');
    } else {
      showStatus('Looking for DigiSign master…', 'Make sure a master device is running on this network.');
    }
    return;
  }
  hideStatus();
}

function setConnState(state) {
  connState = state;
  const dot = el('conn-dot');
  dot.className = 'conn-dot';
  if (state === 'connected' || state === 'approved') dot.classList.add('connected');
  else if (state === 'connecting') dot.classList.add('connecting');
  else if (state === 'offline') dot.classList.add('offline');
  updateStatusVisibility();
}

function applyOverlay(overlay) {
  const layer = el('overlay-layer');
  if (!overlay || !overlay.enabled || (!overlay.imageUrl && !overlay.text)) {
    layer.hidden = true;
    return;
  }
  layer.className = `overlay-layer pos-${overlay.position || 'bottom-right'} size-${overlay.size || 'medium'}`;
  layer.style.opacity = overlay.opacity != null ? overlay.opacity : 0.95;
  layer.hidden = false;

  const img = el('overlay-img');
  if (overlay.imageUrl) {
    img.src = overlay.imageUrl;
    img.hidden = false;
  } else {
    img.hidden = true;
  }
  el('overlay-text').textContent = overlay.text || '';
}

function flashIdentify() {
  el('identify-name').textContent = deviceName;
  el('identify-layer').hidden = false;
  setTimeout(() => { el('identify-layer').hidden = true; }, 3000);
}

// ---- bootstrap ----
(async () => {
  const cached = await window.digisign.getCachedSlaveData();
  deviceName = cached.deviceName || 'Display';
  if (cached.playlist && cached.playlist.length) setPlaylist(cached.playlist);
  if (cached.overlay) applyOverlay(cached.overlay);
  updateStatusVisibility();
})();

window.digisign.onSlaveConnState((state) => setConnState(state));
window.digisign.onSlavePlaylist((list) => setPlaylist(list));
window.digisign.onSlaveOverlay((overlay) => applyOverlay(overlay));
window.digisign.onSlaveIdentify(() => flashIdentify());
window.digisign.onSlaveReload(() => window.location.reload());

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && (e.key === 'R' || e.key === 'r')) {
    const msg = window.digisign.lockedRole
      ? 'Reset this display? It will forget its control center and pair again.'
      : 'Reset this device and choose a new role?';
    if (confirm(msg)) {
      window.digisign.resetSlaveMode();
    }
  }
  // Escape kiosk lock for troubleshooting (Ctrl+Shift+Q closes the app)
  if (e.ctrlKey && e.shiftKey && (e.key === 'Q' || e.key === 'q')) {
    window.close();
  }
});
