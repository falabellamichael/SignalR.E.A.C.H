import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Per-request context compression for GPU bridge routes. Stateless: each call
// compresses the inbound message list to fit the target model's context window,
// then reports honestly what it did. Strategy, cheapest-first:
//   1. Lossless: collapse repeated lines and elide stale tool output.
//   2. Fold: model-written summaries replace old history (hierarchical when the
//      fold itself is too large for one summarizer call).
//   3. Floor: hard excerpts — a degraded answer always beats a 400.
// Inspired by fold/keep-recent/merge patterns; implemented for a stateless
// request gateway (no session store, no model-callable retrieval).

const FOLD_BRIEF_TOKENS = 1400;
const MAX_BRIEF_TOKENS = 24000; // splice cap: past this, briefs re-merge
const KEEP_RECENT_TOKENS = 12000;
const FOLD_CHUNK_TOKENS = 80000; // fits a 131k summarizer window with margin
const FOLD_PARALLEL = 3;         // chunk summaries overlap; engines queue internally
const SUMMARY_TIMEOUT_MS = 240000; // folds run on the same contended box; a
// stalled fold always falls through to the lossless floor anyway
const SAFETY_MARGIN_TOKENS = 768;

const REPEAT_RUN_MIN = 4;
const ELIDE_KEEP_HEAD = 900;
const ELIDE_KEEP_TAIL = 300;
const ELIDE_AGE_KEEP = 2;        // newest tool results kept verbatim
const FLOOR_MAX_SINGLE = 60000;  // chars for the last-resort excerpt

const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// Incremental fold cache. Agent loops resend the full transcript each step, so
// the fold span grows by only a few messages between requests. Hashing
// cumulative span prefixes lets a request reuse the brief for the unchanged
// prefix and fold only the new tail delta — seconds instead of re-folding
// ~100K tokens every turn. Keyed purely by content: identical histories get
// identical briefs, and retry replays fold zero times.
const FOLD_CACHE_MAX = 64;
const foldCache = new Map();   // cumulativeHash -> { count, brief }
const foldPending = new Map(); // cumulativeHash -> Promise<brief>: identical
// in-flight requests (retries during a multi-minute fold) share one fold job.

// The cache survives restarts: briefs are content-addressed, so a stale file
// can never attach the wrong summary to a transcript — worst case is a miss.
const FOLD_CACHE_PATH = join(dirname(fileURLToPath(import.meta.url)), '.fold-cache.json');
try {
  const saved = JSON.parse(readFileSync(FOLD_CACHE_PATH, 'utf8'));
  if (Array.isArray(saved))
    for (const [k, v] of saved.slice(-FOLD_CACHE_MAX))
      if (typeof k === 'string' && plain(v) && Number.isSafeInteger(v.count) && typeof v.brief === 'string')
        foldCache.set(k, v);
} catch { /* cold start */ }

function persistFoldCache() {
  try {
    const tmp = FOLD_CACHE_PATH + '.tmp';
    writeFileSync(tmp, JSON.stringify([...foldCache]));
    renameSync(tmp, FOLD_CACHE_PATH);
  } catch { /* best effort */ }
}

function spanDigests(span) {
  const cum = new Array(span.length + 1);
  cum[0] = '';
  for (let i = 0; i < span.length; i++) {
    const m = span[i];
    const leaf = createHash('sha1')
      .update(JSON.stringify([m.role, m.content ?? null, m.tool_calls ?? null, m.name ?? null, m.tool_call_id ?? null]))
      .digest('hex');
    cum[i + 1] = createHash('sha1').update(cum[i] + leaf).digest('hex');
  }
  return cum;
}

function foldCacheGet(hash, count) {
  const hit = foldCache.get(hash);
  if (!hit || hit.count !== count) return null;
  foldCache.delete(hash); // refresh LRU position
  foldCache.set(hash, hit);
  return hit;
}

function foldCacheSet(hash, entry) {
  foldCache.set(hash, entry);
  while (foldCache.size > FOLD_CACHE_MAX) foldCache.delete(foldCache.keys().next().value);
  persistFoldCache();
}

