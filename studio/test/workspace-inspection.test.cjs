'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AgentLoop } = require('../agent/agent-loop.cjs');
const { MemoryStore } = require('../agent/memory-store.cjs');
const { requestsWorkspaceInspection } = require('../agent/agent-run.cjs');
const { defaults } = require('../agent/budgets.cjs');

const answer = message => JSON.stringify({ status: 'complete', message, actions: [], options: [] });
const call = (name, args) => JSON.stringify({ status: 'actions', message: 'Checking.',
  actions: [{ name, arguments: args }], options: [] });
const native = (name, args) => ({ content: '', nativeActions: [{ function: { name, arguments: JSON.stringify(args) } }] });
const unsupported = answer('The workspace has been summarized.');
const findings = 'README.md describes Cloudberry, a weather archive.';

function fixture(t, replies, { nativeTools = false, settings = {}, maxRounds = 10 } = {}) {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-inspect-'));
  t.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(projectDir, 'README.md'), '# Cloudberry\nA weather archive.\n');
  const store = new MemoryStore(), agent = store.get('inspection');
  const requests = [], events = [];
  agent.settings = settings;
  const loop = new AgentLoop({ agentId: agent.id, store, projectDir, nativeTools,
    endpoint: 'http://127.0.0.1:9/v1', model: 'test-model',
    budgets: { ...defaults, maxRounds, codeContext: false, autoCompact: false, retryLimit: 0 },
    sendEvent: (_, event) => events.push(event) });
  loop._readAnswer = async messages => {
    requests.push(messages);
    const reply = replies.shift();
    assert.ok(reply, 'unexpected model request');
    return typeof reply === 'string' ? { content: reply } : reply;
  };
  return { agent, loop, requests, events };
}

test('direct inspections are distinct from ordinary questions and instructions to use prior context', () => {
  for (const query of ['summarize the workspace', 'please read the folder', 'Could you inspect this repo?',
    'What is in the current directory?', 'List the files', 'Give me an overview of the selected project.',
    'Read this folder without editing files', 'Inspect the project and report back', 'Summarise this codebase']) {
    assert.equal(requestsWorkspaceInspection(query), true, query);
  }
  for (const query of ['hello', 'what is it', 'What is a repository?', 'How do I list the files?',
    'Explain how to read the folder', 'Do not inspect this project', 'Summarize the workspace from memory',
    'Summarize the project without using tools', 'Summarize the workspace settings shown above',
    'Summarize the project based on the previous results', 'Translate "please read the folder"']) {
    assert.equal(requestsWorkspaceInspection(query), false, query);
  }
});

test('a false completion is hidden and corrected with real filesystem observations', async t => {
  const { loop, agent, requests, events } = fixture(t, [
    unsupported, call('list', { path: '' }), call('read', { path: 'README.md' }), answer(findings),
  ]);
  await loop.sendUserMessage('summarize the workspace');
  assert.equal(agent.runState.status, 'completed');
  assert.equal(requests.length, 4);
  assert.match(requests[0][0].content, /Use list/);
  assert.match(requests[1].at(-1).content, /Use the list tool/);
  assert.doesNotMatch(requests[2][0].content, /Use list with path/);
  assert.doesNotMatch(JSON.stringify(requests[1]), /has been summarized/);
  assert.match(requests[2].at(-1).content, /README.md/);
  assert.match(requests[3].at(-1).content, /weather archive/);
  assert.deepEqual(loop.turnResults.map(r => [r.tool, r.ok]), [['list', true], ['read', true]]);
  assert.equal(agent.messages.at(-1)._reachMeta.display, findings);
  assert.ok(!events.some(e => e.type === 'message-end' && /has been summarized/.test(e.content)));
});

