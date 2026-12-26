process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { parseWeather, buildModel, predict, summarize, chargeTip, bestWindow } from '../www/js/forecast.js';
import { loadHourly } from '../www/js/data.js';
import { DemoEdge } from '../www/js/demo.js';

const HOUR = 3600000;
// Juni: Wetter wechselt täglich, Anlage nach Süden mit Schatten am Abend.
const now = new Date('2026-06-10T12:00:00+02:00').getTime(), start = new Date('2026-05-06T00:00:00+02:00').getTime();
const sunny = [1, .2, .6, .9, .1, .7, .4];
function raw(week = sunny) {
  const time = [], direct_radiation = [], diffuse_radiation = [];
  for (let t = start; t < new Date('2026-06-17T00:00:00+02:00').getTime(); t += HOUR) {
    const h = new Date(t).getHours(), sun = Math.max(0, Math.sin((h - 5) / 16 * Math.PI)), day = Math.floor((t - start) / 864e5);
    const c = t > now ? week[day % 7] : sunny[(day * 3) % 7];
    time.push(t / 1000 + 3600);
    direct_radiation.push(Math.round(700 * sun * c)); diffuse_radiation.push(Math.round(250 * sun * (1.2 - c)));
  }
  return { hourly: { time, direct_radiation, diffuse_radiation } };
}
const truth = w => (new Date(w.t).getHours() >= 18 ? 3 : 9) * w.direct + 7 * w.diffuse;
const past = w => w.filter(x => x.t < new Date('2026-06-10T00:00:00+02:00').getTime());
const history = w => past(w).map((x, i) => ({ t: x.t, pv: truth(x), load: i % 97 === 0 ? 11000 : 500 }));

test('Lernt die Anlage aus Erträgen und trifft Folgetage', () => {
  const weather = parseWeather(raw()), model = buildModel(history(weather), weather, 10000);
  for (const h of predict(model, weather, now)) {
    const real = truth(weather.find(w => w.t === h.t));
    assert.ok(Math.abs(h.pv - real) <= 60 + real * 0.12, `${new Date(h.t)} ${h.pv} ${real}`);
  }
  assert.ok(model.load.flat().every(v => v < 900), 'Autoladungen (11 kW) dürfen den Alltag nicht verfälschen');
  assert.equal(buildModel(history(weather).slice(0, 72), weather, 10000), null);
});

test('Überschuss erst nach Haus und Batterie, Zeitfenster passt', () => {
  const t0 = new Date('2026-06-11T00:00:00+02:00').getTime();
  const hours = Array.from({ length: 24 }, (_, h) => ({ t: t0 + h * HOUR, pv: h >= 9 && h < 17 ? 4500 : 0, load: 500 }));
  const [d] = summarize(hours, 10000);
  assert.equal(d.pv, 36000);
  // 32 kWh nach dem Haus, davon 9 kWh in die bis auf 10 % geleerte Batterie
  assert.equal(d.surplus, 23000);
  assert.deepEqual(d.window, [11, 17]);
  assert.deepEqual([bestWindow(hours, t0 + 12.5 * HOUR).from, bestWindow(hours, t0 + 12.5 * HOUR).to], [12, 15]);
  assert.equal(bestWindow(hours, t0 + 20 * HOUR), null);
});

test('Ladetipp; dieselben Fälle prüft der Android-Test', async () => {
  const data = raw([.1, .1, .1, .9, .1, .1, .1]), weather = parseWeather(data), model = buildModel(history(weather), weather, 10000);
  const days = summarize(predict(model, weather, now), model.capacity), at = days.map(d => d.surplus / 1000);
  const cases = [Math.floor(at[1]) - 1, Math.floor(at[1]) + 3, 95].map(threshold => ({ threshold, now, ...chargeTip(days, threshold, now) }));
  assert.deepEqual(cases.map(c => c.title), ['Morgen lohnt sich das Laden', 'Auto besser noch nicht laden', 'Warten lohnt sich nicht'], at.join());
  const keep = data.hourly.time.map((t, i) => t * 1000 > now - 24 * HOUR ? i : -1).filter(i => i >= 0);
  const slim = { hourly: Object.fromEntries(Object.entries(data.hourly).map(([k, v]) => [k, keep.map(i => v[i])])) };
  const file = new URL('../android/app/src/test/resources/forecast.json', import.meta.url);
  const json = `${JSON.stringify({ model, weather: slim, cases }, null, 1)}\n`;
  if (process.env.UPDATE_FIXTURE) await writeFile(file, json);
  assert.equal(await readFile(file, 'utf8'), json, 'Vergleichsdatei veraltet: UPDATE_FIXTURE=1 npm test');
});

test('Demo liefert eine vollständige Prognose', async () => {
  const edge = new DemoEdge(() => new Date(now)), w = edge.weather();
  const model = buildModel(await loadHourly({ rpc: async (m, p) => edge.handle(m, p) }, 35, new Date(now)), w, 11000);
  const days = summarize(predict(model, w, now), 11000);
  assert.ok(days.length >= 7 && days.every(d => d.pv > 0));
});
