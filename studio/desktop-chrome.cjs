'use strict';

const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');

function imageDataUrl(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === '.svg' ? 'image/svg+xml' : 'image/png';
    return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
  } catch {
    return '';
  }
}

function buildApplicationMenuTemplate({ platform = process.platform, app, shell } = {}) {
  const openUserDataPath = (...segments) => {
    try {
      const target = path.join(app.getPath('userData'), ...segments);
      if (shell && typeof shell.openPath === 'function') {
        Promise.resolve(shell.openPath(target)).catch(() => {});
      }
    } catch { /* ignore menu helper errors */ }
  };

  const template = [
    ...(platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { role: 'close' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { role: 'close' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Open Data Folder',
          click: () => openUserDataPath(),
        },
        {
          label: 'Open Crash Log',
          click: () => openUserDataPath('crash.log'),
        },
        { type: 'separator' },
        {
          label: 'SignalREACH on GitHub',
          click: () => {
            if (shell && typeof shell.openExternal === 'function') {
              Promise.resolve(shell.openExternal('https://github.com/falabellamichael/SignalR.E.A.C.H')).catch(() => {});
            }
          },
        },
      ],
    },
  ];
  return template;
}

function installApplicationMenu({ Menu, platform = process.platform, app, shell } = {}) {
  const template = buildApplicationMenuTemplate({ platform, app, shell });
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  return menu;
}

function normalizeComparablePath(value, platform = process.platform) {
  const resolved = path.resolve(String(value || ''));
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isTrustedIndexUrl(rawUrl, indexPath, platform = process.platform) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'file:') return false;
    const actual = normalizeComparablePath(fileURLToPath(parsed), platform);
    const expected = normalizeComparablePath(indexPath, platform);
    return actual === expected;
  } catch {
    return false;
  }
}

function trustedDesktopChromeSender(event, { win, indexPath, platform = process.platform } = {}) {
  return platform === 'win32'
    && !!win && !win.isDestroyed()
    && !!event
    && event.sender === win.webContents
    && event.senderFrame === event.sender.mainFrame
    && isTrustedIndexUrl(event.sender.getURL(), indexPath, platform);
}

function getDesktopChrome(event, { win, Menu, indexPath, logoPath, title = 'Reach Studio', platform = process.platform } = {}) {
  if (!trustedDesktopChromeSender(event, { win, indexPath, platform })) return { ok: false };
  return {
    ok: true,
    maximized: win.isMaximized(),
    title,
    logo: imageDataUrl(logoPath),
    menus: (Menu.getApplicationMenu()?.items || []).map((group, groupIndex) => ({
      label: String(group.label || '').replace(/&/g, ''),
      items: (group.submenu?.items || []).map((item, itemIndex) => ({
        id: `${groupIndex}:${itemIndex}`,
        label: String(item.label || '').replace(/&/g, ''),
        type: item.type,
        enabled: item.enabled,
        visible: item.visible,
        accelerator: item.accelerator || item.getDefaultRoleAccelerator?.() || '',
      })),
    })),
  };
}

function runDesktopChromeCommand(event, id, { win, Menu, indexPath, platform = process.platform } = {}) {
  if (!trustedDesktopChromeSender(event, { win, indexPath, platform }) || typeof id !== 'string') {
    return { ok: false };
  }
  if (id === 'window:minimize') {
    win.minimize();
  } else if (id === 'window:maximize') {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  } else if (id === 'window:close') {
    win.close();
  } else {
    if (!/^\d+:\d+$/.test(id)) return { ok: false };
    const [groupIndex, itemIndex] = id.split(':').map(Number);
    const item = Menu.getApplicationMenu()?.items[groupIndex]?.submenu?.items[itemIndex];
    if (!item || !item.enabled || !item.visible || item.type === 'separator'
      || item.submenu || typeof item.click !== 'function') {
      return { ok: false };
    }
    item.click({}, win, event.sender);
  }
  return { ok: true };
}

function attachWindowChrome(win, { platform = process.platform } = {}) {
  if (platform !== 'win32' || !win) return;
  win.setMenuBarVisibility(false);

  const sendChromeState = () => {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send('chrome:event', {
      maximized: win.isMaximized(),
    });
  };
  win.on('maximize', sendChromeState);
  win.on('unmaximize', sendChromeState);

  let menuAltOnly = false;
  win.webContents.on('before-input-event', (event, input) => {
    const key = String(input.key || '').toLowerCase();
    if (key === 'alt') {
      event.preventDefault();
      if (input.type === 'keyDown') menuAltOnly = true;
      else if (input.type === 'keyUp' && menuAltOnly) {
        menuAltOnly = false;
        if (!win.isDestroyed()) win.webContents.send('chrome:event', { focusMenu: '' });
      }
      return;
    }
    if (input.type !== 'keyDown') return;
    menuAltOnly = false;
    const mnemonic = input.alt && !input.control && !input.meta && ['f', 'e', 'v', 'w', 'h'].includes(key);
    if (mnemonic || (key === 'f10' && !input.shift && !input.control && !input.alt)) {
      event.preventDefault();
      if (!win.isDestroyed()) win.webContents.send('chrome:event', { focusMenu: mnemonic ? key : '' });
    }
  });
}

module.exports = {
  imageDataUrl,
  buildApplicationMenuTemplate,
  installApplicationMenu,
  isTrustedIndexUrl,
  trustedDesktopChromeSender,
  getDesktopChrome,
  runDesktopChromeCommand,
  attachWindowChrome,
};
