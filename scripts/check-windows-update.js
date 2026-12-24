// CI check (Windows, elevated): installs the built Control Center, then has the
// installed app run its updater against a local copy of the release API that
// offers the same installer, and checks that it was reinstalled and reopened.
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');

const APP = 'DigiSign Control Center';
const installDir = path.join(process.env.ProgramFiles, APP);
const exe = path.join(installDir, `${APP}.exe`);
const outDir = path.join(__dirname, '../dist/control');
const installer = path.join(outDir, fs.readdirSync(outDir).find((f) => f.endsWith('.exe')));

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
// CSV because tasklist's default table cuts off names this long.
const processes = () => execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' });
const appRunning = () => processes().includes(`"${APP}.exe"`);

async function waitFor(what, check) {
  for (let i = 0; i < 90; i++) {
    if (check()) return;
    await sleep(1000);
  }
  console.error(processes());
  console.error(fs.existsSync(installDir) ? fs.readdirSync(installDir) : `${installDir} is missing`);
  throw new Error(`Timed out waiting for: ${what}`);
}

(async () => {
  execFileSync(installer, ['/S', '--force-run']);
  await waitFor('first install to open the app', appRunning);
  const status = spawnSync('digisign-admin.cmd --help', { cwd: installDir, shell: true, encoding: 'utf8' });
  assert.match(status.stdout, /update --check/);

  const data = fs.readFileSync(installer);
  const server = http.createServer((req, res) => {
    if (req.url === '/file') return res.end(data);
    return res.end(JSON.stringify({
      tag_name: 'v99.0.0',
      assets: [{
        name: path.basename(installer),
        size: data.length,
        digest: `sha256:${crypto.createHash('sha256').update(data).digest('hex')}`,
        browser_download_url: `http://127.0.0.1:${server.address().port}/file`
      }]
    }));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });

  // Upgrading clears the install folder, so this marker shows it happened.
  const marker = path.join(installDir, 'old-version.txt');
  fs.writeFileSync(marker, '');
  // Someone following the README has a prompt open inside the install folder.
  const prompt = spawn('cmd.exe', ['/k'], { cwd: installDir, stdio: ['pipe', 'ignore', 'ignore'] });

  const updateModule = path.join(installDir, 'resources', 'app.asar', 'src', 'cli', 'update.js');
  const script = path.join(process.env.RUNNER_TEMP, 'run-update.js');
  fs.writeFileSync(script, `
    const u = require(${JSON.stringify(updateModule)});
    u.getLatestRelease('http://127.0.0.1:${server.address().port}/latest')
      .then((r) => u.downloadInstaller(r.asset)).then(u.startInstaller)
      .catch((e) => { console.error(e); process.exitCode = 1; });
  `);
  const code = await new Promise((r) => {
    spawn(exe, [script], { cwd: installDir, stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).on('exit', r);
  });
  assert.equal(code, 0, 'updater should exit cleanly before the installer runs');

  await waitFor('old files to be replaced', () => !fs.existsSync(marker) && fs.existsSync(exe));
  await waitFor('the app to reopen', appRunning);
  await waitFor('the admin command to be back', () => fs.existsSync(path.join(installDir, 'digisign-admin.cmd')));
  prompt.kill();
  server.close();
  console.log('Update test passed.');
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
