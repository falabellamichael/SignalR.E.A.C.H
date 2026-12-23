'use strict';
// Launch-session restoration through the real preload, IPC, store, and renderer.
// Everything uses a disposable profile and fixture projects; no user data is touched.
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { AgentStore } = require('../agent/agent-store.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-session-restore-ui-'));
const profile = path.join(root, 'profile');
const first = path.join(root, 'first-project');
const second = path.join(root, 'second-project');
for (const dir of [profile, first, second]) fs.mkdirSync(dir);
fs.writeFileSync(path.join(second, 'alpha.txt'), 'alpha contents\n');
fs.writeFileSync(path.join(second, 'beta.txt'), 'beta contents\n');
const tabNames = Array.from({ length: 22 }, (_unused, index) => `tab${String(index).padStart(2, '0')}.txt`);
for (const name of tabNames) fs.writeFileSync(path.join(second, name), `${name} contents\n`);
let longRel = '';
while (longRel.length < 205) longRel += `${longRel ? '/' : ''}abcdefghij`;
longRel += '/long.txt';
const longAbs = path.join(second, ...longRel.split('/'));
fs.mkdirSync(path.dirname(longAbs), { recursive: true });
fs.writeFileSync(longAbs, 'long contents\n');
app.setPath('userData', profile);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const store = new AgentStore(path.join(profile, 'agents.json'));
const saved = store.create({ name: 'Saved restore target', dir: second, model: 'restore-model' });
store.appendMessage(saved.id, { role: 'user', content: 'Restore this saved conversation.' });
let win;
const errors = [];
app.on('browser-window-created', (_event, window) => {
  win = window;
  setImmediate(() => window.removeAllListeners('ready-to-show'));
  window.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3 && !message.includes("directive 'frame-ancestors' is ignored")) errors.push(message);
  });
});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = code => win.webContents.executeJavaScript(code, true);
async function until(code, label) {
  for (let i = 0; i < 200; i++) { if (await run(code)) return; await delay(50); }
  throw new Error(label);
}
const timeout = setTimeout(() => { console.error('Session restore UI timed out:', root); app.exit(1); }, 60000);

(async () => {
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ theme: 'dark', telemetrySources: [], jevEnabled: false }));
  fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify([
    { name: 'First project', dir: first },
    { name: 'Second project', dir: second },
  ]));
  await import(pathToFileURL(path.join(__dirname, '..', 'main.mjs')).href);
  await app.whenReady();
  while (!win || win.webContents.isLoading()) await delay(30);
  await until('typeof ReachWorkspace !== "undefined" && !!currentProject', 'Renderer did not initialize');
  assert.equal(await run('currentProject.dir'), first);
  assert.equal(await run('currentAgent?.draft'), true, 'A fresh profile must still open New Chat');

  await run(`(async () => {
    await selectProject({ name: 'Second project', dir: ${JSON.stringify(second)} }, { openDraft: false });
    await selectAgent({ id: ${JSON.stringify(saved.id)} }, { preserveEditors: true });
    await openFile(${JSON.stringify(longRel)});
    for (const name of ${JSON.stringify(tabNames)}) await openFile(name);
    await openFile('alpha.txt');
    await openFile('beta.txt');
    openFiles.get('beta.txt').editor.setText('UNSAVED SESSION TEXT');
  })()`);
  await until(`(() => { const s = JSON.parse(localStorage.getItem('reach.workspaceSession.v1') || 'null'); return s?.projectDir === ${JSON.stringify(second)} && s?.agentId === ${JSON.stringify(saved.id)}; })()`, 'Workspace session was not saved');
  const state = await run(`JSON.parse(localStorage.getItem('reach.workspaceSession.v1'))`);
  const expectedFiles = [
    { relPath: longRel, dir: second },
    ...tabNames.map(relPath => ({ relPath, dir: second })),
    { relPath: 'alpha.txt', dir: second },
    { relPath: 'beta.txt', dir: second },
  ];
  assert.equal(state.projectDir, second);
  assert.equal(state.agentId, saved.id);
  assert.deepEqual(state.files, expectedFiles);
  assert.deepEqual(state.activeFile, { relPath: 'beta.txt', dir: second });
  assert.equal(JSON.stringify(state).includes('UNSAVED SESSION TEXT'), false, 'Unsaved editor text must never enter localStorage');

  const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await reloaded;
  await until(`currentProject?.dir === ${JSON.stringify(second)} && currentAgent?.id === ${JSON.stringify(saved.id)} && openFiles.size === ${expectedFiles.length} && activeFile === 'beta.txt'`, 'Workspace session was not restored');
  assert.deepEqual(await run('[...openFiles.keys()]'), expectedFiles.map(file => file.relPath));
  assert.equal(await run(`openFiles.get('beta.txt').editor.getText()`), 'beta contents\n');
  assert.equal(await run(`openFiles.get(${JSON.stringify(longRel)}).editor.getText()`), 'long contents\n');
  assert.equal(await run(`document.body.textContent.includes('Restore this saved conversation.')`), true);
  assert.deepEqual(errors, []);

  fs.rmSync(second, { recursive: true, force: true });
  const fallbackLoaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await fallbackLoaded;
  await until(`currentProject?.dir === ${JSON.stringify(first)} && currentAgent?.draft === true`, 'Missing project did not fall back to an existing project');
  assert.equal(await run('openFiles.size'), 0);
  await until(`JSON.parse(localStorage.getItem('reach.workspaceSession.v1') || 'null')?.projectDir === ${JSON.stringify(first)}`, 'Fallback workspace session was not saved');
  const fallbackState = await run(`JSON.parse(localStorage.getItem('reach.workspaceSession.v1'))`);
  assert.equal(fallbackState.agentId, '');
  assert.deepEqual(fallbackState.files, []);

  fs.rmSync(first, { recursive: true, force: true });
  const unboundLoaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await unboundLoaded;
  await until('!currentProject && currentAgent?.draft === true && currentAgent?.dir === ""', 'All missing projects must leave New Chat unbound');
  assert.deepEqual(errors, []);
  const report = { project: 'second', conversation: true, files: expectedFiles.length, activeFile: 'beta.txt', freshProfileDraftFallback: true, missingProjectFallback: true, allMissingProjectsUnboundDraft: true, errors };
  fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify(report, null, 2));
  console.log('SESSION RESTORE UI PASS', JSON.stringify(report)); console.log('Artifacts:', root);
  clearTimeout(timeout); app.exit(0);
})().catch(error => {
  console.error(error.stack || error, 'Artifacts:', root, errors);
  clearTimeout(timeout); app.exit(1);
});
