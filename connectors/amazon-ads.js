'use strict';
/**
 * Amazon PPC connector — Amazon Ads API (North America).
 *
 * Auth: Login with Amazon (LWA) refresh token → access token (see
 * amazon-common.js). Ads calls carry the Bearer token plus the
 * Amazon-Advertising-API-ClientId header; profile-scoped calls also
 * carry Amazon-Advertising-API-Scope with the advertising Profile ID.
 *
 * creds: { clientId, clientSecret, refreshToken, profileId? }
 * profileId is optional — when blank, the first profile returned by
 * GET /v2/profiles is used for the campaigns view.
 * Every function accepts an optional fetch implementation for offline tests.
 */
const common = require('./amazon-common');

const BASE_URL = 'https://advertising-api.amazon.com';
const SP_CAMPAIGNS_MEDIA_TYPE = 'application/vnd.spCampaign.v3+json';

const REQUIRED_FIELDS = ['clientId', 'clientSecret', 'refreshToken'];

function baseHeaders(creds, accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Amazon-Advertising-API-ClientId': String(creds.clientId || ''),
    Accept: 'application/json',
  };
}

/** Request builders (exported for tests). */
function buildProfilesRequest(creds, accessToken) {
  return {
    url: `${BASE_URL}/v2/profiles`,
    options: { method: 'GET', headers: baseHeaders(creds, accessToken) },
  };
}

function buildCampaignsRequest(creds, accessToken, profileId) {
  return {
    url: `${BASE_URL}/sp/campaigns/list`,
    options: {
      method: 'POST',
      headers: {
        ...baseHeaders(creds, accessToken),
        'Amazon-Advertising-API-Scope': String(profileId),
        'Content-Type': SP_CAMPAIGNS_MEDIA_TYPE,
        Accept: SP_CAMPAIGNS_MEDIA_TYPE,
      },
      body: JSON.stringify({}),
    },
  };
}

/** Readable message from an Ads API error response. */
function mapApiError(status, json) {
  const detail =
    json && (json.message || json.details)
      ? ` — ${json.message || json.details}`
      : json && json.error
        ? ` — ${json.error}`
        : '';
  if (status === 401) return `Amazon Ads rejected the access token (HTTP 401)${detail}`;
  if (status === 403) {
    return `Amazon Ads access denied (HTTP 403)${detail}. The profile may not be an advertiser profile, or the Ads app lacks access to it.`;
  }
  if (status === 429) return 'Amazon Ads rate limit hit (HTTP 429) — wait a moment and try again.';
  return `Amazon Ads request failed (HTTP ${status})${detail}`;
}

function slimProfile(p) {
  return {
    profileId: p.profileId,
    countryCode: p.countryCode || '',
    accountName: (p.accountInfo && p.accountInfo.name) || '',
    accountType: (p.accountInfo && p.accountInfo.type) || '',
  };
}

async function fetchProfiles(creds, fetchImpl, accessToken) {
  const r = await common.doFetch(fetchImpl, buildProfilesRequest(creds, accessToken));
  if (!r.ok) throw new Error(mapApiError(r.status, r.json));
  return Array.isArray(r.json) ? r.json.map(slimProfile) : [];
}

/**
 * Test an Ads API connection: exchange the LWA token, then list the
 * advertising profiles the app can see.
 * Returns { ok, message, profiles? } — never throws for HTTP errors.
 */
async function testConnection(creds, fetchImpl = fetch) {
  const missing = common.missingFields(creds, REQUIRED_FIELDS);
  if (missing.length) {
    return { ok: false, message: `Missing credentials: ${missing.join(', ')}.` };
  }
  const token = await common.getAccessToken(creds, fetchImpl);
  if (!token.ok) return { ok: false, message: token.message };
  try {
    const profiles = await fetchProfiles(creds, fetchImpl, token.accessToken);
    if (!profiles.length) {
      return { ok: false, message: 'Connected to Amazon Ads, but no advertising profiles were returned for this app.' };
    }
    const first = profiles[0];
    return {
      ok: true,
      message: `Connected — ${profiles.length} advertising profile(s) found${first.accountName ? `, e.g. “${first.accountName}” (${first.countryCode})` : ''}.`,
      profiles,
    };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

/**
 * Sponsored Products campaigns for the configured (or first) profile.
 * An empty campaign list is a valid result, not an error.
 */
async function getData(creds, fetchImpl = fetch) {
  const missing = common.missingFields(creds, REQUIRED_FIELDS);
  if (missing.length) throw new Error(`Missing credentials: ${missing.join(', ')}.`);
  const token = await common.getAccessToken(creds, fetchImpl);
  if (!token.ok) throw new Error(token.message);

  let profileId = String((creds && creds.profileId) || '').trim();
  if (!profileId) {
    const profiles = await fetchProfiles(creds, fetchImpl, token.accessToken);
    if (!profiles.length) throw new Error('No advertising profiles found for this app.');
    profileId = String(profiles[0].profileId);
  }

  const r = await common.doFetch(fetchImpl, buildCampaignsRequest(creds, token.accessToken, profileId));
  if (!r.ok) throw new Error(mapApiError(r.status, r.json));
  const list = (r.json && (r.json.campaigns || r.json)) || [];
  const campaigns = (Array.isArray(list) ? list : []).map((c) => ({
    id: c.campaignId,
    name: c.name || '',
    state: c.state || '',
    budget: c.budget && typeof c.budget === 'object'
      ? (c.budget.budget ?? null)
      : (c.dailyBudget ?? null),
    budgetType: c.budget && typeof c.budget === 'object' ? (c.budget.budgetType || '') : (c.dailyBudget ? 'DAILY' : ''),
  }));
  return {
    profileId,
    campaigns,
    note: campaigns.length ? '' : 'No Sponsored Products campaigns found for this profile.',
  };
}

module.exports = {
  REQUIRED_FIELDS,
  SP_CAMPAIGNS_MEDIA_TYPE,
  buildProfilesRequest,
  buildCampaignsRequest,
  mapApiError,
  testConnection,
  getData,
};