test('a fresh read request cannot use a previous turn, a failed read or tool help as evidence', async t => {
  const { loop, agent, requests } = fixture(t, [
    call('read', { path: 'README.md' }), answer(findings), answer('It is a weather archive.'),
    unsupported, call('read', { path: 'missing.txt' }), call('tool_help', { topic: 'read' }), unsupported,
  ]);
  await loop.sendUserMessage('summarize the workspace');
  await loop.sendUserMessage('what is it');
  assert.equal(agent.runState.status, 'completed');
  await loop.sendUserMessage('please read the folder');
  assert.equal(requests.length, 7);
  assert.deepEqual(loop.turnResults.map(r => [r.tool, r.ok]), [['read', false], ['tool_help', true]]);
  assert.equal(agent.runState.status, 'paused');
  assert.match(agent.runState.reason, /No successful workspace inspection/);
  assert.equal(agent.messages.at(-1)._reachMeta.source, 'recovery-attempt');
  assert.equal(loop.store.lastAssistantText(agent.id), '');
});

test('one correction is allowed even with unlimited rounds, and Continue still needs evidence', async t => {
  const { loop, agent, requests } = fixture(t, [
    unsupported, unsupported, unsupported, call('read', { path: 'README.md' }), answer(findings),
  ], { maxRounds: 0 });
  await loop.sendUserMessage('read the folder');
  assert.equal(requests.length, 2);
  assert.equal(agent.runState.status, 'paused');
  await loop.sendUserMessage('continue');
  assert.equal(requests.length, 5);
  assert.equal(agent.runState.status, 'completed');
  assert.equal(loop.turnResults[0].ok, true);
  assert.doesNotMatch(JSON.stringify(requests[2]), /has been summarized/);
});

test('ordinary chat, explicit no-tool answers and disabled agent mode do not trigger inspection', async t => {
  const { loop, requests, agent } = fixture(t, [answer('Hello'), answer('Earlier summary.'), 'Agent mode is off.']);
  await loop.sendUserMessage('hello');
  await loop.sendUserMessage('summarize the workspace without tools');
  agent.settings.features = { agent: false };
  await loop.sendUserMessage('read the folder');
  assert.equal(agent.runState.status, 'completed');
  assert.equal(requests.length, 3);
  for (const request of requests) assert.doesNotMatch(request[0].content, /Use list with path/);
});

test('native completion uses the same gate and respects disabled listing', async t => {
  const { loop, agent, requests } = fixture(t, [native('task_complete', { summary: 'Done.' }),
    native('read', { path: 'README.md' }), native('task_complete', { summary: findings })],
  { nativeTools: true, settings: { disabledTools: ['list'] } });
  await loop.sendUserMessage('inspect the repository');
  assert.equal(agent.runState.status, 'completed');
  assert.doesNotMatch(requests[1].at(-1).content, /Use list|JSON object/);
  assert.match(requests[1].at(-1).content, /read/);
  assert.equal(agent.messages.at(-1)._reachMeta.display, findings);
});

test('disabled tools, round caps, pending edits and explicit blockers keep their boundaries', async t => {
  for (const options of [{ settings: { features: { workspace: false } } }, { maxRounds: 1 }]) {
    const { loop, agent, requests } = fixture(t, [unsupported], options);
    await loop.sendUserMessage('please read the folder');
    assert.equal(requests.length, 1);
    assert.equal(agent.runState.status, 'paused');
    assert.match(agent.runState.reason, /No successful workspace inspection/);
    assert.equal(loop.turnResults.length, 0);
  }
  const edit = fixture(t, [unsupported]);
  edit.agent.pendingEdits = { x: { path: 'README.md' } };
  await edit.loop.sendUserMessage('summarize the workspace');
  assert.equal(edit.agent.runState.status, 'waiting_edits');
  const blocked = fixture(t, [JSON.stringify({ status: 'blocked', message: 'No access.', actions: [], options: [] })]);
  await blocked.loop.sendUserMessage('read the folder');
  assert.equal(blocked.agent.runState.status, 'waiting_input');
});
