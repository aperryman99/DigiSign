#!/usr/bin/env node
// Admin command line for the Control Center PC: account actions that are
// deliberately not in the web UI. Installed as digisign-admin.cmd; from
// source, use `npm run admin -- <command>`.
//
// It edits the same settings file as the app. The app re-reads that file on
// every request, so changes apply at once and also work while it is closed.
//
// It never prompts, because the Windows app .exe has no usable console input.
// Passwords are therefore generated, not typed.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const Conf = require('conf');

const pkg = require('../../package.json');
const { CONFIG_NAME, schema } = require('../main/storeSchema');
const { USERNAME_RE, hashPassword, newSessionStamp, findAdmin, createAdmin } = require('../main/admins');
const { getLatestRelease, isNewer, downloadInstaller, startInstaller } = require('./update');

const APP_NAME = pkg.productName || pkg.name;
const ROLES = ['admin', 'owner'];

const USAGE = `DigiSign admin command line

  status                                  Show the settings file in use and totals
  users list                              List accounts
  users add <username> [--role <role>]    Create an account with a temporary password
  users reset-password <username>         Set a temporary password and sign the user out
  users set-role <username> <role>        Change an account's role
  users remove <username>                 Delete an account and sign it out
  sign-out <username>                     End one user's web sessions
  sign-out --all                          End everyone's web sessions
  update                                  Install the latest release and restart the app
  update --check                          Only show whether an update is available

Roles: admin (default) or owner.
Options:
  --data-dir <folder>    Use the Control Center data in this folder`;

class CliError extends Error {}

// ---------- arguments ----------

function parseArgs(argv) {
  const args = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--all') opts.all = true;
    else if (arg === '--check') opts.check = true;
    else if (arg === '--role' || arg === '--data-dir') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new CliError(`${arg} needs a value`);
      opts[arg === '--role' ? 'role' : 'dataDir'] = value;
    } else if (arg.startsWith('-')) throw new CliError(`Unknown option: ${arg}`);
    else args.push(arg);
  }
  return { args, opts };
}

function checkRole(role) {
  if (!ROLES.includes(role)) throw new CliError(`Role must be one of: ${ROLES.join(', ')}`);
  return role;
}

// ---------- finding and opening the settings file ----------

function requireElevation() {
  if (process.platform !== 'win32') return; // file permissions decide
  try {
    // fltmc only succeeds in an elevated process.
    execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'fltmc.exe'), { stdio: 'ignore' });
  } catch (e) {
    throw new CliError('Administrator rights are needed. Open Command Prompt with "Run as administrator" and try again.');
  }
}

const hasConfig = (dir) => fs.existsSync(path.join(dir, `${CONFIG_NAME}.json`));

function candidateDirs() {
  if (process.platform === 'win32') {
    // "Run as administrator" may switch to a different Windows account than
    // the one that runs the Control Center, so look in every user's profile.
    const usersDir = path.dirname(os.homedir());
    const dirs = fs.readdirSync(usersDir).map((u) => path.join(usersDir, u, 'AppData', 'Roaming', APP_NAME));
    const own = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), APP_NAME);
    const seen = new Map([own, ...dirs].map((d) => [d.toLowerCase(), d]));
    return [...seen.values()];
  }
  if (process.platform === 'darwin') return [path.join(os.homedir(), 'Library', 'Application Support', APP_NAME)];
  return [path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), APP_NAME)];
}

function findDataDir(explicit) {
  if (explicit) {
    const dir = path.resolve(explicit);
    if (!hasConfig(dir)) throw new CliError(`No Control Center data in ${dir}`);
    return dir;
  }
  const found = candidateDirs().filter(hasConfig);
  if (found.length === 1) return found[0];
  if (found.length === 0) {
    throw new CliError('No Control Center data found on this PC. Open the Control Center once first, or pass --data-dir.');
  }
  throw new CliError(`More than one Windows user has Control Center data. Choose one with --data-dir:\n${found.map((d) => `  "${d}"`).join('\n')}`);
}

