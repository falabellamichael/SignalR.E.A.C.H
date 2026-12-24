'use strict';

/* Reach Studio — the agent tool registry.
 *
 * Trimmed from the VS Code extension's tools.js. One source of truth for
 * every tool the Reach Studio agent can call: name, class (read/write/exec/
 * browse), whether approval is required, result budget, and the help line
 * the model sees. The system prompt, the client-side allow-list, and the
 * executor all read from here so the three can never drift apart.
 *
 * Tools are grouped by `tier`:
 *   'core'    — described on every agentic turn
 *   'reach'   — described on every agentic turn (this is Reach Studio)
 */

const fs = require('fs');
const engines = require('./engines.cjs');
const path = require('path');
const { reviewDiff, stats } = require('./diff.cjs');
const { readTextFile, writeTextFile, assertTextPath } = require('./text-files.cjs');
const { runFileScan } = require('./file-scan.cjs');
const { PARAMS, COMMAND_PATHS } = require('./tool-params.cjs');
const { resolveInProject } = require('./paths.cjs');
const { lookupRemoved } = require('./live-context.cjs');
const { memoryForModel } = require('./agent-soul.cjs');

function scanBudget(limit) {
  const deadline = Date.now() + 10000;
  let visited = 0, chars = 0, reason = null;
  return {
    visit(count) {
      if (reason) return false;
      if (count >= limit) reason = 'result-limit';
      else if (++visited > 20000) reason = 'entry-limit';
      else if (chars >= 30000) reason = 'output-limit';
      else if (Date.now() >= deadline) reason = 'time-limit';
      if (reason) return false;
      return true;
    },
    add(text) { chars += text.length; },
    get truncated() { return reason !== null; },
    get reason() { return reason; },
  };
}

// Search source folders before generated trees, but retain generated files for
// explicitly scoped searches and for scans whose budget can reach them.
const DEFERRED_SCAN_DIRS = new Set([
  'build', 'dist', 'out', 'target', 'coverage', 'electron_dist', 'artifacts',
  'venv', 'env', 'site-packages', '_internal', 'obj',
]);
const SKIPPED_SCAN_DIRS = new Set(['node_modules', '__pycache__', '.git']);

function scanRoot(ctx, requested) {
  const base = resolveInProject(ctx.projectDir, requested || '.');
  if (!fs.statSync(base).isDirectory()) throw new Error('Scan path must be a directory.');
  // A bad requested scope must fail; unreadable descendants can be reported as
  // partial results without discarding matches from the rest of the project.
  const entries = fs.readdirSync(base, { withFileTypes: true });
  return { base, entries };
}

function scanEntries(root, budget, count, accept, canDescend = () => true) {
  const pending = [{ dir: root.base, rel: '', entries: root.entries, deferred: false }];
  const deferred = [];
  const warnings = [];
  let next = 0, nextDeferred = 0;
  while (next < pending.length || nextDeferred < deferred.length) {
    const folder = next < pending.length ? pending[next++] : deferred[nextDeferred++];
    let entries = folder.entries;
    if (!entries) {
      try { entries = fs.readdirSync(folder.dir, { withFileTypes: true }); }
      catch (error) {
        if (warnings.length < 20) warnings.push(`Cannot scan ${folder.rel}: ${error.code || 'directory read failed'}`);
        continue;
      }
    }
    for (const entry of entries) {
      if (!budget.visit(count())) return scanStatus(budget, warnings);
      if (entry.isSymbolicLink()) continue;
      const rel = folder.rel ? folder.rel + '/' + entry.name : entry.name;
      const directory = entry.isDirectory();
      if (directory && (SKIPPED_SCAN_DIRS.has(entry.name) || entry.name.startsWith('.'))) continue;
      if (accept(entry, rel, folder.dir) === false) return scanStatus(budget, warnings);
      if (directory && canDescend(rel + '/')) {
        const child = { dir: path.join(folder.dir, entry.name), rel,
          deferred: folder.deferred || DEFERRED_SCAN_DIRS.has(entry.name.toLowerCase()) };
        (child.deferred ? deferred : pending).push(child);
      }
    }
  }
  return scanStatus(budget, warnings);
}

function scanStatus(budget, warnings) {
  return { truncated: budget.truncated || warnings.length > 0,
    ...(budget.reason ? { truncationReason: budget.reason } : {}),
    ...(warnings.length ? { warnings } : {}) };
}

/* Whether this call should return a reviewable proposal instead of writing
 * to disk. Review is on by default; the agent's settings can turn it off
 * (settings.reviewEdits === false → write directly). */
