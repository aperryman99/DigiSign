// Builds the two Windows installers:
//   npm run dist:control  -> "DigiSign Control Center" (master only)
//   npm run dist:display  -> "DigiSign Display" (slave only)
// Each build locks the app to one role (no Master/Slave chooser), installs
// for all users, opens the Windows Firewall for the app, and uses its own
// settings folder so both can be installed on the same PC.
// publish settings come from package.json, which electron-builder merges in.
const { publish, ...base } = require('./package.json').build;

const ROLES = {
  control: {
    role: 'master',
    appId: 'com.abe.digisign.control',
    productName: 'DigiSign Control Center',
    artifactBase: 'DigiSign-Control-Center',
    include: 'build/installer-control.nsh',
    // Admin command line, next to the .exe. Not shipped with the Display.
    extraFiles: [{ from: 'build/digisign-admin.cmd', to: 'digisign-admin.cmd' }]
  },
  display: {
    role: 'slave',
    appId: 'com.abe.digisign.display',
    productName: 'DigiSign Display',
    artifactBase: 'DigiSign-Display',
    include: 'build/installer-display.nsh'
  }
};

const which = process.env.DIGISIGN_ROLE;
const r = ROLES[which];
if (!r) throw new Error(`Set DIGISIGN_ROLE to one of: ${Object.keys(ROLES).join(', ')}`);

module.exports = {
  ...base,
  appId: r.appId,
  productName: r.productName,
  extraMetadata: { digisignRole: r.role, productName: r.productName },
  directories: { output: `dist/${which}` },
  artifactName: `${r.artifactBase}-Setup-\${version}.\${ext}`,
  extraFiles: r.extraFiles || [],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.ico',
    // Off Windows, rcedit needs Wine; scripts/after-pack-win.js does its job instead.
    signAndEditExecutable: process.platform === 'win32'
  },
  afterPack: './scripts/after-pack-win.js',
  nsis: {
    oneClick: false,
    perMachine: true,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: r.productName,
    uninstallDisplayName: r.productName,
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    include: r.include
  },
};
