'use strict';
/**
 * WordPress connector — WordPress REST API with an Application Password.
 * No platform approval needed: each site owner creates an Application
 * Password under Users → Profile in wp-admin, and the panel calls
 * /wp-json/wp/v2/... with HTTP Basic auth (username:app-password).
 *
 * creds: { baseUrl, username, appPassword }
 * Every function accepts an optional fetch implementation so tests can
 * run fully offline with a mock.
 */

function normalizeBaseUrl(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '');
}

function authHeader(creds) {
  const raw = `${creds.username}:${String(creds.appPassword || '').replace(/\s+/g, '')}`;
  return 'Basic ' + Buffer.from(raw, 'utf8').toString('base64');
}

function buildRequest(creds, pathAndQuery) {
  return {
    url: normalizeBaseUrl(creds.baseUrl) + pathAndQuery,
    options: {
      method: 'GET',
      headers: {
        Authorization: authHeader(creds),
        Accept: 'application/json',
      },
    },
  };
}

/** Request builders (exported for tests). */
function buildMeRequest(creds) {
  return buildRequest(creds, '/wp-json/wp/v2/users/me');
}
function buildSiteRequest(creds) {
  return buildRequest(creds, '/wp-json/');
}
function buildPostsRequest(creds, perPage = 10) {
  return buildRequest(
    creds,
    `/wp-json/wp/v2/posts?per_page=${perPage}&_fields=id,date,modified,status,link,title`
  );
}
function buildPagesRequest(creds, perPage = 10) {
  return buildRequest(
    creds,
    `/wp-json/wp/v2/pages?per_page=${perPage}&_fields=id,date,modified,status,link,title`
  );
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
 * Test a WordPress connection: verifies the Application Password against
 * /users/me and reads basic site info from the REST index.
 * Returns { ok, message, site?, user? } — never throws for HTTP errors.
 */
async function testConnection(creds, fetchImpl = fetch) {
  if (!creds || !creds.baseUrl || !creds.username || !creds.appPassword) {
    return { ok: false, message: 'Missing base URL, username or Application Password.' };
  }
  if (!/^https:\/\//i.test(String(creds.baseUrl))) {
    return { ok: false, message: 'Base URL must start with https:// (Application Passwords require HTTPS).' };
  }
  try {
    const me = await doFetch(fetchImpl, buildMeRequest(creds));
    if (!me.ok) {
      const detail = me.json && me.json.message ? ` — ${me.json.message}` : '';
      return { ok: false, message: `WordPress rejected the credentials (HTTP ${me.status})${detail}` };
    }
    const site = await doFetch(fetchImpl, buildSiteRequest(creds));
    const siteInfo = site.ok && site.json
      ? { name: site.json.name || '', description: site.json.description || '', url: site.json.url || '' }
      : null;
    return {
      ok: true,
      message: `Connected as ${me.json.name || me.json.slug || creds.username}${siteInfo && siteInfo.name ? ` on “${siteInfo.name}”` : ''}.`,
      user: { id: me.json.id, name: me.json.name || '', slug: me.json.slug || '', roles: me.json.roles || [] },
      site: siteInfo,
    };
  } catch (err) {
    return { ok: false, message: `Could not reach the site: ${err.message}` };
  }
}

/** Recent posts and pages for the connection detail view. */
async function getData(creds, fetchImpl = fetch) {
  const postsRes = await doFetch(fetchImpl, buildPostsRequest(creds));
  if (!postsRes.ok) {
    throw new Error(`WordPress posts request failed (HTTP ${postsRes.status})`);
  }
  const pagesRes = await doFetch(fetchImpl, buildPagesRequest(creds));
  const slim = (arr) =>
    (Array.isArray(arr) ? arr : []).map((p) => ({
      id: p.id,
      title: p.title && p.title.rendered ? p.title.rendered : '',
      status: p.status || '',
      date: p.date || '',
      modified: p.modified || '',
      link: p.link || '',
    }));
  return {
    posts: slim(postsRes.json),
    pages: pagesRes.ok ? slim(pagesRes.json) : [],
  };
}

module.exports = {
  normalizeBaseUrl,
  buildMeRequest,
  buildSiteRequest,
  buildPostsRequest,
  buildPagesRequest,
  testConnection,
  getData,
};