function shouldReview(ctx) {
  const settings = (ctx.agentStore && ctx.agentId && ctx.agentStore.get(ctx.agentId)?.settings) || {};
  if (settings.reviewEdits === false) return false;
  return typeof ctx.requestEditReview === 'function';
}

function proposeEdit(ctx, filePath, absPath, proposed, existed) {
  let current = '';
  engines.assertWritePath(ctx.projectDir, filePath);
  const expectedHash = existed ? engines.hash(fs.readFileSync(absPath)) : null;
  assertTextPath(absPath);
  if (existed) current = readTextFile(absPath).content;
  if (current === proposed) {
    return { ok: true, path: filePath, unchanged: true, message: 'The file already contains exactly this content. No change was needed.' };
  }
  const hunks = reviewDiff(current, proposed, 3);
  const s = stats(hunks);
  const editId = 'edit-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  require('./audit-event.cjs').auditEvent(ctx.auditLog, 'edit.review', { agent: ctx.agentId,
    detail: { editId, path: filePath, isNew: !existed } });
  ctx.requestEditReview({
    editId,
    root: ctx.projectDir,
    scope: ctx.agentId,
    expectedHash,
    engineReview: engines.scoreChange(filePath, existed ? current : null, proposed),
    path: filePath,
    absPath,
    proposed,
    hunks,
    stats: s,
    isNew: !existed,
  });
  return {
    ok: true,
    pending: true,
    editId,
    path: filePath,
    isNew: !existed,
    stats: s,
    message: 'This edit is waiting for the user to accept or reject it in the review card. '
      + 'Do not claim the change is applied until the result confirms acceptance.',
  };
}

/* Path safety: every tool that touches the filesystem resolves against the
 * agent's bound project directory. No absolute paths, no parent traversal,
 * no drive letters. Returns the resolved absolute path or throws. */
/* Resolve the `memory` tool to (store, key) for THIS run.
 *
 * The loop supplies its own AgentSoulStore + soulKey, which is the
 * authoritative path: the store owns the rolling window, so what the agent
 * appends is the exact text its next prompt reads back. `ctx.soulDir` — the
 * same directory, already resolved by the loop from that same key — is the
 * documented fallback, so a caller that knows only the directory still gets
 * identical behaviour: the fallback rebuilds a store rooted at the directory's
 * parent (the agent store root by construction) with the directory name as the
 * key. Both name the agent's OWN folder; neither comes from tool arguments, so
 * an agent can never point this tool at another agent's files.
 *
 * Returns null only when this run genuinely has no memory directory. */
function memoryStoreFromCtx(ctx) {
  const key = String(ctx && ctx.soulKey || '').trim();
  const store = ctx && ctx.soulStore;
  if (store && key && typeof store.read === 'function' && typeof store.append === 'function') {
    return { store, key };
  }
  const dir = String(ctx && ctx.soulDir || '').trim();
  if (!dir) return null;
  const { AgentSoulStore, sanitizeAgentKey } = require('./agent-soul.cjs');
  const dirKey = sanitizeAgentKey(path.basename(dir));
  if (!dirKey) return null;
  return { store: new AgentSoulStore(path.dirname(dir)), key: dirKey };
}

