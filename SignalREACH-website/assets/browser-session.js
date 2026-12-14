/* HTTPS cPanel hosts keep the bearer in a first-party HttpOnly cookie.
   Static previews and existing tab sessions use the original direct transport. */
(() => {
  'use strict';
  const key = 'signalreach.account.session';
  const deviceCookie = '__Host-reach-device';
  const accountOrigin = 'https://192-102-139-28.sslip.io';
  const hosted = location.protocol === 'https:' && /^(www\.)?signalreach\.(ca|com)$/.test(location.hostname);
  function current() {
    try {
      const marker = hosted && document.cookie.match(/(?:^|;\s*)__Host-reach-device=([a-f0-9]{32})(?:;|$)/);
      if (marker) return 'browser:' + marker[1];
      if (hosted && localStorage.getItem('signalreach.account.cookie-signin') === '1') return '';
      return JSON.parse(sessionStorage.getItem(key) || 'null')?.accessToken || '';
    } catch { return ''; }
  }
  function notify() {
    try { localStorage.setItem('signalreach.account.changed', crypto.randomUUID()); } catch { /* Optional cross-tab signal. */ }
  }
  function save(handle) {
    if (handle.startsWith('browser:')) {
      if (current() !== handle) throw new Error('Allow first-party cookies for this site, then sign in again.');
      sessionStorage.removeItem(key);
      try { localStorage.setItem('signalreach.account.cookie-signin', '1'); } catch { /* Cookies remain authoritative. */ }
    } else sessionStorage.setItem(key, JSON.stringify({accessToken:handle}));
    notify();
  }
  function clear(handle) {
    if (handle === current()) {
      if (handle?.startsWith('browser:')) document.cookie = deviceCookie + '=; Max-Age=0; Path=/; Secure; SameSite=Lax';
      sessionStorage.removeItem(key);
    }
    notify();
  }
  function request(path, handle, options) {
    const proxy = hosted && (path === '/v1/auth/exchange' || handle?.startsWith('browser:'));
    const headers = {...options.headers};
    if (proxy) {
      headers['X-Reach-Browser'] = '1';
      if (handle) headers['X-Reach-Device'] = handle.slice(8);
    } else if (handle) headers.Authorization = 'Bearer ' + handle;
    return fetch(proxy ? 'browser-session.php?path=' + encodeURIComponent(path) : accountOrigin + path,
      {...options, headers, credentials:proxy ? 'same-origin' : 'omit', cache:'no-store', redirect:'error'});
  }
  globalThis.ReachBrowserSession = {current, save, clear, request};
})();
