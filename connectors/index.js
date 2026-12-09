'use strict';
/**
 * Connector registry — one entry per platform that has a working
 * connector in this phase. Later phases add a file per platform here
 * (meta.js, amazon.js, tiktok.js, walmart.js) exporting the same shape:
 *   { testConnection(creds, fetchImpl?), getData(creds, fetchImpl?) }
 * Platforms without a connector stay visible in the module registry
 * (src/modules.js) with their approval status — no fake data.
 */
const wordpress = require('./wordpress');
const shopify = require('./shopify');
const amazonSeller = require('./amazon-spapi');
const amazonPpc = require('./amazon-ads');

const CONNECTORS = {
  wordpress,
  shopify,
  amazon_seller: amazonSeller,
  amazon_ppc: amazonPpc,
};

function getConnector(platform) {
  return CONNECTORS[platform] || null;
}

function hasConnector(platform) {
  return Boolean(CONNECTORS[platform]);
}

module.exports = { CONNECTORS, getConnector, hasConnector };
