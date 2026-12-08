'use strict';
/**
 * Auth helpers — bcrypt password hashing and opaque cookie sessions.
 * Session tokens are random; only their SHA-256 hash is stored in the DB,
 * so a database leak does not leak usable session tokens.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const SESSION_COOKIE = 'zp_session';
const SESSION_TTL_DAYS = 14;

function hashPassword(password) {
  return bcrypt.hashSync(String(password), 10);
}

function verifyPassword(password, hash) {
  if (!hash) return false;
  try {
    return bcrypt.compareSync(String(password), String(hash));
  } catch {
    return false;
  }
}

function createSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');
}

function sessionExpiryDate(now = new Date()) {
  return new Date(now.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
}

const ROLES = ['Owner', 'Admin', 'Staff'];

/** Rank for permission comparisons: Owner > Admin > Staff. */
function roleRank(role) {
  return { Owner: 3, Admin: 2, Staff: 1 }[role] || 0;
}

module.exports = {
  SESSION_COOKIE,
  SESSION_TTL_DAYS,
  ROLES,
  hashPassword,
  verifyPassword,
  createSessionToken,
  hashToken,
  sessionExpiryDate,
  roleRank,
};
