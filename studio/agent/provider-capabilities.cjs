'use strict';

// Provider facts are learned from actual responses and stored on the saved
// connection, keyed by the resolved endpoint and model. A pointer URL can move
// to another backend without inheriting the old backend's observations.
const MAX_ENTRIES = 32;
const { createHash } = require('node:crypto');
const { providerRequestOptions, providerFetch, isLoginProvidersEndpoint } = require('./endpoint.cjs');

function catalogModels(data) {
  const rows = Array.isArray(data) ? data : data?.data ?? data?.models;
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row && typeof row === 'object')
    .map(row => row.id ? row : { ...row, id: row.model ?? row.key })
    .filter(row => typeof row.id === 'string' && row.id);
}

// Gateway byte limits and provider token windows are separate facts. Never
// infer one from the other or guess an input scope absent from the catalog.
function modelInputLimits(model) {
  if (!model || typeof model !== 'object') return {};
  const sources = [model, model.capabilities, model.limits, model.metadata, model.top_provider];
  const pickPositive = (...keys) => {
    for (const key of keys) {
      for (const source of sources) {
        const raw = source?.[key];
        const n = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
        if (Number.isSafeInteger(n) && n > 0) return n;
      }
    }
    return 0;
  };
  const facts = {};
  const maxInputBytes = pickPositive('max_input_bytes');
  const maxInputTokens = pickPositive('max_input_tokens', 'maxInputTokens', 'input_token_limit', 'inputTokenLimit');
  const contextTokens = pickPositive('context_window', 'context_length', 'context_window_tokens',
    'contextWindow', 'contextLength', 'contextWindowTokens', 'contextTokens',
    'max_model_len', 'max_context_length', 'max_context_tokens', 'maxContextTokens', 'maxContextLength');
  if (maxInputBytes) facts.maxInputBytes = maxInputBytes;
  if (maxInputTokens) facts.maxInputTokens = maxInputTokens;
  if (contextTokens) facts.contextTokens = contextTokens;
  const scope = model.input_limit_scope ?? model.capabilities?.input_limit_scope;
  if (['messages', 'request_fields', 'request'].includes(scope)) facts.inputLimitScope = scope;
  if (!facts.inputLimitScope) delete facts.maxInputBytes;
  return facts;
}

function observedMaxTokensCeiling(message) {
  const text = String(message || '');
  const match = /(?:max[_ ](?:completion[_ ]|output[_ ])?tokens?|output tokens?)\s*(?:must be|is|:)?\s*(?:at most|less than or equal to|<=|maximum of)\s*(\d{1,7})/i.exec(text)
    || /(?:maximum|limit)\s*(?:for\s+)?(?:max[_ ](?:completion[_ ]|output[_ ])?tokens?|output tokens?)\s*(?:is|:|of)\s*(\d{1,7})/i.exec(text)
    || /output (?:token )?limit must be between 1 and (\d{1,7})\b/i.exec(text);
  const value = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function normalizeCapabilities(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const entry of value.slice(-MAX_ENTRIES)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const endpoint = String(entry.endpoint || '').slice(0, 2048);
    const model = String(entry.model || '').slice(0, 240);
    if (!endpoint || !model) continue;
    const fact = { endpoint, model };
    for (const key of ['toolCalling', 'reasoningParam', 'streaming', 'outputTokenLimit', 'automaticOutput', 'jsonSchema', 'textOnly']) {
      if (typeof entry[key] === 'boolean') fact[key] = entry[key];
    }
    if (Number.isSafeInteger(entry.maxTokensCeiling) && entry.maxTokensCeiling > 0) {
      fact.maxTokensCeiling = entry.maxTokensCeiling;
    }
    for (const key of ['maxInputBytes', 'maxInputTokens', 'contextTokens']) {
      if (Number.isSafeInteger(entry[key]) && entry[key] > 0) fact[key] = entry[key];
    }
    if (['messages', 'request_fields', 'request'].includes(entry.inputLimitScope)) fact.inputLimitScope = entry.inputLimitScope;
    if (!fact.inputLimitScope) delete fact.maxInputBytes;
    out.push(fact);
  }
  return out;
}

