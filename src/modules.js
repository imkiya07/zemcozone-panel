'use strict';
/**
 * Module registry — the 11 platforms of the Unified Commerce Panel.
 *
 * availability:
 *   'available'  — no platform approval needed; connect now (connector exists or per-account keys)
 *   'approval'   — needs a platform developer app / review before the API can be used
 *   'draft_only' — usable only in draft/inbox mode by platform policy (TikTok video)
 *   'locked'     — no self-serve access at all (Walmart Connect PPC: Partner Network only)
 *
 * Requirement texts are taken from the ZemcoZone Panel R&D Report
 * (3 December 2026) so the UI states the real blocker, not a guess.
 */
const MODULES = [
  {
    key: 'wordpress',
    name: 'WordPress Sites',
    group: 'Websites',
    api: 'WordPress REST API',
    availability: 'available',
    connector: true,
    requirement:
      'Per-site Application Password — no approval needed. The site must have the REST API enabled and be served over HTTPS.',
  },
  {
    key: 'shopify',
    name: 'Shopify Stores',
    group: 'Commerce',
    api: 'Admin GraphQL API',
    availability: 'available',
    connector: true,
    requirement:
      'Per-store custom app with an Admin API access token — no app review for custom apps. New apps must use GraphQL (REST is legacy).',
  },
  {
    key: 'facebook_page',
    name: 'Facebook Page',
    group: 'Meta',
    api: 'Meta Graph API (Pages)',
    availability: 'available',
    connector: false,
    requirement:
      'Meta developer app + Page permissions. Managing your own Pages works in dev mode; managing other people\u2019s Pages requires Meta App Review.',
  },
  {
    key: 'meta_ads',
    name: 'Meta Ads',
    group: 'Meta',
    api: 'Meta Marketing API',
    availability: 'approval',
    connector: false,
    requirement:
      'Needs ads_read / ads_management permissions. Your own ad account works with standard access; client ad accounts need Advanced Access, which requires Meta business verification. Full Marketing API Access Tier also requires recent API usage (500+ calls in 15 days, <15% errors).',
  },
  {
    key: 'amazon_seller',
    name: 'Amazon Seller',
    group: 'Amazon',
    api: 'Selling Partner API (SP-API)',
    availability: 'available',
    connector: true,
    requirement:
      'SP-API access granted. Connect with the app\u2019s LWA Client ID / Secret, a self-authorized Refresh Token, the IAM user\u2019s AWS keys (requests are SigV4-signed), Seller ID and Marketplace ID. A private app covers your own account; serving clients needs a public app listed in the Amazon Appstore.',
  },
  {
    key: 'amazon_ppc',
    name: 'Amazon PPC',
    group: 'Amazon',
    api: 'Amazon Ads API',
    availability: 'available',
    connector: true,
    requirement:
      'Ads API access granted. Connect with the Ads app\u2019s LWA Client ID / Secret and Refresh Token. Profile ID is optional — leave it blank and the first advertising profile is used.',
  },
  {
    key: 'tiktok_ads',
    name: 'TikTok Ads',
    group: 'TikTok',
    api: 'TikTok API for Business (Marketing API)',
    availability: 'approval',
    connector: false,
    requirement:
      'Needs a TikTok Marketing API developer app and app approval. The Marketing API is a separate system from TikTok for Developers.',
  },
  {
    key: 'tiktok_shop',
    name: 'TikTok Shop',
    group: 'TikTok',
    api: 'TikTok Shop Open API',
    availability: 'approval',
    connector: false,
    requirement:
      'Needs an app in TikTok Shop Partner Center (US: partner.us.tiktokshop.com) with the seller authorizing it. Serving client shops needs a public app / ISV registration — public app review can take more than 3 weeks in the US.',
  },
  {
    key: 'walmart_seller',
    name: 'Walmart Seller',
    group: 'Walmart',
    api: 'Walmart Marketplace API',
    availability: 'approval',
    connector: false,
    requirement:
      'A seller can integrate with their own API keys. Managing client accounts needs approved Solution Provider status, and client connections now go through OAuth in the Walmart App Store — new Delegated Access keys ended 30 July 2026 (existing keys work until 30 April 2027).',
  },
  {
    key: 'tiktok_video',
    name: 'TikTok Video Upload',
    group: 'TikTok',
    api: 'Content Posting API',
    availability: 'draft_only',
    connector: false,
    requirement:
      'Draft/inbox mode only (platform policy): without a passed TikTok audit, posts stay private, and TikTok\u2019s guidelines do not accept agency tools that upload to the team\u2019s own accounts. The panel sends videos to the account inbox as drafts — finishing the post happens in the TikTok app.',
  },
  {
    key: 'walmart_ppc',
    name: 'Walmart PPC',
    group: 'Walmart',
    api: 'Walmart Connect Ads API',
    availability: 'locked',
    connector: false,
    requirement:
      'Partner Network only — locked: the Walmart Connect Ads API is available only to members of the Walmart Connect Partner Network. There is no self-serve signup; access is sales-led through Walmart Connect. Until ZemcoZone is accepted as a partner, Walmart PPC stays in Walmart\u2019s own dashboard.',
  },
];

function getModule(key) {
  return MODULES.find((m) => m.key === key) || null;
}

module.exports = { MODULES, getModule };
