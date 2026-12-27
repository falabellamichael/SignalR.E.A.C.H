'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AgentLoop } = require('../agent/agent-loop.cjs');
const { resolveBudgets } = require('../agent/budgets.cjs');
const connections = require('../agent/connections.cjs');
const { createCapabilityStore, normalizeCapabilities } = require('../agent/provider-capabilities.cjs');

test('output-token capabilities preserve explicit booleans without interpreting other values', () => {
  const facts = normalizeCapabilities([
    { endpoint: 'http://subscription.invalid/v1', model: 'm', outputTokenLimit: false },
    { endpoint: 'http://native.invalid/v1', model: 'm', outputTokenLimit: true },
    { endpoint: 'http://unknown.invalid/v1', model: 'm', outputTokenLimit: 'false' },
  ]);
  assert.equal(facts[0].outputTokenLimit, false);
  assert.equal(facts[1].outputTokenLimit, true);
  assert.equal(Object.hasOwn(facts[2], 'outputTokenLimit'), false);
});

test('Ultra_Pro uses automatic GPU output without replaying a stale learned ceiling', () => {
  const endpoint = 'http://gpu.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'gpu', name: 'GPU', endpoint, model: 'ornith-1.5-9b' },
  ], activeConnection: 'gpu' }).settings;
  const capabilities = createCapabilityStore({ load: () => settings, save: value => { settings = connections.normalizeSettings(value).settings; } });
  capabilities.record('gpu', endpoint, 'ornith-1.5-9b', { maxTokensCeiling: 1024 });
  capabilities.recordCatalog('gpu', endpoint, { data: [{ id: 'ornith-1.5-9b', capabilities: { outputTokenLimit: true, automaticOutput: true } }] });
  const loop = new AgentLoop({ agentId: 'a', store: { get: () => ({ settings: {} }) },
    endpoint, connectionId: 'gpu', capabilityStore: capabilities, model: 'ornith-1.5-9b',
    budgets: { ...resolveBudgets(), ultraPro: true, maxTokens: 1024 } });
  const body = loop._requestBody([{ role: 'user', content: 'Build a game.' }]);
  assert.equal(Object.hasOwn(body, 'max_tokens'), false);
  assert.equal(loop._outputTokens(), 0);
  loop.budgets.ultraPro = false;
  assert.equal(loop._outputTokens(), 1024, 'Normal explicit budgets remain effective');
  capabilities.recordCatalog('gpu', endpoint, { data: [{ id: 'ornith-1.5-9b' }] });
  assert.equal(capabilities.get('gpu', endpoint, 'ornith-1.5-9b').automaticOutput, undefined);
});

test('model discovery persists subscription output capability through normalized settings', async () => {
  const endpoint = 'http://subscription.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'subscription', name: 'Subscription', endpoint, model: 'deepseek-v4.1-flash' },
  ], activeConnection: 'subscription' }).settings;
  const capabilityStore = createCapabilityStore({ load: () => settings, save: value => { settings = connections.normalizeSettings(value).settings; } });
  await capabilityStore.discover('subscription', endpoint, '', async url => {
    assert.equal(url, endpoint + '/models');
    return { ok: true, json: async () => ({ data: [
      { id: 'deepseek-v4.1-flash', max_input_bytes: 32000, input_limit_scope: 'messages', capabilities: { outputTokenLimit: false } },
      { id: 'unknown-model', access: 'requests' },
    ] }) };
  });
  const reloaded = createCapabilityStore({ load: () => settings, save: () => {} });
  assert.deepEqual(reloaded.get('subscription', endpoint, 'deepseek-v4.1-flash'), {
    endpoint, model: 'deepseek-v4.1-flash', outputTokenLimit: false,
    maxInputBytes: 32000, inputLimitScope: 'messages',
  });
  assert.equal(reloaded.get('subscription', endpoint, 'unknown-model'), null, 'access mode alone is not an output capability');
  assert.equal(reloaded.get('subscription', 'http://other.invalid/v1', 'deepseek-v4.1-flash'), null, 'facts belong to the resolved endpoint');
});

