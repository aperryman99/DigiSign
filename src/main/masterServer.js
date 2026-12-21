const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const http = require('http');
const { Server: SocketIOServer } = require('socket.io');
const { v4: uuidv4 } = require('uuid');

const store = require('./store');
const { getLocalIPv4 } = require('./discovery');
const { USERNAME_RE, findAdmin, createAdmin, hashPassword } = require('./admins');

const WEB_DIR = path.join(__dirname, '../renderer/web');
const DEFAULT_ROOT_PASSWORD = 'testing123!';

// The stored account behind this request's session, or null if there is no
// session, the account is gone, or its sessions have been revoked.
function currentAdmin(req) {
  const user = req.session.user;
  if (!user) return null;
  const admin = findAdmin(store.get('admins'), user.username);
  return admin && (admin.sessionStamp || '') === user.stamp ? admin : null;
}

class MasterServer {
  constructor(uploadsDir) {
    this.uploadsDir = uploadsDir;
    this.app = null;
    this.httpServer = null;
    this.io = null;
    // deviceId -> live socket
    this.sockets = new Map();
  }

  start(port) {
    if (!fs.existsSync(this.uploadsDir)) fs.mkdirSync(this.uploadsDir, { recursive: true });
    this._ensureSessionSecret();
    this._seedAdmins();

    const app = express();
    this.app = app;

    app.use(express.json());
    app.use(
      session({
        secret: store.get('sessionSecret'),
        name: 'digisign.sid',
        resave: false,
        saveUninitialized: false,
        cookie: { httpOnly: true, sameSite: 'lax', maxAge: 12 * 60 * 60 * 1000 }
      })
    );

    app.use('/uploads', express.static(this.uploadsDir));

    this._registerAuthRoutes(app);
    this._registerAdminRoutes(app);
    this._registerDeviceRoutes(app);

    app.use(express.static(WEB_DIR));
    app.get('*', (req, res) => res.sendFile(path.join(WEB_DIR, 'index.html')));

    this.httpServer = http.createServer(app);
    this.io = new SocketIOServer(this.httpServer, { cors: { origin: '*' } });
    this.io.on('connection', (socket) => this._handleConnection(socket));

    return new Promise((resolve) => {
      this.httpServer.listen(port, () => {
        console.log(`[master] server listening on :${port}`);
        resolve();
      });
    });
  }

  stop() {
    if (this.io) this.io.close();
    if (this.httpServer) this.httpServer.close();
  }

  // ---------- bootstrap ----------

  _ensureSessionSecret() {
    if (!store.get('sessionSecret')) {
      store.set('sessionSecret', crypto.randomBytes(32).toString('hex'));
    }
  }

  _seedAdmins() {
    const admins = store.get('admins');
    if (!admins || admins.length === 0) {
      store.set('admins', [createAdmin('root', DEFAULT_ROOT_PASSWORD, 'owner')]);
    }
  }

  // ---------- auth ----------

  // Accounts can change underneath a live session (removed in the UI, or reset
  // from the admin command line), so every request is checked against the store.
  _requireAuth(req, res, next) {
    if (!currentAdmin(req)) return res.status(401).json({ error: 'Not authenticated' });
    next();
  }

  _requireOwner(req, res, next) {
    const admin = currentAdmin(req);
    if (!admin || admin.role !== 'owner') {
      return res.status(403).json({ error: 'Only an owner can do that' });
    }
    next();
  }

  _registerAuthRoutes(app) {
    app.post('/api/login', (req, res) => {
      const { username, password } = req.body || {};
      const admins = store.get('admins');
      const admin = findAdmin(admins, username);
      if (!admin || !bcrypt.compareSync(String(password || ''), admin.passwordHash)) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      req.session.user = { username: admin.username, stamp: admin.sessionStamp || '' };
      res.json({ username: admin.username, role: admin.role, mustChangePassword: !!admin.mustChangePassword });
    });

    app.post('/api/logout', (req, res) => {
      req.session.destroy(() => res.json({ ok: true }));
    });

    app.get('/api/me', this._requireAuth, (req, res) => {
      const admin = currentAdmin(req);
      res.json({
        username: admin.username,
        role: admin.role,
        mustChangePassword: !!admin.mustChangePassword
      });
    });

    app.post('/api/change-password', this._requireAuth, (req, res) => {
      const { currentPassword, newPassword } = req.body || {};
      if (!newPassword || String(newPassword).length < 8) {
        return res.status(400).json({ error: 'New password must be at least 8 characters' });
      }
      const admins = store.get('admins');
      const admin = admins.find((a) => a.username === req.session.user.username);
      if (!admin) return res.status(404).json({ error: 'Account not found' });
      if (!bcrypt.compareSync(String(currentPassword || ''), admin.passwordHash)) {
        return res.status(401).json({ error: 'Current password is incorrect' });
      }
      admin.passwordHash = hashPassword(newPassword);
      admin.mustChangePassword = false;
      store.set('admins', admins);
      res.json({ ok: true });
    });
  }

