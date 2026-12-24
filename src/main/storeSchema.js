// Shape of digisign-config.json. Shared by the app (store.js) and the admin
// command line (src/cli/admin.js), which opens the same file without Electron.
const CONFIG_NAME = 'digisign-config';

const schema = {
  mode: { type: ['string', 'null'], default: null }, // 'master' | 'slave'
  deviceId: { type: 'string', default: '' },
  deviceName: { type: 'string', default: '' },
  masterPort: { type: 'number', default: 7845 },
  discoveryPort: { type: 'number', default: 41234 },

  // master-only
  slaves: { type: 'object', default: {} },
  admins: { type: 'array', default: [] }, // [{username, passwordHash, role: 'owner'|'admin', createdAt, mustChangePassword, sessionStamp}]
  sessionSecret: { type: 'string', default: '' },
  overlay: {
    type: 'object',
    default: {
      enabled: false,
      imagePath: null,
      text: '',
      position: 'bottom-right',
      size: 'medium',
      opacity: 0.95
    }
  },

  // slave-only
  masterId: { type: ['string', 'null'], default: null },
  masterAddress: { type: ['object', 'null'], default: null }, // {ip, port}
  cachedPlaylist: { type: 'array', default: [] },
  cachedOverlay: { type: ['object', 'null'], default: null }
};

module.exports = { CONFIG_NAME, schema };