const CORE_TOOLS = {
  read: {
    class: 'read', tier: 'core', approval: false, budget: Infinity,
    help: 'reads one file completely (including unsaved editor changes). Optional inclusive 1-based startLine / endLine for a range. removedLines, when present, are the red lines still shown for a live edit and are not in content. at is the 1-based current line they precede, or null at the end of the file.',
    example: { action: 'read', path: 'index.rsh' },
    async execute(args, ctx) {
      const abs = resolveInProject(ctx.projectDir, args.path);
      const text = readTextFile(abs).content;
      const lines = text.split(/\r?\n/);
      const start = Math.max(1, Number.isInteger(args.startLine) ? args.startLine : 1);
      const end = Math.min(lines.length, Number.isInteger(args.endLine) ? args.endLine : lines.length);
      if (start > end) return { ok: false, error: `Invalid range ${start}-${end}; file has ${lines.length} lines.` };
      const slice = lines.slice(start - 1, end).join('\n');
      const result = { ok: true, path: args.path, startLine: start, endLine: end, content: slice, totalLines: lines.length };
      const removed = lookupRemoved(ctx.projectDir, args.path);
      if (removed && removed.lines.length) {
        result.removedLines = removed.lines;
        if (removed.truncated) result.removedTruncated = true;
      }
      return result;
    },
  },
  write: {
    class: 'write', tier: 'core', approval: false, budget: 40000,
    help: 'creates or overwrites a file with the supplied content. Use edit_patch for targeted changes to existing files.',
    example: { action: 'write', path: 'index.rsh', content: "'reach 0.1'; ..." },
    async execute(args, ctx) {
      const abs = resolveInProject(ctx.projectDir, args.path);
      const content = String(args.content === undefined ? '' : args.content);
      const existed = fs.existsSync(abs);
      if (shouldReview(ctx)) {
        return proposeEdit(ctx, args.path, abs, content, existed);
      }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      writeTextFile(abs, content, { root: ctx.projectDir, scope: ctx.agentId });
      return { ok: true, path: args.path, bytes: Buffer.byteLength(content, 'utf8') };
    },
  },
  edit_patch: {
    class: 'write', tier: 'core', approval: false, budget: 40000,
    help: 'applies a multi-hunk patch to an existing file. Each hunk is {search, replace} or {startLine, endLine, replace}.',
    example: { action: 'edit_patch', path: 'index.rsh', hunks: [{ search: 'old text', replace: 'new text' }] },
    async execute(args, ctx) {
      const abs = resolveInProject(ctx.projectDir, args.path);
      const current = readTextFile(abs).content;
      const { applyPatch } = require('./edits.cjs');
      const next = applyPatch(current, args.hunks);
      if (shouldReview(ctx)) {
        return proposeEdit(ctx, args.path, abs, next, true);
      }
      writeTextFile(abs, next, { root: ctx.projectDir, scope: ctx.agentId });
      return { ok: true, path: args.path, hunks: args.hunks.length };
    },
  },
  glob: {
    class: 'read', tier: 'core', approval: false, budget: 40000,
    help: 'finds files by path/name pattern, e.g. "*.rsh", "build/**". **/ also matches the root; a trailing / finds directories. Optional path scopes the search. truncated means the scan is incomplete.',
    example: { action: 'glob', pattern: '**/*.rsh' },
    async execute(args, ctx) {
      if (!ctx.inScanWorker) return runFileScan('glob', args, ctx);
      const pattern = String(args.pattern || '*');
      const root = scanRoot(ctx, args.path);
      const matches = [];
      const budget = scanBudget(200);
      const directories = pattern.endsWith('/');
      const status = scanEntries(root, budget, () => matches.length, (entry, rel) => {
        if (entry.isDirectory() !== directories) return;
        const candidate = directories ? rel + '/' : rel;
        if (globMatch(pattern, candidate)) {
          matches.push(candidate);
          budget.add(candidate);
        }
      }, prefix => globMatch(pattern, prefix, true));
      return { ok: true, pattern, matches, ...status };
    },
  },
  search: {
    class: 'read', tier: 'core', approval: false, budget: 40000,
    help: 'greps file contents and returns "path:line: text" matches. Options: regex:true, include:"*.rsh", caseSensitive:true.',
    example: { action: 'search', pattern: 'reach 0.1', regex: false },
    async execute(args, ctx) {
      if (!ctx.inScanWorker) return runFileScan('search', args, ctx);
      const root = scanRoot(ctx, args.path);
      const pattern = String(args.pattern || '');
      const isRegex = !!args.regex;
      const caseSensitive = !!args.caseSensitive;
      const include = args.include ? String(args.include) : null;
      const results = [];
      const budget = scanBudget(200);
      const regex = isRegex ? new RegExp(pattern, caseSensitive ? 'g' : 'gi') : null;
      const status = scanEntries(root, budget, () => results.length, (entry, rel, dir) => {
        if (entry.isDirectory() || (include && !globMatch(include, rel))) return;
        let text;
        try { text = readTextFile(path.join(dir, entry.name)).content; } catch { return; }
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          let match;
          if (regex) { regex.lastIndex = 0; match = regex.test(lines[i]); }
          else { match = caseSensitive ? lines[i].includes(pattern) : lines[i].toLowerCase().includes(pattern.toLowerCase()); }
          if (match) {
            if (!budget.visit(results.length)) return false;
            const hit = `${rel}:${i + 1}: ${lines[i].slice(0, 500)}`;
            results.push(hit);
            budget.add(hit);
          }
        }
      }, prefix => !include || globMatch(include, prefix, true));
      return { ok: true, pattern, matches: results, ...status };
    },
  },
  list: {
    class: 'read', tier: 'core', approval: false, budget: 40000,
    help: 'prints a directory tree (empty path = project root).',
    example: { action: 'list', path: '' },
    async execute(args, ctx) {
      if (!ctx.inScanWorker) return runFileScan('list', args, ctx);
      const root = scanRoot(ctx, args.path);
      const children = new Map();
      let count = 0;
      const budget = scanBudget(300);
      const status = scanEntries(root, budget, () => count, (entry, rel) => {
        if (entry.name.startsWith('.')) return;
        const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push({ rel, name: entry.name, directory: entry.isDirectory() });
        count++;
        budget.add('  '.repeat(rel.split('/').length - 1) + entry.name + '📁 ');
      });
      const lines = [];
      const render = (parent, prefix) => {
        for (const entry of children.get(parent) || []) {
          lines.push(prefix + (entry.directory ? '📁 ' : '📄 ') + entry.name);
          if (entry.directory) render(entry.rel, prefix + '  ');
        }
      };
      render('', '');
      return { ok: true, tree: lines.join('\n'), ...status };
    },
  },
  shell: {
    class: 'exec', tier: 'core', approval: true, budget: 40000,
    help: 'runs a shell command in the project directory and waits for it to exit, returning stdout/stderr/exit code. The user must approve it first. For a static website use browser op:"preview" with its path; a foreground web server here would block the agent from opening the browser.',
    example: { action: 'shell', command: 'ls -la' },
    async execute(args, ctx) {
      const { runCommand } = require('./platform.cjs');
      const cmd = String(args.command || '');
      if (!cmd) return { ok: false, error: 'A command is required.' };
      return runCommand(cmd, [], { cwd: ctx.projectDir, shell: true, signal: ctx.signal });
    },
  },
  /* Codex write_stdin parity: a persistent piped shell for interactive work.
   * The session's `command` is repeated on every call so the approval prompt
   * and the command sandbox both see what this call operates on. */
  'shell.session': {
    class: 'exec', tier: 'core', approval: true, budget: 40000,
    help: 'a persistent interactive shell for commands that need stdin, a REPL, or must stay alive between calls (dev server, debugger, interactive prompt) — use shell for commands that simply run to exit. Ops: open (command to start, e.g. "python -i" or "npm run dev"; returns sessionId), write (sessionId + chars; a newline submits the line — also returns new output), read (sessionId; drains output since last read), close (sessionId; kills it). Every call repeats command (the session\'s command) and sessions die when the run stops.',
    example: { action: 'shell.session', op: 'open', command: 'node' },
    async execute(args, ctx) {
      if (!ctx.projectDir) return { ok: false, error: 'No project is bound; shell sessions need a project directory.' };
      const sessions = require('./shell-session.cjs');
      sessions.watchSignal(ctx.agentId, ctx.signal);
      const op = String(args.op || 'open').trim().toLowerCase();
      if (op === 'open') {
        const command = String(args.command || '').trim();
        if (!command) return { ok: false, error: 'A command is required to open a session.' };
        const opened = sessions.open(ctx.agentId, command, ctx.projectDir);
        if (opened.ok && Number(args.yieldMs) > 0) {
          /* yieldMs on open waits for the first output (banner, prompt, early
           * failure) WITHOUT draining it — the caller's next read still sees
           * everything from offset 0. */
          await new Promise(r => setTimeout(r, Math.min(10000, Number(args.yieldMs))));
        }
        return opened;
      }
      if (op === 'write') return sessions.write(ctx.agentId, args.sessionId, args.chars ?? '', args.yieldMs ?? 1000);
      if (op === 'read') return sessions.read(ctx.agentId, args.sessionId, args.yieldMs ?? 0);
      if (op === 'close') return sessions.close(ctx.agentId, args.sessionId);
      return { ok: false, error: `Unknown shell.session op '${op}'. Use 'open', 'write', 'read' or 'close'.` };
    },
  },
  websearch: {
    class: 'browse', tier: 'core', approval: false, budget: 40000,
    help: 'opens a web search in your in-app browser tab and returns its visible search results. Open result links to read their pages.',
    example: { action: 'websearch', query: 'Reach language parallel reduce' },
    async execute(args, ctx) {
      if (!String(args.query || '').trim()) return { ok: false, error: 'A search query is required.' };
      return ctx.browserExecutor ? ctx.browserExecutor('open', { url: 'https://duckduckgo.com/?q=' + encodeURIComponent(args.query) }, ctx) : { ok: false, error: 'The in-app browser is not available.' };
    },
  },
  browse: {
    class: 'browse', tier: 'core', approval: false, budget: 40000,
    help: 'opens a URL in your in-app browser tab and returns rendered text and element refs. Use browser.click or browser.type to interact.',
    example: { action: 'browse', url: 'https://docs.reach.sh' },
    async execute(args, ctx) {
      if (!ctx.browserExecutor) return { ok: false, error: 'The in-app browser is not available.' };
      if (/^file:/i.test(args.url || '')) return require('./local-preview.cjs').openPreview(args, ctx);
      return ctx.browserExecutor('open', args, ctx);
    },
  },
  /* The agent's OWN durable memory (MEMORY.md), next to its SOUL.md. This is
   * what makes the files 'writable by the agent' rather than only by the UI:
   * without it an agent can be TOLD what it remembers but can never record
   * anything itself, and the memory would only ever change by hand-editing.
   *
   * The path comes from the loop's OWN agent directory (its soulStore + soulKey,
   * or ctx.soulDir — see memoryStoreFromCtx), never from args: an agent must not
   * be able to point this tool at another agent's files, let alone a project
   * path. No approval — it writes a private 0600 file in userData, not the
   * user's project, and it is append-only. */
  memory: {
    class: 'write', tier: 'core', approval: false, budget: 40000,
    help: "reads or appends this agent's own durable MEMORY.md (notes carried between runs). Args: op 'read'|'append', entry (the note, required when appending).",
    example: { action: 'memory', op: 'append', entry: 'The audit suite runs in about 40 seconds.' },
    async execute(args, ctx) {
      /* Routed through the loop's OWN AgentSoulStore + key, never through
       * args: an agent must not be able to point this tool at another agent's
       * files. The store's rolling window (agent-soul.cjs) is the single
       * writer, so what the agent appends is exactly what its next prompt
       * reads back — a second write path with its own cap would let new
       * notes outgrow the window and vanish from the agent's own memory. */
      const resolved = memoryStoreFromCtx(ctx);
      if (!resolved) return { ok: false, error: 'This run has no agent memory directory, so MEMORY.md is unavailable.' };
      const { store, key } = resolved;
      const op = String(args.op || 'read').trim().toLowerCase();
      if (op === 'read') {
        const text = memoryForModel(store.read(key, 'memory'));
        return text ? { ok: true, op: 'read', memory: text }
          : { ok: true, op: 'read', memory: '', note: 'This agent has no MEMORY.md yet.' };
      }
      if (op !== 'append') return { ok: false, error: `Unknown memory op '${op}'. Use 'read' or 'append'.` };
      const { MAX_MEMORY_ENTRY_CHARS } = require('./agent-soul.cjs');
      const entry = String(args.entry ?? '').trim().slice(0, MAX_MEMORY_ENTRY_CHARS);
      if (!entry) return { ok: false, error: 'An entry is required when op is \"append\".' };
      const res = store.append(key, 'memory', '- ' + new Date().toISOString() + ' — ' + entry);
      return res.ok
        ? {
          ok: true, op: 'append', chars: res.chars,
          // The file size AFTER the append, so a caller can confirm the note
          // actually landed on disk instead of trusting the call's own word.
          bytes: Buffer.byteLength(store.read(key, 'memory'), 'utf8'),
          dropped: res.dropped, appended: entry.slice(0, 500),
        }
        : { ok: false, error: res.err };
    },
  },
  todo_write: {
    class: 'write', tier: 'core', approval: false, budget: 40000,
    help: 'creates or updates the structured plan / checklist for multi-step tasks.',
    example: { action: 'todo_write', todos: [{ text: 'Compile the contract', status: 'in_progress' }] },
    async execute(args, ctx) {
      if (!ctx.agentStore || !ctx.agentId) return { ok: false, error: 'No agent context.' };
      ctx.agentStore.setTodos(ctx.agentId, args.todos);
      return { ok: true, todos: args.todos };
    },
  },
  todo_read: {
    class: 'read', tier: 'core', approval: false, budget: 40000,
    help: 'reads the current structured plan / checklist.',
    example: { action: 'todo_read' },
    async execute(args, ctx) {
      if (!ctx.agentStore || !ctx.agentId) return { ok: false, error: 'No agent context.' };
      const agent = ctx.agentStore.get(ctx.agentId);
      return { ok: true, todos: agent ? agent.todos : [] };
    },
  },
  tool_help: {
    class: 'read', tier: 'core', approval: false, budget: 40000,
    help: 'shows documentation for a tool suite, or full description and arguments for an exact built-in or MCP tool name.',
    example: { action: 'tool_help', topic: 'reach' },
    async execute(args, ctx) {
      const mcpTool = (ctx.mcpTools || []).find(tool => tool.name === args.topic);
      if (mcpTool) return { ok: true, tool: mcpTool };
      const disabled = require('./tool-policy.cjs').disabledTools(ctx.agentStore?.get(ctx.agentId)?.settings || {}, TOOLS);
      if (TOOLS[args.topic] && !disabled.includes(args.topic)) {
        const tool = TOOLS[args.topic];
        return { ok: true, tool: { name: args.topic, help: tool.help, params: tool.params, example: tool.example, approval: tool.approval } };
      }
      return { ok: true, help: toolHelp(args.topic || 'core', disabled) };
    },
  },
};

