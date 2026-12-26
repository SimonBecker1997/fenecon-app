import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { FemsClient, AuthError, candidateUrls } from '../www/js/client.js';
import { loadDay, loadPeriods, lifetimeEnergy, addDays } from '../www/js/data.js';
import { sumEnergy } from '../www/js/energy.js';
import { startFakeFems } from '../tools/fake-fems.mjs';

const PORT = 18085, make = (password = 'user') => new FemsClient({ host: `127.0.0.1:${PORT}`, password, WebSocketImpl: WebSocket });
const until = async f => { for (let i = 0; i < 100; i++) { if (f()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail('Zeitüberschreitung'); };
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);

test('Adressen', () => {
  assert.deepEqual(candidateUrls(' http://192.168.1.5/ '), ['ws://192.168.1.5:8085', 'ws://192.168.1.5/websocket', 'ws://192.168.1.5:8075']);
  assert.deepEqual(candidateUrls('fems:9000'), ['ws://fems:9000']);
});

test('Verbindung, Historie, Wiederverbinden', async t => {
  let srv = startFakeFems(PORT);
  await srv.ready;
  t.after(() => srv.close());

  await assert.rejects(make('falsch').start(), AuthError);

  const c = make(), seen = [];
  c.onStatus = s => seen.push(s);
  t.after(() => c.stop());
  await c.start();
  await until(() => c.channels['_sum/EssSoc'] != null);
  assert.ok(lifetimeEnergy(c.channels).pv > 9.4e6);

  const now = new Date(), y = addDays(now, -1);
  const day = await loadDay(c, y);
  assert.ok(day.points.length >= 276);
  // Verlauf und Zähler müssen denselben Tag beschreiben.
  near(day.points.reduce((a, p) => a + p.flow.load / 12, 0), day.total.load, 50);

  const month = await loadPeriods(c, new Date(y.getFullYear(), y.getMonth(), 1), y, 'Days');
  assert.equal(month.length, y.getDate());
  near(month.at(-1).energy.pv, day.total.pv, 1);

  // Der Monat, in dem das Archiv beginnt, darf nicht den vollen Zählerstand zeigen.
  const old = await loadPeriods(c, addDays(now, -480), now, 'Months');
  assert.ok(old.some(m => m.energy === null));
  assert.ok(old.every(m => !m.energy || m.energy.pv < 2.5e6));
  assert.ok(sumEnergy(old.map(m => m.energy)).pv > 0);

  await srv.close();
  await until(() => seen.at(-1) === 'offline');
  srv = startFakeFems(PORT);
  await until(() => seen.at(-1) === 'online');
});
