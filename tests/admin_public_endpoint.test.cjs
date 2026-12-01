const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/reach-core.js'), 'utf8');
const relay = 'http://127.0.0.1:20777';
const publicBase = 'https://192-102-139-28.sslip.io/v1';

function loadCore(fetch) {
    const window = {};
    vm.runInNewContext(source, { window, fetch, URL, AbortController, setTimeout, clearTimeout });
    return window.__reachCore;
}

test('Admin opens with the current public base even when the relay is offline or reports the retired tunnel', async () => {
    let online = false;
    const core = loadCore(async url => {
        assert.equal(url, relay + '/public-url');
        if (!online) throw new Error('offline');
        return { ok: true, json: async () => ({ public_url: 'https://unbent-semicolon-hermit.ngrok-free.dev/v1/' }) };
    });
    assert.equal(core.publicBaseUrl, publicBase);
    await core.refreshPointer(true);
    assert.equal(core.publicBaseUrl, publicBase);
    online = true;
    await core.refreshPointer(true);
    assert.equal(core.publicBaseUrl, publicBase);
});

test('Admin uses the configured relay address across status refreshes and adds /v1 once', async () => {
    const calls = [];
    let reported = 'https://custom.example/prefix/v1/';
    const core = loadCore(async url => {
        calls.push(url);
        return { ok: true, json: async () => ({ public_url: reported }) };
    });
    await core.refreshLocal();
    assert.equal(await core.refreshPointer(), 'https://custom.example/prefix');
    assert.equal(core.publicBaseUrl, 'https://custom.example/prefix/v1');
    assert.deepEqual(calls, [relay + '/status']);
    reported = 'https://custom.example/?key=unexpected';
    await core.refreshPointer(true);
    assert.equal(core.publicBaseUrl, 'https://custom.example/prefix/v1');
    reported = 'https://192-102-139-28.sslip.io/';
    await core.refreshPointer(true);
    assert.equal(core.publicBaseUrl, publicBase);
    assert.deepEqual(calls, [relay + '/status', relay + '/public-url', relay + '/public-url']);
});
