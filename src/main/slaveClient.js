const { EventEmitter } = require('events');
const { io } = require('socket.io-client');
const { screen } = require('electron');

const store = require('./store');
const { startListening } = require('./discovery');

class SlaveClient extends EventEmitter {
  constructor() {
    super();
    this.socket = null;
    this.stopListening = null;
    this.currentMasterKey = null; // `${ip}:${port}`
    this.connectionState = 'searching'; // searching | connecting | connected | pending | blocked | offline
  }

  start() {
    const discoveryPort = store.get('discoveryPort');
    this.stopListening = startListening({
      discoveryPort,
      onBeacon: (beacon) => this._onBeacon(beacon)
    });

    // If we already know a master address (paired before), try it immediately
    // while we wait for a fresh broadcast to confirm/update it.
    const known = store.get('masterAddress');
    const knownMasterId = store.get('masterId');
    if (known && knownMasterId) {
      this._connect(known.ip, known.port, knownMasterId);
    }
  }

  stop() {
    if (this.stopListening) this.stopListening();
    if (this.socket) this.socket.disconnect();
  }

  _onBeacon(beacon) {
    const pairedMasterId = store.get('masterId');
    // Once paired to a specific master, ignore beacons from other masters
    // so a second master on the LAN can't hijack this display.
    if (pairedMasterId && beacon.masterId !== pairedMasterId) return;

    const key = `${beacon.ip}:${beacon.port}`;
    if (key === this.currentMasterKey && this.socket && this.socket.connected) return;

    this._connect(beacon.ip, beacon.port, beacon.masterId);
  }

  _connect(ip, port, masterId) {
    const key = `${ip}:${port}`;
    if (this.socket) {
      this.socket.disconnect();
      this.socket.removeAllListeners();
    }
    this.currentMasterKey = key;
    this._setState('connecting');

    this.socket = io(`http://${ip}:${port}`, {
      reconnection: true,
      reconnectionDelay: 1500,
      timeout: 4000
    });

    this.socket.on('connect', () => {
      store.set('masterAddress', { ip, port });
      if (masterId) store.set('masterId', masterId);

      this.socket.emit('hello', {
        deviceId: store.get('deviceId'),
        name: store.get('deviceName'),
        screen: this._getScreenInfo()
      });
    });

    this.socket.on('paired', ({ status }) => {
      this._setState(status); // pending | approved | blocked
      if (status === 'approved') this._setState('connected');
    });

    this.socket.on('playlist', ({ playlist }) => {
      store.set('cachedPlaylist', playlist);
      this.emit('playlist', playlist);
    });

    this.socket.on('overlay', (overlay) => {
      store.set('cachedOverlay', overlay);
      this.emit('overlay', overlay);
    });

    this.socket.on('identify', () => this.emit('identify'));
    this.socket.on('reload', () => this.emit('reload'));

    this.socket.on('disconnect', () => this._setState('offline'));
    this.socket.on('connect_error', () => this._setState('offline'));

    this.socket.io.on('reconnect_attempt', () => {
      if (this.connectionState !== 'connected') this._setState('connecting');
    });

    const heartbeat = setInterval(() => {
      if (this.socket && this.socket.connected) this.socket.emit('heartbeat');
    }, 5000);
    this.socket.on('disconnect', () => clearInterval(heartbeat));
  }

  _getScreenInfo() {
    try {
      const primary = screen.getPrimaryDisplay();
      return { width: primary.size.width, height: primary.size.height };
    } catch (e) {
      return null;
    }
  }

  _setState(state) {
    this.connectionState = state;
    this.emit('state', state);
  }
}

module.exports = SlaveClient;
