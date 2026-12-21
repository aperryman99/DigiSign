#!/usr/bin/env node
// Builds the Windows installers.
//   node scripts/build-windows.js control   -> DigiSign Control Center installer
//   node scripts/build-windows.js display   -> DigiSign Display installer
//   node scripts/build-windows.js           -> both
// Add --publish to upload them to the GitHub Release for this version.
//
// Works on Windows natively. On Linux/macOS it also works without Wine:
// the exe resources are written by scripts/after-pack-win.js, and the NSIS
// uninstaller is extracted with electron-builder's own reader instead of
// running the installer under Wine.
const path = require('path');

const args = process.argv.slice(2);
const publish = args.includes('--publish') ? 'always' : 'never';
const roles = args.filter((a) => !a.startsWith('--'));
const targets = roles.length ? roles : ['control', 'display'];

if (process.platform !== 'win32') {
  // electron-builder only uses its Wine-free uninstaller extraction on macOS
  // Catalina+. It works on any OS, so opt in to it everywhere off Windows.
  const macosVersion = require('app-builder-lib/out/util/macosVersion');
  macosVersion.isMacOsCatalina = () => true;
}

const { build, Platform, Arch } = require('electron-builder');

(async () => {
  for (const role of targets) {
    process.env.DIGISIGN_ROLE = role;
    delete require.cache[require.resolve('../electron-builder.roles.js')];
    const config = require('../electron-builder.roles.js');
    console.log(`\n=== Building ${config.productName} ===`);
    await build({
      projectDir: path.join(__dirname, '..'),
      targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
      config,
      publish
    });
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
