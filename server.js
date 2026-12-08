'use strict';
/**
 * ZemcoZone Unified Commerce Panel — server entry point.
 * Express serves the JSON API (/api) and the single-page admin UI.
 */
require('./src/env');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const db = require('./src/db');
const apiRoutes = require('./src/routes');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use('/api', apiRoutes);
app.use(express.static(path.join(__dirname, 'public')));
// SPA fallback: any non-API GET returns the app shell.
app.get(/^\/(?!api\/).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function main() {
  if (!process.env.VAULT_KEY) {
    console.error('ERROR: VAULT_KEY env var is not set. See .env.example.');
    process.exit(1);
  }
  await db.initDb();
  app.listen(PORT, () => {
    console.log(`ZemcoZone Panel listening on http://localhost:${PORT}`);
    console.log(
      process.env.TURSO_DATABASE_URL
        ? 'Database: Turso (persistent)'
        : 'Database: local file ./data/panel.db (set TURSO_DATABASE_URL for production)'
    );
  });
}

main().catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
