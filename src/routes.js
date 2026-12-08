'use strict';
/**
 * API routes for the ZemcoZone Unified Panel.
 * All routes are JSON under /api. Auth is a cookie session (zp_session).
 *
 * Permission model:
 *   Owner — everything, including deleting users and vault entries.
 *   Admin — workspaces, vault, connections, and managing Staff users.
 *   Staff — view everything, test connections; no user management,
 *           no deletes, no new vault entries.
 */
const express = require('express');
const db = require('./db');
const vault = require('./vault');
const auth = require('./auth');
const { MODULES, getModule } = require('./modules');
const { getConnector, hasConnector } = require('../connectors');

const router = express.Router();

/* ---------------- session helpers ---------------- */

async function currentUser(req) {
  const token = req.cookies ? req.cookies[auth.SESSION_COOKIE] : null;
  if (!token) return null;
  const row = await db.one(
    `SELECT u.id, u.name, u.email, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > datetime('now')`,
    [auth.hashToken(token)]
  );
  return row || null;
}

async function startSession(res, userId) {
  const token = auth.createSessionToken();
  const expires = auth.sessionExpiryDate();
  await db.run('INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)', [
    userId,
    auth.hashToken(token),
    expires.toISOString().replace('T', ' ').slice(0, 19),
  ]);
  res.cookie(auth.SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    expires,
  });
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not signed in' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Requires role: ${roles.join(' or ')}` });
    }
    next();
  };
}

router.use(async (req, res, next) => {
  try {
    req.user = await currentUser(req);
    next();
  } catch (err) {
    next(err);
  }
});

/* ---------------- auth ---------------- */

router.get('/auth/state', async (req, res) => {
  const count = await db.one('SELECT COUNT(*) AS n FROM users');
  res.json({ setupRequired: Number(count.n) === 0, user: req.user || null });
});

router.post('/auth/setup', async (req, res) => {
  const count = await db.one('SELECT COUNT(*) AS n FROM users');
  if (Number(count.n) > 0) return res.status(409).json({ error: 'Setup already completed' });
  const { name, email, password } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ error: 'Name, email and password are required' });
  if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const r = await db.run(
    'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
    [String(name).trim(), String(email).trim().toLowerCase(), auth.hashPassword(password), 'Owner']
  );
  const user = await db.one('SELECT id, name, email, role FROM users WHERE id = ?', [Number(r.lastInsertRowid)]);
  await startSession(res, user.id);
  res.status(201).json({ user });
});

router.post('/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
  const user = await db.one('SELECT * FROM users WHERE email = ?', [String(email).trim().toLowerCase()]);
  if (!user || !auth.verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  await startSession(res, user.id);
  res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
});

router.post('/auth/logout', async (req, res) => {
  const token = req.cookies ? req.cookies[auth.SESSION_COOKIE] : null;
  if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', [auth.hashToken(token)]);
  res.clearCookie(auth.SESSION_COOKIE);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

/* ---------------- users (Settings → Team) ---------------- */

router.get('/users', requireRole('Owner', 'Admin'), async (req, res) => {
  const rows = await db.query('SELECT id, name, email, role, created_at FROM users ORDER BY id');
  res.json({ users: rows });
});

router.post('/users', requireRole('Owner', 'Admin'), async (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ error: 'Name, email and password are required' });
  if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const newRole = auth.ROLES.includes(role) ? role : 'Staff';
  if (newRole === 'Owner' && req.user.role !== 'Owner') {
    return res.status(403).json({ error: 'Only the Owner can create another Owner' });
  }
  const existing = await db.one('SELECT id FROM users WHERE email = ?', [String(email).trim().toLowerCase()]);
  if (existing) return res.status(409).json({ error: 'A user with this email already exists' });
  const r = await db.run(
    'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
    [String(name).trim(), String(email).trim().toLowerCase(), auth.hashPassword(password), newRole]
  );
  const user = await db.one('SELECT id, name, email, role, created_at FROM users WHERE id = ?', [Number(r.lastInsertRowid)]);
  res.status(201).json({ user });
});

