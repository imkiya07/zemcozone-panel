'use strict';
/**
 * Amazon Seller connector — Selling Partner API (SP-API), North America.
 *
 * Auth is two-layered, as Amazon requires:
 *   1. Login with Amazon (LWA): refresh token → access token
 *      (see amazon-common.js), sent as the x-amz-access-token header.
 *   2. AWS SigV4: every request is signed with the IAM user's AWS keys
 *      (service "execute-api", region us-east-1). Signing is hand-rolled
 *      with Node crypto — no AWS SDK dependency.
 *
 * creds: { clientId, clientSecret, refreshToken, awsAccessKeyId,
 *          awsSecretAccessKey, sellerId, marketplaceId }
 * marketplaceId defaults to the US marketplace (ATVPDKIKX0DER).
 * Every function accepts an optional fetch implementation for offline tests.
 */
const crypto = require('crypto');
const common = require('./amazon-common');

const HOST = 'sellingpartnerapi-na.amazon.com';
const BASE_URL = `https://${HOST}`;
const REGION = 'us-east-1';
const SERVICE = 'execute-api';
const DEFAULT_MARKETPLACE_ID = 'ATVPDKIKX0DER'; // Amazon.com (US)

const REQUIRED_FIELDS = [
  'clientId',
  'clientSecret',
  'refreshToken',
  'awsAccessKeyId',
  'awsSecretAccessKey',
  'sellerId',
];

function marketplaceIdOf(creds) {
  return String((creds && creds.marketplaceId) || '').trim() || DEFAULT_MARKETPLACE_ID;
}