const REACH_TOOLS = {
  'reach.compile': {
    class: 'exec', tier: 'reach', approval: true, budget: 40000,
    help: 'compiles a Reach source file. Optional path (default index.rsh). Uses the configured native reachc compiler in the project directory.',
    example: { action: 'reach.compile', path: 'index.rsh' },
    execute: null, // wired in agent-tool-runner.cjs via createReachToolExecutor
  },
  'reach.run': {
    class: 'exec', tier: 'reach', approval: true, budget: 40000,
    help: 'runs a Reach program. Optional path (default index.rsh) and args array. Runs an existing Node frontend; pass --connector MODE and optional --node URI in args, or set connector environment. Studio does not start a devnet.',
    example: { action: 'reach.run', path: 'index.rsh', args: [] },
    execute: null,
  },
  'reach.init': {
    class: 'exec', tier: 'reach', approval: true, budget: 40000,
    help: 'creates a native Reach starter source and frontend in the bound directory.',
    example: { action: 'reach.init' },
    execute: null,
  },
  'reach.clean': {
    class: 'exec', tier: 'reach', approval: true, budget: 40000,
    help: 'removes the default Reach compiled backend file (build/index.main.mjs).',
    example: { action: 'reach.clean' },
    execute: null,
  },
  'reach.version': {
    class: 'read', tier: 'reach', approval: false, budget: 40000,
    help: 'returns the installed native Reach compiler (reachc) version.',
    example: { action: 'reach.version' },
    execute: null,
  },
};