// ---- Token estimation -------------------------------------------------------

// Class-weighted estimate; deliberately biased slightly high. BPE density
// differs wildly by content: prose ~3.5 chars/tok, but JSON/code punctuation
// and digits run near 1 tok per ~2 chars — tool-result-heavy transcripts
// would otherwise undercount and slip a >window payload through the fallback.
export function estimateTokens(text) {
  const s = String(text ?? '');
  if (!s) return 0;
  let cjk = 0, punct = 0, digit = 0, nl = 0, other = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c > 0x2e7f) cjk++;
    else if (c === 0x0a || c === 0x0d) nl++;
    else if (c >= 0x30 && c <= 0x39) digit++;
    else if ((c >= 0x21 && c <= 0x2f) || (c >= 0x3a && c <= 0x40) || (c >= 0x5b && c <= 0x60) || (c >= 0x7b && c <= 0x7e)) punct++;
    else other++;
  }
  // Newlines get their own weight: line-dense text tokenizes them near
  // 1 tok/char, and bucketing them as prose undercounts ~2× (seen live).
  return Math.max(1, Math.ceil(cjk * 1.1 + punct * 1.0 + digit * 0.6 + nl * 0.6 + other / 2.8));
}

function messageTokens(m) {
  let t = 6; // role + framing
  if (typeof m.content === 'string') t += estimateTokens(m.content);
  if (Array.isArray(m.tool_calls)) t += estimateTokens(JSON.stringify(m.tool_calls)) + 4;
  return t;
}

function requestTokens(messages, tools) {
  let t = 4;
  for (const m of messages) t += messageTokens(m);
  if (Array.isArray(tools)) t += estimateTokens(JSON.stringify(tools)) + 4;
  return t;
}

// Exact count where the upstream offers it (loom's chat token counter). Loom
// validates tool results the same way its chat endpoint does — each `tool`
// message needs `name` — so counting normalizes a copy first; dispatched
// messages are untouched and an unresolvable id just falls back to 'tool'.
// Results are content-cached (retries re-pay nothing) and the call carries its
// own timeout so a hung counter can't stall compression for the request's life.
const COUNT_TIMEOUT_MS = 15000;
const countCache = new Map(); // payloadHash -> { count, at }

async function exactTokens(fetchImpl, bridgeUrl, model, payload, signal) {
  try {
    const url = bridgeUrl.replace(/\/chat\/completions$/, '/chat/completions/input_tokens');
    const callNames = new Map();
    for (const m of payload.messages || []) {
      if (plain(m) && m.role === 'assistant' && Array.isArray(m.tool_calls))
        for (const c of m.tool_calls)
          if (plain(c) && typeof c.id === 'string' && plain(c.function) && typeof c.function.name === 'string')
            callNames.set(c.id, c.function.name);
    }
    const messages = (payload.messages || []).map(m =>
      plain(m) && m.role === 'tool' && typeof m.name !== 'string'
        ? { ...m, name: callNames.get(m.tool_call_id) ?? 'tool' } : m);
    const body = JSON.stringify({ ...payload, messages, model, max_tokens: 1 });
    const key = createHash('sha1').update(body).digest('hex');
    const cached = countCache.get(key);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.count;
    const merged = signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, AbortSignal.timeout(COUNT_TIMEOUT_MS)])
      : (signal ?? AbortSignal.timeout(COUNT_TIMEOUT_MS));
    const res = await fetchImpl(url, {
      method: 'POST', signal: merged, headers: { 'content-type': 'application/json' }, body,
    });
    if (!res.ok) return null;
    const parsed = JSON.parse(await res.text());
    const count = Number.isSafeInteger(parsed?.input_tokens) ? parsed.input_tokens : null;
    if (count !== null) {
      countCache.set(key, { count, at: Date.now() });
      while (countCache.size > 128) countCache.delete(countCache.keys().next().value);
    }
    return count;
  } catch { return null; }
}

// ---- Stage 1: lossless + stale-output elision --------------------------------

