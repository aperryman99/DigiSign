// Finds, downloads and starts the latest Control Center installer from GitHub
// Releases. The install site's install.ps1 uses the same releases and names.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const REPO = 'aperryman99/DigiSign';
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const INSTALLER_RE = /^DigiSign-Control-Center-Setup-.*\.exe$/;
const HEADERS = { 'User-Agent': 'DigiSign-Admin' };

async function request(url, headers) {
  try {
    return await fetch(url, { headers: { ...HEADERS, ...headers } });
  } catch (e) {
    throw new Error(`Couldn't reach GitHub (${(e.cause && e.cause.message) || e.message}). Check the internet connection.`);
  }
}

async function getLatestRelease(url = LATEST_URL) {
  const res = await request(url, { Accept: 'application/vnd.github+json' });
  if (res.status === 404) throw new Error(`No DigiSign release has been published yet. See ${RELEASES_PAGE}`);
  if (!res.ok) throw new Error(`Couldn't read the latest release from GitHub (HTTP ${res.status}). Try again later.`);
  const release = await res.json();
  const asset = (release.assets || []).find((a) => INSTALLER_RE.test(a.name));
  if (!asset) throw new Error(`Release ${release.tag_name} has no Control Center installer. See ${RELEASES_PAGE}`);
  return { version: release.tag_name.replace(/^v/, ''), asset };
}

function isNewer(candidate, current) {
  const parse = (v) => v.split(/[-+]/)[0].split('.').map(Number);
  const [a, b] = [parse(candidate), parse(current)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

async function downloadInstaller(asset) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'digisign-update-'));
  const file = path.join(dir, path.basename(asset.name));
  try {
    const res = await request(asset.browser_download_url);
    if (!res.ok) throw new Error(`The download failed (HTTP ${res.status}).`);
    const hash = crypto.createHash('sha256');
    let size = 0;
    await pipeline(
      Readable.fromWeb(res.body),
      async function* check(chunks) {
        for await (const chunk of chunks) {
          size += chunk.length;
          hash.update(chunk);
          yield chunk;
        }
      },
      fs.createWriteStream(file)
    );
    if (size !== asset.size) throw new Error('The download was incomplete. Please try again.');
    // GitHub publishes a checksum for each release file (absent on old ones).
    if (asset.digest && asset.digest !== `sha256:${hash.digest('hex')}`) {
      throw new Error('The download does not match the checksum on GitHub, so it was not installed.');
    }
    return file;
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// The installer closes every process of the app's .exe, including this one,
// so start it on its own and let the caller exit rather than wait for it.
function startInstaller(file) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    const child = spawn(file, ['--updated', '/S', '--force-run'], {
      cwd: path.dirname(file),
      detached: true,
      stdio: 'ignore',
      env
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

module.exports = { getLatestRelease, isNewer, downloadInstaller, startInstaller };