function openStore(dataDir) {
  const store = new Conf({ cwd: dataDir, configName: CONFIG_NAME, schema });
  if (!store.get('admins').length) {
    throw new CliError(`The Control Center has no accounts in ${dataDir}. Open it once to create the root account.`);
  }
  return store;
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// The running app rewrites the whole file on every display heartbeat, which
// could undo a change made between its read and its write. Check that the
// change stuck and redo it if the old accounts came back.
function updateAdmins(store, change) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const admins = store.get('admins');
    const before = JSON.stringify(admins);
    const next = change(admins) || admins;
    store.set('admins', next);
    sleep(150);
    if (JSON.stringify(store.get('admins')) !== before) return;
  }
  throw new CliError('The change was overwritten by the running app. Please try again.');
}

function audit(dataDir, action) {
  const line = `${new Date().toISOString()}\t${os.userInfo().username}\t${action}\n`;
  try {
    fs.appendFileSync(path.join(dataDir, 'admin-cli.log'), line);
  } catch (e) {
    console.error(`Warning: could not write admin-cli.log (${e.message})`);
  }
}

// ---------- commands ----------

function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes
  const group = () => Array.from({ length: 4 }, () => chars[crypto.randomInt(chars.length)]).join('');
  return [group(), group(), group()].join('-');
}

function mustFind(admins, username) {
  const admin = findAdmin(admins, username);
  if (!admin) throw new CliError(`No account named "${username}". Run "users list" to see them.`);
  return admin;
}

function assertNotLastOwner(admins, admin) {
  if (admin.role === 'owner' && admins.filter((a) => a.role === 'owner').length <= 1) {
    throw new CliError(`"${admin.username}" is the last owner. Make another account an owner first.`);
  }
}

function printPassword(username, password) {
  console.log(`Temporary password for ${username}: ${password}`);
  console.log('It is shown only once. They must choose a new password when they sign in.');
}

