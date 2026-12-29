/* Custom Windows title bar with REACH logo, application menus, and window controls. */
(async () => {
  const api = window.reach?.chrome;
  if (!api?.get || document.getElementById('reach-desktop-chrome')) return;
  const config = await api.get().catch(() => null);
  if (!config?.ok) return;

  const host = document.createElement('div');
  host.id = 'reach-desktop-chrome';
  const root = host.attachShadow({ mode: 'open' });
  document.body.prepend(host);
  document.documentElement.classList.add('reach-custom-chrome');

  const pageStyle = document.createElement('style');
  pageStyle.textContent = `
    html.reach-custom-chrome #reach-desktop-chrome {
      flex: 0 0 38px;
      height: 38px;
      width: 100%;
      position: relative;
      z-index: 2147483647;
    }
    html.reach-custom-chrome .modal,
    html.reach-custom-chrome .rf-modal {
      top: 38px;
    }
  `;
  document.head.append(pageStyle);

  root.innerHTML = `<style>
    :host{display:block;width:100%;height:38px;color:#eee;
      font:13px 'Segoe UI',sans-serif;user-select:none;color-scheme:dark}
    *{box-sizing:border-box} button{font:inherit;color:inherit;border:0;background:none;cursor:default;padding:0}
    .bar{height:38px;display:flex;align-items:stretch;background:#201e1c;-webkit-app-region:drag}
    .brand{display:flex;align-items:center;gap:8px;padding:0 12px 0 9px;white-space:nowrap}
    .brand img{width:25px;height:25px;object-fit:contain;display:block}
    .brand span{font-size:13px;font-weight:600;font-family:'Segoe UI',sans-serif}
    .menus{display:flex;align-items:stretch;-webkit-app-region:no-drag}
    .menu-trigger{padding:0 10px;min-width:36px;height:38px}
    button:hover,button[aria-expanded=true]{background:#ffffff16}
    button:focus-visible{outline:1px solid #ddd;outline-offset:-3px}
    .space{flex:1;min-width:12px}.controls{display:flex;-webkit-app-region:no-drag}
    .brand,.menus,.controls{flex-shrink:0}
    .brand,.controls{position:relative}
    .brand::after,.controls::before{content:'';position:absolute;
      top:50%;width:1px;height:22px;transform:translateY(-50%);pointer-events:none;
      background:linear-gradient(to bottom,rgba(0,0,0,0),rgba(255,255,255,.10) 25%,rgba(255,255,255,.38) 50%,rgba(255,255,255,.10) 75%,rgba(0,0,0,0))}
    .brand::after{right:0}.controls::before{left:0}
    .controls button{width:44px;height:38px;display:grid;place-items:center}
    .controls svg{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1}
    .controls .close:hover{background:#c42b1c;color:white}
    .popup{position:fixed;top:38px;min-width:240px;max-width:calc(100vw - 8px);
      max-height:calc(100dvh - 42px);overflow:auto;padding:5px;background:#201e1c;
      border:1px solid #ffffff22;border-radius:0 0 8px 8px;box-shadow:0 8px 20px #0005;
      -webkit-app-region:no-drag;z-index:2147483647}
    .popup[hidden]{display:none}.item{display:flex;align-items:center;justify-content:space-between;
      gap:32px;min-height:32px;width:100%;padding:6px 10px;text-align:left;border-radius:4px;white-space:nowrap}
    .item:disabled{opacity:.4}.shortcut{color:#aaa;font-size:12px}.separator{height:1px;margin:5px 4px;background:#ffffff25}
    .notice{position:fixed;top:42px;right:8px;padding:10px;background:#201e1c;border:1px solid #777;border-radius:6px;z-index:2147483647}
    .notice:empty{display:none}
    @media(max-width:680px){.brand span{display:none}.brand{padding:0 6px}.menu-trigger{padding:0 7px}.controls button{width:34px}}
    @media(max-width:420px){.menu-trigger{padding:0 5px;min-width:0;font-size:12px}.controls button{width:29px}.space{min-width:0}.brand img{width:22px}}
  </style><div class="bar"><div class="brand"><img alt=""><span></span></div>
    <div class="menus" role="menubar" aria-label="Application menu"></div><div class="space"></div>
    <div class="controls"><button title="Minimize" aria-label="Minimize window" data-command="window:minimize"><svg viewBox="0 0 12 12"><path d="M1 6h10"/></svg></button>
    <button title="Maximize" aria-label="Maximize window" data-command="window:maximize"></button>
    <button class="close" title="Close" aria-label="Close window" data-command="window:close"><svg viewBox="0 0 12 12"><path d="m1 1 10 10M11 1 1 11"/></svg></button></div></div>
    <div class="popup" role="menu" hidden></div><div class="notice" role="status"></div>`;

  const logoImg = root.querySelector('.brand img');
  logoImg.src = config.logo || '../assets/icon.png';
  root.querySelector('.brand span').textContent = config.title || 'Reach Studio';

  const menuBar = root.querySelector('.menus');
  const popup = root.querySelector('.popup');
  const menus = Array.isArray(config.menus) ? config.menus : [];
  let openIndex = -1;
  let previousFocus = null;
  let noticeTimer;

  const triggers = menus.map((menu, index) => {
    const button = document.createElement('button');
    button.className = 'menu-trigger';
    button.textContent = menu.label;
    button.setAttribute('role', 'menuitem');
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.tabIndex = index === 0 ? 0 : -1;
    button.addEventListener('pointerdown', event => {
      if (event.button === 0) event.preventDefault(); // Preserve editor selection for Edit commands.
    });
    button.addEventListener('click', () => (openIndex === index ? closeMenu(true) : openMenu(index)));
    button.addEventListener('pointerenter', () => {
      if (openIndex >= 0 && openIndex !== index) openMenu(index);
    });
    menuBar.append(button);
    return button;
  });

  function rememberFocus() {
    if (document.activeElement !== host) previousFocus = document.activeElement;
  }

  function closeMenu(restore = false) {
    openIndex = -1;
    popup.hidden = true;
    host.classList.remove('desktop-chrome-open');
    triggers.forEach((button, i) => {
      button.setAttribute('aria-expanded', 'false');
      button.tabIndex = i === 0 ? 0 : -1;
    });
    if (restore) previousFocus?.focus?.({ preventScroll: true });
  }

  function showNotice(message) {
    clearTimeout(noticeTimer);
    root.querySelector('.notice').textContent = message;
    noticeTimer = setTimeout(() => { root.querySelector('.notice').textContent = ''; }, 4000);
  }

  async function execute(id) {
    closeMenu(true);
    try {
      if (!(await api.command(id))?.ok) showNotice('This command is unavailable.');
    } catch {
      showNotice('Could not complete this command. Please try again.');
    }
  }

  function openMenu(index, focusItem = false) {
    if (!menus[index]) return;
    rememberFocus();
    openIndex = index;
    host.classList.add('desktop-chrome-open');
    triggers.forEach((button, i) => {
      button.setAttribute('aria-expanded', String(i === index));
      button.tabIndex = i === index ? 0 : -1;
    });
    popup.replaceChildren();
    popup.setAttribute('aria-label', menus[index].label);
    for (const item of menus[index].items || []) {
      if (item.visible === false) continue;
      const node = document.createElement(item.type === 'separator' ? 'div' : 'button');
      if (item.type === 'separator') {
        node.className = 'separator';
        node.setAttribute('role', 'separator');
      } else {
        node.className = 'item';
        node.setAttribute('role', 'menuitem');
        node.disabled = item.enabled === false;
        const label = document.createElement('span');
        label.textContent = item.label;
        const shortcut = document.createElement('span');
        shortcut.className = 'shortcut';
        shortcut.textContent = (item.accelerator || '').replace(/CmdOrCtrl|CommandOrControl/g, 'Ctrl').replace(/Control/g, 'Ctrl');
        node.append(label, shortcut);
        node.addEventListener('pointerdown', event => { if (event.button === 0) event.preventDefault(); });
        node.addEventListener('click', () => execute(item.id));
      }
      popup.append(node);
    }
    popup.hidden = false;
    popup.style.left = `${Math.max(4, Math.min(triggers[index].getBoundingClientRect().left, innerWidth - popup.offsetWidth - 4))}px`;
    if (focusItem) popup.querySelector('.item:not(:disabled)')?.focus();
  }

  function updateMaximize(maximized) {
    const button = root.querySelector('[data-command="window:maximize"]');
    const label = maximized ? 'Restore window' : 'Maximize window';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = maximized
      ? '<svg viewBox="0 0 12 12"><path d="M4 3V1h7v7H9M1 4h7v7H1z"/></svg>'
      : '<svg viewBox="0 0 12 12"><path d="M1 1h10v10H1z"/></svg>';
  }

  updateMaximize(config.maximized);
  root.querySelectorAll('[data-command]').forEach(button => {
    button.addEventListener('click', () => execute(button.dataset.command));
  });

  root.addEventListener('keydown', event => {
    const active = root.activeElement;
    const triggerIndex = triggers.indexOf(active);
    const items = [...popup.querySelectorAll('.item:not(:disabled)')];
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === 'Tab') {
      closeMenu();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (triggerIndex < 0 && openIndex < 0) return;
      event.preventDefault();
      const count = triggers.length;
      if (!count) return;
      const index = ((openIndex >= 0 ? openIndex : triggerIndex) + (event.key === 'ArrowRight' ? 1 : -1) + count) % count;
      if (openIndex >= 0) openMenu(index, true);
      else triggers[index].focus();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      if (triggerIndex < 0 && openIndex < 0) return;
      event.preventDefault();
      if (triggerIndex >= 0 && openIndex !== triggerIndex) openMenu(triggerIndex, true);
      else if (items.length) {
        const current = items.indexOf(active);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        items[next]?.focus();
      }
    }
  });

  document.addEventListener('pointerdown', event => {
    if (!event.composedPath().includes(host)) closeMenu();
  }, true);
  window.addEventListener('blur', () => closeMenu());
  window.addEventListener('resize', () => closeMenu());

  api.onEvent?.(data => {
    if (!data || typeof data !== 'object') return;
    if (typeof data.maximized === 'boolean') updateMaximize(data.maximized);
    if (Object.prototype.hasOwnProperty.call(data, 'focusMenu')) {
      rememberFocus();
      const index = menus.findIndex(menu => menu.label[0]?.toLowerCase() === data.focusMenu);
      if (index >= 0) openMenu(index, true);
      else if (openIndex >= 0) closeMenu(true);
      else triggers[0]?.focus();
    }
  });
})();
