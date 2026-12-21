const el = (id) => document.getElementById(id);

let currentUser = null;
let latestState = { devices: [], overlay: null, selfInfo: null };
let selectedId = null;
let workingPlaylist = [];
let overlayWorking = null;
let pollTimer = null;

async function api(method, url, body) {
  const opts = { method, credentials: 'same-origin' };
  if (body instanceof FormData) {
    opts.body = body;
  } else if (body !== undefined) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch (e) { /* no body */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------- auth / bootstrap ----------------

function showLogin() {
  clearInterval(pollTimer);
  el('login-screen').hidden = false;
  el('app-shell').hidden = true;
}

function showApp() {
  el('login-screen').hidden = true;
  el('app-shell').hidden = false;
  el('whoami').textContent = `${currentUser.username} (${currentUser.role})`;
  el('admins-btn').hidden = currentUser.role !== 'owner';
  // Hidden in the browser, and in the Control Center build (master-only, no role to change).
  el('change-role-btn').hidden = !window.digisign || !!window.digisign.lockedRole;
  loadState();
  clearInterval(pollTimer);
  pollTimer = setInterval(loadState, 3000);
}

async function checkAuth() {
  try {
    const me = await api('GET', '/api/me');
    currentUser = me;
    showApp();
    if (me.mustChangePassword) openPasswordModal(true);
  } catch (e) {
    showLogin();
  }
}

el('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = el('login-username').value.trim();
  const password = el('login-password').value;
  el('login-error').hidden = true;
  try {
    const result = await api('POST', '/api/login', { username, password });
    currentUser = result;
    el('login-password').value = '';
    showApp();
    if (result.mustChangePassword) openPasswordModal(true);
  } catch (err) {
    el('login-error').textContent = err.message;
    el('login-error').hidden = false;
  }
});

el('logout-btn').addEventListener('click', async () => {
  await api('POST', '/api/logout').catch(() => {});
  window.location.reload();
});

el('user-menu-btn').addEventListener('click', () => {
  el('user-menu-drop').hidden = !el('user-menu-drop').hidden;
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.user-menu') && !el('user-menu-drop').hidden) el('user-menu-drop').hidden = true;
});

el('change-role-btn').addEventListener('click', () => {
  if (!confirm('Change this device\'s role? The control center will close and you\'ll be asked to choose Master or Slave again.')) return;
  window.digisign.resetMasterMode();
});

// ---------------- password change modal ----------------

let passwordModalForced = false;

function openPasswordModal(forced) {
  passwordModalForced = !!forced;
  el('password-modal-title').textContent = forced ? 'Choose a new password' : 'Change your password';
  el('password-modal-sub').textContent = forced
    ? 'This account is using a temporary password. Set a new one to continue.'
    : 'Enter your current password and a new one.';
  el('password-cancel-btn').hidden = forced;
  el('current-password').value = '';
  el('new-password').value = '';
  el('confirm-password').value = '';
  el('password-error').hidden = true;
  el('password-modal-backdrop').hidden = false;
}
function closePasswordModal() {
  el('password-modal-backdrop').hidden = true;
}

el('password-cancel-btn').addEventListener('click', closePasswordModal);

el('password-submit-btn').addEventListener('click', async () => {
  const currentPassword = el('current-password').value;
  const newPassword = el('new-password').value;
  const confirmPassword = el('confirm-password').value;
  const errEl = el('password-error');
  errEl.hidden = true;

  if (newPassword.length < 8) {
    errEl.textContent = 'New password must be at least 8 characters.';
    errEl.hidden = false;
    return;
  }
  if (newPassword !== confirmPassword) {
    errEl.textContent = 'New password and confirmation do not match.';
    errEl.hidden = false;
    return;
  }
  try {
    await api('POST', '/api/change-password', { currentPassword, newPassword });
    closePasswordModal();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

el('change-password-btn').addEventListener('click', () => {
  el('user-menu-drop').hidden = true;
  openPasswordModal(false);
});

// ---------------- admins panel ----------------

el('admins-btn').addEventListener('click', openAdminsPanel);
el('admins-close').addEventListener('click', () => { el('admins-backdrop').hidden = true; });
el('admins-backdrop').addEventListener('click', (e) => { if (e.target.id === 'admins-backdrop') el('admins-backdrop').hidden = true; });

async function openAdminsPanel() {
  el('admins-backdrop').hidden = false;
  await refreshAdminList();
}

async function refreshAdminList() {
  const listEl = el('admin-list');
  try {
    const { admins } = await api('GET', '/api/admins');
    listEl.innerHTML = '';
    admins.forEach((a) => {
      const row = document.createElement('div');
      row.className = 'admin-row';
      row.innerHTML = `
        <div class="a-main">
          <div class="a-name">${escapeHtml(a.username)} <span class="role-badge ${a.role}">${a.role}</span></div>
          <div class="a-sub">${a.mustChangePassword ? 'Temporary password not yet changed' : 'Active'}</div>
        </div>
        <button class="btn btn-sm btn-danger" data-username="${escapeHtml(a.username)}">Remove</button>
      `;
      listEl.appendChild(row);
    });
    listEl.querySelectorAll('button[data-username]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uname = btn.dataset.username;
        if (!confirm(`Remove admin "${uname}"?`)) return;
        try {
          await api('DELETE', `/api/admins/${encodeURIComponent(uname)}`);
          refreshAdminList();
        } catch (err) {
          alert(err.message);
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="dim">${escapeHtml(err.message)}</div>`;
  }
}

el('add-admin-btn').addEventListener('click', async () => {
  const username = el('new-admin-username').value.trim();
  const password = el('new-admin-password').value;
  const role = el('new-admin-role').value;
  const errEl = el('admin-error');
  errEl.hidden = true;
  try {
    await api('POST', '/api/admins', { username, password, role });
    el('new-admin-username').value = '';
    el('new-admin-password').value = '';
    el('new-admin-role').value = 'admin';
    refreshAdminList();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

// ---------------- device dashboard ----------------

function statusLabel(status) {
  if (status === 'approved') return 'Online-ready';
  if (status === 'pending') return 'Pending';
  return 'Blocked';
}

function fmtLastSeen(ts) {
  if (!ts) return 'never';
  const diff = Date.now() - ts;
  if (diff < 15000) return 'just now';
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  return `${Math.floor(diff / 3600000)}h ago`;
}

async function loadState() {
  try {
    const state = await api('GET', '/api/state');
    latestState = state;
    render();
  } catch (err) {
    if (err.status === 401) showLogin();
  }
}

function render() {
  const { devices, selfInfo } = latestState;
  el('self-info').textContent = selfInfo ? `${selfInfo.ip}:${selfInfo.port} on this LAN` : '—';
  el('device-count').textContent = devices.length;
  el('empty-devices').hidden = devices.length > 0;

  const pending = devices.filter((d) => d.status === 'pending');
  el('pending-banner').hidden = pending.length === 0;
  if (pending.length) {
    el('pending-text').textContent = `${pending.length} display${pending.length > 1 ? 's' : ''} waiting for approval`;
  }

  const list = el('device-list');
  list.innerHTML = '';
  devices.forEach((d) => {
    const card = document.createElement('div');
    card.className = 'device-card' + (d.id === selectedId ? ' active' : '');
    const dotClass = d.status === 'blocked' ? 'dot-red' : d.connected ? 'dot-green' : d.status === 'pending' ? 'dot-orange' : 'dot-gray';
    card.innerHTML = `
      <div class="dc-icon">&#128250;</div>
      <div class="dc-main">
        <div class="dc-name">${escapeHtml(d.name)}</div>
        <div class="dc-sub"><span class="dot ${dotClass}"></span>${d.connected ? 'online' : 'offline'} · ${statusLabel(d.status)}</div>
      </div>
    `;
    card.addEventListener('click', () => selectDevice(d.id));
    list.appendChild(card);
  });

  renderDetail();
}

function selectDevice(id) {
  selectedId = id;
  const d = latestState.devices.find((x) => x.id === id);
  workingPlaylist = d ? JSON.parse(JSON.stringify(d.playlist || [])) : [];
  render();
}

function renderDetail() {
  const d = latestState.devices.find((x) => x.id === selectedId);
  el('placeholder').hidden = !!d;
  el('device-detail').hidden = !d;
  if (!d) return;

  el('detail-name').textContent = d.name;
  el('detail-meta').textContent = `${d.ip || 'unknown ip'}${d.screen ? ` · ${d.screen.width}×${d.screen.height}` : ''} · last seen ${fmtLastSeen(d.lastSeen)}`;

  const statusPill = el('detail-status');
  statusPill.className = `pill status-${d.status}`;
  statusPill.textContent = statusLabel(d.status);

  el('pending-cta').hidden = d.status !== 'pending';
  el('blocked-cta').hidden = d.status !== 'blocked';
  el('btn-block').hidden = d.status === 'blocked';
  el('btn-identify').disabled = !d.connected;
  el('btn-reload').disabled = !d.connected;

  renderPlaylist();
}

function renderPlaylist() {
  const container = el('playlist-items');
  container.innerHTML = '';
  el('playlist-empty').hidden = workingPlaylist.length > 0;
  el('playlist-bulk').hidden = workingPlaylist.length === 0;

  workingPlaylist.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'playlist-item';
    const thumb = item.type === 'image'
      ? `<div class="pi-thumb" style="background-image:url('${item.url || ''}')"></div>`
      : `<div class="pi-thumb">&#127760;</div>`;
    const valueText = item.type === 'image' ? (item.name || item.filename || '') : item.url;

    row.innerHTML = `
      ${thumb}
      <div class="pi-main">
        <div class="pi-type">${item.type}</div>
        <div class="pi-value">${escapeHtml(valueText)}</div>
      </div>
      <div class="pi-duration">
        <input type="number" min="3" value="${item.duration || 10}" data-idx="${idx}" class="dur-input" />
        <span>sec</span>
      </div>
      <div class="pi-actions">
        <button data-act="up" data-idx="${idx}" title="Move up">&#8593;</button>
        <button data-act="down" data-idx="${idx}" title="Move down">&#8595;</button>
        <button data-act="remove" data-idx="${idx}" title="Remove">&times;</button>
      </div>
    `;
    container.appendChild(row);
  });

  container.querySelectorAll('.dur-input').forEach((inp) => {
    inp.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.idx);
      workingPlaylist[idx].duration = Math.max(3, Number(e.target.value) || 10);
    });
  });
  container.querySelectorAll('.pi-actions button').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = Number(e.target.dataset.idx);
      const act = e.target.dataset.act;
      if (act === 'remove') workingPlaylist.splice(idx, 1);
      if (act === 'up' && idx > 0) [workingPlaylist[idx - 1], workingPlaylist[idx]] = [workingPlaylist[idx], workingPlaylist[idx - 1]];
      if (act === 'down' && idx < workingPlaylist.length - 1) [workingPlaylist[idx + 1], workingPlaylist[idx]] = [workingPlaylist[idx], workingPlaylist[idx + 1]];
      renderPlaylist();
    });
  });
}