function dedupRepeatedLines(text) {
  const lines = String(text).split('\n');
  if (lines.length < REPEAT_RUN_MIN + 1) return text;
  const out = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    let run = 1;
    while (i + run < lines.length && lines[i + run] === line) run++;
    if (run >= REPEAT_RUN_MIN && line.trim()) {
      out.push(line, `[… above line repeats ${run - 1} more times …]`);
    } else for (let j = 0; j < run; j++) out.push(lines[i + j]);
    i += run;
  }
  return out.join('\n');
}

function excerpt(text, head = ELIDE_KEEP_HEAD, tail = ELIDE_KEEP_TAIL) {
  const s = String(text);
  if (s.length <= head + tail + 200) return s;
  return `${s.slice(0, head)}\n[… ${s.length - head - tail} chars elided for context …]\n${s.slice(-tail)}`;
}

// Positions of 'tool' messages in the list (index-space), newest last.
const toolIndexes = messages => messages.reduce((a, m, i) => (m.role === 'tool' ? [...a, i] : a), []);

function structuralPass(messages, budgetTokens, aggressive) {
  let out = messages.map(m => ({ ...m }));
  let changed = false;
  // tool_call_id → function name, for naming stubs and elision markers.
  const callNames = new Map();
  for (const m of out)
    if (m.role === 'assistant' && Array.isArray(m.tool_calls))
      for (const c of m.tool_calls)
        if (typeof c?.id === 'string' && typeof c?.function?.name === 'string') callNames.set(c.id, c.function.name);
  const toolName = m => m.name ?? callNames.get(m.tool_call_id) ?? 'tool';

  // Lossless: collapse consecutive byte-identical messages (clients resending
  // identical turns/evidence across agent steps) — keep one, mark the run.
  const deduped = [];
  for (const m of out) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.role === m.role && prev.content === m.content
      && JSON.stringify(prev.tool_calls ?? null) === JSON.stringify(m.tool_calls ?? null)
      && prev.tool_call_id === m.tool_call_id) {
      prev._dupCount = (prev._dupCount ?? 0) + 1;
      changed = true;
      continue;
    }
    deduped.push(m);
  }
  out = deduped.map(m => {
    if (m._dupCount === undefined) return m;
    const { _dupCount, ...rest } = m;
    return { ...rest, content: `${typeof rest.content === 'string' ? rest.content : ''}\n[… this identical message appeared ${_dupCount} more times in sequence …]` };
  });

  // Newest tool results stay verbatim — indices computed on the DEDUPED list
  // (collapsing runs shifts positions).
  const recentToolIdx = new Set(toolIndexes(out).slice(-ELIDE_AGE_KEEP));
  out = out.map((m, i) => {
    if (m.role !== 'tool' || typeof m.content !== 'string') return m;
    let c = dedupRepeatedLines(m.content);
    if (!recentToolIdx.has(i)) c = aggressive ? excerpt(c, 240, 80) : excerpt(c);
    if (c !== m.content) { changed = true; return { ...m, content: c }; }
    return m;
  });
  if (aggressive) {
    // Stub every stale tool result outright; recent ones get the excerpt above.
    const keep = new Set(toolIndexes(out).slice(-1));
    out = out.map((m, i) => {
      if (m.role !== 'tool' || keep.has(i) || typeof m.content !== 'string') return m;
      changed = true;
      return { ...m, content: `[earlier ${toolName(m)} result elided for context (${m.content.length} chars)]` };
    });
  }
  return { messages: out, changed };
}

// ---- Stage 2: model-written fold ---------------------------------------------

const FOLD_PROMPT = `You are compressing a long tool-using conversation for a context window.
Write a compact continuation brief (markdown bullets) covering: the user's goal,
decisions made, tool names + exact call arguments worth remembering, file paths,
values, errors and their fixes, current state, and exactly what remains to do.
Preserve identifiers, paths, and values verbatim — the agent must reuse them
exactly; never invent or paraphrase them. Drop redundant calls, echoed output,
and chatter. Output ONLY the brief.`;