function createCapabilityStore({ load, save }) {
  const discoveries = new Map();
  // Keep the full catalog in memory for per-chat overrides and team members.
  // Only a small selection belongs in the settings file.
  const catalogs = new Map();
  const catalogKey = (connection, endpoint) => JSON.stringify([connection.id, endpoint]);
  const target = (settings, connectionId, endpoint) =>
    settings?.connections?.find(c => c.id === connectionId)
      || settings?.connections?.find(c => c.endpoint === endpoint);
  const store = {
    recordCatalog(connectionId, endpoint, data) {
      try {
        const settings = load();
        const connection = target(settings, connectionId, endpoint);
        if (!connection) return false;
        const entries = normalizeCapabilities(connection.capabilities);
        const key = (endpoint, model) => JSON.stringify([endpoint, model]);
        const updated = new Map(entries.map(entry => [key(entry.endpoint, entry.model), entry]));
        const catalog = new Map();
        for (const model of catalogModels(data)) {
          const facts = modelInputLimits(model);
          if (typeof model.capabilities?.outputTokenLimit === 'boolean') facts.outputTokenLimit = model.capabilities.outputTokenLimit;
          if (typeof model.capabilities?.automaticOutput === 'boolean') facts.automaticOutput = model.capabilities.automaticOutput;
          if (typeof model.capabilities?.jsonSchema === 'boolean') facts.jsonSchema = model.capabilities.jsonSchema;
          const modelKey = key(endpoint, model.id);
          const old = updated.get(modelKey);
          if (Object.keys(facts).length || old && ['maxInputBytes', 'inputLimitScope', 'maxInputTokens', 'contextTokens', 'outputTokenLimit', 'automaticOutput', 'jsonSchema'].some(key => old[key] !== undefined)) {
            const next = normalizeCapabilities([{ endpoint, model: model.id, ...old,
              maxInputBytes: undefined, inputLimitScope: undefined, maxInputTokens: undefined, contextTokens: undefined, outputTokenLimit: undefined, automaticOutput: undefined, jsonSchema: undefined, ...facts,
            }])[0];
            updated.delete(modelKey);
            updated.set(modelKey, next);
            catalog.set(model.id, next);
          }
        }
        const id = catalogKey(connection, endpoint);
        catalogs.delete(id);
        catalogs.set(id, catalog);
        if (catalogs.size > MAX_ENTRIES) catalogs.delete(catalogs.keys().next().value);
        // Apply a catalog in one transaction: saving each model blocks the main
        // process and triggers settings synchronization for every catalog row.
        // Keep the selected model even when the catalog exceeds the fact cache.
        const selectedKey = key(endpoint, connection.model);
        const selected = updated.get(selectedKey);
        if (selected) { updated.delete(selectedKey); updated.set(selectedKey, selected); }
        const retained = [...updated.values()].slice(-MAX_ENTRIES);
        if (JSON.stringify(entries) === JSON.stringify(retained)) return false;
        save({ ...settings, connections: settings.connections.map(c => c.id === connection.id
          ? { ...c, capabilities: retained } : c) });
        return true;
      } catch { return false; } // capability learning must never fail a request
    },
    async discover(connectionId, endpoint, accessKey, fetchImpl = global.fetch) {
      const credential = createHash('sha256').update(accessKey || '').digest('hex');
      const key = JSON.stringify([connectionId, endpoint, credential]);
      const previous = discoveries.get(key);
      if (previous && Date.now() - previous.at < 60000) return previous.promise;
      const promise = (async () => {
        try {
          // Native subscriptions start a CLI for both account status and the catalog.
          const signal = AbortSignal.timeout(isLoginProvidersEndpoint(endpoint) ? 10000 : 3000);
          const response = await providerFetch(endpoint.replace(/\/+$/, '') + '/models', providerRequestOptions(endpoint, accessKey, { signal }), fetchImpl);
          if (response.ok) store.recordCatalog(connectionId, endpoint, await response.json());
        } catch { /* Optional discovery: unsupported catalogs keep response learning. */ }
      })();
      discoveries.set(key, { at: Date.now(), promise });
      if (discoveries.size > MAX_ENTRIES) discoveries.delete(discoveries.keys().next().value);
      return promise;
    },
    get(connectionId, endpoint, model) {
      try {
        const connection = target(load(), connectionId, endpoint);
        if (!connection) return null;
        return normalizeCapabilities(connection.capabilities)
          .find(c => c.endpoint === endpoint && c.model === model)
          || catalogs.get(catalogKey(connection, endpoint))?.get(model) || null;
      } catch { return null; }
    },
    record(connectionId, endpoint, model, facts) {
      try {
        const settings = load();
        const connection = target(settings, connectionId, endpoint);
        if (!connection) return false;
        const entries = normalizeCapabilities(connection.capabilities);
        const old = entries.find(c => c.endpoint === endpoint && c.model === model)
          || catalogs.get(catalogKey(connection, endpoint))?.get(model);
        const next = normalizeCapabilities([{ endpoint, model, ...old, ...facts }])[0];
        if (!next || JSON.stringify(old) === JSON.stringify(next)) return false;
        const retained = entries.filter(c => c.endpoint !== endpoint || c.model !== model);
        retained.push(next);
        const updated = { ...settings, connections: settings.connections.map(c => c.id === connection.id
          ? { ...c, capabilities: retained.slice(-MAX_ENTRIES) } : c) };
        save(updated);
        return true;
      } catch { return false; } // capability learning must never fail a request
    },
  };
  return store;
}

module.exports = { normalizeCapabilities, createCapabilityStore, observedMaxTokensCeiling, modelInputLimits, catalogModels };
