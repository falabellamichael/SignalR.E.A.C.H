'use strict';

/* Shared by every request path. Kept independent of Electron so pointer
 * resolution and rejection paths are executable under the unit-test runner. */
const LOGIN_PROVIDERS_ENDPOINT = 'http://127.0.0.1:20777/_reach/login-providers';
const DEFAULT_ACCOUNT_ORIGIN = 'https://192-102-139-28.sslip.io';
const LEGACY_ACCOUNT_ORIGIN = 'https://unbent-semicolon-hermit.ngrok-free.dev';
const LEGACY_POINTER = 'https://gist.githubusercontent.com/falabellamichael/e261e0c31ad08c373bcd667b6982847a/raw/simple-reach-endpoint.txt';

function migrateReachEndpoint(endpoint) {
  const base = endpoint.replace(/\/+$/, '').replace(/\/v1$/, '');
  return base === LEGACY_ACCOUNT_ORIGIN || base === LEGACY_POINTER ? DEFAULT_ACCOUNT_ORIGIN + '/v1' : endpoint;
}
const { subscriptionRoute } = require('./subscription-providers.cjs');
let subscriptionClient;
function configureSubscriptions(client) { subscriptionClient = client; }
function providerFetch(url, options, fallback = global.fetch) {
  if (subscriptionRoute(url)) {
    if (!subscriptionClient) throw new Error('Subscription accounts are not initialized. Restart Studio.');
    return subscriptionClient.request(url, options);
  }
  return fallback(url, options);
}

function isLoginProvidersEndpoint(value) {
  const v = String(value || '').replace(/\/+$/, '');
  if (v === LOGIN_PROVIDERS_ENDPOINT) return true;
  // A per-subscription root (…/login-providers/<provider>) is the same
  // private local service; one lowercase provider segment only.
  return v.startsWith(LOGIN_PROVIDERS_ENDPOINT + '/')
    && /^\/[a-z0-9_-]+$/.test(v.slice(LOGIN_PROVIDERS_ENDPOINT.length));
}

// The catalog marker belongs only to this fixed local service. Never forward a
// connection key or follow a redirect from the private login-provider API.
function providerRequestOptions(endpoint, accessKey, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (isLoginProvidersEndpoint(endpoint)) {
    for (const key of Object.keys(headers)) if (key.toLowerCase() === 'authorization') delete headers[key];
    headers['X-Reach-Client'] = 'studio';
    return { ...options, headers, redirect: 'error' };
  }
  if (accessKey) headers.Authorization = 'Bearer ' + accessKey;
  return { ...options, headers };
}

async function resolveEndpoint(raw, depth = 0) {
  if (depth > 3) throw new Error('Endpoint pointer redirects in a loop.');
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS endpoint without embedded credentials.');
  }
  const loginProvidersRoot = String(raw).replace(/\/(?:models|chat\/completions)\/?$/, '').replace(/\/+$/, '');
  if (isLoginProvidersEndpoint(loginProvidersRoot)) return loginProvidersRoot;
  if (url.hostname === 'gist.githubusercontent.com' || /\.txt(?:\/v1)?\/?$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/v1\/?$/, '');
    const response = await fetch(url.toString(), { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Endpoint pointer returned HTTP ${response.status}`);
    const target = (await response.text()).trim();
    return resolveEndpoint(target, depth + 1);
  }
  // A pasted endpoint may already carry a version segment AND a trailing API
  // path (".../v1/models"), which the plain /v1$ strip below cannot see because
  // the path ends in "/models", producing ".../v1/models/v1" and a 404. Reduce a
  // known API path back to its version root first, so both spellings converge.
  url.pathname = url.pathname.replace(/\/(?:models|chat\/completions|completions)\/?$/, '');
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '') + '/v1';
  url.search = ''; url.hash = '';
  return url.toString().replace(/\/$/, '');
}

module.exports = { resolveEndpoint, LOGIN_PROVIDERS_ENDPOINT, isLoginProvidersEndpoint, providerRequestOptions, providerFetch, configureSubscriptions, DEFAULT_ACCOUNT_ORIGIN, LEGACY_ACCOUNT_ORIGIN, migrateReachEndpoint };