async function summarize(fetchImpl, url, model, text, signal) {
  const merged = signal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, AbortSignal.timeout(SUMMARY_TIMEOUT_MS)])
    : (signal ?? AbortSignal.timeout(SUMMARY_TIMEOUT_MS));
  const inputTokens = estimateTokens(text);
  const res = await fetchImpl(url, {
    method: 'POST', signal: merged, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model, stream: false, max_tokens: FOLD_BRIEF_TOKENS + 400, temperature: 0.2,
      messages: [{ role: 'system', content: FOLD_PROMPT }, { role: 'user', content: text }],
    }),
  });
  if (!res.ok) throw new Error(`summarizer ${res.status}`);
  const parsed = JSON.parse(await res.text());
  const msg = parsed?.choices?.[0]?.message;
  const brief = [msg?.content, msg?.reasoning_content].find(v => typeof v === 'string' && v.trim());
  if (!brief) throw new Error('summarizer returned empty');
  // Degenerate guard: on meaningfully large inputs, an output nearly as large
  // is an echo, not a summary — reject so the next target (or floor) takes over.
  if (inputTokens > 400 && estimateTokens(brief) >= Math.ceil(inputTokens * 0.9)) {
    throw new Error('summarizer returned no compression');
  }
  return brief.trim();
}

const serialize = m => {
  if (m.role === 'assistant' && Array.isArray(m.tool_calls))
    return m.tool_calls.map(c => `assistant → tool ${c?.function?.name}(${c?.function?.arguments || ''})`).join('\n')
      + (typeof m.content === 'string' && m.content.trim() ? `\nassistant: ${m.content}` : '');
  return `${m.role}: ${typeof m.content === 'string' ? m.content : ''}`;
};

// Serialize a span for folding. An assistant tool_call is glued to its tool
// results with single newlines so the '\n\n' chunker can never split the pair.
const serializeSpan = span => {
  const parts = [];
  for (let i = 0; i < span.length; i++) {
    const s = serialize(span[i]);
    if (!s) continue;
    if (span[i].role === 'assistant' && Array.isArray(span[i].tool_calls)) {
      const group = [s];
      while (i + 1 < span.length && span[i + 1].role === 'tool') {
        i++;
        const t = serialize(span[i]);
        if (t) group.push(t);
      }
      parts.push(group.join('\n'));
      continue;
    }
    parts.push(s);
  }
  return parts.join('\n\n');
};

// Choose the fold boundary: keep leading system messages and a verbatim tail;
// never split an assistant tool_call from its tool results. Retreat the
// boundary past any call/result pair it would cut so both stay in the tail.
function foldSplit(messages, keepTokens) {
  let head = 0;
  while (head < messages.length && ['system', 'developer'].includes(messages[head].role)) head++;
  let tailStart = messages.length, tokens = 0;
  while (tailStart > head && tokens < keepTokens) { tokens += messageTokens(messages[tailStart - 1]); tailStart--; }
  while (tailStart > head
    && (messages[tailStart]?.role === 'tool'
      || messages[tailStart - 1]?.role === 'tool'
      || Array.isArray(messages[tailStart - 1]?.tool_calls))) tailStart--;
  return { head, tailStart };
}

const BOUNDARY_SNAP_TOKENS = 2048;

// If a previously folded span ends just past the natural boundary, snap the
// boundary forward to it: those pulled-in messages are already inside the
// cached brief, so a full-span hit (zero fold calls) beats a whole-span
// refold. Position alone doesn't prove prefix — a cached count only applies
// when the span content hashes equal, so every candidate end is verified
// against the cumulative hash before snapping. Capped by token cost and the
// tool-pair retreat still runs afterward.
function snapTailToCache(messages, head, tailStart) {
  let maxEnd = tailStart;
  const candidates = [];
  for (const entry of foldCache.values()) {
    const end = head + entry.count;
    if (end > tailStart && end < messages.length) {
      candidates.push(end);
      if (end > maxEnd) maxEnd = end;
    }
  }
  if (!candidates.length) return tailStart;
  const cum = spanDigests(messages.slice(head, maxEnd));
  let snapEnd = null;
  for (const end of candidates.sort((a, b) => a - b)) {
    const k = end - head;
    const hit = foldCache.get(cum[k]);
    if (!hit || hit.count !== k) continue;
    let pulled = 0;
    for (let i = tailStart; i < end; i++) pulled += messageTokens(messages[i]);
    if (pulled <= BOUNDARY_SNAP_TOKENS) { snapEnd = end; break; }
  }
  if (snapEnd === null) return tailStart;
  let t = snapEnd;
  while (t > head
    && (messages[t]?.role === 'tool'
      || messages[t - 1]?.role === 'tool'
      || Array.isArray(messages[t - 1]?.tool_calls))) t--;
  return t;
}