/* ---------- agent collaboration tools (Grok-Bot-style crew net) ----------
 * These let an agent drive collaboration ITSELF: spawn workers, message
 * peers, poll status, read a peer's transcript, and block on a peer. They
 * resolve the network by the CALLING agent's id (netForAgent), so the tool
 * context needs no changes and an agent outside a crew gets a clear error
 * instead of a crash. Mirrors Grok Bot's create_agent / send_message /
 * get_agent_status / read_agent_transcript / await tool set. */
function netFromCtx(ctx) {
  // Lazy require: tool-registry is required BY agent-net's AgentLoop chain.
  const { netForAgent } = require('./net-registry.cjs');
  return netForAgent(ctx.agentId);
}
function noNet() {
  return { ok: false, error: 'You are not part of a crew run, so collaboration tools are unavailable. Work directly, or ask the user to dispatch a team.' };
}

const COLLAB_TOOLS = {
  'agent.spawn': {
    class: 'read', tier: 'collab', approval: false, budget: 40000,
    help: 'spawns a background crew agent to do a task in parallel while you keep working. Args: name (required), task (required), optional model and prompt (its role/instructions). Returns an agentId immediately; the worker runs async. Poll with agent.status, block with agent.await, or message it with agent.send.',
    example: { action: 'agent.spawn', name: 'Contract Auditor', task: 'Audit index.rsh for reentrancy and unchecked returns.', prompt: 'You are a meticulous smart-contract auditor.' },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      const me = net.agents.get(ctx.agentId);
      return net.spawn({
        name: args.name, model: args.model, prompt: args.prompt, task: args.task,
        parentId: ctx.agentId, depth: (me ? me.depth + 1 : 1), callerName: me ? me.name : '',
      });
    },
  },
  'agent.send': {
    class: 'write', tier: 'collab', approval: false, budget: 40000,
    help: 'sends a message to another crew agent (by agentId or exact name). In Links mode, messages are coalesced into one bounded follow-up turn; sending useful new information to a stalled member wakes it. Args: to, message.',
    example: { action: 'agent.send', to: 'Contract Auditor', message: 'Focus on the withdraw path first.' },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      return net.send({ from: ctx.agentId, to: args.to, message: args.message });
    },
  },
  'agent.status': {
    class: 'read', tier: 'collab', approval: false, budget: 40000,
    help: 'returns one crew agent\'s status: running/completed/stalled/failed, queued inbox count, message counts, open todos, elapsed time, and an output preview. Args: agent (id or name). Use agent.list for the whole crew.',
    example: { action: 'agent.status', agent: 'Contract Auditor' },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      return net.status(args.agent, ctx.agentId);
    },
  },
  'agent.list': {
    class: 'read', tier: 'collab', approval: false, budget: 40000,
    help: 'lists every agent in this crew run (roster members + spawned workers) with status, task, message counts and queued inbox work. A stalled entry is retryable only when agent.send or the Team Nurse has useful new evidence. Args: none.',
    example: { action: 'agent.list' },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      return net.list(ctx.agentId);
    },
  },
  'agent.transcript': {
    class: 'read', tier: 'collab', approval: false, budget: 40000,
    help: 'reads another crew agent\'s recent conversation (its reasoning and answers). Args: agent (id or name), optional limit. Use to see WHAT a peer did, not just whether it finished.',
    example: { action: 'agent.transcript', agent: 'Contract Auditor', limit: 20 },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      return net.transcript(args.agent, ctx.agentId, args.limit);
    },
  },
  'agent.await': {
    class: 'read', tier: 'collab', approval: false, budget: 40000,
    help: 'blocks until another crew agent finishes, then returns its output. Args: agent (id or name), optional timeoutMs. Circular awaits are refused. Prefer this over repeated agent.status polling when you need a peer\'s result to continue.',
    example: { action: 'agent.await', agent: 'Contract Auditor', timeoutMs: 60000 },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      return net.awaitAgent(args.agent, ctx.agentId, { timeoutMs: args.timeoutMs, signal: ctx.signal });
    },
  },
  'agent.reflect': {
    class: 'read', tier: 'collab', approval: false, budget: 40000,
    help: 'self-check before you report done: your open todos, a recap of your recent work, and the crew\'s status. Use it to catch unfinished checklist items. Args: none.',
    example: { action: 'agent.reflect' },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      return net.reflect(ctx.agentId);
    },
  },
  /* One surface for all crew correspondence: the mailbox holds EVERY accepted
   * message (direct mail and broadcasts to 'all'), and Notes is the shared
   * board members pin findings to. Direct sends still route through net.send
   * so LINKS validation, budgets and wake rules are unchanged. */
  'agent.mail': {
    class: 'write', tier: 'collab', approval: false, budget: 40000,
    help: 'the crew\'s unified mailbox — every message sent this run lands here, not just yours — plus the shared Notes board. Args: op \'read\'|\'send\'|\'note\'|\'notes\' (default read). read: optional agent filter and limit. send: to (peer name/id, or \'all\' to broadcast without waking anyone) + message. note: entry pins a note the whole crew can cite. notes: lists the board.',
    example: { action: 'agent.mail', op: 'read', limit: 10 },
    async execute(args, ctx) {
      const net = netFromCtx(ctx);
      if (!net) return noNet();
      const op = String(args.op || 'read').trim().toLowerCase();
      if (op === 'read') return net.mailbox(ctx.agentId, { agent: args.agent, limit: args.limit });
      if (op === 'send') {
        const to = String(args.to || '').trim();
        if (to === '*' || /^(all|crew|everyone)$/i.test(to))
          return net.broadcast({ from: ctx.agentId, message: args.message });
        return net.send({ from: ctx.agentId, to, message: args.message });
      }
      if (op === 'note') return net.postNote(ctx.agentId, args.entry ?? args.message);
      if (op === 'notes') return net.crewNotes();
      return { ok: false, error: `Unknown agent.mail op '${op}'. Use 'read', 'send', 'note' or 'notes'.` };
    },
  },
};