test('catalog refresh replaces and clears output capability while preserving response observations', () => {
  const endpoint = 'http://refresh.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'refresh', name: 'Refresh', endpoint, model: 'm' },
  ], activeConnection: 'refresh' }).settings;
  const capabilityStore = createCapabilityStore({ load: () => settings, save: value => { settings = connections.normalizeSettings(value).settings; } });
  capabilityStore.record('refresh', endpoint, 'm', { streaming: true, maxTokensCeiling: 2048 });
  capabilityStore.recordCatalog('refresh', endpoint, { data: [{ id: 'm', capabilities: { outputTokenLimit: false } }] });
  assert.equal(capabilityStore.get('refresh', endpoint, 'm').outputTokenLimit, false);
  capabilityStore.recordCatalog('refresh', endpoint, { data: [{ id: 'm', capabilities: { outputTokenLimit: true } }] });
  assert.equal(capabilityStore.get('refresh', endpoint, 'm').outputTokenLimit, true);
  capabilityStore.recordCatalog('refresh', endpoint, { data: [{ id: 'm' }] });
  assert.deepEqual(capabilityStore.get('refresh', endpoint, 'm'), { endpoint, model: 'm', streaming: true, maxTokensCeiling: 2048 });
  capabilityStore.recordCatalog('refresh', endpoint, { data: [{ id: 'm', capabilities: { outputTokenLimit: false } }] });
  capabilityStore.recordCatalog('refresh', endpoint, { data: [{ id: 'm', capabilities: { outputTokenLimit: 'false' } }] });
  assert.equal(Object.hasOwn(capabilityStore.get('refresh', endpoint, 'm'), 'outputTokenLimit'), false);
});

test('large automatic catalog refresh saves once, retains the selected model, and does not churn on repeat', () => {
  const endpoint = 'http://subscription.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'subscription', name: 'Subscription', endpoint, model: 'devin-chat', capabilities: [
      { endpoint, model: 'devin-chat', streaming: true, textOnly: true },
    ] },
  ] }).settings;
  let loads = 0, saves = 0;
  const store = createCapabilityStore({
    load: () => { loads++; return settings; },
    save: value => { saves++; settings = connections.normalizeSettings(value).settings; },
  });
  const catalog = { data: Array.from({ length: 1074 }, (_, i) => ({
    id: i ? `model-${i}` : 'devin-chat',
    ...(i ? { context_window: 262144 } : {}),
    capabilities: { outputTokenLimit: false, automaticOutput: true, jsonSchema: false },
  })) };
  assert.equal(store.recordCatalog('subscription', endpoint, catalog), true);
  assert.equal(loads, 1);
  assert.equal(saves, 1, 'one settings save and synchronization trigger for the entire catalog');
  assert.equal(settings.connections[0].capabilities.length, 32);
  assert.equal(store.get('subscription', endpoint, 'model-1').contextTokens, 262144, 'chat override outside the persisted 32 entries');
  assert.equal(store.get('subscription', endpoint + '/other', 'model-1'), null);
  assert.deepEqual(store.get('subscription', endpoint, 'devin-chat'), {
    endpoint, model: 'devin-chat', streaming: true, textOnly: true,
    outputTokenLimit: false, automaticOutput: true, jsonSchema: false,
  });
  assert.equal(store.recordCatalog('subscription', endpoint, catalog), false);
  assert.equal(saves, 1, 'an unchanged catalog must not trigger another settings save');
  catalog.data[0].capabilities.outputTokenLimit = true;
  assert.equal(store.recordCatalog('subscription', endpoint, catalog), true);
  assert.equal(saves, 2);
  assert.equal(store.get('subscription', endpoint, 'devin-chat').outputTokenLimit, true);
  delete catalog.data[1].context_window;
  store.recordCatalog('subscription', endpoint, catalog);
  assert.equal(store.get('subscription', endpoint, 'model-1').contextTokens, undefined, 'a refresh replaces the in-memory catalog');
});