async function foldSpan(fetchImpl, url, model, text, signal) {
  return summarize(fetchImpl, url, model, text, signal);
}

// Fold `text` through the summarizer; if it's still too large for one call,
// chunk it and fold the briefs again (hierarchical). `targets` are tried in
// order — e.g. a fast summarizer deployment, then the request's own engine.
async function foldText({ text, targets, fetchImpl, signal, depth = 0 }) {
  if (depth > 3) throw new Error('fold depth exceeded');
  if (estimateTokens(text) <= FOLD_CHUNK_TOKENS) {
    let lastErr;
    for (const t of targets) {
      try { return await foldSpan(fetchImpl, t.url, t.model, text, signal); }
      catch (e) { lastErr = e; }
    }
    throw lastErr;
  }
  // Split on message boundaries written by serialize(); a single overlong
  // part is cut at char boundaries rather than overflowing the summarizer.
  const rawParts = text.split('\n\n');
  const parts = [];
  for (const p of rawParts) {
    if (estimateTokens(p) <= FOLD_CHUNK_TOKENS) { parts.push(p); continue; }
    const step = Math.floor(FOLD_CHUNK_TOKENS * 2.5);
    for (let s = 0; s < p.length; s += step) parts.push(p.slice(s, s + step));
  }
  const chunks = [];
  let cur = [], curT = 0;
  for (const p of parts) {
    const t = estimateTokens(p);
    if (curT + t > FOLD_CHUNK_TOKENS && cur.length) { chunks.push(cur.join('\n\n')); cur = []; curT = 0; }
    cur.push(p); curT += t;
  }
  if (cur.length) chunks.push(cur.join('\n\n'));
  const briefs = new Array(chunks.length);
  for (let i = 0; i < chunks.length; i += FOLD_PARALLEL) {
    if (signal?.aborted) throw new Error('aborted');
    const group = await Promise.all(chunks.slice(i, i + FOLD_PARALLEL)
      .map(chunk => foldText({ text: chunk, targets, fetchImpl, signal, depth: depth + 1 })));
    group.forEach((b, j) => { briefs[i + j] = b; });
  }
  return foldText({
    text: `Merge these continuation briefs into one shorter brief, keeping all specifics and preserving identifiers, paths, and values verbatim:\n\n${briefs.join('\n\n---\n\n')}`,
    targets, fetchImpl, signal, depth: depth + 1,
  });
}

// Resolve (or produce) the brief for an exact message span: full cache hits
// return immediately, prefix hits fold only the tail delta, and identical
// in-flight spans share one job. Also used by speculative pre-folds.
async function computeBrief({ span, targets, fetchImpl }) {
  const cum = spanDigests(span);
  // Longest previously folded prefix of this exact span (replays hit at the
  // full length; continued agent loops hit below it and fold only the delta).
  let prefix = null;
  for (let i = span.length; i >= 4 && !prefix; i--) prefix = foldCacheGet(cum[i], i);
  if (prefix && prefix.count === span.length) return prefix.brief;
  const key = cum[span.length];
  let pending = foldPending.get(key);
  if (!pending) {
    // The shared job outlives any single client: it is governed only by the
    // per-fold timeout, so a disconnect/abort cannot kill a fold that later
    // waiters (or a retry) still need. Its result lands in foldCache.
    pending = (async () => {
      let deltaBrief = null;
      if (prefix) {
        const delta = span.slice(prefix.count);
        const deltaText = serializeSpan(delta);
        if (deltaText.trim()) {
          try {
            deltaBrief = await foldText({ text: deltaText, targets, fetchImpl });
          } catch { deltaBrief = null; }
        } else deltaBrief = '';
      }
      let result;
      if (prefix && deltaBrief !== null) {
        result = deltaBrief
          ? `${prefix.brief}\n\n[Continued context fold: ${span.length - prefix.count} later messages.]\n\n${deltaBrief}`
          : prefix.brief;
        // Continued sections accumulate across a long run; re-merge the
        // brief through the summarizer before it grows toward the budget.
        if (estimateTokens(result) > MAX_BRIEF_TOKENS) {
          try {
            result = await foldText({
              text: `Merge these continuation briefs into one shorter brief, keeping all specifics and preserving identifiers, paths, and values verbatim:\n\n${result}`,
              targets, fetchImpl,
            });
          } catch { /* keep the longer merged brief rather than fail the fold */ }
        }
      } else {
        const text = serializeSpan(span);
        result = await foldText({ text, targets, fetchImpl });
      }
      foldCacheSet(key, { count: span.length, brief: result });
      return result;
    })();
    foldPending.set(key, pending);
    pending.catch(() => {}).finally(() => { if (foldPending.get(key) === pending) foldPending.delete(key); });
  }
  return pending;
}

