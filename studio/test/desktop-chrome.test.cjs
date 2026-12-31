'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const chrome = require('../desktop-chrome.cjs');
const overlay = require('../renderer/browser-overlay.js');

const ROOT = path.join(__dirname, '..');
const INDEX_PATH = path.join(ROOT, 'renderer', 'index.html');
const LOGO_PATH = path.join(ROOT, 'assets', 'icon.png');

function setup(overrides = {}) {
  const calls = [];
  const sent = [];
  const listeners = new Map();
  const webListeners = new Map();
  const frame = {};
  let currentUrl = pathToFileURL(INDEX_PATH).href;
  let maximized = false;

  const sender = {
    mainFrame: frame,
    getURL: () => currentUrl,
    isDestroyed: () => false,
    send: (channel, data) => sent.push({ channel, data }),
    on: (name, fn) => webListeners.set(name, fn),
  };
  const win = {
    webContents: sender,
    isDestroyed: () => false,
    isMaximized: () => maximized,
    setMenuBarVisibility: value => calls.push(['menuBar', value]),
    minimize: () => calls.push('minimize'),
    maximize: () => { maximized = true; calls.push('maximize'); },
    unmaximize: () => { maximized = false; calls.push('restore'); },
    close: () => calls.push('close'),
    on: (name, fn) => listeners.set(name, fn),
  };
  const item = {
    label: '&Reload',
    type: 'normal',
    enabled: true,
    visible: true,
    getDefaultRoleAccelerator: () => 'CmdOrCtrl+R',
    click: (...args) => calls.push(['menuClick', ...args]),
  };
  const Menu = {
    getApplicationMenu: () => ({
      items: [{ label: '&View', submenu: { items: [item] } }],
    }),
  };
  const deps = {
    win,
    Menu,
    indexPath: INDEX_PATH,
    logoPath: LOGO_PATH,
    title: 'Reach Studio',
    platform: 'win32',
    ...overrides,
  };
  return {
    deps,
    calls,
    sent,
    listeners,
    webListeners,
    item,
    win,
    setUrl: url => { currentUrl = url; },
    setMaximized: value => { maximized = value; },
    event: { sender, senderFrame: frame },
  };
}

test('application menu template includes File, Edit, View, Window, and Help', () => {
  const template = chrome.buildApplicationMenuTemplate({
    platform: 'win32',
    app: { getPath: () => 'C:\\Users\\test\\AppData' },
    shell: { openPath: () => {}, openExternal: () => {} },
  });
  assert.deepEqual(template.map(group => group.label), ['File', 'Edit', 'View', 'Window', 'Help']);
  const editRoles = template[1].submenu.map(entry => entry.role || entry.type);
  assert.deepEqual(editRoles, ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'selectAll']);
});

test('chrome accepts only the main top frame at renderer/index.html on Windows', () => {
  const { deps, event, setUrl } = setup();
  const ok = chrome.getDesktopChrome(event, deps);
  assert.equal(ok.ok, true);
  assert.equal(ok.title, 'Reach Studio');
  assert.match(ok.logo, /^data:image\/png;base64,/);
  assert.equal(chrome.getDesktopChrome({ ...event, senderFrame: {} }, deps).ok, false);
  assert.equal(chrome.getDesktopChrome({ ...event, sender: { ...event.sender } }, deps).ok, false);
  setUrl('https://example.com/');
  assert.equal(chrome.getDesktopChrome(event, deps).ok, false);
  setUrl(pathToFileURL(path.join(ROOT, 'renderer', 'other.html')).href);
  assert.equal(chrome.getDesktopChrome(event, deps).ok, false);
  setUrl(pathToFileURL(INDEX_PATH).href);
  assert.equal(chrome.getDesktopChrome(event, { ...deps, platform: 'darwin' }).ok, false);
});

test('menus serialize stripped label, accelerator, and command id', () => {
  const { deps, event } = setup();
  const result = chrome.getDesktopChrome(event, deps);
  assert.equal(result.menus[0].label, 'View');
  assert.equal(result.menus[0].items[0].id, '0:0');
  assert.equal(result.menus[0].items[0].label, 'Reload');
  assert.equal(result.menus[0].items[0].accelerator, 'CmdOrCtrl+R');
});

test('commands retain the Electron role wrapper and originating webContents', () => {
  const { deps, event, calls, win } = setup();
  assert.equal(chrome.runDesktopChromeCommand(event, '0:0', deps).ok, true);
  assert.equal(calls[0][0], 'menuClick');
  assert.equal(calls[0][2], win);
  assert.equal(calls[0][3], event.sender);
});

test('disabled, invisible, malformed, and untrusted commands cannot execute', () => {
  const { deps, event, calls, item } = setup();
  for (const id of ['1:0', '0:99', '../file', 'window:execute', {}, null]) {
    assert.equal(chrome.runDesktopChromeCommand(event, id, deps).ok, false);
  }
  assert.equal(chrome.runDesktopChromeCommand({ ...event, senderFrame: {} }, 'window:close', deps).ok, false);
  item.enabled = false;
  assert.equal(chrome.runDesktopChromeCommand(event, '0:0', deps).ok, false);
  item.enabled = true;
  item.visible = false;
  assert.equal(chrome.runDesktopChromeCommand(event, '0:0', deps).ok, false);
  assert.equal(calls.length, 0);
});

test('window controls minimize, toggle maximize/restore, and close', () => {
  const { deps, event, calls } = setup();
  assert.equal(chrome.runDesktopChromeCommand(event, 'window:minimize', deps).ok, true);
  assert.equal(chrome.runDesktopChromeCommand(event, 'window:maximize', deps).ok, true);
  assert.equal(chrome.runDesktopChromeCommand(event, 'window:maximize', deps).ok, true);
  assert.equal(chrome.runDesktopChromeCommand(event, 'window:close', deps).ok, true);
  assert.deepEqual(calls, ['minimize', 'maximize', 'restore', 'close']);
});

test('attachWindowChrome hides native menu bar and forwards maximize and mnemonic events', () => {
  const { win, calls, sent, listeners, webListeners, setMaximized } = setup();
  chrome.attachWindowChrome(win, { platform: 'win32' });
  assert.deepEqual(calls, [['menuBar', false]]);

  setMaximized(true);
  listeners.get('maximize')();
  setMaximized(false);
  listeners.get('unmaximize')();

  let prevented = 0;
  const beforeInput = webListeners.get('before-input-event');
  beforeInput({ preventDefault: () => { prevented++; } }, { type: 'keyDown', key: 'Alt' });
  beforeInput({ preventDefault: () => { prevented++; } }, { type: 'keyUp', key: 'Alt' });
  beforeInput({ preventDefault: () => { prevented++; } }, { type: 'keyDown', key: 'f', alt: true, control: false, meta: false });
  beforeInput({ preventDefault: () => { prevented++; } }, { type: 'keyDown', key: 'F10', shift: false, control: false, alt: false });

  assert.equal(prevented, 4);
  assert.deepEqual(sent, [
    { channel: 'chrome:event', data: { maximized: true } },
    { channel: 'chrome:event', data: { maximized: false } },
    { channel: 'chrome:event', data: { focusMenu: '' } },
    { channel: 'chrome:event', data: { focusMenu: 'f' } },
    { channel: 'chrome:event', data: { focusMenu: '' } },
  ]);
});

test('open desktop chrome menu yields the native browser view', () => {
  assert.ok(overlay.FLOATING_SELECTORS.includes('.desktop-chrome-open'));
});
