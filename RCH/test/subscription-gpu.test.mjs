import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { AccountStore, requestModel, basicPlanModelIds } from '../service/store.mjs';
import { SupabaseAccountStore } from '../service/supabase-store.mjs';
import { createModelGateway } from '../service/model-gateway.mjs';
import { validateConfig } from '../service/config.mjs';
import { gpuBridge } from '../service/gpu-bridge.mjs';

const { models: savedModels } = JSON.parse(readFileSync(new URL('../config/subscription-gpu.example.json', import.meta.url)));
// Exercise retained GPU routes explicitly; the deployment example keeps Mini off.
const automaticModels = savedModels.map(model => ({ ...model, metered: true }));
const models = automaticModels.map(model => ({ ...model, maxInputBytes: 32000 }));
const subscription = { basic: { id: 'basic-wallet', includedRequests: 1500, priceUsdMicros: 15000000 },
  overageUsdMicrosPerRequest: 10000, proEnabled: false };
const wallet = '0x' + '33'.repeat(20);
const request = (extra = {}) => ({ model: models[0].id, messages: [{ role: 'user', content: 'Hello.' }], ...extra });

async function fixture(t, complete, { paid = true, models: configuredModels = models } = {}) {
  // Keep bridge /v1/models discovery probes and internal compression token
  // counting out of the dispatch-counting mocks. Counting is unavailable here,
  // so the compressor uses its documented char-estimate fallback.
  const fetchImpl = (url, init) => {
    if (init?.method === 'GET' && new URL(url).pathname === '/v1/models')
      return Promise.resolve(new Response(JSON.stringify({ data: [] }), { headers: { 'content-type': 'application/json' } }));
    if (String(url).endsWith('/input_tokens')) return Promise.resolve(new Response('null', { status: 404 }));
    return complete(url, init);
  };
  const store = new AccountStore(':memory:', { models: configuredModels, subscription });
  t.after(() => store.close());
  const account = store.ensureAccount(wallet);
  if (paid) store.grantPlan({ wallet, grantId: 'gpu-test-period', planId: 'basic-wallet', name: 'Basic',
    models: configuredModels.map(model => model.id), tokens: 0, expiresAt: Date.now() + 3600000 });
  const gateway = createModelGateway({ store, models: configuredModels, subscription, fetchImpl });
  const server = createServer((req, res) => gateway.handle(req, res, store.account(account.id)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return { store, account, gateway, call: (body = request(), key = 'gpu-request') => fetch(
    `http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body),
    }) };
}

function answer(model, message = {}) {
  return new Response(JSON.stringify({ model, choices: [{ index: 0, finish_reason: 'stop',
    message: { role: 'assistant', content: 'A completed answer.', tool_calls: [], refusal: null,
      reasoning: null, annotations: null, ...message } }] }), { headers: { 'content-type': 'application/json' } });
}

// Streaming-capable bridges are always asked for upstream SSE, even for
// buffered clients, so a mock upstream must answer in event-stream frames.
function streamAnswer(model, text = 'A completed answer.') {
  const event = (delta, finish_reason = null, extra = {}) => 'data: ' + JSON.stringify({
    id: 'chatcmpl-stream-answer', object: 'chat.completion.chunk', created: 1, model,
    choices: [{ index: 0, delta, finish_reason }], ...extra,
  }) + '\n\n';
  const sse = event({ role: 'assistant', content: text })
    + event({}, 'stop', { usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 } })
    + 'data: [DONE]\n\n';
  return new Response(new ReadableStream({ start(controller) {
    controller.enqueue(Buffer.from(sse));
    controller.close();
  } }), { headers: { 'content-type': 'text/event-stream' } });
}

test('PetPigFarm subscription exposes loaded models and never falls back on failure', async t => {
  const { models: pigModels } = JSON.parse(readFileSync(new URL('../config/subscription-petpigfarm.example.json', import.meta.url)));
  const sent = [];
  let offline = false;
  const f = await fixture(t, async (url, options) => {
    sent.push({ url, payload: JSON.parse(options.body) });
    if (offline) throw new Error('PetPigFarm unavailable');
    return answer(sent.at(-1).payload.model);
  }, { models: pigModels });
  const catalog = f.gateway.catalog(f.store.account(f.account.id)).data;
  assert.deepEqual(catalog.map(m => m.id), ['qwen3.8-27b', 'lfm3-omni-2b', 'bge-m3', 'bge-reranker-v2-m3', 'd3-nano', 'minimax-h3-video', 'flux-schnell-image']);
  assert.deepEqual(catalog.map(m => m.capabilities.context_window), [163840, 128000, 8192, 8192, undefined, undefined, undefined]);
  for (const model of ['lfm3-vl-2b', 'gemma-4-12b-qat', 'codegpt-direct-gpt-5']) {
    assert.equal((await f.call(request({ model }), 'removed-' + model)).status, 404);
  }
  assert.equal(sent.length, 0);
  for (const model of pigModels.filter(model => !gpuBridge(model.bridge).operation && !gpuBridge(model.bridge).decision)) {
    const success = await f.call(request({ model: model.id, max_tokens: 64 }), 'pig-success-' + model.id);
    assert.equal(success.status, 200);
    await success.text();
    assert.equal(sent.at(-1).payload.model, model.bridge.model);
  }
  assert.equal(sent[0].url, 'http://127.0.0.1:18094/v1/chat/completions');
  assert.equal(sent[0].payload.model, 'Qwen3.8-27B-NVFP4-CustomDraft');
  assert.equal(sent[1].url, 'http://127.0.0.1:8100/v1/chat/completions');
  offline = true;
  const failed = await f.call(request({ model: 'qwen3.8-27b', max_tokens: 64 }), 'pig-offline');
  assert.equal(failed.status, 502);
  await failed.text();
  assert.equal(sent.length, 3, 'one dispatch per request, without a fallback');
  assert.equal(sent[2].url, sent[0].url);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 2);
  assert.equal(f.store.requestAllowance(f.account.id).reserved, 0);
});

test('live GPU limits apply before reservation and invalid destinations retain the current catalog', async t => {
  let calls = 0;
  let output;
  const f = await fixture(t, async (_url, options) => {
    calls++;
    const body = JSON.parse(options.body);
    output = body.max_tokens;
    return answer(body.model);
  });
  const next = structuredClone(models);
  next[0].maxInputBytes = 200;
  next[0].maxOutputTokens = 32;
  f.gateway.replaceModels(next);
  f.store.models = next;
  assert.equal((await f.call(request({ max_tokens: 33 }), 'too-long-output')).status, 400);
  assert.equal((await f.call(request({ messages: [{ role: 'user', content: 'x'.repeat(201) }] }), 'too-long-input')).status, 400);
  assert.equal(calls, 0);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 0);
  const accepted = await f.call(request(), 'default-output');
  assert.equal(accepted.status, 200);
  await accepted.text();
  assert.equal(output, 32);
  assert.equal(calls, 1);
  const malicious = structuredClone(next);
  malicious[0].bridge.model = models[1].bridge.model;
  assert.throws(() => f.gateway.replaceModels(malicious), /live model update/);
  assert.throws(() => f.gateway.replaceModels(next.map(m => ({ ...m, maxOutputTokens: 1000001 }))), /GPU output limit/);
  const disabled = structuredClone(next);
  disabled[0].metered = false;
  f.gateway.replaceModels(disabled);
  f.store.models = disabled;
  assert.equal((await f.call(request(), 'disabled-model')).status, 404);
  assert.equal(calls, 1);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 1);
});

test('GPU selectors validate, retain request entitlement and advertise an enforced output cap', () => {
  const config = validateConfig({ origin: 'https://accounts.example', port: 20978, chainId: 31337,
    database: 'private/accounts.sqlite', upstreamUrl: 'http://127.0.0.1:20777/v1',
    upstreamKeyEnv: 'REACH_TEST_UPSTREAM', models, subscription, redemption: { enabled: false } },
  process.cwd(), { REACH_TEST_UPSTREAM: 'server-only-test-relay-credential' });
  assert.equal(config.models.length, 3);
  assert.ok(models.every(model => !model.id.includes('granite')));
  assert.ok(models.every(requestModel));
  assert.deepEqual(basicPlanModelIds(models), models.map(m => m.id).sort());
  assert.equal(gpuBridge({ kind: 'gpu', model: '__proto__' }), null);
  assert.equal(gpuBridge({ ...models[0].bridge, url: 'http://192.0.2.1' }), null);
  assert.equal(gpuBridge({ kind: 'gpu', model: 'another/model' }), null);
});

test('GPU output defaults to available model context and honors explicit client and operator limits', async t => {
  const sent = [];
  const f = await fixture(t, async (_url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    return answer(body.model);
  });
  for (const model of models) {
    assert.equal((await f.call(request({ model: model.id }), 'default-' + model.id)).status, 200);
    assert.equal(Object.hasOwn(sent.at(-1), 'max_tokens'), false);
  }
  const ornith = models.find(model => model.id === 'ornith-1.5-9b');
  for (const field of ['max_tokens', 'max_completion_tokens']) {
    assert.equal((await f.call(request({ model: ornith.id, [field]: 8192 }), field)).status, 200);
    assert.equal(sent.at(-1).max_tokens, 8192);
  }
  const next = structuredClone(models);
  next.find(model => model.id === ornith.id).maxOutputTokens = 512;
  f.gateway.replaceModels(next);
  f.store.models = next;
  assert.equal((await f.call(request({ model: ornith.id }), 'lower-operator-cap')).status, 200);
  assert.equal(sent.at(-1).max_tokens, 512);
});

test('each GPU route dispatches through its fixed tunnel, settles once and replays without redispatch', async t => {
  const sent = [];
  const f = await fixture(t, async (url, options) => {
    const payload = JSON.parse(options.body);
    sent.push({ url, options, payload });
    return answer(payload.model);
  });
  assert.deepEqual(f.gateway.catalog(f.store.account(f.account.id)).data.map(m => m.capabilities),
    models.map(model => ({ outputTokenLimit: true, automaticOutput: true, jsonSchema: model.id === 'minicpm5-2b' })));
  for (const [index, model] of models.entries()) {
    const body = request({ model: model.id, stream: index % 2 === 1, max_tokens: 64 });
    const first = await f.call(body, 'model-' + index);
    assert.equal(first.status, 200);
    const text = await first.text();
    assert.match(text, /A completed answer/);
    assert.match(text, new RegExp(model.id.replaceAll('.', '\\.')));
    const replay = await f.call(body, 'model-' + index);
    assert.equal(replay.headers.get('x-reach-replayed'), 'true');
    assert.equal(await replay.text(), text);
    assert.equal(sent[index].url, gpuBridge(model.bridge).url);
    assert.equal(sent[index].payload.model, model.bridge.model);
    assert.equal(sent[index].payload.max_tokens, 64);
    assert.equal(sent[index].payload.stream, false);
    assert.deepEqual(sent[index].payload.chat_template_kwargs, { enable_thinking: true });
    if (model.id === 'ornith-1.5-9b') {
      assert.equal(sent[index].payload.temperature, 0.6);
      assert.equal(sent[index].payload.top_p, 0.95);
      assert.equal(sent[index].payload.top_k, 20);
    } else {
      assert.equal(sent[index].payload.temperature, 1.0);
      assert.equal(sent[index].payload.top_p, 0.95);
      if (model.id === 'minicpm5-2b') assert.equal(sent[index].payload.min_p, 0);
      else assert.equal(sent[index].payload.top_k, 64);
    }
    assert.equal(sent[index].options.headers.authorization, undefined);
    assert.equal(sent[index].options.redirect, 'error');
  }
  assert.equal(sent.length, models.length);
  assert.ok(f.gateway.catalog(f.store.account(f.account.id)).data.every(model => model.max_input_bytes === 32000 && model.input_limit_scope === 'messages'));
  assert.equal(f.store.requestAllowance(f.account.id).completed, models.length);
  assert.equal(f.store.requestAllowance(f.account.id).reserved, 0);
});

test('unfunded accounts and invalid output limits never reach a GPU', async t => {
  let sent = 0;
  const f = await fixture(t, async () => { sent++; throw new Error('Must not dispatch.'); }, { paid: false });
  assert.equal((await f.call()).status, 402);
  assert.equal((await f.call(request({ max_tokens: 1000001 }), 'oversized')).status, 400);
  assert.equal((await f.call(request({ model: 'codegpt-gpt-5' }), 'unconfigured')).status, 404);
  assert.equal(sent, 0);
});

test('oversized subscription input reports the exact byte limit and scope before dispatch', async t => {
  const f = await fixture(t, async () => { throw new Error('Must not dispatch.'); });
  const response = await f.call(request({ messages: [{ role: 'user', content: 'x'.repeat(models[0].maxInputBytes) }] }));
  assert.equal(response.status, 400);
  const { error } = await response.json();
  assert.equal(error.max_input_bytes, models[0].maxInputBytes);
  assert.equal(error.input_limit_scope, 'messages');
  assert.equal(f.store.requestAllowance(f.account.id).completed, 0);
  assert.equal(f.store.requestAllowance(f.account.id).reserved, 0);
});

test('automatic subscription input has no inherited 32KB or 512KB gateway ceiling', async t => {
  const automatic = models.map(({ maxInputBytes, ...model }) => model);
  let sent = 0;
  const f = await fixture(t, async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.messages.length, 150);
    assert.equal(body.messages.reduce((sum, message) => sum + message.content.length, 0), 600000);
    assert.equal(body.max_tokens, undefined);
    sent++;
    return answer(body.model);
  }, { models: automatic });
  assert.ok(f.gateway.catalog(f.store.account(f.account.id)).data.every(model =>
    !Object.hasOwn(model, 'max_input_bytes') && !Object.hasOwn(model, 'input_limit_scope')));
  for (const model of automatic) {
    const response = await f.call(request({ model: model.id, messages: Array.from({ length: 150 }, () => ({ role: 'user', content: 'x'.repeat(4000) })) }), model.id);
    assert.equal(response.status, 200);
  }
  assert.equal(sent, automatic.length);
});

test('GPU schemas reach only the fixed GPU route and participate in replay identity', async t => {
  const format = { type: 'json_schema', json_schema: { name: 'reach_action', strict: false,
    schema: { type: 'object', properties: { status: { type: 'string', enum: ['complete'] } } } } };
  let sent = 0;
  const f = await fixture(t, async (_url, options) => {
    sent++; assert.deepEqual(JSON.parse(options.body).response_format, format);
    return answer(models[0].bridge.model);
  });
  assert.equal((await f.call(request({ response_format: format }), 'schema')).status, 200);
  assert.equal((await f.call(request(), 'schema')).status, 409, 'changing schema cannot reuse a paid completion');
  const external = structuredClone(format); external.json_schema.schema.$ref = 'https://example.com/schema';
  assert.equal((await f.call(request({ response_format: external }), 'external')).status, 400);
  const unnamed = structuredClone(format); delete unnamed.json_schema.name;
  assert.equal((await f.call(request({ response_format: unnamed }), 'unnamed')).status, 400);
  assert.equal(sent, 1);
});

test('GPU JSON object mode is forwarded and answers without a thinking trace', async t => {
  let sent;
  const f = await fixture(t, async (_url, options) => {
    sent = JSON.parse(options.body);
    return answer(models[0].bridge.model);
  });
  const response = await f.call(request({ response_format: { type: 'json_object' } }), 'json-object');
  assert.equal(response.status, 200);
  assert.deepEqual(sent.response_format, { type: 'json_object' });
  assert.equal(sent.chat_template_kwargs.enable_thinking, false);
  assert.equal((await f.call(request({ response_format: { type: 'json_object', schema: {} } }), 'json-object-extra')).status, 400);
});

test('Gemma Agent schema requests keep native reasoning enabled in the final GPU payload', async t => {
  const actionCodec = createRequire(import.meta.url)('../../vscode/agent-action.js');
  const body = actionCodec.prepare({ model: 'gemma-4-12b-qat', stream: true,
    messages: [{ role: 'user', content: 'Read the project files.' }] });
  // Subscription clients leave native thinking defaults to the GPU bridge.
  delete body.chat_template_kwargs;
  const before = structuredClone(body);
  let sent;
  const f = await fixture(t, async (url, options) => {
    sent = { url, body: JSON.parse(options.body) };
    return answer(models[0].bridge.model);
  }, { models: automaticModels });
  const reply = await f.call(body, 'gemma-agent-reasoning');
  assert.equal(reply.status, 200);
  assert.equal(sent.url, 'http://127.0.0.1:18001/v1/chat/completions');
  assert.deepEqual(sent.body.chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(sent.body.response_format, body.response_format);
  assert.deepEqual(sent.body.messages, body.messages);
  assert.equal(sent.body.stream, false);
  assert.deepEqual(body, before);
});

test('wrong model identity, empty messages and provider failures release the request without charging', async t => {
  const responses = [() => answer('wrong-model'), () => answer(models[0].bridge.model, { content: '' }),
    () => answer(models[0].bridge.model, { content: null, reasoning_content: '', tool_calls: [] }),
    () => new Response('unavailable', { status: 503 })];
  const f = await fixture(t, async () => responses.shift()());
  for (let index = 0; index < 4; index++) assert.equal((await f.call(request(), 'failure-' + index)).status, 502);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 0);
  assert.equal(f.store.requestAllowance(f.account.id).reserved, 0);
});

test('Supabase request authorization accepts qualified GPU routes and never forwards route URLs or credentials', async () => {
  const sent = [];
  const store = new SupabaseAccountStore({ url: 'https://fixture.supabase.co', secretKey: 'sb_secret_' + '0'.repeat(32),
    models, subscription, fetchImpl: async (url, options) => {
      sent.push({ url, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ result: { id: 'reservation', fresh: true, status: 'reserved' } }),
        { headers: { 'content-type': 'application/json' } });
    } });
  await store.reserveRequest('test-account', 'gpu-supabase', models[0].id, 'fingerprint');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.p_payload.modelQualified, true);
  assert.equal(sent[0].body.p_payload.model, models[0].id);
  assert.doesNotMatch(JSON.stringify(sent), /18001|gpu-bridge|sb_secret/);
});

test('CodeGPT direct models are unavailable to subscription customers before dispatch or billing', async t => {
  const model = { id: 'codegpt-direct-deepseek', name: 'DeepSeek (CodeGPT)', provider: 'CodeGPT direct',
    access: 'requests', metered: true, maxInputBytes: 32000,
    bridge: { kind: 'codegpt-direct', model: 'deepseek-v4.1-flash' } };
  let dispatched = 0;
  const f = await fixture(t, async () => { dispatched++; throw new Error('Must not dispatch.'); }, { models: [model] });
  const body = request({ model: model.id, max_tokens: 64 });
  assert.equal((await f.call(body)).status, 404);
  assert.equal((await f.call(body)).status, 404);
  assert.equal(dispatched, 0);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 0);
  assert.equal(f.store.requestAllowance(f.account.id).reserved, 0);
  assert.deepEqual(f.gateway.catalog(f.store.account(f.account.id)).data, []);
});


test('VL keeps thinking and reserves answer tokens while Omni stays non-reasoning', async t => {
  const configuredModels = [
    { ...models[0], id: 'lfm3-vl-2b', bridge: { kind: 'gpu', model: 'LiquidAI/LFM3-VL-2B' } },
    { ...models[0], id: 'lfm3-omni-2b', bridge: { kind: 'gpu', model: 'LiquidAI/LFM3-Omni-2B' } },
  ];
  const sent = [];
  const f = await fixture(t, async (_url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    return answer(body.model);
  }, { models: configuredModels });
  for (const field of ['max_tokens', 'max_completion_tokens']) {
    assert.equal((await f.call(request({ model: 'lfm3-vl-2b', [field]: 2048 }), field)).status, 200);
    assert.equal(sent.at(-1).chat_template_kwargs.enable_thinking, true);
    assert.equal(sent.at(-1).thinking_token_budget, 1024);
    assert.equal(sent.at(-1).max_tokens, 2048);
  }
  assert.equal((await f.call(request({ model: 'lfm3-vl-2b' }), 'automatic-vl')).status, 200);
  assert.equal(sent.at(-1).chat_template_kwargs.enable_thinking, true);
  assert.equal(sent.at(-1).thinking_token_budget, undefined);
  assert.equal((await f.call(request({ model: 'lfm3-vl-2b', max_tokens: 2048,
    response_format: { type: 'json_object' } }), 'json-vl')).status, 200);
  assert.equal(sent.at(-1).chat_template_kwargs.enable_thinking, false);
  assert.equal(sent.at(-1).thinking_token_budget, undefined);
  assert.equal((await f.call(request({ model: 'lfm3-omni-2b', max_tokens: 2048 }), 'omni')).status, 200);
  assert.equal(sent.at(-1).chat_template_kwargs.enable_thinking, false);
  assert.equal(sent.at(-1).thinking_token_budget, undefined);
});

test('Strata keeps prefill alive, streams text and speed, and replays without a second dispatch', { timeout: 5000 }, async t => {
  const model = { id: 'qwen3.8-27b', provider: 'SignalREACH GPU', metered: true,
    access: 'requests', bridge: { kind: 'gpu', model: 'Qwen3.8-27B-NVFP4-CustomDraft' } };
  const encoder = new TextEncoder();
  let source;
  let calls = 0;
  const event = (choices, extra = {}) => 'data: ' + JSON.stringify({
    id: 'chatcmpl-strata-test', object: 'chat.completion.chunk', created: 1,
    model: model.bridge.model, choices, ...extra,
  }) + '\n\n';
  const f = await fixture(t, async (_url, options) => {
    calls += 1;
    const payload = JSON.parse(options.body);
    assert.equal(payload.stream, true);
    assert.deepEqual(payload.stream_options, { include_usage: true });
    assert.equal(payload.chat_template_kwargs.enable_thinking, true);
    assert.equal(payload.reasoning_budget_tokens, 128);
    return new Response(new ReadableStream({ start(controller) {
      source = controller;
      source.enqueue(encoder.encode(': provider keep-alive\n\n'));
    } }), { headers: { 'content-type': 'text/event-stream' } });
  }, { models: [model] });
  const body = request({ model: model.id, stream: true, temperature: 0, max_tokens: 256 });
  const result = await f.call(body, 'strata-live');
  assert.equal(result.status, 200);
  const reader = result.body.getReader();
  assert.equal(Buffer.from((await reader.read()).value).toString(), ': keep-alive\n\n');
  source.enqueue(encoder.encode(event([{ index: 0, delta: { content: 'First part' }, finish_reason: null }])));
  const first = Buffer.from((await reader.read()).value).toString();
  assert.match(first, /First part/);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 0);
  source.enqueue(encoder.encode(event([{ index: 0, delta: { content: ' second part' }, finish_reason: null }])));
  source.enqueue(encoder.encode(event([{ index: 0, delta: {}, finish_reason: 'stop' }], {
    usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 },
    timings: { predicted_per_second: 51.2 },
  }) + 'data: [DONE]\n\n'));
  source.close();
  let output = first;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    output += Buffer.from(value).toString();
  }
  assert.match(output, /second part/);
  assert.match(output, /"generation_tokens_per_second":51\.2/);
  assert.match(output, /data: \[DONE\]\n\n$/);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 1);
  const replay = await f.call(body, 'strata-live');
  assert.equal(replay.headers.get('x-reach-replayed'), 'true');
  assert.equal(await replay.text(), output);
  assert.equal(calls, 1);
});

test('Qwen accepts Hermes assistant reasoning on tool follow-ups and preserves the exchange', async t => {
  const { models: pigModels } = JSON.parse(readFileSync(new URL('../config/subscription-petpigfarm.example.json', import.meta.url)));
  const sent = [];
  const f = await fixture(t, async (_url, options) => {
    const payload = JSON.parse(options.body);
    sent.push(payload);
    return streamAnswer(payload.model);
  }, { models: pigModels });
  const call = { id: 'call_color', type: 'function', function: { name: 'lookup_color', arguments: '{}' } };
  const messages = [{ role: 'user', content: 'Look up the color.' },
    { role: 'assistant', content: null, tool_calls: [call], reasoning: 'Look it up.', reasoning_content: 'Look it up.' },
    { role: 'tool', tool_call_id: call.id, content: 'violet' }];
  const body = { model: 'qwen3.8-27b', messages, stream: true };
  const reply = await f.call(body, 'hermes-follow-up');
  assert.equal(reply.status, 200, await reply.clone().text());
  await reply.text();
  assert.deepEqual(sent[0].messages, [messages[0], { role: 'assistant', content: null, tool_calls: [call] }, messages[2]]);

  for (const [i, change] of [
    { index: 1, fields: { reasoning_content: {} } },
    { index: 0, fields: { reasoning: 'unexpected on user messages' } },
    { index: 2, fields: { tool_call_id: '' } },
  ].entries()) {
    const invalid = structuredClone(body);
    Object.assign(invalid.messages[change.index], change.fields);
    const response = await f.call(invalid, 'hermes-invalid-' + i);
    assert.equal(response.status, 400);
    await response.text();
  }
  assert.equal(sent.length, 1);
});

test('Hermes reasoning controls are accepted and clamped per GPU engine', async t => {
  const qwen = { id: 'qwen3.8-27b', provider: 'SignalREACH GPU', metered: true,
    access: 'requests', bridge: { kind: 'gpu', model: 'Qwen3.8-27B-NVFP4-CustomDraft' } };
  const edge = { id: 'edge0-120b', provider: 'Hermes', metered: true,
    access: 'requests', bridge: { kind: 'gpu', model: 'nemotron-3.5-bolt-74b-a9b-24gb' } };
  const sent = [];
  const f = await fixture(t, async (_url, options) => {
    const payload = JSON.parse(options.body);
    sent.push(payload);
    return streamAnswer(payload.model);
  }, { models: [qwen, edge] });

  const high = await f.call(request({ model: qwen.id, max_tokens: 64, stream: true,
    reasoning_effort: 'ultra' }), 'qwen-ultra');
  assert.equal(high.status, 200, await high.clone().text());
  await high.text();
  assert.equal(sent.at(-1).reasoning_effort, 'xhigh');
  assert.equal(sent.at(-1).chat_template_kwargs.enable_thinking, true);

  const off = await f.call(request({ model: qwen.id, max_tokens: 64,
    reasoning_effort: 'none' }), 'qwen-none');
  assert.equal(off.status, 200, await off.clone().text());
  await off.text();
  assert.equal(sent.at(-1).reasoning_effort, 'none');
  assert.equal(sent.at(-1).chat_template_kwargs.enable_thinking, false);

  const edgeHigh = await f.call(request({ model: edge.id, max_tokens: 64,
    reasoning_effort: 'max' }), 'edge-max');
  assert.equal(edgeHigh.status, 200, await edgeHigh.clone().text());
  await edgeHigh.text();
  assert.equal(sent.at(-1).reasoning_effort, 'high');
  assert.equal(sent.at(-1).chat_template_kwargs, undefined);

  const beforeInvalid = sent.length;
  const invalid = await f.call(request({ model: qwen.id, max_tokens: 64,
    chat_template_kwargs: { enable_thinking: true } }), 'bad-template');
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'unsupported_field');
  assert.equal(sent.length, beforeInvalid);
});
test('Omni accepts client sampling and streaming options without overriding explicit values', async t => {
  const { models: pigModels } = JSON.parse(readFileSync(new URL('../config/subscription-petpigfarm.example.json', import.meta.url)));
  const sent = [];
  const f = await fixture(t, async (url, options) => {
    const payload = JSON.parse(options.body);
    sent.push({ url, payload });
    return streamAnswer(payload.model);
  }, { models: pigModels });
  const body = request({ model: 'lfm3-omni-2b', max_tokens: 128, temperature: 0.7,
    top_p: 0.85, frequency_penalty: 0.25, presence_penalty: -0.1,
    stream: true, stream_options: { include_usage: true } });
  const response = await f.call(body, 'omni-client-options');
  assert.equal(response.status, 200, await response.clone().text());
  const output = await response.text();
  assert.match(output, /A completed answer/);
  assert.match(output, /data: \[DONE\]/);
  assert.equal(sent[0].url, 'http://127.0.0.1:8100/v1/chat/completions');
  for (const field of ['temperature', 'top_p', 'frequency_penalty', 'presence_penalty'])
    assert.equal(sent[0].payload[field], body[field]);
  assert.equal(sent[0].payload.chat_template_kwargs.enable_thinking, false);
  assert.equal(sent[0].payload.stream, true, 'streaming clients stream through the upstream bridge');
  assert.deepEqual(sent[0].payload.stream_options, { include_usage: true }, 'upstream streams always carry usage accounting');
  const replay = await f.call(body, 'omni-client-options');
  assert.equal(replay.headers.get('x-reach-replayed'), 'true');
  assert.equal(await replay.text(), output);
  assert.equal((await f.call({ ...body, temperature: 0.2 }, 'omni-client-options')).status, 409);
  assert.equal(sent.length, 1);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 1);
  const defaults = await f.call(request({ model: 'lfm3-omni-2b', max_tokens: 64 }), 'omni-defaults');
  assert.equal(defaults.status, 200); await defaults.text();
  assert.equal(sent[1].payload.temperature, 0.1);
});

test('Omni accepts non-reasoning agent history without changing content or tool exchanges', async t => {
  const model = { id: 'lfm3-omni-2b', provider: 'PetPigFarm', metered: true,
    access: 'requests', bridge: { kind: 'gpu', model: 'LiquidAI/LFM3-Omni-2B' } };
  const sent = [];
  const f = await fixture(t, async (_url, options) => {
    sent.push(JSON.parse(options.body));
    return streamAnswer(model.bridge.model);
  }, { models: [model] });
  const history = Array.from({ length: 140 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Turn ${i}` }));
  const call = { id: 'call_1', type: 'function', function: { name: 'lookup', arguments: '{"query":"test"}' } };
  const messages = [{ role: 'system', content: 'Preserve the conversation.' }, ...history,
    { role: 'assistant', content: null, tool_calls: [call], reasoning: 'Earlier trace', reasoning_content: 'Earlier trace' },
    { role: 'tool', tool_call_id: 'call_1', content: 'Lookup result' },
    { role: 'assistant', content: 'Visible answer', reasoning: null, reasoning_content: null },
    { role: 'user', content: 'Continue.' }];
  const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object', properties: {} } } }];
  const body = { model: model.id, messages, tools, reasoning_effort: 'none', stream: true,
    stream_options: { include_usage: true }, max_tokens: 64 };
  const response = await f.call(body, 'omni-agent-history');
  assert.equal(response.status, 200, await response.clone().text());
  assert.match(await response.text(), /data: \[DONE\]/);
  assert.equal(sent[0].chat_template_kwargs.enable_thinking, false);
  assert.equal(sent[0].reasoning_effort, undefined);
  assert.deepEqual(sent[0].messages, messages.map(({ reasoning, reasoning_content, ...message }) => message));
  assert.deepEqual(sent[0].tools, tools);
  assert.equal(messages[141].reasoning, 'Earlier trace', 'caller history is not mutated');
  const replay = await f.call(body, 'omni-agent-history');
  assert.equal(replay.headers.get('x-reach-replayed'), 'true'); await replay.text();
  const changed = structuredClone(body); changed.messages.at(-1).content = 'A different request';
  assert.equal((await f.call(changed, 'omni-agent-history')).status, 409);
  assert.equal(sent.length, 1);
});

