'use strict';
/**
 * Database layer — Turso (libsql) in production, local libsql file in dev.
 * Render Free wipes local files on recycle, so production MUST use Turso:
 * set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN. With no Turso URL set, the
 * panel falls back to ./data/panel.db so it can run locally with zero setup.
 */
const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

let client = null;

function getClient() {
  if (client) return client;
  const url = process.env.TURSO_DATABASE_URL;
  if (url) {
    client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || undefined });
  } else {
    const dir = path.join(__dirname, '..', 'data');
    fs.mkdirSync(dir, { recursive: true });
    client = createClient({ url: 'file:' + path.join(dir, 'panel.db') });
  }
  return client;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Staff' CHECK (role IN ('Owner','Admin','Staff')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS workspaces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  client_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS vault_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  label TEXT NOT NULL,
  payload_enc TEXT NOT NULL,
  hint TEXT NOT NULL DEFAULT '',
  last_test_ok INTEGER,
  last_test_message TEXT NOT NULL DEFAULT '',
  last_tested_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vault_workspace ON vault_entries(workspace_id);
CREATE INDEX IF NOT EXISTS idx_vault_platform ON vault_entries(workspace_id, platform);
`;

async function initDb() {
  await getClient().executeMultiple(SCHEMA);
}

/** Run one statement; returns the rows array. */
async function query(sql, args = []) {
  const rs = await getClient().execute({ sql, args });
  return rs.rows;
}

/** Run one statement; returns { lastInsertRowid, rowsAffected }. */
async function run(sql, args = []) {
  const rs = await getClient().execute({ sql, args });
  return { lastInsertRowid: rs.lastInsertRowid, rowsAffected: rs.rowsAffected };
}

async function one(sql, args = []) {
  const rows = await query(sql, args);
  return rows.length ? rows[0] : null;
}

module.exports = { getClient, initDb, query, run, one };