// ---- device actions ----
el('btn-approve').addEventListener('click', () => api('POST', `/api/devices/${selectedId}/approve`).then(loadState));
el('btn-unblock').addEventListener('click', () => api('POST', `/api/devices/${selectedId}/approve`).then(loadState));
el('btn-block').addEventListener('click', () => api('POST', `/api/devices/${selectedId}/block`).then(loadState));
el('btn-identify').addEventListener('click', () => api('POST', `/api/devices/${selectedId}/identify`));
el('btn-reload').addEventListener('click', () => api('POST', `/api/devices/${selectedId}/reload`));
el('btn-remove').addEventListener('click', async () => {
  if (!confirm('Remove this display? It will need to be re-approved if it comes back online.')) return;
  await api('DELETE', `/api/devices/${selectedId}`);
  selectedId = null;
  loadState();
});

// ---- playlist editing ----
async function uploadImage(file) {
  const form = new FormData();
  form.append('image', file);
  const { filename } = await api('POST', '/api/upload', form);
  return filename;
}

// Uploads a whole batch in one request and returns [{filename, originalName}].
async function uploadImages(files) {
  const form = new FormData();
  files.forEach((f) => form.append('images', f));
  const { files: saved } = await api('POST', '/api/upload-batch', form);
  return saved;
}