  // ---------- admin management ----------

  _registerAdminRoutes(app) {
    app.get('/api/admins', this._requireOwner, (req, res) => {
      const admins = store.get('admins').map((a) => ({
        username: a.username,
        role: a.role,
        createdAt: a.createdAt,
        mustChangePassword: !!a.mustChangePassword
      }));
      res.json({ admins });
    });

    app.post('/api/admins', this._requireOwner, (req, res) => {
      const { username, password, role } = req.body || {};
      const uname = String(username || '').trim();
      if (!USERNAME_RE.test(uname)) {
        return res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, . _ -)' });
      }
      if (!password || String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
      }
      const admins = store.get('admins');
      if (findAdmin(admins, uname)) {
        return res.status(409).json({ error: 'That username already exists' });
      }
      admins.push(createAdmin(uname, password, role));
      store.set('admins', admins);
      res.json({ ok: true });
    });

    app.delete('/api/admins/:username', this._requireOwner, (req, res) => {
      const uname = req.params.username;
      const admins = store.get('admins');
      if (uname.toLowerCase() === req.session.user.username.toLowerCase()) {
        return res.status(400).json({ error: "You can't remove your own account while logged in as it" });
      }
      const target = admins.find((a) => a.username.toLowerCase() === uname.toLowerCase());
      if (!target) return res.status(404).json({ error: 'Admin not found' });
      const owners = admins.filter((a) => a.role === 'owner');
      if (target.role === 'owner' && owners.length <= 1) {
        return res.status(400).json({ error: 'Cannot remove the last owner account' });
      }
      store.set('admins', admins.filter((a) => a.username.toLowerCase() !== uname.toLowerCase()));
      res.json({ ok: true });
    });
  }

  // ---------- devices / playlists / overlay ----------

  _registerDeviceRoutes(app) {
    const upload = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024, files: 200 },
      fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype))
    });

    app.get('/api/state', this._requireAuth, (req, res) => res.json(this.getState()));

    app.post('/api/devices/:id/approve', this._requireAuth, (req, res) => {
      this.approveDevice(req.params.id);
      res.json({ ok: true });
    });
    app.post('/api/devices/:id/block', this._requireAuth, (req, res) => {
      this.blockDevice(req.params.id);
      res.json({ ok: true });
    });
    app.delete('/api/devices/:id', this._requireAuth, (req, res) => {
      this.removeDevice(req.params.id);
      res.json({ ok: true });
    });
    app.put('/api/devices/:id/playlist', this._requireAuth, (req, res) => {
      this.setPlaylist(req.params.id, (req.body && req.body.playlist) || []);
      res.json({ ok: true });
    });
    app.put('/api/playlist', this._requireAuth, (req, res) => {
      const { deviceIds, playlist, mode } = req.body || {};
      if (!Array.isArray(deviceIds) || deviceIds.length === 0) {
        return res.status(400).json({ error: 'Pick at least one display to push to' });
      }
      const updated = this.setPlaylistMany(deviceIds, playlist || [], mode === 'append' ? 'append' : 'replace');
      res.json({ ok: true, updated: updated.length });
    });
    app.post('/api/devices/:id/identify', this._requireAuth, (req, res) => {
      this.identifyDevice(req.params.id);
      res.json({ ok: true });
    });
    app.post('/api/devices/:id/reload', this._requireAuth, (req, res) => {
      this.reloadDevice(req.params.id);
      res.json({ ok: true });
    });
    app.put('/api/overlay', this._requireAuth, (req, res) => {
      this.setOverlay(req.body || {});
      res.json({ ok: true });
    });

    app.post('/api/upload', this._requireAuth, upload.single('image'), (req, res) => {
      if (!req.file) return res.status(400).json({ error: 'No valid image uploaded' });
      res.json({ filename: this._saveUpload(req.file).filename });
    });

    app.post('/api/upload-batch', this._requireAuth, upload.array('images', 200), (req, res) => {
      const files = req.files || [];
      if (!files.length) return res.status(400).json({ error: 'No valid images uploaded' });
      res.json({ files: files.map((f) => this._saveUpload(f)) });
    });
  }

  // ---------- slave socket handling ----------

  _handleConnection(socket) {
    let boundDeviceId = null;

    socket.on('hello', (payload) => {
      const { deviceId, name, screen } = payload || {};
      if (!deviceId) return;
      boundDeviceId = deviceId;
      this.sockets.set(deviceId, socket);

      const slaves = store.get('slaves');
      const existing = slaves[deviceId];
      const now = Date.now();

      if (!existing) {
        slaves[deviceId] = {
          id: deviceId,
          name: name || deviceId,
          ip: socket.handshake.address,
          status: 'pending',
          lastSeen: now,
          screen: screen || null,
          playlist: []
        };
      } else {
        existing.name = name || existing.name;
        existing.ip = socket.handshake.address;
        existing.lastSeen = now;
        existing.screen = screen || existing.screen;
      }
      store.set('slaves', slaves);

      const record = store.get('slaves')[deviceId];
      if (record.status === 'approved') {
        socket.emit('paired', { status: 'approved' });
        socket.emit('playlist', { playlist: this._resolvePlaylist(record.playlist || []) });
        socket.emit('overlay', this._resolveOverlay(store.get('overlay')));
      } else if (record.status === 'blocked') {
        socket.emit('paired', { status: 'blocked' });
      } else {
        socket.emit('paired', { status: 'pending' });
      }
    });

    socket.on('heartbeat', () => {
      if (!boundDeviceId) return;
      const slaves = store.get('slaves');
      if (slaves[boundDeviceId]) {
        slaves[boundDeviceId].lastSeen = Date.now();
        store.set('slaves', slaves);
      }
    });

    socket.on('disconnect', () => {
      if (boundDeviceId) this.sockets.delete(boundDeviceId);
    });
  }

  getState() {
    const slaves = store.get('slaves');
    const devices = Object.values(slaves).map((d) => ({
      ...d,
      playlist: this._resolvePlaylist(d.playlist || []),
      connected: this.sockets.has(d.id)
    }));
    devices.sort((a, b) => a.name.localeCompare(b.name));
    return {
      devices,
      overlay: this._resolveOverlay(store.get('overlay')),
      selfInfo: {
        ip: getLocalIPv4(),
        port: store.get('masterPort'),
        name: store.get('deviceName')
      }
    };
  }

  approveDevice(id) {
    const slaves = store.get('slaves');
    if (!slaves[id]) return;
    slaves[id].status = 'approved';
    store.set('slaves', slaves);
    const socket = this.sockets.get(id);
    if (socket) {
      socket.emit('paired', { status: 'approved' });
      socket.emit('playlist', { playlist: this._resolvePlaylist(slaves[id].playlist || []) });
      socket.emit('overlay', this._resolveOverlay(store.get('overlay')));
    }
  }

  blockDevice(id) {
    const slaves = store.get('slaves');
    if (!slaves[id]) return;
    slaves[id].status = 'blocked';
    store.set('slaves', slaves);
    const socket = this.sockets.get(id);
    if (socket) socket.emit('paired', { status: 'blocked' });
  }

  removeDevice(id) {
    const slaves = store.get('slaves');
    delete slaves[id];
    store.set('slaves', slaves);
    const socket = this.sockets.get(id);
    if (socket) socket.disconnect(true);
  }

  setPlaylist(id, playlist) {
    const slaves = store.get('slaves');
    if (!slaves[id]) return;
    slaves[id].playlist = playlist;
    store.set('slaves', slaves);
    const socket = this.sockets.get(id);
    if (socket) socket.emit('playlist', { playlist: this._resolvePlaylist(playlist) });
  }

  // Push one playlist to several displays at once. `mode` is 'replace' or
  // 'append' — append keeps whatever each display is already showing.
  setPlaylistMany(ids, playlist, mode = 'replace') {
    const slaves = store.get('slaves');
    const updated = [];
    ids.forEach((id) => {
      const record = slaves[id];
      if (!record) return;
      // Each display gets its own copy so later edits to one don't alias another.
      record.playlist = mode === 'append'
        ? [...(record.playlist || []), ...playlist]
        : playlist.map((item) => ({ ...item }));
      updated.push(id);
    });
    store.set('slaves', slaves);

    updated.forEach((id) => {
      const socket = this.sockets.get(id);
      if (socket) socket.emit('playlist', { playlist: this._resolvePlaylist(slaves[id].playlist) });
    });
    return updated;
  }

  identifyDevice(id) {
    const socket = this.sockets.get(id);
    if (socket) socket.emit('identify');
  }

  reloadDevice(id) {
    const socket = this.sockets.get(id);
    if (socket) socket.emit('reload');
  }

  setOverlay(overlay) {
    store.set('overlay', overlay);
    const resolved = this._resolveOverlay(overlay);
    for (const socket of this.sockets.values()) {
      socket.emit('overlay', resolved);
    }
  }

  _saveUpload(file) {
    const ext = path.extname(file.originalname || '') || '.png';
    const filename = `${uuidv4()}${ext}`;
    fs.writeFileSync(path.join(this.uploadsDir, filename), file.buffer);
    return { filename, originalName: file.originalname || filename };
  }

  _baseUrl() {
    return `http://${getLocalIPv4()}:${store.get('masterPort')}`;
  }

  _resolvePlaylist(playlist) {
    const base = this._baseUrl();
    return (playlist || []).map((item) => {
      if (item.type === 'image' && item.filename) {
        return { ...item, url: `${base}/uploads/${item.filename}` };
      }
      return item;
    });
  }

  _resolveOverlay(overlay) {
    if (!overlay) return overlay;
    const base = this._baseUrl();
    return {
      ...overlay,
      imageUrl: overlay.imagePath ? `${base}/uploads/${overlay.imagePath}` : null
    };
  }
}

module.exports = MasterServer;
