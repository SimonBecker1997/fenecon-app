process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePrice, savings } from '../www/js/savings.js';
import { syncArchive, readArchive, fillFromArchive, compareYears } from '../www/js/archive.js';
import { loadPeriods } from '../www/js/data.js';
import { DemoEdge } from '../www/js/demo.js';

const mem = new Map();
globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
const at = new Date('2026-06-10T12:00:00+02:00');
const edge = new DemoEdge(() => at);
const calls = [], client = { rpc: async (m, p) => { calls.push(p); return edge.handle(m, p); } };

test('Preise mit Komma oder Punkt, Unsinn wird abgelehnt', () => {
  assert.deepEqual(['32,5', '32.5', ' 8 ', '0', '', 'abc', '-3', '1.234,5', '999'].map(parsePrice), [32.5, 32.5, 8, 0, null, null, null, null, null]);
});
test('Ersparnis: vermiedener Bezug plus Vergütung', () => {
  const s = savings({ load: 12000, buy: 2000, sell: 8000 }, { buy: 30, sell: 8 });
  assert.deepEqual([s.avoided, s.feedIn, s.cost].map(v => v.toFixed(2)), ['3.00', '0.64', '0.60']);
  assert.equal(s.total.toFixed(2), '3.64');
});
test('Archiv: erst alles, danach nur die letzten Tage; IP-Wechsel behält die Werte', async () => {
  const days = await syncArchive(client, 'a', at), keys = Object.keys(days).sort();
  assert.equal(keys.at(-1), '2026-06-09');
  assert.ok(keys.length > 440 && calls.length <= 16, `${keys.length} ${calls.length}`);
  assert.ok(keys.every(k => days[k][0] < 100000), 'keine Ausreißer mit vollem Zählerstand');
  calls.length = 0;
  await syncArchive(client, 'a', at);
  assert.ok(calls.length === 1 && calls[0].fromDate === '2026-06-08');

  const all = JSON.parse(mem.get('archive'));
  all.a['2024-05-01'] = [1000, 1000, 0, 0, 0, 0, 1000, 0, 0, 0, 0, 0];
  all.fremd = { ...Object.fromEntries(keys.map(k => [k, [5, 5, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0]])), '2024-01-01': [7] };
  mem.set('archive', JSON.stringify(all));
  const moved = await syncArchive(client, 'b', at);
  assert.ok(moved['2024-05-01'] && !moved['2024-01-01']);
  assert.deepEqual(Object.keys(JSON.parse(mem.get('archive'))).sort(), ['b', 'fremd']);
  assert.deepEqual(readArchive('b'), moved);
});
test('Vergleich zählt nur Tage aus beiden Jahren und stimmt mit dem FEMS überein', async () => {
  const days = await syncArchive(client, null, at);
  const c = compareYears(days, new Date(2026, 5, 1), new Date(2026, 5, 30));
  assert.deepEqual([c.count, c.last.getDate()], [9, 9]);
  const sum = async y => (await loadPeriods(client, new Date(y, 5, 1), new Date(y, 5, 9), 'Days', at)).reduce((s, i) => s + i.energy.pv, 0);
  assert.ok(Math.abs(c.now.pv - await sum(2026)) < 10 && Math.abs(c.before.pv - await sum(2025)) < 10);
  assert.equal(compareYears(days, new Date(2025, 5, 1), new Date(2025, 5, 30)), null);
});
test('Ältere Monate nur, wenn sie vollständig gesammelt sind', () => {
  const v = [1000, 500, 0, 0, 0, 0, 500, 0, 500, 0, 0, 0], days = {};
  for (let d = 1; d <= 28; d++) days[`2023-02-${String(d).padStart(2, '0')}`] = d === 5 ? null : v;
  days['2023-03-01'] = v;
  const months = fillFromArchive([1, 2].map(m => ({ time: new Date(2023, m, 1), energy: null })), 'Months', days);
  assert.equal(months[0].energy.pv, 27000);
  assert.equal(months[1].energy, null);
});