const { PLUGIN_TOOLS } = require('./plugins.cjs');
const TOOLS = { ...CORE_TOOLS, ...require('./browser-tools.cjs'), ...REACH_TOOLS, ...COLLAB_TOOLS, ...require('./code-tools.cjs'), ...PLUGIN_TOOLS };
for (const [name, tool] of Object.entries(TOOLS)) {
  if (!Array.isArray(PARAMS[name])) throw new Error(`Tool ${name} has no argument schema.`);
  tool.params = PARAMS[name];
  tool.commandPaths = COMMAND_PATHS[name] || [];
}

function allowedNames() {
  return Object.keys(TOOLS);
}

function namesByTier(tier) {
  return Object.keys(TOOLS).filter((name) => TOOLS[name].tier === tier);
}

/* Described in the default (JSON-contract) prompt. `memory` belongs here: an
 * agent that is never told it can read/append its own memory will not use it. */
const CORE_PROMPT_TOOLS = ['read', 'write', 'edit_patch', 'glob', 'search', 'list', 'shell', 'shell.session', 'browse', 'websearch', 'browser', 'browser.click', 'browser.type', 'memory'];

function toolHelp(tier = 'core', disabled = []) {
  const tiers = Array.isArray(tier) ? tier : [tier];
  const off = new Set(disabled);
  const lines = [];
  for (const name of CORE_PROMPT_TOOLS) {
    if (!TOOLS[name] || off.has(name)) continue;
    lines.push('- ' + name + ': ' + TOOLS[name].help);
    lines.push('  ' + JSON.stringify(TOOLS[name].example));
  }
  if (tiers.includes('reach')) {
    const reachAvail = namesByTier('reach').filter(n => !off.has(n));
    if (reachAvail.length) {
      lines.push('Reach tools (compile, run, and manage this project):');
      for (const name of reachAvail) {
        if (TOOLS[name].lazyHelp) { lines.push('- ' + name + ' (tool_help for arguments)'); continue; }
        lines.push('- ' + name + ': ' + TOOLS[name].help);
        lines.push('  ' + JSON.stringify(TOOLS[name].example));
      }
    }
  } else {
    const reachAvail = namesByTier('reach').filter(n => !off.has(n));
    if (reachAvail.length) {
      lines.push('More tools are available on request: emit '
        + JSON.stringify({ action: 'tool_help', topic: 'reach' })
        + ' to receive the Reach tool set (' + reachAvail.join(', ') + ').');
    }
  }
  // Codebase tools (indexing, impact analysis, multi-file refactor, patch
  // review, structured test/lint runs). Same advertise-or-reveal pattern as
  // Reach so the base prompt stays small. This tier is only meaningful when the
  // agent is bound to a project, which the caller gates on.
  if (tiers.includes('code')) {
    const codeAvail = namesByTier('code').filter(n => !off.has(n));
    if (codeAvail.length) {
      lines.push('Codebase tools (understand and safely change this project):');
      for (const name of codeAvail) {
        lines.push('- ' + name + ': ' + TOOLS[name].help);
        lines.push('  ' + JSON.stringify(TOOLS[name].example));
      }
    }
  } else {
    const codeAvail = namesByTier('code').filter(n => !off.has(n));
    if (codeAvail.length) {
      lines.push('Codebase tools are available on request: emit '
        + JSON.stringify({ action: 'tool_help', topic: 'code' })
        + ' to index, search symbols, plan multi-file refactors and run test/lint gates ('
        + codeAvail.join(', ') + ').');
    }
  }
  return lines.join('\n');
}

