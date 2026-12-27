'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeUrl } = require('./host.cjs');

module.exports = async function browserSmoke(win, browser, outputDir) {
  const server = http.createServer((req, res) => {
    if (req.url === '/stall') return;
    res.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY' });
    res.end(`<title>${req.url === '/second' ? 'Second fixture' : 'Browser fixture'}</title><h1>Browser fixture heading</h1><a href="/second">Next page</a><button id="counter" onclick="this.textContent='Clicked'">Click me</button><input id="query" aria-label="Search fixture"><input type="password" value="must-not-expose"><p>Known browser source text.</p>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const until = async predicate => {
    const deadline = Date.now() + 5000;
    while (!await predicate()) {
      if (Date.now() > deadline) throw new Error('Browser smoke condition timed out' + (predicate.diagnostic ? ': ' + predicate.diagnostic : ''));
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  const ui = code => win.webContents.executeJavaScript(`(async () => { ${code} })()`);
  try {
    assert.equal(normalizeUrl('localhost:3000/test'), 'http://localhost:3000/test');
    assert.equal(normalizeUrl('192.168.1.2:8080'), 'http://192.168.1.2:8080/');
    assert.equal(normalizeUrl('example.com:3000/test'), 'https://example.com:3000/test');
    assert.match(normalizeUrl('reach language'), /^https:\/\/duckduckgo.com\//);
    await ui(`await reachApi.saveSettings({ budgets: { maxConversations: 0 } }); const result = await reachApi.agents.create('Browser fixture', currentProject.dir, 'fixture'); if (!result.ok) throw new Error(result.err); await selectAgent(result.agent);`);
    await ui(`await selectDrawerPanel('browser'); await browserCommand('navigate', { url: ${JSON.stringify(url)} });`);
    await until(() => browser.state().tabs.some(t => t.title === 'Browser fixture' && !t.loading));
    const firstId = browser.active, first = browser.tabs.get(firstId).view;
    await until(() => first.getVisible());
    // Native browser bounds must follow the host's zoomed DOM, not CSS pixels
    // or physical screen pixels. Exercise real resize/layout IPC on every CI
    // smoke platform, including the fractional zoom that exposed this bug.
    const savedZoom = win.webContents.getZoomFactor();
    const savedDrawerWidth = await ui('return drawer.style.width;');
    const savedViewportStyle = await ui("return document.querySelector('#browser-viewport').style.cssText;");
    const aligned = async () => {
      const rect = await ui("const r = document.querySelector('#browser-viewport').getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };");
      const zoom = win.webContents.getZoomFactor(), outer = win.getContentBounds();
      const edge = (value, limit) => Math.min(limit, Math.max(0, Math.round(value * zoom)));
      const expected = { x: edge(rect.x, outer.width), y: edge(rect.y, outer.height) };
      expected.width = edge(rect.right, outer.width) - expected.x;
      expected.height = edge(rect.bottom, outer.height) - expected.y;
      const actual = first.getBounds();
      aligned.diagnostic = JSON.stringify({ zoom, rect, expected, actual, visible: first.getVisible() });
      return first.getVisible() && expected.width > 0 && expected.height > 0
        && Object.keys(expected).every(key => Math.abs(actual[key] - expected[key]) <= 1);
    };
    try {
      for (const zoom of [0.75, 1.2 ** -0.5, 1, 1.25, 1.5]) {
        win.webContents.setZoomFactor(zoom);
        await until(async () => Math.abs(await ui('return innerWidth;') - win.getContentBounds().width / zoom) < 2);
        // Crossing the narrow-window breakpoint intentionally closes drawers.
        // Reopen as a user would, after the responsive guard has run.
        await ui("applyWidthGuard(); await selectDrawerPanel('browser', { focus: false });");
        for (const width of [320, 520]) {
          await ui(`drawer.style.width = '${width}px';`);
          await until(aligned);
        }
        if (zoom === 1.2 ** -0.5) {
          fs.writeFileSync(path.join(outputDir, 'browser-zoom-91.png'), (await win.capturePage()).toPNG());
        }
      }
      // Changing only zoom must bypass layout deduplication even when the CSS
      // slot itself never moves or resizes. Page zoom must not change its slot.
      await ui("document.querySelector('#browser-viewport').style.cssText = 'position:fixed;left:120px;top:180px;width:280px;height:200px;';");
      for (const zoom of [1, 0.8, 1.25]) {
        win.webContents.setZoomFactor(zoom);
        await until(aligned);
      }
      first.webContents.setZoomFactor(1.5);
      browser.layout();
      assert.ok(await aligned(), 'Webpage zoom must not alter the native browser slot');
      await ui("window.__zoomNotice = showNotice('Zoomed browser overlay test');");
      await until(() => !first.getVisible());
      await ui("document.querySelector('dialog.app-dialog button').click(); await window.__zoomNotice;");
      await until(aligned);
      await ui("await selectDrawerPanel('files');");
      await until(() => !first.getVisible());
      await ui("await selectDrawerPanel('browser');");
      await until(aligned);
    } finally {
      first.webContents.setZoomFactor(1);
      win.webContents.setZoomFactor(savedZoom);
      await ui(`drawer.style.width = ${JSON.stringify(savedDrawerWidth)}; document.querySelector('#browser-viewport').style.cssText = ${JSON.stringify(savedViewportStyle)};`);
    }
    await until(aligned);
    console.log('BROWSER ZOOM SMOKE OK: 75%, 91%, 100%, 125%, 150%, drawer resizing, fixed CSS bounds, independent page zoom, dialogs and panel switching.');
    win.showInactive();
    await new Promise(resolve => setTimeout(resolve, 150));
    const point = await first.webContents.executeJavaScript("(() => { const r = document.querySelector('#counter').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()");
    await first.webContents.executeJavaScript("window.rightClicks = 0; document.addEventListener('contextmenu', e => { e.preventDefault(); window.rightClicks++; });");
    const rightClick = async () => {
      win.focus();
      first.webContents.focus();
      await new Promise(resolve => setTimeout(resolve, 100));
      first.webContents.sendInputEvent({ type: 'mouseDown', button: 'right', modifiers: ['rightButtonDown'], clickCount: 1, x: Math.round(point.x), y: Math.round(point.y) });
      first.webContents.sendInputEvent({ type: 'mouseUp', button: 'right', clickCount: 1, x: Math.round(point.x), y: Math.round(point.y) });
    };
    assert.equal(browser.elementsEnabled, false);
    await rightClick();
    await until(() => first.webContents.executeJavaScript('window.rightClicks === 1'));
    assert.equal(await first.webContents.executeJavaScript("!!document.querySelector('[data-reach-browser-highlight]')"), false);
    await ui("await document.querySelector('#browser-elements').onclick();");
    assert.equal(browser.elementsEnabled, true);
    await rightClick();
    await until(() => ui("return !document.querySelector('#browser-selection').classList.contains('hidden');"));
    browser.elementMenu?.closePopup();
    assert.equal(await first.webContents.executeJavaScript('window.rightClicks'), 1);
    assert.equal(await ui("return document.querySelector('#browser-elements').getAttribute('aria-pressed');"), 'true');
    await ui("await document.querySelector('#browser-elements').onclick();");
    assert.equal(await first.webContents.executeJavaScript("!!document.querySelector('[data-reach-browser-highlight]')"), false);
    await rightClick();
    await until(() => first.webContents.executeJavaScript('window.rightClicks === 2'));
    console.log('ELEMENTS TOGGLE SMOKE OK: off preserves page context menus, on picks elements, off clears selection.');
    const picked = await browser.selectElement(browser.tabs.get(firstId), point);
    assert.equal(picked.selector, '#counter');
    await until(() => ui(`return document.querySelector('#browser-selection-label').textContent.includes('#counter');`));
    assert.equal(await first.webContents.executeJavaScript("!!document.querySelector('[data-reach-browser-highlight]')"), true);
    await browser.addContext(browser.tabs.get(firstId), point, picked);
    await until(() => ui(`return composerInput.value.includes('Selected element: #counter') && composerInput.value.includes(${JSON.stringify(picked.ref)});`));
    fs.writeFileSync(path.join(outputDir, 'browser-selection.png'), (await first.webContents.capturePage()).toPNG());
    const draftBeforeDismiss = await ui('return composerInput.value;');
    const leftClick = point => {
      first.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: Math.round(point.x), y: Math.round(point.y) });
      first.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: Math.round(point.x), y: Math.round(point.y) });
    };
    leftClick(point);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await first.webContents.executeJavaScript("!!document.querySelector('[data-reach-browser-highlight]')"), true);
    const away = await first.webContents.executeJavaScript("(() => { const r = document.querySelector('p').getBoundingClientRect(); return {x:r.x+5,y:r.y+5}; })()");
    leftClick(away);
    await until(() => ui("return document.querySelector('#browser-selection').classList.contains('hidden');"));
    assert.equal(await first.webContents.executeJavaScript("!!document.querySelector('[data-reach-browser-highlight]')"), false);
    await browser.selectElement(browser.tabs.get(firstId), point);
    await until(() => ui("return !document.querySelector('#browser-selection').classList.contains('hidden');"));
    await ui("composerInput.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));");
    await until(() => first.webContents.executeJavaScript("!document.querySelector('[data-reach-browser-highlight]')"));
    assert.equal(await ui('return composerInput.value;'), draftBeforeDismiss);
    assert.equal(await ui("return document.querySelector('#browser-selection').classList.contains('hidden');"), true);
    console.log('SELECTION DISMISS SMOKE OK: selected element retained, away/outside left clicks clear, chat draft preserved.');
    await browser.command('clear-selection', { id: firstId });
    assert.equal(await first.webContents.executeJavaScript("!!document.querySelector('[data-reach-browser-highlight]')"), false);
    const ctxA = { owner: 'fixture-agent-a' }, ctxB = { owner: 'fixture-agent-b' };
    const [pageA, pageB] = await Promise.all([browser.agentCommand('open', { url }, ctxA), browser.agentCommand('open', { url }, ctxB)]);
    assert.notEqual(pageA.tabId, pageB.tabId);
    assert.ok(!JSON.stringify(pageA).includes('must-not-expose'));
    const buttonRef = pageA.elements.find(e => e.selector === '#counter').ref;
    const inputRef = pageA.elements.find(e => e.selector === '#query').ref;
    const clicked = await browser.agentCommand('click', { tabId: pageA.tabId, ref: buttonRef }, ctxA);
    assert.match(clicked.text, /Clicked/);
    assert.doesNotMatch((await browser.agentCommand('read', { tabId: pageB.tabId }, ctxB)).text, /Clicked/);
    await browser.agentCommand('type', { tabId: pageA.tabId, ref: inputRef, text: 'Typed by agent' }, ctxA);
    assert.equal(await browser.tabs.get(pageA.tabId).view.webContents.executeJavaScript("document.querySelector('#query').value"), 'Typed by agent');
    await browser.agentCommand('open', { url: url + 'second' }, ctxA);
    await assert.rejects(browser.agentCommand('click', { tabId: pageA.tabId, ref: buttonRef }, ctxA), /stale/);
    await assert.rejects(browser.agentCommand('browser', { op: 'click', tabId: pageA.tabId, ref: buttonRef }, ctxA), /browser.click/);
    const stop = new AbortController();
    const pending = browser.agentCommand('open', { url: url + 'stall' }, { ...ctxA, signal: stop.signal, browserTimeoutMs: 0 });
    setTimeout(() => stop.abort(new Error('User stopped browser')), 100);
    await assert.rejects(pending, /User stopped/);
    assert.equal((await browser.agentCommand('read', {}, ctxB)).ok, true);
    await browser.agentCommand('open', { url }, ctxA);
    await browser.agentCommand('close', {}, ctxA); await browser.agentCommand('close', {}, ctxB);
    await browser.command('select', { id: firstId });
    await until(() => first.getVisible());
    console.log('AGENT BROWSER SMOKE OK: independent tabs, click, type, stale refs, Stop, restart and selected-element highlight/draft.');
    assert.deepEqual(await first.webContents.executeJavaScript('({ bridge: typeof window.reach, node: typeof require, process: typeof process })'), { bridge: 'undefined', node: 'undefined', process: 'undefined' });
    await first.webContents.executeJavaScript("document.querySelector('#counter').click()");
    assert.equal(await first.webContents.executeJavaScript("document.querySelector('#counter').textContent"), 'Clicked');
    await ui(`document.querySelector('#browser-bookmark').click(); if (!browserBookmarks.some(b => b.url === ${JSON.stringify(url)})) throw new Error('Bookmark missing');`);
    await browser.command('navigate', { url: url + 'second' });
    await until(() => browser.state().tabs.find(t => t.id === firstId)?.title === 'Second fixture');
    await browser.command('back');
    await until(() => first.webContents.getURL() === url && !first.webContents.isLoading());
    await browser.command('forward');
    await until(() => first.webContents.getURL() === url + 'second' && !first.webContents.isLoading());
    await ui(`await browserCommand('new', { url: ${JSON.stringify(url)} });`);
    await until(() => browser.tabs.size === 2 && browser.state().tabs.every(t => !t.loading));
    const second = browser.tabs.get(browser.active).view;
    const secondId = browser.active;
    const clickTab = async index => {
      const position = await ui(`window.__clickedBrowserTab = document.querySelectorAll('#browser-tabs [role="tab"]')[${index}]; const r = window.__clickedBrowserTab.getBoundingClientRect(); return { x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2) };`);
      win.webContents.focus();
      win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', modifiers: ['leftButtonDown'], clickCount: 1, ...position });
      browser.emit(); // A loading/title update must not discard the pending click.
      await new Promise(resolve => setTimeout(resolve, 150));
      const retained = await ui('return window.__clickedBrowserTab.isConnected;');
      win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...position });
      assert.equal(retained, true, 'Browser tab was replaced between mouse-down and mouse-up');
    };
    await clickTab(0);
    await until(() => browser.active === firstId && first.getVisible() && !second.getVisible());
    await clickTab(1);
    await until(() => browser.active === secondId && second.getVisible() && !first.getVisible());
    console.log('TAB CLICK SMOKE OK: real mouse gestures switch tabs both ways without replacing the clicked button.');
    console.log('Browser check: navigation and tabs passed');
    assert.equal(first.getVisible(), false);
    await ui(`document.querySelector('#btn-toggle-files').click();`);
    await until(() => !second.getVisible());
    await ui(`await selectDrawerPanel('files');`);
    assert.equal(second.getVisible(), false);
    await ui(`await selectDrawerPanel('browser');`);
    await until(() => second.getVisible());
    console.log('Browser check: Files/Browser switching passed');
    await ui(`window.__browserNotice = showNotice('Browser focus test');`);
    await until(() => !second.getVisible());
    await ui(`document.querySelector('dialog.app-dialog button').click(); await window.__browserNotice;`);
    await until(() => second.getVisible());
    console.log('Browser check: dialog focus passed');
    await ui(`
      const row = document.querySelector('.browser-actions');
      const tabs = document.querySelector('#browser-tabs');
      const chrome = document.querySelector('.browser-chrome');
      const savedWidth = drawer.style.width, savedScroll = chrome.scrollTop, savedTabs = tabs.scrollLeft;
      try {
        for (const width of [260, 420, 600, 900]) {
          drawer.style.width = width + 'px';
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const buttons = [...row.querySelectorAll('button')];
          const compact = drawer.clientWidth <= 560;
          for (const strip of [tabs, row]) {
            const centers = [...strip.children].map(item => { const rect = item.getBoundingClientRect(); return rect.top + rect.height / 2; });
            if (Math.max(...centers) - Math.min(...centers) > 1) throw new Error('Browser tabs or actions wrapped');
            strip.scrollLeft = 0;
            const overflow = strip.scrollWidth > strip.clientWidth;
            if (width === 260 && !overflow) throw new Error('Narrow browser row must overflow horizontally');
            strip.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
            if (overflow ? strip.scrollLeft <= 0 : strip.scrollLeft !== 0) throw new Error('Browser row wheel scrolling failed');
            strip.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
            if (strip.scrollLeft !== 0) throw new Error('Browser row reverse scrolling failed');
          }
          for (const button of buttons) {
            button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            await new Promise(r => requestAnimationFrame(r));
            const bounds = button.getBoundingClientRect(), chromeBounds = chrome.getBoundingClientRect();
            const drawerBounds = drawer.getBoundingClientRect(), viewportBounds = document.querySelector('#browser-viewport').getBoundingClientRect();
            const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
            // At fractional display scales Chromium can report a 32px button as 31.994px.
            if (Math.round(bounds.width) < 20 || Math.round(bounds.height) < (compact ? 32 : 20) || bounds.left < Math.max(chromeBounds.left, drawerBounds.left) - 2 || bounds.right > Math.min(chromeBounds.right, drawerBounds.right) + 2
              || bounds.top < chromeBounds.top - 2 || bounds.bottom > Math.min(chromeBounds.bottom, viewportBounds.top) + 2 || !hit || !button.contains(hit)) {
              throw new Error('Browser action is clipped or unreachable: ' + JSON.stringify({ id: button.id, width, compact, bounds: bounds.toJSON(), chrome: chromeBounds.toJSON(), drawer: drawerBounds.toJSON(), viewport: viewportBounds.toJSON() }));
            }
          }
        }
      } finally {
        drawer.style.width = savedWidth;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        chrome.scrollTop = savedScroll;
        tabs.scrollLeft = savedTabs;
        row.scrollLeft = 0;
      }
    `);
    console.log('BROWSER ACTIONS SMOKE OK: single-row tabs and actions, wheel scrolling and reachable action hit targets.');
    win.showInactive();
    await new Promise(resolve => setTimeout(resolve, 150));
    const find = new Promise(resolve => second.webContents.once('found-in-page', (_event, result) => resolve(result)));
    await browser.command('find', { text: 'Known browser source' });
    assert.ok((await find).matches > 0);
    console.log('Browser check: find passed');
    await ui(`composerInput.value = 'My draft';`);
    await browser.command('context');
    await until(() => ui(`return composerInput.value.includes('Known browser source text.') && composerInput.value.startsWith('My draft');`));
    await browser.addContext(browser.tabs.get(browser.active), { selectionText: 'Selected fixture text' });
    await until(() => ui(`return composerInput.value.includes('Selected fixture text');`));
    // Native focus changes are asynchronous on macOS. Establish window focus
    // before exercising the shortcut, then wait for focus to return to Studio.
    win.show();
    win.focus();
    await until(() => win.isFocused());
    second.webContents.focus();
    await until(() => second.webContents.isFocused());
    second.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'L', modifiers: [process.platform === 'darwin' ? 'meta' : 'control'] });
    await until(() => ui(`return document.activeElement.id === 'browser-address';`));
    await until(() => win.webContents.isFocused());
    assert.equal(win.webContents.isFocused(), true);
    await assert.rejects(browser.command('navigate', { url: 'file:///C:/Windows/win.ini' }), /http or https/);
    await assert.rejects(browser.command('navigate', { url: 'javascript:alert(1)' }), /http or https/);
    console.log('Browser check: context and blocked URLs passed');
    await ui(`await browserCommand('close');`);
    assert.equal(browser.tabs.size, 1);
    await until(() => first.getVisible());
    const bounds = first.getBounds();
    assert.ok(bounds.width > 100 && bounds.height > 80);
    win.setSize(1200, 850);
    win.showInactive();
    await new Promise(resolve => setTimeout(resolve, 200));
    fs.writeFileSync(path.join(outputDir, 'browser.png'), (await win.capturePage()).toPNG());
    fs.writeFileSync(path.join(outputDir, 'browser-page.png'), (await first.webContents.capturePage()).toPNG());
    if (process.env.REACH_BROWSER_PREVIEW === '1') await new Promise(resolve => setTimeout(resolve, 15000));
    await ui(`await selectDrawerPanel('files'); composerInput.value = ''; if (window.__errors.length) throw new Error(window.__errors.join('; '));`);
    console.log('BROWSER SMOKE OK: native scripts, isolated page, tabs, history, bookmarks, find, page-to-draft, scheme blocking, dropdown, dialogs and bounds.');
    console.log('BROWSER SCREENSHOT: ' + path.join(outputDir, 'browser.png'));
  } finally { server.closeAllConnections(); server.close(); }
};
