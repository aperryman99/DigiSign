const dgram = require('dgram');
const os = require('os');

const MAGIC = 'digisign-beacon';

function getLocalIPv4() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

/**
 * Master side: periodically broadcast presence on the LAN so slaves can
 * auto-discover this machine without typing an IP address.
 */
function startBroadcasting({ discoveryPort, masterPort, masterId, name }) {
  const socket = dgram.createSocket('udp4');
  let timer = null;

  socket.on('error', (err) => {
    console.error('[discovery] broadcast socket error', err);
  });

  socket.bind(() => {
    socket.setBroadcast(true);
    const send = () => {
      const payload = Buffer.from(
        JSON.stringify({
          magic: MAGIC,
          type: 'digisign-master',
          masterId,
          name,
          ip: getLocalIPv4(),
          port: masterPort
        })
      );
      socket.send(payload, 0, payload.length, discoveryPort, '255.255.255.255');
    };
    send();
    timer = setInterval(send, 3000);
  });

  return () => {
    if (timer) clearInterval(timer);
    try { socket.close(); } catch (e) { /* noop */ }
  };
}

/**
 * Slave side: listen for master broadcasts on the LAN.
 * onBeacon(beacon) is called whenever a valid beacon is heard.
 */
function startListening({ discoveryPort, onBeacon }) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

  socket.on('error', (err) => {
    console.error('[discovery] listen socket error', err);
  });

  socket.on('message', (msg) => {
    try {
      const data = JSON.parse(msg.toString());
      if (data && data.magic === MAGIC && data.type === 'digisign-master') {
        onBeacon(data);
      }
    } catch (e) {
      // ignore malformed packets
    }
  });

  socket.bind(discoveryPort, () => {
    try { socket.setBroadcast(true); } catch (e) { /* noop */ }
  });

  return () => {
    try { socket.close(); } catch (e) { /* noop */ }
  };
}

module.exports = { startBroadcasting, startListening, getLocalIPv4 };