function setNote(text, clearAfterMs) {
  const note = el('playlist-dirty-note');
  note.textContent = text;
  if (clearAfterMs) setTimeout(() => { if (note.textContent === text) note.textContent = ''; }, clearAfterMs);
}

// Uploaded in chunks so a big drop of images reports progress instead of
// looking frozen, and one bad file only costs its own chunk.
const UPLOAD_CHUNK = 10;

async function addImageFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /^image\//.test(f.type));
  if (!files.length) return;
  // Alphabetical so "slide-01, slide-02, ..." lands in the order people expect.
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const duration = Math.max(3, Number(el('bulk-duration').value) || 10);
  let done = 0;
  const failed = [];

  for (let i = 0; i < files.length; i += UPLOAD_CHUNK) {
    const chunk = files.slice(i, i + UPLOAD_CHUNK);
    setNote(`Uploading ${done + 1}-${Math.min(done + chunk.length, files.length)} of ${files.length}...`);
    try {
      const saved = await uploadImages(chunk);
      saved.forEach((f) => {
        workingPlaylist.push({
          id: crypto.randomUUID(),
          type: 'image',
          filename: f.filename,
          name: f.originalName,
          duration
        });
      });
      renderPlaylist();
    } catch (err) {
      failed.push(err.message);
    }
    done += chunk.length;
  }

  renderPlaylist();
  if (failed.length) {
    setNote(`Added what it could - ${failed.length > 1 ? 'some batches' : 'one batch'} failed`, 6000);
    alert(`Some images could not be uploaded:\n${[...new Set(failed)].join('\n')}`);
  } else {
    setNote(`Added ${files.length} image${files.length > 1 ? 's' : ''} - not pushed yet`, 6000);
  }
}