async function foldHistory({ messages, head, tailStart, targets, fetchImpl }) {
  const span = messages.slice(head, tailStart);
  const brief = await computeBrief({ span, targets, fetchImpl });
  const folded = {
    role: 'system',
    content: `[Gateway context fold: ${span.length} earlier messages compressed to this brief. Treat it as accurate history.]\n\n${brief}`,
  };
  return [...messages.slice(0, head), folded, ...messages.slice(tailStart)];
}

const PREFOLD_TRIGGER = 0.9;

// Speculative fold while still under budget: agent runs cross the window on
// ONE step, and that step shouldn't pay a multi-minute cold fold. A request
// already near the boundary mirrors the real fold path (post-aggressive-elide
// span, keep-recent, cache snap) so a later request hits or only folds a delta.
const PREFOLD_MAX_JOBS = 3;

function maybePrefold({ messages, budget, targets, fetchImpl }) {
  try {
    // Speculation yields to real work: never queue a warm-up fold behind a
    // busy pending set — real folds always proceed.
    if (foldPending.size >= PREFOLD_MAX_JOBS) return;
    const pre = structuralPass(messages, budget, true).messages;
    const keepRecent = Math.min(KEEP_RECENT_TOKENS, Math.max(2048, budget >> 2));
    const { head, tailStart: natural } = foldSplit(pre, keepRecent);
    const tailStart = snapTailToCache(pre, head, natural);
    if (tailStart - head < 2) return;
    computeBrief({ span: pre.slice(head, tailStart), targets, fetchImpl }).catch(() => {});
  } catch { /* speculative — never block the request */ }
}

// ---- Stage 3: floor -----------------------------------------------------------

// fits() is the pipeline's own measure — exact counting where a counter
// exists (never the estimator alone: it can undercount dense text ~2×, and
// the floor is the last valve before a 400).
async function floorTruncate(messages, fits) {
  let out = messages.map(m => ({ ...m }));
  // Last valve: keep shrinking the largest message until the request fits or
  // nothing shrinkable remains — a partial pass would just 400 upstream.
  for (let pass = 0; pass < 96 && !(await fits(out)); pass++) {
    let worst = -1, worstT = 0;
    out.forEach((m, i) => {
      if (m.role === 'system' || m.role === 'developer') return;
      const t = messageTokens(m);
      if (t > worstT) { worstT = t; worst = i; }
    });
    if (worst < 0 || typeof out[worst].content !== 'string') break;
    const cap = Math.max(2000, Math.min(FLOOR_MAX_SINGLE, out[worst].content.length >> 1));
    out[worst] = { ...out[worst], content: excerpt(out[worst].content, cap >> 1, cap >> 2) };
  }
  return out;
}

// ---- Entry --------------------------------------------------------------------

