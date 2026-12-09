'use strict';
/**
 * Token vault — AES-256-GCM encryption for per-account credentials.
 * The key is derived from the VAULT_KEY env var (SHA-256 of the string,
 * so any long random string works). Stored payload format is a JSON
 * string: { v:1, iv, tag, data } with base64 fields.
 *
 * Plaintext credentials are NEVER returned by the API after save; the UI
 * only ever sees a non-secret "hint" (e.g. the store domain / site URL).
 */
const crypto = require('crypto');

function getKey() {
  const raw = process.env.VAULT_KEY;
  if (!raw) throw new Error('VAULT_KEY env var is not set');
  return crypto.createHash('sha256').update(String(raw), 'utf8').digest(); // 32 bytes
}

/** Encrypt a JS object; returns the stored string. */
function encryptObject(obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: data.toString('base64'),
  });
}

/** Decrypt a stored string back to the original object. Throws on tamper. */
function decryptObject(stored) {
  const parsed = JSON.parse(stored);
  if (parsed.v !== 1) throw new Error('Unsupported vault payload version');
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getKey(),
    Buffer.from(parsed.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(plain.toString('utf8'));
}

/**
 * Build the safe display hint for a credentials object — non-secret
 * identifiers only (domains, URLs, usernames). Never include secrets.
 */
function hintFor(platform, creds) {
  if (!creds || typeof creds !== 'object') return '';
  if (platform === 'wordpress') return String(creds.baseUrl || '');
  if (platform === 'shopify') return String(creds.storeDomain || '');
  if (platform === 'amazon_seller') {
    return `Seller ${creds.sellerId || ''}${creds.marketplaceId ? ` · ${creds.marketplaceId}` : ''}`.trim();
  }
  if (platform === 'amazon_ppc') {
    return creds.profileId ? `Profile ${creds.profileId}` : 'Ads profile (auto-select)';
  }
  return String(creds.accountId || creds.label || creds.username || '');
}

module.exports = { encryptObject, decryptObject, hintFor };
