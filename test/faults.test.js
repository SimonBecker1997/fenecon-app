import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { FemsClient } from '../www/js/client.js';
import { loadFaults } from '../www/js/faults.js';
import { startFakeFems } from '../tools/fake-fems.mjs';

test('Störung: betroffene Komponente und nur die aktive Meldung', async t => {
  const srv = startFakeFems(18087, { fault: true });
  await srv.ready;
  const c = new FemsClient({ host: '127.0.0.1:18087', password: 'user', WebSocketImpl: WebSocket });
  t.after(() => { c.stop(); return srv.close(); });
  await c.start();
  assert.deepEqual(await loadFaults(c), [{ name: 'Batterie-Wechselrichter', texts: ['Unterspannung im Netz'] }]);
  assert.deepEqual(c.extra, []);
  assert.equal(c.channels['_sum/State'], 3);
});