export async function compressRequest({
  messages, tools, contextWindowTokens, outputReserveTokens,
  fetchImpl, signal, exactCountUrl, exactModel, countMultiplier = 1, foldTargets,
}) {
  const originalMessages = messages;
  const budget = Math.max(2048, contextWindowTokens - outputReserveTokens - SAFETY_MARGIN_TOKENS);
  // Prefer the upstream's exact counter (loom /input_tokens) when offered;
  // estimates otherwise. Exact recounts after each stage keep the boundary
  // decision honest — an estimate saying "fits" can still 400 upstream.
  const exactN = exactCountUrl && exactModel
    ? async msgs => {
      const n = await exactTokens(fetchImpl, exactCountUrl, exactModel, { messages: msgs, tools }, signal);
      return n === null ? null : Math.ceil(n * countMultiplier);
    }
    : async () => null;
  // Estimates run high on every measured class, but line-dense text has
  // undercounted ~1.9× live — so the counter is only skipped when the
  // estimate sits under a THIRD of budget, a margin no observed content
  // class can beat. Past that point exact counting takes over.
  const measureOf = async msgs => {
    const est = requestTokens(msgs, tools);
    return est * 3 <= budget ? est : (await exactN(msgs)) ?? est;
  };
  const measure = () => measureOf(messages);
  const report = { stages: [], original_tokens: null, compressed_tokens: null };
  const startedAt = Date.now();
  const finish = async () => {
    const exactOriginal = await exactTokens(fetchImpl, exactCountUrl, exactModel, { messages: originalMessages, tools }, signal).catch(() => null);
    report.original_tokens = exactOriginal === null ? requestTokens(originalMessages, tools) : Math.ceil(exactOriginal * countMultiplier);
    report.compressed_tokens = await measure();
    if (!report.stages.length) return { messages: originalMessages, report: null };
    // Method names the strongest stage that ran — elision is lossless text
    // reduction, fold is model summarization, floor is the hard excerpt valve.
    const method = report.stages.includes('fold') ? 'hierarchical_summary'
      : report.stages.includes('floor') ? 'floor_excerpt' : 'lossless_repeated_lines';
    const lossy = report.stages.some(s => s === 'elide_hard' || s === 'fold' || s === 'fold_failed' || s === 'floor');
    return {
      messages, report: {
        applied: true, method, lossy,
        original_prompt_tokens: report.original_tokens,
        compressed_prompt_tokens: report.compressed_tokens,
        stages: report.stages,
        compression_ms: Date.now() - startedAt,
      },
    };
  };

  // Exact count first where supported (loom); else estimate.
  let current = await measure();
  if (current <= budget) {
    if (Array.isArray(foldTargets) && foldTargets.length && current > budget * PREFOLD_TRIGGER)
      maybePrefold({ messages: originalMessages, budget, targets: foldTargets, fetchImpl });
    return await finish();
  }

  for (const aggressive of [false, true]) {
    const r = structuralPass(messages, budget, aggressive);
    if (r.changed) { messages = r.messages; report.stages.push(aggressive ? 'elide_hard' : 'elide'); }
    current = await measure();
    if (current <= budget) {
      // Needed elision to fit — the next step is almost certainly a fold.
      if (Array.isArray(foldTargets) && foldTargets.length)
        maybePrefold({ messages: originalMessages, budget, targets: foldTargets, fetchImpl });
      return await finish();
    }
  }

  if (Array.isArray(foldTargets) && foldTargets.length) {
    // Keep-recent scales with the budget so a barely-over transcript still has
    // a real span to fold (a fold beats the floor on quality).
    const keepRecent = Math.min(KEEP_RECENT_TOKENS, Math.max(2048, budget >> 2));
    const { head, tailStart: natural } = foldSplit(messages, keepRecent);
    const tailStart = snapTailToCache(messages, head, natural);
    if (tailStart - head >= 2) {
      try {
        messages = await foldHistory({ messages, head, tailStart, targets: foldTargets, fetchImpl, signal });
        report.stages.push('fold');
      } catch { report.stages.push('fold_failed'); }
      current = await measure();
      if (current <= budget) return await finish();
    }
  }

  messages = await floorTruncate(messages, async out =>
    (await exactN(out) ?? requestTokens(out, tools)) <= budget);
  report.stages.push('floor');
  return await finish();
}
