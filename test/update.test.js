const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const { getLatestRelease, isNewer, downloadInstaller } = require('../src/cli/update');

const content = Buffer.from('pretend installer');
const sha = `sha256:${crypto.createHash('sha256').update(content).digest('hex')}`;
let base;
let server;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/file') return res.end(content);
    if (req.url === '/latest') {
      return res.end(JSON.stringify({
        tag_name: 'v1.2.0',
        assets: [
          { name: 'DigiSign-Display-Setup-1.2.0.exe' },
          { name: 'DigiSign-Control-Center-Setup-1.2.0.exe.blockmap' },
          { name: 'DigiSign-Control-Center-Setup-1.2.0.exe' }
        ]
      }));
    }
    if (req.url === '/no-installer') return res.end(JSON.stringify({ tag_name: 'v1.2.0', assets: [] }));
    res.statusCode = 404;
    return res.end();
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('isNewer compares versions numerically', () => {
  assert.ok(isNewer('1.0.10', '1.0.9'));
  assert.ok(isNewer('2.0.0', '1.9.9'));
  assert.ok(!isNewer('1.0.0', '1.0.0'));
  assert.ok(!isNewer('1.9.0', '1.10.0'));
});

test('getLatestRelease picks the Control Center installer', async () => {
  const { version, asset } = await getLatestRelease(`${base}/latest`);
  assert.equal(version, '1.2.0');
  assert.equal(asset.name, 'DigiSign-Control-Center-Setup-1.2.0.exe');
  await assert.rejects(getLatestRelease(`${base}/none`), /No DigiSign release has been published/);
  await assert.rejects(getLatestRelease(`${base}/no-installer`), /no Control Center installer/);
});

test('downloadInstaller only returns a file that matches size and checksum', async () => {
  const asset = { name: 'setup.exe', size: content.length, digest: sha, browser_download_url: `${base}/file` };
  const file = await downloadInstaller(asset);
  assert.deepEqual(fs.readFileSync(file), content);
  fs.rmSync(path.dirname(file), { recursive: true });
  await assert.rejects(downloadInstaller({ ...asset, size: 5 }), /incomplete/);
  await assert.rejects(downloadInstaller({ ...asset, digest: 'sha256:00' }), /checksum/);
});
