'use strict';
// Real renderer, agent IPC and wheel events. The provider is simulated.
const { app } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { AgentStore } = require('../agent/agent-store.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-stream-scroll-'));
process.env.HOME = process.env.USERPROFILE = root;
app.setPath('userData', root);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ telemetrySources: [] }));
fs.writeFileSync(path.join(root, 'projects.json'), JSON.stringify([{ name: 'Scroll', dir: root }]));
const store = new AgentStore(path.join(root, 'agents.json'));
const first = store.create({ name: 'Streaming', dir: root });
const other = store.create({ name: 'Other', dir: root });
store.setMessages(first.id, [{ role: 'user', content: 'Review the project.' }]);
store.setMessages(other.id, [{ role: 'user', content: 'Separate conversation.' }]);
const chunk = 'A paragraph from the live review.\n\n'.repeat(50);

let win;
app.on('browser-window-created', (_event, window) => { win = window; });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = code => win.webContents.executeJavaScript(code, true);
const select = agent => run(`selectAgent({ id: ${JSON.stringify(agent.id)} })`);
const emit = (type, fields = {}) => win.webContents.send('agent:event', { agentId: first.id, type, ...fields });
const bottom = 'chatScroll.scrollHeight - chatScroll.clientHeight';
async function until(condition, message) {
  for (let i = 0; i < 100; i++) {
    if (await run(condition)) return;
    await delay(30);
  }
  throw new Error(message);
}
async function wheel(deltaY) {
  const point = await run(`(() => {
    const r = chatScroll.getBoundingClientRect();
    return { x: Math.round((r.left + r.width / 2) * devicePixelRatio),
      y: Math.round((r.top + r.height * 0.8) * devicePixelRatio) };
  })()`);
  win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
  win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY });
  await delay(250);
}

const timeout = setTimeout(() => { console.error('Stream scroll test timed out'); app.exit(1); }, 30000);
(async () => {
  await import(pathToFileURL(path.resolve(__dirname, '../main.mjs')).href);
  await app.whenReady();
  while (!win || win.webContents.isLoading()) await delay(30);
  await until('typeof selectAgent === "function" && currentAgent', 'Studio did not initialize');
  win.setContentSize(1280, 820);
  win.webContents.setZoomFactor(1);
  win.show();
  win.focus();
  win.webContents.focus();
  await run("setDrawer(false); showTab('agents')");
  await select(first);
  emit('run-state', { status: 'running' });
  emit('message-start', { role: 'assistant' });
  emit('delta', { text: 'BEFORE\n\n' + chunk });
  await until(`${bottom} > 500 && !document.querySelector('#agent-activity').classList.contains('hidden')`, 'Stream did not start');
  await run('document.fonts.ready');
  await delay(250);
  const oldEnd = await run(`chatScroll.scrollTop = ${bottom}; chatScroll.scrollTop`);
  await delay(100);
  await wheel(12);
  const reading = await run('chatScroll.scrollTop');
  assert.ok(reading < oldEnd - 2, 'Small upward wheel movement leaves the bottom');
  emit('reasoning', { chars: 50 });
  await select(other);
  emit('delta', { text: 'WHILE_AWAY\n\n' + chunk });
  await delay(150);
  assert.equal(await run("chatLog.textContent.includes('WHILE_AWAY')"), false);
  await select(first);
  await delay(150);
  assert.equal(await run("chatLog.querySelectorAll('.streaming').length"), 1);
  assert.equal(await run("streamBubble.textContent.includes('BEFORE') && streamBubble.textContent.includes('WHILE_AWAY')"), true);
  assert.ok(Math.abs(await run('chatScroll.scrollTop') - reading) <= 1, 'Return to the original reading position');
  emit('delta', { text: 'AFTER\n\n' + chunk });
  await until("streamBubble.textContent.includes('AFTER')", 'Returned chat stopped accepting live text');
  await wheel(-240);
  assert.ok(await run('chatScroll.scrollTop') > oldEnd + 40, 'Wheel can pass the previous end of the conversation');

  const middle = await run('chatScroll.scrollTop');
  await run("showTab('home')");
  emit('delta', { text: chunk });
  await run("showTab('agents')");
  assert.ok(Math.abs(await run('chatScroll.scrollTop') - middle) <= 1, 'Page switch keeps a reader in place');
  const previousEnd = await run(`chatScroll.scrollTop = ${bottom}; chatScroll.scrollTop`);
  await run("showTab('home')");
  emit('delta', { text: chunk });
  await run("showTab('agents')");
  assert.ok(await run(`chatScroll.scrollTop > ${previousEnd} && ${bottom} - chatScroll.scrollTop <= 2 && shouldFollowChat()`), 'Page switch follows the new bottom');

  const timer = setInterval(() => emit('delta', { text: 'More text.\n\n' }), 16);
  try { await wheel(120); }
  finally { clearInterval(timer); }
  assert.ok(await run(`${bottom} - chatScroll.scrollTop > 30`), 'Rapid updates must let the wheel leave the bottom');
  // Chromium caps one wheel event at the viewport height.
  for (let i = 0; i < 4 && !await run('shouldFollowChat()'); i++) await wheel(-480);
  await until('shouldFollowChat()', 'Scrolling back down did not resume following');
  emit('delta', { text: 'RESUMED\n\n' + chunk });
  await until("streamBubble.textContent.includes('RESUMED') && shouldFollowChat()", 'Live output no longer follows the bottom');
  emit('message-end', { role: 'assistant', content: chunk + 'FINAL' });
  await until("!streamBubble && chatLog.textContent.includes('FINAL')", 'Missing final reply');
  assert.equal(await run("chatLog.querySelectorAll('.assistant').length"), 1, 'Completion replaces the preview');
  await select(other);
  await select(first);
  assert.equal(await run("chatLog.querySelector('.streaming') === null"), true, 'No preview remains after completion');
  assert.deepEqual(await run('window.__errors'), []);
  console.log('PASS Agents live reply scroll across conversations and pages');
  clearTimeout(timeout);
  app.exit(0);
})().catch(error => { console.error(error.stack); app.exit(1); });