test('the selected endpoint and model determine capacity, independent of compression and output limits', () => {
  const endpoint = 'http://models.invalid/v1';
  let settings = { connections: [{ id: 'c', endpoint, model: 'a' }] };
  const store = createCapabilityStore({ load: () => settings, save: next => { settings = next; } });
  store.recordCatalog('c', endpoint, { models: [
    { model: 'a', max_context_tokens: 262144, max_output_tokens: 65536 },
    { key: 'b', limits: { contextWindowTokens: '128000' } },
    { id: 'c', metadata: { context_length: 1000000 } },
    { id: 'input', inputTokenLimit: 32000 },
    { id: 'unknown', max_output_tokens: 64000, context_window: 'unlimited' },
  ] });
  const agent = { settings: {}, messages: [{ role: 'user', content: 'Hello' }] };
  const loop = new AgentLoop({ agentId: 'test', store: { get: () => agent }, endpoint, model: 'a',
    connectionId: 'c', capabilityStore: store, budgets: { ...resolveBudgets(), contextTrigger: 150000 } });
  assert.equal(loop.contextStatus().contextWindowTokens, 262144);
  agent.lastUsage = { routeKey: loop._inputRouteKey(), totalTokens: 80000, measuredTokens: loop.contextStatus().usedTokens };
  assert.equal(loop.contextStatus().usedTokens, 80000);
  loop.model = 'b';
  assert.equal(loop.contextStatus().contextWindowTokens, 128000);
  assert.ok(loop.contextStatus().usedTokens < 80000, 'usage calibration is per route');
  loop.model = 'c';
  assert.equal(loop.contextStatus().contextWindowTokens, 1000000);
  loop.model = 'input';
  assert.equal(loop.contextStatus().maxInputTokens, 32000);
  assert.equal(loop.contextStatus().contextWindowTokens, null);
  loop.model = 'unknown';
  assert.equal(loop.contextStatus().contextWindowTokens, null);
  assert.equal(loop.contextStatus().remainingTokens, null);
  store.recordCatalog('c', endpoint, [{ id: 'unknown', capabilities: { context_window: 1024 } }]);
  const over = loop.contextStatus({ streamTokens: 2048 });
  assert.equal(over.contextWindowTokens, 1024, 'the window cannot grow to match an oversized draft');
  assert.equal(over.remainingTokens, 0);
});

test('a second loop on one connection skips a reasoning parameter already rejected by its provider', async t => {
  const endpoint = 'http://provider.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'conn-1', name: 'Provider', endpoint, model: 'Qwen3' },
  ], activeConnection: 'conn-1' }).settings;
  const capabilityStore = createCapabilityStore({ load: () => settings, save: value => { settings = connections.normalizeSettings(value).settings; } });
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    return body.chat_template_kwargs
      ? { ok: false, status: 400, text: async () => 'chat_template_kwargs unsupported', headers: { get: () => null } }
      : { ok: true };
  };
  t.after(() => { global.fetch = originalFetch; });
  const makeLoop = () => {
    const loop = new AgentLoop({ agentId: 'a', store: { get: () => ({ settings: {} }) },
      endpoint, connectionId: 'conn-1', capabilityStore, model: 'Qwen3',
      budgets: { ...resolveBudgets(), maxTokens: 512 } });
    loop.abortController = new AbortController();
    return loop;
  };
  await makeLoop()._fetchChat([{ role: 'user', content: 'hello' }], { stream: false });
  assert.equal(requests.length, 2, 'first loop retries without the rejected hint');
  assert.equal(settings.connections[0].capabilities[0].reasoningParam, false);
  await makeLoop()._fetchChat([{ role: 'user', content: 'hello' }], { stream: false });
  assert.equal(requests.length, 3, 'second loop sends one request');
  assert.equal(requests.filter(body => body.chat_template_kwargs).length, 1);
});