function needsApproval(name) {
  const tool = TOOLS[name];
  return !!(tool && tool.approval);
}

function budgetFor(name, fallback = 40000) {
  const tool = TOOLS[name];
  if (!tool || tool.budget === Infinity) return fallback;
  return tool.budget || fallback;
}

/* Tiny glob matcher: supports **, *, ?. No character classes. A directory
 * prefix check prunes branches a pattern cannot reach. Memoized states avoid
 * repeatedly backtracking through the same wildcard/path combination. */
function globMatch(pattern, str, directoryPrefix = false) {
  const p = String(pattern);
  const s = String(str);
  const memo = new Map();
  const match = (pi, si) => {
    const key = pi * (s.length + 1) + si;
    if (memo.has(key)) return memo.get(key);
    let result;
    if (directoryPrefix && si === s.length) result = pi < p.length;
    else if (pi === p.length) result = si === s.length;
    else if (p[pi] === '*') {
      let end = pi + 1;
      while (p[end] === '*') end++;
      const recursive = end - pi > 1;
      const directoryStar = recursive && p[end] === '/' && (pi === 0 || p[pi - 1] === '/');
      // **/ can consume zero directories, including at the project root.
      result = ((!directoryStar || si === 0 || s[si - 1] === '/') && match(directoryStar ? end + 1 : end, si))
        || (si < s.length && (recursive || s[si] !== '/') && match(pi, si + 1));
    } else {
      result = si < s.length && (p[pi] === s[si] || (p[pi] === '?' && s[si] !== '/'))
        && match(pi + 1, si + 1);
    }
    memo.set(key, result);
    return result;
  };
  return match(0, 0);
}

module.exports = {
  TOOLS,
  CORE_TOOLS,
  REACH_TOOLS,
  allowedNames,
  namesByTier,
  toolHelp,
  needsApproval,
  budgetFor,
  resolveInProject,
  globMatch,
};
