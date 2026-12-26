import test from 'node:test';
import assert from 'node:assert/strict';
import { splitPower, completeEnergy, autarky, selfUse, fmtEnergy, fmtPower } from '../www/js/energy.js';

test('Überschuss: Haus, dann Batterie, dann Netz', () => {
  const f = splitPower({ pv: 6000, pvDc: 6000, ess: -3000, grid: -2000 });
  assert.deepEqual([f.load, f.pvToLoad, f.pvToEss, f.pvToGrid, f.gridToLoad, f.essToLoad], [1000, 1000, 3000, 2000, 0, 0]);
});
test('Nacht: Batterie und Netz versorgen das Haus', () => {
  const f = splitPower({ pv: 0, pvDc: 0, ess: 800, grid: 200 });
  assert.deepEqual([f.load, f.essToLoad, f.gridToLoad], [1000, 800, 200]);
});
test('Netzladung: DC-PV lädt zuerst die Batterie', () => {
  const f = splitPower({ pv: 1000, pvDc: 1000, ess: -3000, grid: 2500 });
  assert.deepEqual([f.load, f.pvToEss, f.pvToLoad, f.gridToLoad], [500, 1000, 0, 500]);
});
test('Ohne Netzwert keine Aussage, ohne Batterie schon', () => {
  assert.equal(splitPower({ pv: 100, ess: 0, grid: null }), null);
  assert.equal(splitPower({ pv: 100, ess: null, grid: 50 }).load, 150);
});
test('Fehlende oder unvollständige Einzelzähler werden geschätzt', () => {
  const base = { pv: 20000, load: 12000, buy: 2000, sell: 8000, charge: 6000, discharge: 5000 };
  const e = completeEnergy(base);
  assert.equal(e.estimated, true);
  assert.equal(e.pvToLoad + e.pvToEss + e.pvToGrid, e.pv);
  assert.equal(e.pvToLoad + e.essToLoad + e.gridToLoad, e.load);
  assert.equal(completeEnergy({ ...base, pvToLoad: 1, pvToEss: 1, pvToGrid: 1, gridToLoad: 1, essToLoad: 1 }).estimated, true);
  assert.equal(completeEnergy({ ...base, pvToLoad: 6000, pvToEss: 6000, pvToGrid: 8000, gridToLoad: 1500, essToLoad: 4500 }).estimated, false);
});
test('Kennzahlen und Formatierung', () => {
  assert.equal(autarky({ load: 10, buy: 2 }), 80);
  assert.equal(selfUse({ pv: 0, sell: 0 }), null);
  assert.deepEqual(fmtPower(-2345), ['2,35', 'kW']);
  assert.deepEqual(fmtPower(850), ['850', 'W']);
  assert.deepEqual(fmtEnergy(12340), ['12,3', 'kWh']);
});