test('a subscription-bridge unsupported_field rejection teaches textOnly and retries bare', async t => {
  const endpoint = 'http://bridge.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'conn-9', name: 'Bridge', endpoint, model: 'm' },
  ], activeConnection: 'conn-9' }).settings;
  const capabilityStore = createCapabilityStore({ load: () => settings, save: value => { settings = connections.normalizeSettings(value).settings; } });
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const hasControls = body.temperature !== undefined || body.max_tokens !== undefined || body.tools;
    return hasControls
      ? { ok: false, status: 400, text: async () => '{"error":{"code":"unsupported_field","message":"Subscription bridges support text messages and streaming; other generation controls are unsupported.","type":"reach_service_error"}}', headers: { get: () => null } }
      : { ok: true, json: async () => ({ choices: [{ message: { content: 'ok' } }] }), text: async () => '' };
  };
  t.after(() => { global.fetch = originalFetch; });
  const makeLoop = () => {
    const loop = new AgentLoop({ agentId: 'a', store: { get: () => ({ settings: {} }) },
      endpoint, connectionId: 'conn-9', capabilityStore, model: 'm',
      budgets: { ...resolveBudgets(), maxTokens: 512 } });
    loop.abortController = new AbortController();
    return loop;
  };
  await makeLoop()._fetchChat([{ role: 'user', content: 'hello' }], { stream: true });
  assert.equal(requests.length, 2, 'first loop retries without the rejected controls');
  assert.equal(requests[1].temperature, undefined);
  assert.equal(requests[1].max_tokens, undefined);
  assert.equal(requests[1].stream, true, 'stream survives the strip');
  assert.equal(settings.connections[0].capabilities[0].textOnly, true);
  await makeLoop()._fetchChat([{ role: 'user', content: 'hello' }], { stream: true });
  assert.equal(requests.length, 3, 'second loop starts bare — no doomed request');
  assert.equal(requests[2].temperature, undefined);
});

for (const [code, message] of [
  ['output_limit', 'Output limit must be between 1 and 1024.'],
  ['unsupported_field', 'This request includes unsupported fields.'],
]) {
  test(`a generic hosted ${code} rejection does not disable native tools`, async t => {
    const endpoint = `http://generic-${code}.invalid/v1`;
    let settings = connections.normalizeSettings({ connections: [
      { id: 'generic', name: 'Hosted', endpoint, model: 'm' },
    ], activeConnection: 'generic' }).settings;
    const capabilityStore = createCapabilityStore({ load: () => settings,
      save: value => { settings = connections.normalizeSettings(value).settings; } });
    const originalFetch = global.fetch;
    const requests = [];
    global.fetch = async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return { ok: false, status: 400,
        text: async () => JSON.stringify({ error: { code, message, type: 'reach_service_error' } }),
        headers: { get: () => null } };
    };
    t.after(() => { global.fetch = originalFetch; });
    const makeLoop = () => {
      const loop = new AgentLoop({ agentId: 'a', store: { get: () => ({ settings: {} }) },
        endpoint, connectionId: 'generic', capabilityStore, model: 'm', nativeTools: true,
        budgets: { ...resolveBudgets(), maxTokens: 2048 } });
      loop.abortController = new AbortController();
      return loop;
    };
    const messages = [{ role: 'user', content: 'hello' }];
    await assert.rejects(makeLoop()._fetchChat(messages, { stream: true }), /HTTP 400/);
    assert.equal(requests.length, code === 'output_limit' ? 2 : 1);
    assert.ok(requests.every(request => request.tools?.length), 'validation recovery must not strip native tools');
    if (code === 'output_limit') assert.equal(requests[1].max_tokens, 1024, 'only the rejected output allowance changes');
    assert.notEqual(capabilityStore.get('generic', endpoint, 'm')?.textOnly, true);
    const next = makeLoop()._requestBody(messages);
    assert.equal(next.max_tokens, code === 'output_limit' ? 1024 : 2048);
    assert.ok(next.tools?.length, 'the next loop still advertises native tools');
  });
}

test('settings form saves preserve facts only while the connection URL is unchanged', () => {
  const current = { connections: [{ id: 'a', endpoint: 'http://one/v1', capabilities: [
    { endpoint: 'http://one/v1', model: 'm', streaming: true },
  ] }] };
  const same = connections.preserveCapabilities(current, { connections: [{ id: 'a', endpoint: 'http://one/v1' }] });
  assert.equal(same.connections[0].capabilities[0].streaming, true);
  const changed = connections.preserveCapabilities(current, { connections: [{ id: 'a', endpoint: 'http://two/v1' }] });
  assert.equal(changed.connections[0].capabilities, undefined);
});

