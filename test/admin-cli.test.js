// Runs the admin command line against a real MasterServer sharing its settings
// file. Set DIGISIGN_ADMIN_CMD to test a packaged digisign-admin.cmd instead of
// the source.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Conf = require('conf');

const { CONFIG_NAME, schema } = require('../src/main/storeSchema');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'digisign test-'));
const store = new Conf({ cwd: dataDir, configName: CONFIG_NAME, schema });

// The server's store module needs Electron; hand it the same file via Conf.
const storePath = require.resolve('../src/main/store');
require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: store };
const MasterServer = require('../src/main/masterServer');

const server = new MasterServer(path.join(dataDir, 'uploads'));
let base;

function cli(...args) {
  const all = [...args, '--data-dir', dataDir];
  const packaged = process.env.DIGISIGN_ADMIN_CMD;
  const res = packaged
    ? spawnSync(`"${packaged}" ${all.map((a) => `"${a}"`).join(' ')}`, { shell: true, encoding: 'utf8' })
    : spawnSync(process.execPath, [path.join(__dirname, '../src/cli/admin.js'), ...all], { encoding: 'utf8' });
  return { code: res.status, out: res.stdout + res.stderr };
}

function ok(...args) {
  const res = cli(...args);
  assert.equal(res.code, 0, res.out);
  return res.out;
}

const passwordIn = (out) => /Temporary password for \S+: (\S+)/.exec(out)[1];

async function login(username, password) {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  return {
    status: res.status,
    body: await res.json(),
    get: (url) => fetch(base + url, { headers: { cookie } })
  };
}

before(async () => {
  await server.start(0);
  base = `http://127.0.0.1:${server.httpServer.address().port}`;
});
after(() => {
  server.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('reset-password signs the user out and sets a temporary password', async () => {
  const old = await login('root', 'testing123!');
  assert.equal((await old.get('/api/me')).status, 200);

  const password = passwordIn(ok('users', 'reset-password', 'ROOT'));

  assert.equal((await old.get('/api/me')).status, 401);
  assert.equal((await login('root', 'testing123!')).status, 401);
  const fresh = await login('root', password);
  assert.equal(fresh.status, 200);
  assert.equal(fresh.body.mustChangePassword, true);
  assert.equal((await fresh.get('/api/me')).status, 200);

  const log = fs.readFileSync(path.join(dataDir, 'admin-cli.log'), 'utf8');
  assert.match(log, /users reset-password root/);
  assert.ok(!log.includes(password));
});

test('add, set-role and remove take effect on a live session', async () => {
  const user = await login('alice', passwordIn(ok('users', 'add', 'alice')));
  assert.equal((await user.get('/api/admins')).status, 403);
  ok('users', 'set-role', 'alice', 'owner');
  assert.equal((await user.get('/api/admins')).status, 200);
  ok('users', 'set-role', 'alice', 'admin');
  assert.equal((await user.get('/api/admins')).status, 403);
  assert.match(ok('users', 'list'), /alice +admin .*temporary/);
  ok('users', 'remove', 'alice');
  assert.equal((await user.get('/api/state')).status, 401);
});

test('a re-created account does not revive the old session', async () => {
  const user = await login('bob', passwordIn(ok('users', 'add', 'bob', '--role', 'owner')));
  ok('users', 'remove', 'bob');
  ok('users', 'add', 'bob');
  assert.equal((await user.get('/api/me')).status, 401);
  ok('users', 'remove', 'bob');
});

test('sign-out ends sessions but keeps the password', async () => {
  const password = passwordIn(ok('users', 'add', 'carol'));
  const first = await login('carol', password);
  ok('sign-out', 'carol');
  assert.equal((await first.get('/api/me')).status, 401);
  const second = await login('carol', password);
  assert.equal(second.status, 200);
  ok('sign-out', '--all');
  assert.equal((await second.get('/api/me')).status, 401);
});

test('refuses unsafe or invalid requests without changing anything', () => {
  const before = JSON.stringify(store.get('admins'));
  const cases = [
    [['users', 'remove', 'root'], /last owner/],
    [['users', 'set-role', 'root', 'admin'], /last owner/],
    [['users', 'reset-password', 'nobody'], /No account named/],
    [['users', 'reset-password'], /Wrong number of arguments/],
    [['users', 'add', 'root'], /already exists/],
    [['users', 'add', 'x'], /3-32 characters/],
    [['users', 'add', 'dave', '--role', 'king'], /Role must be/],
    [['users', 'remove', 'root', '--all'], /can't be used/],
    [['sign-out'], /Use either/],
    [['constructor'], /Unknown command/]
  ];
  for (const [args, message] of cases) {
    const res = cli(...args);
    assert.equal(res.code, 1, args.join(' '));
    assert.match(res.out, message);
  }
  assert.equal(JSON.stringify(store.get('admins')), before);
});

test('status shows the data folder', () => {
  assert.ok(ok('status').includes(dataDir));
});
