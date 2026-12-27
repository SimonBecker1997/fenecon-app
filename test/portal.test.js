process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { FemsClient, AuthError } from '../www/js/client.js';
import { loadDay, loadPeriods, loadHourly, oldestDate, addDays, isoDate } from '../www/js/data.js';
import { loadYears, compareYears } from '../www/js/archive.js';
import { startFakePortal, edgeInfo } from '../tools/fake-fems.mjs';

const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
const { loadAccounts, saveAccount, activate, removeAccount, isReady } = await import('../www/js/accounts.js');

let port = 18190;
const until = async (f, tries = 100) => { for (let i = 0; i < tries; i++) { if (f()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail('Zeitüberschreitung'); };
async function setup(t, options) {
  const portal = startFakePortal(++port, options), clients = [], url = `ws://127.0.0.1:${port}`;
  await portal.ready;
  t.after(async () => { clients.forEach(c => c.stop()); await portal.close(); });
  return { portal, make: o => { const c = new FemsClient({ portal: true, username: 'max@example.org', password: 'geheim', url, WebSocketImpl: WebSocket, ...o }); clients.push(c); return c; } };
}

test('Portal: Anmeldung, Live-Werte, Historie seit Inbetriebnahme', async t => {
  const { portal, make } = await setup(t);
  await assert.rejects(make({ password: 'falsch' }).start(), AuthError);

  const c = make({ username: ' Max@Example.org ', password: 'geheim ' });
  await c.start();
  assert.equal(c.edge.id, 'fems1');
  assert.equal(c.user.name, 'Max Muster');
  assert.equal(c.password, null, 'Passwort wird nach der Anmeldung verworfen');
  await until(() => c.channels['_sum/EssSoc'] != null);

  const now = new Date();
  assert.equal(isoDate(oldestDate(c, now)), '2025-02-01');
  assert.ok((await loadDay(c, addDays(now, -1))).total.pv > 0);
  const months = await loadPeriods(c, new Date(2025, 0, 1), new Date(2025, 11, 31), 'Months', now);
  assert.equal(months[0].energy, null, 'vor der Inbetriebnahme');

  portal.log.length = 0;
  const hours = await loadHourly(c, 35, now), asked = portal.log.map(l => l.params);
  assert.ok(asked.every(p => (new Date(p.toDate) - new Date(p.fromDate)) / 864e5 <= 5), 'höchstens 6 Tage je Abfrage');
  assert.equal(new Set(hours.map(h => h.t)).size, hours.length, 'keine doppelten Stunden');
  assert.equal(new Set(hours.map(h => isoDate(new Date(h.t)))).size, 35);
});

test('Portal: Sitzung bleibt bei Störungen erhalten und endet beim Abmelden', async t => {
  const { portal, make } = await setup(t);
  const first = make();
  await first.start();
  const { token, edge } = first;
  first.stop();

  portal.broken = true;
  await assert.rejects(make({ token, edge }).start(), e => !(e instanceof AuthError), 'Störung ist keine Ablehnung');
  portal.broken = false;

  const c = make({ password: undefined, token, edge });
  await c.start();
  await c.logout();
  assert.equal(portal.tokens.has(token), false);
  await assert.rejects(make({ password: undefined, token, edge }).start(), AuthError);
});

test('Portal: mehrere Anlagen, eine davon offline', async t => {
  const edges = Array.from({ length: 23 }, (_, i) => edgeInfo(`fems${i + 1}`, i === 21 ? { isOnline: false } : {}));
  const { portal, make } = await setup(t, { edges });
  const c = make();
  await c.start();
  assert.equal(c.edge, null);
  assert.equal(c.edges.length, 23, 'über mehrere Seiten');
  assert.ok(!portal.log.some(l => l.method === 'subscribeChannels'));

  await c.selectEdge(c.edges[21]);
  assert.equal(c.edgeOnline, false);
  const seen = [];
  c.onStatus = s => seen.push([s, c.edgeOnline]);
  // Schweigt nur die Anlage, bleibt die Verbindung bestehen.
  c.lastMessage = 0;
  await until(() => c.lastMessage > 0, 200); // der Wächter läuft alle 5 s
  assert.deepEqual(seen, []);
  assert.equal(c.ws.readyState, 1);

  edges[21].isOnline = true;
  await until(() => c.edgeOnline);
  assert.deepEqual(seen, [['online', true]]);
});

test('Portal: Vorjahresvergleich lädt nur fehlende Tage', async t => {
  const { portal, make } = await setup(t);
  const c = make();
  await c.start();
  const now = new Date(), to = addDays(now, -1), from = addDays(now, -20);
  portal.log.length = 0;
  const days = await loadYears(c, 'fems1', from, to, now);
  assert.equal(portal.log.length, 2);
  assert.equal(compareYears(days, from, to).count, 20);
  await loadYears(c, 'fems1', from, to, now);
  assert.equal(portal.log.length, 2, 'beim zweiten Mal keine Abfrage');
  await loadYears(c, 'fems1', from, to, addDays(now, 1));
  assert.equal(portal.log.length, 2, 'vergangener Zeitraum bleibt vollständig');
});

test('Zugänge: alter Stand wird übernommen, beide bleiben gespeichert', () => {
  mem.set('fems', JSON.stringify({ host: '192.168.1.5', password: 'user' }));
  assert.deepEqual(loadAccounts(), { active: 'local', local: { host: '192.168.1.5', password: 'user' } });
  saveAccount('online', { username: 'max@example.org', token: 't', edge: { id: 'fems1' } });
  assert.equal(loadAccounts().active, 'online');
  assert.ok(isReady(loadAccounts(), 'local') && isReady(loadAccounts(), 'online'));
  assert.equal(activate('local').active, 'local');
  removeAccount('online');
  assert.deepEqual(loadAccounts(), { active: 'local', local: { host: '192.168.1.5', password: 'user' } });
  removeAccount('local');
  assert.ok(!isReady(loadAccounts(), loadAccounts().active));
  mem.set('fems', 'kaputt');
  assert.deepEqual(loadAccounts(), {});
});

test('Portal: Prognose lernt übers Portal und verwechselt keine Anlagen', async () => {
  const { loadForecast } = await import('../www/js/forecast-page.js');
  const { DemoEdge } = await import('../www/js/demo.js');
  const edge = new DemoEdge(), place = { name: 'Test', lat: 48.8, lon: 12.9 }, H = 3600000;
  mem.set('forecast', JSON.stringify({ place }));
  mem.set('weather', JSON.stringify({ key: '48.8,12.9', at: Date.now(), list: edge.weather() }));
  let calls = 0, broken = false;
  const ctx = (id, portal = true) => ({ demo: false, online: true, client: { portal, edge: id && { id }, channels: { '_sum/EssCapacity': 11000 },
    rpc: async (m, p) => { calls++; if (broken) throw new Error('Keine Antwort'); return edge.handle(m, p); } } });
  const saved = () => JSON.parse(mem.get('model')), age = hours => mem.set('model', JSON.stringify({ ...saved(), at: Date.now() - hours * H }));

  assert.ok((await loadForecast(ctx('fems1'))).days.length);
  assert.equal(calls, 6);
  assert.equal(saved().plant, 'fems1');
  await loadForecast(ctx('fems1'));
  await loadForecast(ctx(null, false));
  assert.equal(calls, 6, 'frisches Modell gilt auch im Heimnetz');

  await loadForecast(ctx('fems2'));
  assert.equal(saved().plant, 'fems2', 'andere Anlage lernt neu');

  age(30); calls = 0; broken = true;
  const same = ctx('fems2');
  assert.ok((await loadForecast(same)).days.length, 'altes Modell genügt, wenn das Portal schweigt');
  await new Promise(r => setTimeout(r, 10));
  await loadForecast(same);
  assert.equal(calls, 1, 'kein Dauerfeuer auf das Portal');
  await assert.rejects(loadForecast(ctx('fems3')));

  // Wechsel, während die vorige Anlage noch lernt.
  broken = false; mem.delete('model');
  const [a, b] = await Promise.all([loadForecast(ctx('fems4')), loadForecast({ ...ctx('fems5'), client: { ...ctx('fems5').client, channels: { '_sum/EssCapacity': 22000 } } })]);
  assert.deepEqual([a.model.capacity, b.model.capacity], [11000, 22000]);
});
