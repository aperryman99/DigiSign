// Admin account helpers shared by the web server and the admin command line.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

const hashPassword = (password) => bcrypt.hashSync(String(password), 10);

// A web session is only valid while its stamp matches the account's, so
// giving the account a new stamp signs it out everywhere.
const newSessionStamp = () => crypto.randomBytes(8).toString('hex');

function findAdmin(admins, username) {
  const wanted = String(username || '').toLowerCase();
  return admins.find((a) => a.username.toLowerCase() === wanted);
}

function createAdmin(username, password, role) {
  return {
    username,
    passwordHash: hashPassword(password),
    role: role === 'owner' ? 'owner' : 'admin',
    mustChangePassword: true,
    createdAt: Date.now(),
    sessionStamp: newSessionStamp()
  };
}

module.exports = { USERNAME_RE, hashPassword, newSessionStamp, findAdmin, createAdmin };