const COMMANDS = {
  status: {
    params: 0,
    run({ store, dataDir }) {
      const admins = store.get('admins');
      const displays = Object.values(store.get('slaves'));
      const count = (status) => displays.filter((d) => d.status === status).length;
      console.log(`Version:   ${pkg.version}`);
      console.log(`Data:      ${dataDir}`);
      console.log(`Port:      ${store.get('masterPort')}`);
      console.log(`Accounts:  ${admins.length} (${admins.filter((a) => a.role === 'owner').length} owner)`);
      console.log(`Displays:  ${displays.length} (${count('approved')} approved, ${count('pending')} pending, ${count('blocked')} blocked)`);
    }
  },

  'users list': {
    params: 0,
    run({ store }) {
      const row = (...cols) => console.log(cols.map((c, i) => c.padEnd([34, 8, 12, 0][i])).join('').trimEnd());
      row('USERNAME', 'ROLE', 'CREATED', 'PASSWORD');
      store.get('admins').forEach((a) => {
        const created = a.createdAt ? new Date(a.createdAt).toISOString().slice(0, 10) : '-';
        row(a.username, a.role, created, a.mustChangePassword ? 'temporary' : 'set by user');
      });
    }
  },

  'users add': {
    params: 1,
    options: ['role'],
    run({ store, log, opts }, username) {
      const role = checkRole(opts.role || 'admin');
      if (!USERNAME_RE.test(username)) {
        throw new CliError('Username must be 3-32 characters (letters, numbers, . _ -)');
      }
      const password = tempPassword();
      const admin = createAdmin(username, password, role);
      updateAdmins(store, (admins) => {
        if (findAdmin(admins, username)) throw new CliError(`"${username}" already exists`);
        admins.push(admin);
      });
      log(`users add ${username} role=${role}`);
      console.log(`Created ${username} (${role}).`);
      printPassword(username, password);
    }
  },

  'users reset-password': {
    params: 1,
    run({ store, log }, username) {
      const password = tempPassword();
      const passwordHash = hashPassword(password);
      let name;
      updateAdmins(store, (admins) => {
        const admin = mustFind(admins, username);
        name = admin.username;
        Object.assign(admin, { passwordHash, mustChangePassword: true, sessionStamp: newSessionStamp() });
      });
      log(`users reset-password ${name}`);
      console.log(`Password reset. ${name} has been signed out everywhere.`);
      printPassword(name, password);
    }
  },

  'users set-role': {
    params: 2,
    run({ store, log }, username, role) {
      checkRole(role);
      const admin = mustFind(store.get('admins'), username);
      if (admin.role === role) {
        console.log(`${admin.username} is already ${role}.`);
        return;
      }
      updateAdmins(store, (admins) => {
        const target = mustFind(admins, username);
        if (role !== 'owner') assertNotLastOwner(admins, target);
        target.role = role;
      });
      log(`users set-role ${admin.username} ${role}`);
      console.log(`${admin.username} is now ${role}.`);
    }
  },

  'users remove': {
    params: 1,
    run({ store, log }, username) {
      let name;
      updateAdmins(store, (admins) => {
        const admin = mustFind(admins, username);
        assertNotLastOwner(admins, admin);
        name = admin.username;
        return admins.filter((a) => a !== admin);
      });
      log(`users remove ${name}`);
      console.log(`Removed ${name}.`);
    }
  },

  'sign-out': {
    params: [0, 1],
    options: ['all'],
    run({ store, log, opts }, username) {
      if (!!username === !!opts.all) throw new CliError('Use either "sign-out <username>" or "sign-out --all"');
      let names;
      updateAdmins(store, (admins) => {
        const targets = opts.all ? admins : [mustFind(admins, username)];
        targets.forEach((a) => { a.sessionStamp = newSessionStamp(); });
        names = targets.map((a) => a.username);
      });
      log(`sign-out ${opts.all ? '--all' : names[0]}`);
      console.log(`Signed out: ${names.join(', ')}`);
    }
  },

  update: {
    params: 0,
    options: ['check'],
    needsData: false, // must also work when the settings file is the problem
    async run({ opts }) {
      console.log(`Installed version: ${pkg.version}`);
      const { version, asset } = await getLatestRelease();
      console.log(`Latest release:    ${version}`);
      if (!isNewer(version, pkg.version)) {
        console.log('DigiSign Control Center is up to date.');
        return;
      }
      if (opts.check) {
        console.log('An update is available. Run "digisign-admin update" to install it.');
        return;
      }
      if (process.platform !== 'win32' || pkg.digisignRole !== 'master') {
        throw new CliError('Only the installed Windows app can update itself. From source, use git pull.');
      }
      console.log(`Downloading ${asset.name} (${Math.round(asset.size / 1e6)} MB)...`);
      const file = await downloadInstaller(asset);
      await startInstaller(file);
      try {
        audit(findDataDir(opts.dataDir), `update ${pkg.version} -> ${version}`);
      } catch (e) { /* no single data folder to log to */ }
      console.log(`Installing ${version}. The Control Center will close and reopen in a minute or two.`);
      console.log('Run "digisign-admin status" afterwards to confirm the version.');
    }
  }
};

async function main(argv) {
  if (pkg.digisignRole === 'slave') throw new CliError('This tool only works on the Control Center PC.');

  const { args, opts } = parseArgs(argv);
  if (opts.help || args.length === 0 || args[0] === 'help') {
    console.log(USAGE);
    return;
  }

  const name = args[0] === 'users' ? args.slice(0, 2).join(' ') : args[0];
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  if (!command) throw new CliError(`Unknown command: ${args.join(' ')}\n\n${USAGE}`);

  const params = args.slice(name.split(' ').length);
  const [min, max] = [command.params].flat().length === 2 ? command.params : [command.params, command.params];
  if (params.length < min || params.length > max) {
    throw new CliError(`Wrong number of arguments for "${name}"\n\n${USAGE}`);
  }
  for (const opt of ['role', 'all', 'check']) {
    if (opts[opt] !== undefined && !(command.options || []).includes(opt)) {
      throw new CliError(`--${opt} can't be used with "${name}"`);
    }
  }

  requireElevation();
  if (command.needsData === false) {
    await command.run({ opts });
    return;
  }
  const dataDir = findDataDir(opts.dataDir);
  const store = openStore(dataDir);
  command.run({ store, dataDir, opts, log: (action) => audit(dataDir, action) }, ...params);
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err instanceof CliError ? err.message : `Failed: ${err.message}`);
  process.exitCode = 1;
});