test('a catalog input-policy change invalidates the saved limit from the old gateway', () => {
  let facts = { maxInputBytes: 32000, inputLimitScope: 'messages' };
  const agent = { settings: {} };
  const loop = new AgentLoop({ agentId: 'a', store: { get: () => agent }, endpoint: 'http://gateway.invalid/v1',
    connectionId: 'hosted', model: 'm', capabilityStore: { get: () => facts } });
  agent.contextBudget = { routeKey: loop._inputRouteKey(), maxInputBytes: 32000, inputLimitScope: 'messages' };
  assert.equal(loop._inputLimits().maxInputBytes, 32000);
  facts = {};
  assert.equal(loop._inputLimits().maxInputBytes, undefined);
  agent.contextBudget = { routeKey: loop._inputRouteKey(), contextTokens: 61776 };
  assert.equal(loop._inputLimits().contextTokens, 61776, 'native context learned under the current catalog still applies');
  facts = { contextTokens: 92960 };
  assert.equal(loop._inputLimits().contextTokens, 92960);
});

test('an observed output-token ceiling is reused by the next loop', async t => {
  const endpoint = 'http://token-cap.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'cap', name: 'Cap', endpoint, model: 'm' },
  ], activeConnection: 'cap' }).settings;
  const capabilityStore = createCapabilityStore({ load: () => settings, save: value => { settings = connections.normalizeSettings(value).settings; } });
  const originalFetch = global.fetch;
  const requested = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requested.push(body.max_tokens);
    return body.max_tokens > 1024
      ? { ok: false, status: 400, text: async () => 'max_tokens must be at most 1024', headers: { get: () => null } }
      : { ok: true };
  };
  t.after(() => { global.fetch = originalFetch; });
  const makeLoop = () => {
    const loop = new AgentLoop({ agentId: 'a', store: { get: () => ({ settings: {} }) }, endpoint,
      connectionId: 'cap', capabilityStore, model: 'm', budgets: { ...resolveBudgets(), maxTokens: 2048 } });
    loop.abortController = new AbortController();
    return loop;
  };
  await makeLoop()._fetchChat([{ role: 'user', content: 'hi' }], { stream: false });
  await makeLoop()._fetchChat([{ role: 'user', content: 'hi' }], { stream: false });
  assert.deepEqual(requested, [2048, 1024, 1024]);
  assert.equal(settings.connections[0].capabilities[0].maxTokensCeiling, 1024);
});

test('nested capabilities.context_window and context_length/max_model_len populate contextWindowTokens', () => {
  const endpoint = 'https://reach.invalid/v1';
  let settings = connections.normalizeSettings({ connections: [
    { id: 'reach_hosted', name: 'REACH subscription', endpoint, model: 'nemotron-cascade-3-30b-a3b' },
  ], activeConnection: 'reach_hosted' }).settings;
  const capabilityStore = createCapabilityStore({ load: () => settings, save: value => { settings = connections.normalizeSettings(value).settings; } });
  capabilityStore.recordCatalog('reach_hosted', endpoint, {
    data: [
      { id: 'nemotron-cascade-3-30b-a3b', capabilities: { context_window: 524288, outputTokenLimit: true, automaticOutput: true } },
      { id: 'vllm-model', max_model_len: 262144 },
      { id: 'openrouter-model', context_length: 131072 },
    ],
  });
  assert.equal(capabilityStore.get('reach_hosted', endpoint, 'nemotron-cascade-3-30b-a3b')?.contextTokens, 524288);
  assert.equal(capabilityStore.get('reach_hosted', endpoint, 'vllm-model')?.contextTokens, 262144);
  assert.equal(capabilityStore.get('reach_hosted', endpoint, 'openrouter-model')?.contextTokens, 131072);
  const loop = new AgentLoop({
    agentId: 'a',
    store: { get: () => ({ settings: {}, messages: [{ role: 'user', content: 'hi' }] }) },
    endpoint,
    connectionId: 'reach_hosted',
    capabilityStore,
    model: 'nemotron-cascade-3-30b-a3b',
    budgets: { ...resolveBudgets(), contextTrigger: 0 },
  });
  assert.equal(loop.contextStatus().contextWindowTokens, 524288);
});