test('Omni rejects malformed reasoning metadata and unsupported reasoning modes before dispatch', async t => {
  const model = { id: 'lfm3-omni-2b', provider: 'PetPigFarm', metered: true,
    access: 'requests', bridge: { kind: 'gpu', model: 'LiquidAI/LFM3-Omni-2B' } };
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return answer(model.bridge.model); }, { models: [model] });
  for (const [i, extra] of [
    { reasoning_effort: 'high' }, { reasoning_effort: null },
    { messages: [{ role: 'assistant', content: 'Answer', reasoning: {} }] },
    { messages: [{ role: 'user', content: 'Question', reasoning_content: 'Not assistant metadata' }] },
    { messages: [{ role: 'assistant', content: 'Answer', unexpected: true }] },
  ].entries()) {
    const response = await f.call(request({ model: model.id, ...extra }), `invalid-reasoning-${i}`);
    assert.equal(response.status, 400); await response.text();
  }
  assert.equal(calls, 0);
  assert.equal(f.store.requestAllowance(f.account.id).reserved, 0);
});

test('Omni rejects invalid sampling and stream options before dispatch or billing', async t => {
  const { models: pigModels } = JSON.parse(readFileSync(new URL('../config/subscription-petpigfarm.example.json', import.meta.url)));
  let calls = 0;
  const f = await fixture(t, async () => { calls++; return answer('LiquidAI/LFM3-Omni-2B'); }, { models: pigModels });
  for (const [index, options] of [
    { temperature: 2.1 }, { temperature: '0.7' }, { top_p: -0.1 },
    { frequency_penalty: 3 }, { presence_penalty: -3 },
    { stream_options: { include_usage: 'true' } }, { stream_options: { extra: true } },
  ].entries()) {
    const response = await f.call(request({ model: 'lfm3-omni-2b', ...options }), 'invalid-omni-' + index);
    assert.equal(response.status, 400);
    assert.match((await response.json()).error.code, /^(invalid_parameter|invalid_stream_options)$/);
  }
  assert.equal(calls, 0);
  assert.equal(f.store.requestAllowance(f.account.id).completed, 0);
  assert.equal(f.store.requestAllowance(f.account.id).reserved, 0);
});