/* ---------------- SigV4 signing ---------------- */

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data || '', 'utf8').digest('hex');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function uriEncode(str) {
  return encodeURIComponent(str).replace(/[!*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function canonicalQuerystring(query) {
  if (!query) return '';
  return Object.keys(query)
    .sort()
    .map((k) => `${uriEncode(k)}=${uriEncode(String(query[k]))}`)
    .join('&');
}

/**
 * Build a SigV4-signed SP-API request. Exported for tests: given a fixed
 * `date`, the Authorization header is fully deterministic.
 * args: { method, path, query?, body?, accessToken, date? }
 * Returns { url, options } like the other connectors' builders.
 */
function buildSignedRequest(creds, args) {
  const method = (args.method || 'GET').toUpperCase();
  const date = args.date || new Date();
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, ''); // YYYYMMDDTHHMMSSZ
  const dateStamp = amzDate.slice(0, 8);
  const body = args.body || '';
  const payloadHash = sha256Hex(body);

  const headers = {
    host: HOST,
    'x-amz-access-token': String(args.accessToken || ''),
    'x-amz-date': amzDate,
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map((h) => `${h}:${headers[h]}\n`).join('');
  const signedHeaders = signedHeaderNames.join(';');

  const canonicalRequest = [
    method,
    args.path,
    canonicalQuerystring(args.query),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${REGION}/${SERVICE}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac('AWS4' + String(creds.awsSecretAccessKey || ''), dateStamp);
  const kRegion = hmac(kDate, REGION);
  const kService = hmac(kRegion, SERVICE);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.awsAccessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const qs = canonicalQuerystring(args.query);
  return {
    url: BASE_URL + args.path + (qs ? `?${qs}` : ''),
    options: {
      method,
      headers: {
        Authorization: authorization,
        'x-amz-access-token': headers['x-amz-access-token'],
        'x-amz-date': amzDate,
        Accept: 'application/json',
      },
    },
  };
}

function buildMarketplaceParticipationsRequest(creds, accessToken, date) {
  return buildSignedRequest(creds, {
    method: 'GET',
    path: '/sellers/v1/marketplaceParticipations',
    accessToken,
    date,
  });
}

function buildOrdersRequest(creds, accessToken, createdAfterIso, date) {
  return buildSignedRequest(creds, {
    method: 'GET',
    path: '/orders/v0/orders',
    query: { MarketplaceIds: marketplaceIdOf(creds), CreatedAfter: createdAfterIso },
    accessToken,
    date,
  });
}

/* ---------------- error mapping ---------------- */

/** Readable message from an SP-API error response. */
function mapApiError(status, json) {
  const first = json && Array.isArray(json.errors) && json.errors.length ? json.errors[0] : null;
  const detail = first ? ` — ${first.code || ''}${first.message ? `: ${first.message}` : ''}` : '';
  if (status === 401) return `SP-API rejected the access token (HTTP 401)${detail}`;
  if (status === 403) {
    return `SP-API access denied (HTTP 403)${detail}. Check that the IAM keys are valid and the app is authorized for this seller account.`;
  }
  if (status === 429) return 'SP-API rate limit hit (HTTP 429) — wait a moment and try again.';
  return `SP-API request failed (HTTP ${status})${detail}`;
}

/* ---------------- connector interface ---------------- */

/**
 * Test an SP-API connection: exchange the LWA token, then read the
 * seller's marketplace participations.
 * Returns { ok, message, participations? } — never throws for HTTP errors.
 */
async function testConnection(creds, fetchImpl = fetch) {
  const missing = common.missingFields(creds, REQUIRED_FIELDS);
  if (missing.length) {
    return { ok: false, message: `Missing credentials: ${missing.join(', ')}.` };
  }
  const token = await common.getAccessToken(creds, fetchImpl);
  if (!token.ok) return { ok: false, message: token.message };
  try {
    const r = await common.doFetch(
      fetchImpl,
      buildMarketplaceParticipationsRequest(creds, token.accessToken)
    );
    if (!r.ok) return { ok: false, message: mapApiError(r.status, r.json) };
    const list = (r.json && r.json.payload) || [];
    const participations = list.map((p) => ({
      marketplaceId: (p.marketplace && p.marketplace.id) || '',
      name: (p.marketplace && p.marketplace.name) || '',
      countryCode: (p.marketplace && p.marketplace.countryCode) || '',
      participating: Boolean(p.participation && p.participation.isParticipating),
    }));
    const names = participations.map((p) => p.name).filter(Boolean);
    return {
      ok: true,
      message: `Connected — seller ${creds.sellerId} participates in ${participations.length} marketplace(s)${names.length ? `: ${names.join(', ')}` : ''}.`,
      participations,
    };
  } catch (err) {
    return { ok: false, message: `Could not reach SP-API: ${err.message}` };
  }
}

/** Orders from the last 7 days for the configured marketplace. */
async function getData(creds, fetchImpl = fetch) {
  const missing = common.missingFields(creds, REQUIRED_FIELDS);
  if (missing.length) throw new Error(`Missing credentials: ${missing.join(', ')}.`);
  const token = await common.getAccessToken(creds, fetchImpl);
  if (!token.ok) throw new Error(token.message);
  const createdAfter = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const r = await common.doFetch(fetchImpl, buildOrdersRequest(creds, token.accessToken, createdAfter));
  if (!r.ok) throw new Error(mapApiError(r.status, r.json));
  const orders = ((r.json && r.json.payload && r.json.payload.Orders) || []).map((o) => ({
    id: o.AmazonOrderId || '',
    status: o.OrderStatus || '',
    total: o.OrderTotal ? `${o.OrderTotal.CurrencyCode || ''} ${o.OrderTotal.Amount || ''}`.trim() : '',
    items: (Number(o.NumberOfItemsShipped) || 0) + (Number(o.NumberOfItemsUnshipped) || 0),
    purchaseDate: o.PurchaseDate || '',
  }));
  return { marketplaceId: marketplaceIdOf(creds), orders };
}

module.exports = {
  DEFAULT_MARKETPLACE_ID,
  REQUIRED_FIELDS,
  marketplaceIdOf,
  buildSignedRequest,
  buildMarketplaceParticipationsRequest,
  buildOrdersRequest,
  mapApiError,
  testConnection,
  getData,
};