router.patch('/users/:id', requireRole('Owner', 'Admin'), async (req, res) => {
  const target = await db.one('SELECT * FROM users WHERE id = ?', [Number(req.params.id)]);
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.role === 'Owner' && req.user.role !== 'Owner') {
    return res.status(403).json({ error: 'Only the Owner can modify the Owner account' });
  }
  if (Number(target.id) === Number(req.user.id) && req.body.role && req.body.role !== 'Owner' && target.role === 'Owner') {
    return res.status(400).json({ error: 'The Owner cannot demote their own account' });
  }
  const fields = [];
  const args = [];
  if (req.body.name) { fields.push('name = ?'); args.push(String(req.body.name).trim()); }
  if (req.body.role && auth.ROLES.includes(req.body.role)) { fields.push('role = ?'); args.push(req.body.role); }
  if (req.body.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    fields.push('password_hash = ?'); args.push(auth.hashPassword(req.body.password));
  }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update' });
  args.push(Number(req.params.id));
  await db.run(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, args);
  const user = await db.one('SELECT id, name, email, role, created_at FROM users WHERE id = ?', [Number(req.params.id)]);
  res.json({ user });
});

router.delete('/users/:id', requireRole('Owner'), async (req, res) => {
  if (Number(req.params.id) === Number(req.user.id)) {
    return res.status(400).json({ error: 'You cannot delete your own account' });
  }
  await db.run('DELETE FROM sessions WHERE user_id = ?', [Number(req.params.id)]);
  await db.run('DELETE FROM users WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

/* ---------------- workspaces ---------------- */

router.get('/workspaces', requireAuth, async (req, res) => {
  const rows = await db.query('SELECT * FROM workspaces ORDER BY name');
  res.json({ workspaces: rows });
});

router.post('/workspaces', requireRole('Owner', 'Admin'), async (req, res) => {
  const { name, clientName, notes } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Workspace name is required' });
  const r = await db.run(
    'INSERT INTO workspaces (name, client_name, notes, created_by) VALUES (?, ?, ?, ?)',
    [String(name).trim(), String(clientName || ''), String(notes || ''), req.user.id]
  );
  const ws = await db.one('SELECT * FROM workspaces WHERE id = ?', [Number(r.lastInsertRowid)]);
  res.status(201).json({ workspace: ws });
});

router.patch('/workspaces/:id', requireRole('Owner', 'Admin'), async (req, res) => {
  const ws = await db.one('SELECT * FROM workspaces WHERE id = ?', [Number(req.params.id)]);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const fields = [];
  const args = [];
  if (req.body.name !== undefined) { fields.push('name = ?'); args.push(String(req.body.name)); }
  if (req.body.clientName !== undefined) { fields.push('client_name = ?'); args.push(String(req.body.clientName)); }
  if (req.body.notes !== undefined) { fields.push('notes = ?'); args.push(String(req.body.notes)); }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update' });
  args.push(Number(req.params.id));
  await db.run(`UPDATE workspaces SET ${fields.join(', ')} WHERE id = ?`, args);
  res.json({ workspace: await db.one('SELECT * FROM workspaces WHERE id = ?', [Number(req.params.id)]) });
});

router.delete('/workspaces/:id', requireRole('Owner', 'Admin'), async (req, res) => {
  await db.run('DELETE FROM vault_entries WHERE workspace_id = ?', [Number(req.params.id)]);
  await db.run('DELETE FROM workspaces WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

/* ---------------- vault ---------------- */

function publicEntry(row) {
  // Secrets never leave the server: only metadata + non-secret hint.
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    platform: row.platform,
    label: row.label,
    hint: row.hint,
    hasConnector: hasConnector(row.platform),
    lastTestOk: row.last_test_ok === null || row.last_test_ok === undefined ? null : Number(row.last_test_ok) === 1,
    lastTestMessage: row.last_test_message || '',
    lastTestedAt: row.last_tested_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

router.get('/vault', requireAuth, async (req, res) => {
  const wsId = Number(req.query.workspace_id);
  const rows = wsId
    ? await db.query('SELECT * FROM vault_entries WHERE workspace_id = ? ORDER BY platform, label', [wsId])
    : await db.query('SELECT * FROM vault_entries ORDER BY workspace_id, platform, label');
  res.json({ entries: rows.map(publicEntry) });
});

router.post('/vault', requireRole('Owner', 'Admin'), async (req, res) => {
  const { workspaceId, platform, label, credentials } = req.body || {};
  if (!workspaceId || !platform || !label || !credentials || typeof credentials !== 'object') {
    return res.status(400).json({ error: 'workspaceId, platform, label and credentials are required' });
  }
  if (!getModule(platform)) return res.status(400).json({ error: 'Unknown platform' });
  const ws = await db.one('SELECT id FROM workspaces WHERE id = ?', [Number(workspaceId)]);
  if (!ws) return res.status(404).json({ error: 'Workspace not found' });
  const r = await db.run(
    'INSERT INTO vault_entries (workspace_id, platform, label, payload_enc, hint, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    [Number(workspaceId), platform, String(label).trim(), vault.encryptObject(credentials), vault.hintFor(platform, credentials), req.user.id]
  );
  const row = await db.one('SELECT * FROM vault_entries WHERE id = ?', [Number(r.lastInsertRowid)]);
  res.status(201).json({ entry: publicEntry(row) });
});

router.delete('/vault/:id', requireRole('Owner', 'Admin'), async (req, res) => {
  await db.run('DELETE FROM vault_entries WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

/* ---------------- modules + connections ---------------- */

/** Module list with per-workspace connection state (real states only). */
router.get('/modules', requireAuth, async (req, res) => {
  const wsId = Number(req.query.workspace_id) || null;
  const entries = wsId
    ? await db.query('SELECT * FROM vault_entries WHERE workspace_id = ?', [wsId])
    : [];
  const byPlatform = {};
  for (const e of entries) {
    (byPlatform[e.platform] = byPlatform[e.platform] || []).push(publicEntry(e));
  }
  const modules = MODULES.map((m) => ({
    ...m,
    connections: wsId ? byPlatform[m.key] || [] : [],
    connected: wsId ? Boolean(byPlatform[m.key] && byPlatform[m.key].length) : false,
  }));
  res.json({ modules });
});

router.post('/connections/:entryId/test', requireAuth, async (req, res) => {
  const row = await db.one('SELECT * FROM vault_entries WHERE id = ?', [Number(req.params.entryId)]);
  if (!row) return res.status(404).json({ error: 'Connection not found' });
  const connector = getConnector(row.platform);
  if (!connector) return res.status(400).json({ error: 'This platform has no connector yet' });
  let creds;
  try {
    creds = vault.decryptObject(row.payload_enc);
  } catch {
    return res.status(500).json({ error: 'Stored credentials could not be decrypted (VAULT_KEY changed?)' });
  }
  const result = await connector.testConnection(creds);
  await db.run(
    "UPDATE vault_entries SET last_test_ok = ?, last_test_message = ?, last_tested_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
    [result.ok ? 1 : 0, String(result.message || '').slice(0, 500), row.id]
  );
  const updated = await db.one('SELECT * FROM vault_entries WHERE id = ?', [row.id]);
  res.json({ result, entry: publicEntry(updated) });
});

router.get('/connections/:entryId/data', requireAuth, async (req, res) => {
  const row = await db.one('SELECT * FROM vault_entries WHERE id = ?', [Number(req.params.entryId)]);
  if (!row) return res.status(404).json({ error: 'Connection not found' });
  const connector = getConnector(row.platform);
  if (!connector || typeof connector.getData !== 'function') {
    return res.status(400).json({ error: 'This platform has no data view yet' });
  }
  let creds;
  try {
    creds = vault.decryptObject(row.payload_enc);
  } catch {
    return res.status(500).json({ error: 'Stored credentials could not be decrypted (VAULT_KEY changed?)' });
  }
  try {
    const data = await connector.getData(creds);
    res.json({ data });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

/* ---------------- dashboard ---------------- */

router.get('/dashboard', requireAuth, async (req, res) => {
  const wsId = Number(req.query.workspace_id) || null;
  const wsCount = await db.one('SELECT COUNT(*) AS n FROM workspaces');
  const entryRows = wsId
    ? await db.query('SELECT platform, last_test_ok FROM vault_entries WHERE workspace_id = ?', [wsId])
    : await db.query('SELECT platform, last_test_ok FROM vault_entries');
  const connectedPlatforms = new Set(entryRows.map((r) => r.platform));
  const testedOk = entryRows.filter((r) => Number(r.last_test_ok) === 1).length;
  res.json({
    workspaceCount: Number(wsCount.n),
    connectionCount: entryRows.length,
    connectedPlatforms: [...connectedPlatforms],
    testedOkCount: testedOk,
    moduleCount: MODULES.length,
  });
});

/* ---------------- error handler ---------------- */

// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

module.exports = router;
