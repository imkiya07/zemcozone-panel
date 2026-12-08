'use strict';
/**
 * Shopify connector — Admin GraphQL API with a per-store custom app token.
 * No app review: the store owner creates a custom app in Shopify admin
 * (Settings → Apps and sales channels → Develop apps) and pastes its
 * Admin API access token (shpat_...) into the panel vault.
 *
 * creds: { storeDomain, accessToken }
 * Every function accepts an optional fetch implementation for offline tests.
 */

const API_VERSION = '2025-01';

const SHOP_QUERY = `{
  shop {
    name
    myshopifyDomain
    primaryDomain { url }
    currencyCode
    plan { displayName }
  }
}`;

const PRODUCT_COUNT_QUERY = `{
  productsCount {
    count
  }
}`;

function normalizeDomain(storeDomain) {
  return String(storeDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
}

/** Request builder (exported for tests). */
function buildGraphQLRequest(creds, query) {
  const domain = normalizeDomain(creds.storeDomain);
  return {
    url: `https://${domain}/admin/api/${API_VERSION}/graphql.json`,
    options: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Shopify-Access-Token': String(creds.accessToken || ''),
      },
      body: JSON.stringify({ query }),
    },
  };
}

function buildShopRequest(creds) {
  return buildGraphQLRequest(creds, SHOP_QUERY);
}
function buildProductCountRequest(creds) {
  return buildGraphQLRequest(creds, PRODUCT_COUNT_QUERY);
}

async function doFetch(fetchImpl, req) {
  const res = await fetchImpl(req.url, req.options);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON response */
  }
  return { status: res.status, ok: res.ok, json, text };
}

/**
 * Test a Shopify connection with the shop query.
 * Returns { ok, message, shop? } — never throws for HTTP/GraphQL errors.
 */
async function testConnection(creds, fetchImpl = fetch) {
  if (!creds || !creds.storeDomain || !creds.accessToken) {
    return { ok: false, message: 'Missing store domain or Admin API access token.' };
  }
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(normalizeDomain(creds.storeDomain))) {
    return { ok: false, message: 'Store domain must be the full *.myshopify.com domain.' };
  }
  try {
    const r = await doFetch(fetchImpl, buildShopRequest(creds));
    if (!r.ok) {
      return { ok: false, message: `Shopify rejected the request (HTTP ${r.status}). Check the access token and its API scopes.` };
    }
    if (r.json && Array.isArray(r.json.errors) && r.json.errors.length) {
      return { ok: false, message: `Shopify error: ${r.json.errors[0].message || 'unknown error'}` };
    }
    const shop = r.json && r.json.data ? r.json.data.shop : null;
    if (!shop) return { ok: false, message: 'Shopify returned no shop data for this token.' };
    return { ok: true, message: `Connected to “${shop.name}” (${shop.myshopifyDomain}).`, shop };
  } catch (err) {
    return { ok: false, message: `Could not reach Shopify: ${err.message}` };
  }
}

/** Shop info + product count for the connection detail view. */
async function getData(creds, fetchImpl = fetch) {
  const shopRes = await doFetch(fetchImpl, buildShopRequest(creds));
  if (!shopRes.ok || !shopRes.json || !shopRes.json.data) {
    throw new Error(`Shopify shop request failed (HTTP ${shopRes.status})`);
  }
  const countRes = await doFetch(fetchImpl, buildProductCountRequest(creds));
  let productCount = null;
  if (countRes.ok && countRes.json && countRes.json.data && countRes.json.data.productsCount) {
    productCount = countRes.json.data.productsCount.count;
  }
  return { shop: shopRes.json.data.shop, productCount };
}

module.exports = {
  API_VERSION,
  SHOP_QUERY,
  PRODUCT_COUNT_QUERY,
  normalizeDomain,
  buildGraphQLRequest,
  buildShopRequest,
  buildProductCountRequest,
  testConnection,
  getData,
};
