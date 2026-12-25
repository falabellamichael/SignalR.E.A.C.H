'use strict';

// Hosted credentials live only in Electron main and the OS-encrypted session
// file. The renderer receives this module's explicit public projection.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { atomicWriteJson } = require('./atomic-write.cjs');
const { DEFAULT_ACCOUNT_ORIGIN, LEGACY_ACCOUNT_ORIGIN } = require('./endpoint.cjs');
const MANAGED_ID = 'reach_hosted';
const loopback = host => ['localhost', '127.0.0.1', '[::1]'].includes(host);
function serviceUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('Enter the hosted REACH service URL.'); }
  if (url.username || url.password || url.search || url.hash || !['/', '/v1', '/v1/'].includes(url.pathname) ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && loopback(url.hostname))) {
    throw new Error('Enter an HTTPS service URL or localhost HTTP URL, optionally ending in /v1, without credentials.');
  }
  return url.origin === LEGACY_ACCOUNT_ORIGIN ? DEFAULT_ACCOUNT_ORIGIN : url.origin;
}
function browserUrl(value, base) {
  let url;
  try { url = new URL(value); } catch { throw new Error('The service returned an invalid browser URL.'); }
  if (url.origin !== base || url.username || url.password || !['https:', 'http:'].includes(url.protocol)) {
    throw new Error('The service returned a browser URL outside its configured origin.');
  }
  return url.href;
}
function signInBrowserUrl(value, base, linking = false) {
  const url = new URL(browserUrl(value, base));
  // The public website approves the flow. Its verifier stays in Studio.
  if (base !== DEFAULT_ACCOUNT_ORIGIN) return url.href;
  const flowId = new URLSearchParams(url.hash.slice(1)).get('flow');
  if (url.pathname !== '/wallet/connect' || url.search || !/^[a-f0-9]{64}$/.test(flowId || '')) {
    throw new Error('The service returned an invalid sign-in destination.');
  }
  const page = new URL('https://signalreach.ca/login.html');
  page.hash = new URLSearchParams({ client: 'studio', flow: flowId, ...(linking ? { mode: 'wallet' } : {}) }).toString();
  return page.href;
}
// Stripe's Checkout and billing portal are the only pages opened outside the
// service origin, each only on its own exact Stripe origin.
const CHECKOUT_ORIGIN = 'https://checkout.stripe.com', PORTAL_ORIGIN = 'https://billing.stripe.com';
function stripePage(value, origin, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error('The service returned an invalid payment page.'); }
  if (url.origin !== origin || url.username || url.password) throw new Error(`The service returned a payment page outside ${name}.`);
  return url.href;
}
const checkoutUrl = value => stripePage(value, CHECKOUT_ORIGIN, 'Stripe Checkout');
const portalUrl = value => stripePage(value, PORTAL_ORIGIN, 'the Stripe billing portal');
// PayPal's own sign-in pages, fixed here rather than taken from the service.
const PAYPAL_ORIGINS = ['https://www.paypal.com', 'https://www.sandbox.paypal.com'];
function paypalUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('The service returned an invalid payment page.'); }
  if (!PAYPAL_ORIGINS.includes(url.origin) || url.username || url.password) throw new Error('The service returned a payment page outside PayPal.');
  return url.href;
}
// Whole dollars or cents only, converted without floating point.
function topUpMicros(value) {
  const match = /^\$?([1-9]\d{0,2})(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  const micros = match ? Number(match[1]) * 1_000_000 + Number((match[2] || '').padEnd(2, '0')) * 10_000 : 0;
  if (micros < 1_000_000 || micros > 500_000_000) throw new Error('Enter a dollar amount between 1 and 500, for example 20 or 12.50.');
  return micros;
}
const text = (value, limit = 250) => typeof value === 'string' ? value.slice(0, limit) : '';
const count = value => /^(0|[1-9]\d{0,29})$/.test(String(value)) ? String(value) : '0';
function publicRequestAllowance(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return { basicActive: raw.basicActive === true, periodEndsAt: text(raw.periodEndsAt),
    ...(Object.hasOwn(raw,'plusActive') ? {plusActive:raw.plusActive===true,unlimited:raw.plusActive===true&&raw.unlimited===true} : {}),
    ...Object.fromEntries(['includedLimit','completed','reserved','remaining','overageUsdMicrosPerRequest'].map(key => [key, ['includedLimit','remaining'].includes(key)&&raw.unlimited===true&&raw.plusActive===true ? null : count(raw[key])])) };
}
function publicSubscription(raw) {
  if (!raw || typeof raw !== 'object' || !raw.basic) return null;
  return { basic: { id: text(raw.basic.id), includedRequests: count(raw.basic.includedRequests), priceUsdMicros: count(raw.basic.priceUsdMicros) },
    overageUsdMicrosPerRequest: count(raw.overageUsdMicrosPerRequest), proEnabled: false,
    ...(raw.plus?.id==='plus'&&raw.plus.unlimited===true&&raw.plus.currency==='cad'&&String(raw.plus.amountMinor)==='2500'&&raw.plus.interval==='month'&&raw.plus.intervalCount===1&&raw.plus.taxBehavior==='inclusive' ? {plus:{id:'plus',name:text(raw.plus.name,80)||'REACH Subscription Plus',currency:'cad',amountMinor:'2500',interval:'month',intervalCount:1,taxBehavior:'inclusive',unlimited:true}} : {}) };
}
function publicRchBalance(raw) {
  if (!raw || typeof raw !== 'object') return { status: 'unconfigured' };
  const valid = raw.status === 'available' && raw.decimals === 18 && Number.isSafeInteger(raw.chainId) && raw.chainId > 0
    && /^0x[0-9a-f]{40}$/i.test(raw.tokenAddress) && Number.isSafeInteger(raw.blockNumber) && raw.blockNumber >= 0
    && typeof raw.balanceBaseUnits === 'string' && /^(0|[1-9]\d{0,77})$/.test(raw.balanceBaseUnits)
    && BigInt(raw.balanceBaseUnits) < (1n << 256n);
  return valid ? { status: 'available', tokenAddress: raw.tokenAddress, chainId: raw.chainId,
    decimals: 18, balanceBaseUnits: raw.balanceBaseUnits, blockNumber: raw.blockNumber }
    : { status: raw.status === 'unconfigured' ? 'unconfigured' : 'unavailable' };
}
function publicModels(models) {
  return (Array.isArray(models) ? models : []).slice(0, 500).map(model =>
      typeof model === 'string' ? { id: text(model), name: text(model), provider: '' }
        : { id: text(model?.id), name: text(model?.name), provider: text(model?.provider),
          ...(model?.access === 'requests' && model.pricing?.unit === 'request'
            ? { access: 'requests', pricing: model.pricing.unlimited===true ? {unit:'request',unlimited:true,includedRequests:null,usdMicrosPerRequest:'0'} : { unit: 'request', includedRequests: count(model.pricing.includedRequests), usdMicrosPerRequest: count(model.pricing.usdMicrosPerRequest) },
              ...(model.capabilities?.outputTokenLimit === false ? { capabilities: { outputTokenLimit: false } } : {}) } : {}),
          ...(model?.pricing && ['inputUsdMicrosPerMillion', 'outputUsdMicrosPerMillion'].every(key => /^(0|[1-9]\d{0,29})$/.test(String(model.pricing[key])))
            ? { pricing: Object.fromEntries(['inputUsdMicrosPerMillion', 'outputUsdMicrosPerMillion', 'cachedInputUsdMicrosPerMillion']
              .filter(key => model.pricing[key] != null).map(key => [key, count(model.pricing[key])])) } : {}) }).filter(model => model.id);
}
function publicAccount(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const allowance = raw.allowance || {}, plan = raw.plan || {};
  return {
    id: text(raw.id), walletAddress: /^0x[0-9a-f]{40}$/i.test(raw.walletAddress) ? raw.walletAddress : '',
    email: (typeof raw.email === 'string' && raw.email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(raw.email) ? raw.email : ''),
    plan: { id: text(plan.id), name: text(plan.name), status: text(plan.status), expiresAt: text(plan.expiresAt) },
    allowedModels: publicModels(raw.allowedModels),
    ...(raw.requestAllowance ? { requestAllowance: publicRequestAllowance(raw.requestAllowance) } : {}),
    allowance: Object.fromEntries(['includedRemaining', 'prepaidRemaining', 'reserved', 'totalRemaining', 'debt'].map(key => [key, count(allowance[key])])),
    credit: raw.credit?.currency === 'USD' ? { currency: 'USD', ...Object.fromEntries(
      ['balanceMicros', 'reservedMicros', 'debtMicros'].map(key => [key, count(raw.credit[key])])) } : null,
    rchBalance: publicRchBalance(raw.rchBalance),
  };
}
function publicConfig(raw) {
  const subscription = raw?.subscription ? publicSubscription(raw.subscription) : null;
  return { enabled: raw?.enabled === true, chainId: Number.isSafeInteger(raw?.chainId) ? raw.chainId : null,
    tokenAddress: /^0x[0-9a-f]{40}$/i.test(raw?.tokenAddress) ? raw.tokenAddress : '',
    redemptionEnabled: raw?.redemptionEnabled === true, tokensPerRch: raw?.tokensPerRch == null ? null : count(raw.tokensPerRch),
    redemptionMode: raw?.redemptionMode === 'treasury' ? 'treasury' : 'legacy',
    treasuryAddress: /^0x[0-9a-f]{40}$/i.test(raw?.treasuryAddress) ? raw.treasuryAddress : '',
    pricingStatus: text(raw?.pricingStatus, 80), pricingMessage: text(raw?.pricingMessage, 400),
    redemptionModels: publicModels(raw?.redemptionModels), cardPayments: raw?.cardPayments === true, paypalPayments: raw?.paypalPayments === true, emailLogin: raw?.emailLogin === true,
    ...(raw?.subscription ? { subscription } : {}),
    ...(raw?.cardPlans ? {cardPlans:{basic:raw.cardPlans.basic===true,plus:raw.cardPlans.plus===true&&!!subscription?.plus}} : {}),
    loginMethod: text(raw?.loginMethod) };
}
function createHostedAccount({ file, safeStorage, fetchImpl = globalThis.fetch, openExternal, onChange = () => {}, now = Date.now }) {
  let loaded = false, baseUrl = '', session = null, flow = null, config = null, account = null;
  let phase = 'unconfigured', error = '', generation = 0, polling = false, emailChallengeId = '', linkFlowId = '';
  const issuedSecrets = new Set();
  const filename = () => typeof file === 'function' ? file() : file;
  const available = () => {
    try { return safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text'; }
    catch { return false; }
  };
  function persist() {
    const output = { schemaVersion: 1, baseUrl };
    if (session) {
      if (!available()) throw new Error('Unlock the system credential vault before connecting your wallet.');
      output.encryptedSession = safeStorage.encryptString(JSON.stringify(session)).toString('base64');
    }
    fs.mkdirSync(path.dirname(filename()), { recursive: true });
    atomicWriteJson(filename(), output);
    fs.chmodSync(filename(), 0o600);
  }
  function initialize() {
    if (loaded) return;
    loaded = true;
    try {
      const raw = JSON.parse(fs.readFileSync(filename(), 'utf8'));
      if (raw.schemaVersion !== 1) throw new Error('Unsupported account file.');
      baseUrl = raw.baseUrl ? serviceUrl(raw.baseUrl) : '';
      phase = baseUrl ? 'disconnected' : 'unconfigured';
      // A saved session belongs to the origin that issued it.
      if (raw.encryptedSession && raw.baseUrl && new URL(raw.baseUrl).origin === baseUrl) {
        if (!available()) throw new Error('Credential vault locked.');
        const decoded = JSON.parse(safeStorage.decryptString(Buffer.from(raw.encryptedSession, 'base64')));
        if (!decoded.accessToken || !Number.isFinite(Date.parse(decoded.expiresAt))) throw new Error('Invalid saved session.');
        session = { accessToken: String(decoded.accessToken), expiresAt: decoded.expiresAt };
        issuedSecrets.add(session.accessToken);
        phase = Date.parse(session.expiresAt) > now() ? 'connected' : 'expired';
        if (phase === 'expired') session = null;
      }
    } catch (err) {
      if (err.code === 'ENOENT') return;
      session = null; phase = 'locked'; error = 'Saved account access could not be unlocked. Unlock your system credential vault and restart Studio, or disconnect to remove this session.';
    }
  }
  function expire() {
    if (session && Date.parse(session.expiresAt) <= now()) {
      session = null; account = null; phase = 'expired'; error = 'Your session expired. Connect your wallet again.';
      persist(); return true;
    }
    return false;
  }
  function state() {
    initialize(); expire();
    return { status: phase, baseUrl, defaultBaseUrl: DEFAULT_ACCOUNT_ORIGIN, account: publicAccount(account), config: config ? { ...config } : null,
      expiresAt: session?.expiresAt || '', flowExpiresAt: flow?.expiresAt || '', error, emailChallengeId,
      connectionId: MANAGED_ID, secureStorageAvailable: available() };
  }
  function changed() { onChange(state()); }
  async function request(route, { method = 'GET', body, token, origin = baseUrl } = {}) {
    if (!origin) throw new Error('Configure the hosted REACH service first.');
    let response;
    try {
      response = await fetchImpl(origin + route, { method, redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Accept: 'application/json',
          ...(/\.ngrok-free\.(?:app|dev)$/.test(new URL(origin).hostname) ? { 'ngrok-skip-browser-warning': '1' } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch { throw new Error('The REACH service could not be reached. Check its URL and connection.'); }
    if (response.status === 401 && token && token === session?.accessToken && origin === baseUrl) {
      session = null; account = null; phase = 'expired'; error = 'Your session expired or was revoked. Connect your wallet again.';
      persist(); changed();
      throw new Error(error);
    }
    if (!response.ok) {
      // Only known public redemption errors may cross the main-process boundary.
      const messages = {
        redemption_paused: 'RCH redemption is paused. Refresh your account to try again.',
        redemption_disabled: 'RCH redemption is not enabled on this service.',
        invalid_redemption_amount: 'Enter a positive RCH amount using decimal digits.',
        insufficient_rch_balance: 'Your connected wallet does not hold enough RCH for this amount.',
        insufficient_rch: 'Your connected wallet does not hold enough RCH for this amount.',
        redemption_pilot_wallet: 'Connect the wallet enabled for the initial redemption rollout.',
        redemption_models_unavailable: 'No priced REACH model is currently available for redemption credit.',
        redemption_budget_exhausted: 'The initial redemption credit budget has been reached. Contact the service operator.',
        market_quote_stale: 'A fresh verified market quote is unavailable. Your RCH has not moved. Retry shortly.',
        market_liquidity_unavailable: 'The RCH market cannot quote this amount right now. Try a smaller amount.',
        market_reference_unavailable: 'The USDC dollar reference is temporarily unavailable. Your RCH has not moved.',
        redemption_value_too_small: 'This amount is worth less than US$0.000001. Enter a larger RCH amount.',
        redemption_value_limit: 'This amount exceeds the initial redemption limit. Enter a smaller RCH amount.',
        market_price_unavailable: 'A verified market quote is unavailable. Your RCH has not moved.',
        market_liquidity_insufficient: 'This amount exceeds the available market quote. Try a smaller RCH amount.',
        redemption_rpc_unavailable: 'The Ethereum connection is temporarily unavailable. Your RCH has not moved.',
      };
      let code; try { code = (await response.json()).error?.code; } catch { /* Keep the generic response. */ }
      throw new Error(messages[code] || (response.status === 429 ? 'The service is busy. Please try again shortly.' : `The REACH service rejected the request (${response.status}).`));
    }
    let data;
    try { data = await response.json(); } catch { throw new Error('The REACH service returned an invalid response.'); }
    return { status: response.status, data };
  }
  async function revoke(token, origin) {
    if (!token || !origin) return;
    try { await request('/v1/auth/logout', { method: 'POST', body: {}, token, origin }); } catch { /* The local session is still removed; server sessions expire. */ }
  }
  async function disconnect() {
    initialize(); generation++; flow = null;
    const old = session; session = null; account = null; error = ''; phase = baseUrl ? 'disconnected' : 'unconfigured';
    persist(); changed(); await revoke(old?.accessToken, baseUrl);
    return state();
  }
  async function configure(value) {
    initialize(); const next = serviceUrl(value);
    if (next !== baseUrl) {
      const expected = generation + 1;
      await disconnect();
      if (generation !== expected) return state();
      baseUrl = next; config = null; phase = 'disconnected'; persist(); changed();
    }
    const expected = generation, origin = baseUrl;
    const response = await request('/v1/account/config');
    if (expected === generation && origin === baseUrl) { config = publicConfig(response.data); error = ''; changed(); }
    return state();
  }
  async function connect() {
    initialize();
    if (!baseUrl) throw new Error('Configure the hosted REACH service first.');
    if (!available() || phase === 'locked') throw new Error('Unlock the system credential vault before connecting your wallet.');
    if (session) throw new Error('Disconnect the current wallet before connecting another.');
    const expected = ++generation, origin = baseUrl;
    flow = null; phase = 'connecting'; error = ''; changed();
    const verifier = crypto.randomBytes(32).toString('base64url');
    const stateValue = crypto.randomBytes(32).toString('base64url');
    try {
      const { data } = await request('/v1/auth/start', { method: 'POST', body: { codeChallenge: crypto.createHash('sha256').update(verifier).digest('base64url'), state: stateValue } });
      if (generation !== expected || origin !== baseUrl) return state();
      const expires = Date.parse(data.expiresAt);
      if (!text(data.flowId) || !Number.isFinite(expires) || expires <= now() || expires > now() + 15 * 60 * 1000) throw new Error('The service returned an invalid login expiry.');
      const loginUrl = signInBrowserUrl(data.loginUrl, baseUrl);
      flow = { flowId: data.flowId, state: stateValue, verifier, expiresAt: data.expiresAt, generation: expected };
      await openExternal(loginUrl);
      if (generation === expected) changed();
    } catch (err) {
      if (generation === expected) { flow = null; phase = 'disconnected'; error = err.message; changed(); }
      throw err;
    }
    return state();
  }
  function cancel() {
    initialize(); generation++; flow = null;
    if (phase === 'connecting') phase = 'disconnected';
    error = ''; changed(); return state();
  }
  async function poll() {
    initialize(); if (expire()) changed();
    const pending = flow, origin = baseUrl;
    if (!pending || polling) return state();
    if (Date.parse(pending.expiresAt) <= now()) { cancel(); error = 'Wallet sign-in timed out. Connect again to retry.'; changed(); return state(); }
    polling = true;
    try {
      const { status, data } = await request('/v1/auth/exchange', { method: 'POST', body: { flowId: pending.flowId, state: pending.state, codeVerifier: pending.verifier } });
      if (pending !== flow || pending.generation !== generation) { await revoke(data?.accessToken, origin); return state(); }
      if (status === 202) return state();
      if (typeof data.accessToken !== 'string' || data.accessToken.length < 20 || data.accessToken.length > 8192 || !Number.isFinite(Date.parse(data.expiresAt)) || Date.parse(data.expiresAt) <= now()) throw new Error('The service returned an invalid account session.');
      const nextSession = { accessToken: data.accessToken, expiresAt: data.expiresAt };
      session = nextSession; issuedSecrets.add(nextSession.accessToken);
      try { persist(); } catch (err) { session = null; await revoke(nextSession.accessToken, origin); throw err; }
      account = publicAccount(data.account); flow = null; phase = 'connected'; error = ''; changed();
    } catch (err) {
      if (pending === flow) { error = err.message; changed(); }
    } finally { polling = false; }
    return state();
  }
  async function refresh() {
    initialize(); if (expire()) changed();
    const expected = generation, token = session?.accessToken;
    if (!baseUrl) return state();
    const response = await request('/v1/account/config');
    if (generation !== expected) return state();
    config = publicConfig(response.data);
    if (token) {
      const result = await request('/v1/account', { token });
      if (generation !== expected || session?.accessToken !== token) return state();
      account = publicAccount(result.data); phase = 'connected';
    }
    error = ''; changed(); return state();
  }
  async function redeem(amountRch) {
    initialize(); expire();
    if (!session) throw new Error('Connect your wallet before redeeming RCH.');
    if (!config?.redemptionEnabled) throw new Error('RCH redemption is not enabled on this service.');
    if (typeof amountRch !== 'string' || !/^(0|[1-9]\d{0,20})(\.\d{1,18})?$/.test(amountRch) || !/[1-9]/.test(amountRch)) throw new Error('Enter a positive RCH amount with at most 18 decimal places.');
    const expected = generation;
    const { data } = await request('/v1/redemptions/start', { method: 'POST', token: session.accessToken, body: { amountRch } });
    if (generation !== expected) throw new Error('Wallet connection changed. Start redemption again.');
    const url = browserUrl(data.url, baseUrl);
    if (!Number.isFinite(Date.parse(data.expiresAt)) || Date.parse(data.expiresAt) <= now()) throw new Error('The redemption request has expired.');
    await openExternal(url);
    return { redemptionId: text(data.redemptionId), expiresAt: text(data.expiresAt) };
  }
  async function checkout(body) {
    initialize(); expire();
    if (!session) throw new Error('Connect your wallet before paying by card.');
    const viaPayPal = body.provider === 'paypal';
    if (viaPayPal ? !config?.paypalPayments : !config?.cardPayments) throw new Error(viaPayPal ? 'PayPal is not enabled on this service.' : 'Card payments are not enabled on this service.');
    if (body.kind === 'subscription' && !viaPayPal) {
      if (body.planId === 'plus' && (!config?.subscription?.plus || config?.cardPlans?.plus !== true)) throw new Error('Plus checkout is not enabled on this service. Refresh your account after setup is complete.');
      if (body.planId !== 'plus' && config?.cardPlans?.basic === false) throw new Error('Basic checkout is not enabled on this service.');
    }
    const expected = generation;
    const { data } = await request('/v1/billing/checkout', { method: 'POST', token: session.accessToken, body });
    if (generation !== expected) throw new Error('Wallet connection changed. Start the payment again.');
    await openExternal(viaPayPal ? paypalUrl(data.url) : checkoutUrl(data.url));
    return { expiresAt: text(data.expiresAt) };
  }
  // Card checkout sends no provider, as before; PayPal is named explicitly.
  const via = provider => provider === 'paypal' ? { provider: 'paypal' } : {};
  const subscribe = (provider = 'stripe', planId = 'basic') => {
    if(!['basic','plus'].includes(planId)||planId==='plus'&&provider!=='stripe')throw new Error('Choose a supported subscription plan.');
    return checkout({ kind:'subscription',...via(provider),...(planId==='plus'?{planId:'plus'}:{}) });
  };
  const topUp = async (amountUsd, provider = 'stripe') => checkout({ kind: 'top_up', amountUsdMicros: topUpMicros(amountUsd), ...via(provider) });
  // Cancel, change card, download invoices: all on Stripe's billing portal.
  async function manageBilling() {
    initialize(); expire();
    if (!session) throw new Error('Connect your wallet before managing billing.');
    if (!config?.cardPayments) throw new Error('Card payments are not enabled on this service.');
    const expected = generation;
    const { data } = await request('/v1/billing/portal', { method: 'POST', token: session.accessToken, body: {} });
    if (generation !== expected) throw new Error('Wallet connection changed. Open billing again.');
    await openExternal(portalUrl(data.url));
    return {};
  }
  function managedConnection(existing = {}) {
    initialize(); expire();
    if (!baseUrl) return null;
    return { id: MANAGED_ID, name: 'REACH subscription', endpoint: baseUrl + '/v1',
      accessKey: session?.accessToken || '', model: text(existing.model) || account?.allowedModels?.[0]?.id || '',
      enabled: existing.enabled !== false,
      ...(Array.isArray(existing.capabilities) && existing.capabilities.length ? { capabilities: existing.capabilities } : {}) };
  }
  function hydrate(settings) {
    const current = settings.connections?.find(connection => connection.id === MANAGED_ID);
    if (!current) return settings;
    const managed = managedConnection(current);
    const list = (settings.connections || []).filter(connection => connection.id !== MANAGED_ID);
    if (managed) list.push(managed);
    return { ...settings, connections: list, ...(settings.activeConnection === MANAGED_ID ? {
      endpoint: managed?.endpoint || '', accessKey: managed?.accessKey || '', model: managed?.model || '' } : {}) };
  }
  function sanitize(settings) {
    const out = { ...settings, connections: (settings.connections || []).map(connection => connection.id === MANAGED_ID
      ? { ...connection, accessKey: '', endpoint: baseUrl ? baseUrl + '/v1' : '', managed: true } : { ...connection }) };
    if (out.activeConnection === MANAGED_ID) { out.accessKey = ''; out.endpoint = baseUrl ? baseUrl + '/v1' : ''; }
    // Legacy settings patches can copy an active credential into another row.
    // Retain redaction knowledge after expiry while older main-process requests
    // may still hold their snapshots; do not persist even expired credentials.
    for (const token of issuedSecrets) {
      if (out.accessKey === token) out.accessKey = '';
      out.connections = out.connections.map(connection => connection.accessKey === token ? { ...connection, accessKey: '' } : connection);
    }
    return out;
  }
  async function linkEmailStart(email) {
    initialize(); expire();
    if (!session) throw new Error('Sign in before adding an email.');
    const { data } = await request('/v1/account/link-email/start', { method: 'POST', token: session.accessToken, body: { email } });
    emailChallengeId = text(data.challengeId, 64); linkFlowId = text(data.flowId, 64); changed();
    return state();
  }
  async function linkEmailVerify(code) {
    initialize(); expire();
    if (!session || !emailChallengeId || !linkFlowId) throw new Error('Request an email code first.');
    const { data } = await request('/v1/account/link-email/verify', { method: 'POST', token: session.accessToken, body: { flowId: linkFlowId, challengeId: emailChallengeId, code } });
    account = publicAccount(data); emailChallengeId = ''; linkFlowId = ''; error = ''; changed();
    return state();
  }
  async function linkWallet() {
    initialize(); expire();
    if (!session) throw new Error('Sign in before adding a wallet.');
    const { data } = await request('/v1/account/link-wallet', { method: 'POST', token: session.accessToken, body: {} });
    await openExternal(signInBrowserUrl(data.loginUrl, baseUrl, true));
    return state();
  }
  return { state, configure, connect, cancel, poll, refresh, disconnect, redeem, subscribe, topUp, manageBilling, hydrate, sanitize, managedConnection, linkEmailStart, linkEmailVerify, linkWallet };
}
module.exports = { createHostedAccount, serviceUrl, browserUrl, signInBrowserUrl, checkoutUrl, portalUrl, paypalUrl, topUpMicros, publicAccount, publicConfig, MANAGED_ID };