test('long token streams settle once and replay every UTF-8 tool and usage frame', async t => {
  const model = { id: 'qwen3.8-27b', provider: 'SignalREACH GPU', metered: true,
    access: 'requests', bridge: { kind: 'gpu', model: 'Qwen3.8-27B-NVFP4-CustomDraft' } };
  const event = (delta, finish_reason = null, extra = {}) => 'data: ' + JSON.stringify({
    id: 'chatcmpl-frames', object: 'chat.completion.chunk', created: 1, model: model.bridge.model,
    choices: [{ index: 0, delta, finish_reason }], ...extra,
  }) + '\n\n';
  const thought = event({ reasoning_content: 'é雪' });
  const tool = { index: 0, id: 'call_1', type: 'function', function: { name: 'write_file', arguments: '{"text":"♞"}' } };
  const tail = event({ tool_calls: [tool] }) + event({}, 'tool_calls', {
    usage: { prompt_tokens: 9, completion_tokens: 14001, total_tokens: 14010 },
  }) + 'data: [DONE]\n\n';
  // Use small chunks, as on a streamed HTTP connection.
  let dispatches = 0;
  const f = await fixture(t, url => {
    if (String(url).endsWith('/input_tokens')) return Response.json({ input_tokens: 9 });
    assert.ok(String(url).endsWith('/chat/completions'));
    dispatches++;
    return new Response(new ReadableStream({ start(controller) {
      const block = Buffer.from(thought.repeat(100));
      for (let i = 0; i < 140; i++) controller.enqueue(block);
      controller.enqueue(Buffer.from(tail));
      controller.close();
    } }), { headers: { 'content-type': 'text/event-stream' } });
  }, { models: [model] });
  const body = request({ model: model.id, stream: true });
  const result = await f.call(body, 'long-stream');
  const first = await result.text();
  assert.ok(Buffer.byteLength(first) > 2 * 1024 * 1024);
  assert.equal(first.split('é雪').length - 1, 14000);
  assert.ok(first.includes(JSON.stringify(tool)));
  assert.ok(first.endsWith('data: [DONE]\n\n'));
  assert.equal(f.store.requestAllowance(f.account.id).completed, 1);
  const replay = await f.call(body, 'long-stream');
  assert.equal(replay.headers.get('x-reach-replayed'), 'true');
  assert.ok(await replay.text() === first, 'every replayed byte matches the live stream');
  assert.equal(f.store.requestAllowance(f.account.id).completed, 1);
  assert.equal(dispatches, 1);
});