el('add-image-btn').addEventListener('click', () => el('image-file-input').click());
el('image-file-input').addEventListener('change', async (e) => {
  const files = e.target.files;
  await addImageFiles(files);
  e.target.value = '';
});

// ---- drag & drop images onto the playlist ----
const dropZone = el('playlist-drop');
let dragDepth = 0;

['dragenter', 'dragover'].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (evt === 'dragenter') dragDepth += 1;
    dropZone.classList.add('dragging');
  });
});
dropZone.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropZone.classList.remove('dragging');
});
dropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropZone.classList.remove('dragging');
  if (!selectedId) return;
  await addImageFiles(e.dataTransfer.files);
});

// ---- bulk playlist edits ----
el('apply-bulk-duration').addEventListener('click', () => {
  const duration = Math.max(3, Number(el('bulk-duration').value) || 10);
  workingPlaylist.forEach((item) => { item.duration = duration; });
  renderPlaylist();
  setNote(`Every item set to ${duration}s - not pushed yet`, 4000);
});

el('shuffle-playlist').addEventListener('click', () => {
  for (let i = workingPlaylist.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [workingPlaylist[i], workingPlaylist[j]] = [workingPlaylist[j], workingPlaylist[i]];
  }
  renderPlaylist();
});

el('clear-playlist').addEventListener('click', () => {
  if (!workingPlaylist.length) return;
  if (!confirm('Remove every item from this playlist? Nothing changes on the display until you push.')) return;
  workingPlaylist = [];
  renderPlaylist();
});

el('add-website-btn').addEventListener('click', () => {
  const urlInput = el('website-url');
  const durInput = el('website-duration');
  let url = urlInput.value.trim();
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  const duration = Math.max(3, Number(durInput.value) || 15);
  workingPlaylist.push({ id: crypto.randomUUID(), type: 'website', url, duration });
  urlInput.value = '';
  renderPlaylist();
});

el('save-playlist-btn').addEventListener('click', async () => {
  if (!selectedId) return;
  await api('PUT', `/api/devices/${selectedId}/playlist`, { playlist: workingPlaylist });
  setNote('Pushed \u2713', 2500);
  loadState();
});

// ---- push this playlist to several displays at once ----
function openPushPanel() {
  const targets = latestState.devices.filter((d) => d.status !== 'blocked');
  const imageCount = workingPlaylist.filter((i) => i.type === 'image').length;
  const loopSecs = workingPlaylist.reduce((sum, i) => sum + (Number(i.duration) || 10), 0);
  el('push-summary').textContent = workingPlaylist.length
    ? `${workingPlaylist.length} item${workingPlaylist.length > 1 ? 's' : ''} (${imageCount} image${imageCount === 1 ? '' : 's'}) - one full loop takes about ${Math.round(loopSecs)}s.`
    : 'This playlist is empty - pushing it with "Replace" clears the selected displays.';

  const list = el('push-targets');
  list.innerHTML = '';
  if (!targets.length) {
    list.innerHTML = '<div class="dim">No displays available. Approve a display first.</div>';
  }
  targets.forEach((d) => {
    const row = document.createElement('label');
    row.className = 'push-target';
    const sub = `${d.connected ? 'online' : 'offline'} \u00b7 ${statusLabel(d.status)}`;
    row.innerHTML = `
      <input type="checkbox" value="${escapeHtml(d.id)}" ${d.id === selectedId ? 'checked' : ''} />
      <span class="pt-main">
        <span class="pt-name">${escapeHtml(d.name)}</span>
        <span class="pt-sub">${escapeHtml(sub)}</span>
      </span>
    `;
    list.appendChild(row);
  });

  el('push-error').hidden = true;
  el('push-backdrop').hidden = false;
}

