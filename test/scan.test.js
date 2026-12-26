import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket, { WebSocketServer } from 'ws';
import { findFems, hostsAround, isPrivateIp, probe } from '../www/js/scan.js';
import { startFakeFems } from '../tools/fake-fems.mjs';

test('Netz aus der eigenen IP ableiten', () => {
  const h = hostsAround(['192.168.178.20', '192.168.178.21']);
  assert.equal(h.length, 252);
  assert.ok(h.includes('192.168.178.1') && h.includes('192.168.178.254') && !h.includes('192.168.178.20'));
  assert.ok(['10.0.0.1', '192.168.1.2', '172.16.0.1'].every(isPrivateIp));
  assert.ok(!['172.32.0.1', '8.8.8.8', 'localhost'].some(isPrivateIp));
});

test('Findet das FEMS, ignoriert andere WebSocket-Dienste', async t => {
  const other = new WebSocketServer({ port: 8085, host: '127.0.0.5' }), got = [];
  other.on('connection', ws => ws.on('message', m => { got.push(String(m)); ws.send('hallo'); }));
  const fems = startFakeFems(8085, { host: '127.0.0.42' });
  await fems.ready;
  t.after(() => { fems.close(); other.close(); other.clients.forEach(c => c.terminate()); });
  assert.equal(await probe('ws://127.0.0.5:8085', { WebSocketImpl: WebSocket }), false);
  assert.ok(got.length === 1 && !got[0].includes('password'));
  assert.equal(await findFems(['127.0.0.9'], { WebSocketImpl: WebSocket }), '127.0.0.42');
});

test('Findet die Variante auf Port 8075', async t => {
  const fems = startFakeFems(8075, { host: '127.0.0.43' });
  await fems.ready;
  t.after(() => fems.close());
  assert.equal(await findFems(['127.0.0.9'], { WebSocketImpl: WebSocket }), '127.0.0.43');
});

test('Stumme Adressen laufen in die Zeitgrenze, Abbruch wirkt sofort', async () => {
  let open = 0, peak = 0;
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => {
    peak = Math.max(peak, ++open);
    signal.addEventListener('abort', () => { open--; reject(new Error('abgebrochen')); });
  });
  const never = class { constructor() { assert.fail('WebSocket ohne Lebenszeichen geöffnet'); } };
  assert.equal(await findFems(['10.0.0.9'], { fetchImpl, WebSocketImpl: never, timeout: 10 }), null);
  assert.equal(open, 0);
  assert.ok(peak <= 80);
  const stop = new AbortController(), t0 = Date.now();
  setTimeout(() => stop.abort(), 20);
  assert.equal(await findFems(['10.0.0.9'], { fetchImpl, WebSocketImpl: never, timeout: 60000, signal: stop.signal }), null);
  assert.ok(Date.now() - t0 < 2000);
});