function pushTargetBoxes() {
  return Array.from(el('push-targets').querySelectorAll('input[type="checkbox"]'));
}

el('push-many-btn').addEventListener('click', openPushPanel);
el('push-close').addEventListener('click', () => { el('push-backdrop').hidden = true; });
el('push-backdrop').addEventListener('click', (e) => { if (e.target.id === 'push-backdrop') el('push-backdrop').hidden = true; });
el('push-select-all').addEventListener('click', () => pushTargetBoxes().forEach((b) => { b.checked = true; }));
el('push-select-none').addEventListener('click', () => pushTargetBoxes().forEach((b) => { b.checked = false; }));

el('push-confirm').addEventListener('click', async () => {
  const deviceIds = pushTargetBoxes().filter((b) => b.checked).map((b) => b.value);
  const mode = document.querySelector('input[name="push-mode"]:checked').value;
  const errEl = el('push-error');
  errEl.hidden = true;

  if (!deviceIds.length) {
    errEl.textContent = 'Pick at least one display.';
    errEl.hidden = false;
    return;
  }
  try {
    const result = await api('PUT', '/api/playlist', { deviceIds, playlist: workingPlaylist, mode });
    el('push-backdrop').hidden = true;
    setNote(`Pushed to ${result.updated} display${result.updated === 1 ? '' : 's'} \u2713`, 3500);
    loadState();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

// ---- sponsor overlay panel ----
function openOverlayPanel() {
  overlayWorking = JSON.parse(JSON.stringify(latestState.overlay || {
    enabled: false, imagePath: null, text: '', position: 'bottom-right', size: 'medium', opacity: 0.95
  }));
  el('overlay-enabled').checked = !!overlayWorking.enabled;
  el('overlay-text').value = overlayWorking.text || '';
  el('overlay-position').value = overlayWorking.position || 'bottom-right';
  el('overlay-size').value = overlayWorking.size || 'medium';
  const pct = Math.round((overlayWorking.opacity != null ? overlayWorking.opacity : 0.95) * 100);
  el('overlay-opacity').value = pct;
  el('overlay-opacity-val').textContent = `${pct}%`;
  updateOverlayImagePreview();
  el('overlay-backdrop').hidden = false;
}

function updateOverlayImagePreview() {
  const preview = el('overlay-image-preview');
  if (overlayWorking.imageUrl) {
    preview.style.backgroundImage = `url('${overlayWorking.imageUrl}')`;
    preview.textContent = '';
  } else {
    preview.style.backgroundImage = '';
    preview.textContent = 'No image';
  }
}

el('overlay-btn').addEventListener('click', openOverlayPanel);
el('overlay-close').addEventListener('click', () => { el('overlay-backdrop').hidden = true; });
el('overlay-backdrop').addEventListener('click', (e) => { if (e.target.id === 'overlay-backdrop') el('overlay-backdrop').hidden = true; });

el('overlay-opacity').addEventListener('input', (e) => {
  el('overlay-opacity-val').textContent = `${e.target.value}%`;
});

el('overlay-pick-image').addEventListener('click', () => el('overlay-file-input').click());
el('overlay-file-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const filename = await uploadImage(file);
    overlayWorking.imagePath = filename;
    const base = latestState.selfInfo ? `http://${latestState.selfInfo.ip}:${latestState.selfInfo.port}` : '';
    overlayWorking.imageUrl = `${base}/uploads/${filename}`;
    updateOverlayImagePreview();
  } catch (err) {
    alert(err.message);
  }
});

el('overlay-clear-image').addEventListener('click', () => {
  overlayWorking.imagePath = null;
  overlayWorking.imageUrl = null;
  updateOverlayImagePreview();
});

el('overlay-apply').addEventListener('click', async () => {
  const overlay = {
    enabled: el('overlay-enabled').checked,
    imagePath: overlayWorking.imagePath || null,
    text: el('overlay-text').value.trim(),
    position: el('overlay-position').value,
    size: el('overlay-size').value,
    opacity: Number(el('overlay-opacity').value) / 100
  };
  await api('PUT', '/api/overlay', overlay);
  el('overlay-backdrop').hidden = true;
  loadState();
});

// ---- bootstrap ----
checkAuth();
