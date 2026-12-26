// Reine Rechenlogik ohne Browser- oder Netzwerkzugriff (siehe test/energy.test.js).

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * Teilt Momentanleistungen auf die Energieflüsse auf. Entspricht PowerDistribution.java
 * in OpenEMS: DC-PV lädt zuerst die Batterie, der Rest versorgt zuerst das Haus.
 * @param grid  > 0 Bezug, < 0 Einspeisung
 * @param ess   > 0 Entladung, < 0 Ladung
 * @param pv    gesamte PV-Leistung
 * @param pvDc  davon direkt am Hybrid-Wechselrichter
 */
export function splitPower({ grid, ess, pv, pvDc }) {
  if (grid == null) return null;
  ess ??= 0;
  pv = Math.max(0, pv ?? 0);
  pvDc = clamp(pvDc ?? 0, 0, pv);
  let load = ess + grid + pv;
  if (load < 0) { pv -= load; load = 0; }

  const charge = Math.max(0, -ess);
  const dcToEss = Math.min(pvDc, charge);
  const pvToLoad = Math.min(pv - dcToEss, load);
  const essToLoad = Math.min(Math.max(0, ess), load - pvToLoad);
  const pvToEss = dcToEss + Math.min(pv - dcToEss - pvToLoad, charge - dcToEss);
  return {
    pv, load, pvToLoad, essToLoad, pvToEss,
    pvToGrid: Math.max(0, pv - pvToLoad - pvToEss),
    gridToLoad: Math.max(0, load - essToLoad - pvToLoad),
  };
}

const FLOWS = ['pvToLoad', 'pvToEss', 'pvToGrid', 'gridToLoad', 'essToLoad'];

/**
 * Ergänzt Energiesummen (Wh) um die Aufteilung. Ältere FEMS-Versionen haben noch keine
 * Zähler für die Einzelflüsse, oder diese zählen erst seit einem Update. Dann wird die
 * Aufteilung aus den Hauptzählern geschätzt und mit `estimated` markiert.
 */
export function completeEnergy(e) {
  if (e.pv == null && e.load == null) return null;
  const pv = Math.max(0, e.pv ?? 0), load = Math.max(0, e.load ?? 0);
  const base = {
    pv, load,
    buy: Math.max(0, e.buy ?? 0), sell: Math.max(0, e.sell ?? 0),
    charge: Math.max(0, e.charge ?? 0), discharge: Math.max(0, e.discharge ?? 0),
  };
  const near = (sum, total) => Math.abs(sum - total) <= Math.max(300, total * 0.05);
  if (FLOWS.every(k => e[k] != null)
      && near(e.pvToLoad + e.pvToEss + e.pvToGrid, pv)
      && near(e.pvToLoad + e.essToLoad + e.gridToLoad, load)) {
    const flows = Object.fromEntries(FLOWS.map(k => [k, Math.max(0, e[k])]));
    return { ...base, ...flows, estimated: false };
  }
  const pvToGrid = Math.min(base.sell, pv);
  const pvToEss = Math.min(base.charge, pv - pvToGrid);
  const pvToLoad = Math.min(pv - pvToGrid - pvToEss, load);
  const essToLoad = Math.min(base.discharge, load - pvToLoad);
  return {
    ...base, pvToGrid, pvToEss, pvToLoad, essToLoad,
    gridToLoad: load - pvToLoad - essToLoad, estimated: true,
  };
}

/** Summiert 5-Minuten-Leistungen (W) zu Energien (Wh). */
export function integrate(points, stepHours) {
  const s = { pv: 0, load: 0, buy: 0, sell: 0, charge: 0, discharge: 0,
    pvToLoad: 0, pvToEss: 0, pvToGrid: 0, gridToLoad: 0, essToLoad: 0 };
  let any = false;
  for (const p of points) {
    if (!p.flow) continue;
    any = true;
    for (const k of ['pv', 'load', ...FLOWS]) s[k] += p.flow[k] * stepHours;
    s[p.grid > 0 ? 'buy' : 'sell'] += Math.abs(p.grid) * stepHours;
    if (p.ess != null) s[p.ess > 0 ? 'discharge' : 'charge'] += Math.abs(p.ess) * stepHours;
  }
  return any ? { ...s, estimated: false } : null;
}

/** Summiert mehrere Zeiträume. */
export function sumEnergy(list) {
  const items = list.filter(Boolean);
  if (!items.length) return null;
  const out = { estimated: items.some(i => i.estimated) };
  for (const k of Object.keys(items[0])) {
    if (k !== 'estimated') out[k] = items.reduce((a, i) => a + i[k], 0);
  }
  return out;
}

/** Autarkie und Eigenverbrauch in Prozent, gleiche Definition wie im FEMS-Monitoring. */
export const autarky = e => e && e.load > 0 ? clamp(100 * (1 - e.buy / e.load), 0, 100) : null;
export const selfUse = e => e && e.pv > 0 ? clamp(100 * (1 - e.sell / e.pv), 0, 100) : null;

const nf = (v, d) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
export function fmtPower(w) {
  if (w == null) return ['–', 'W'];
  const a = Math.abs(w);
  return a < 1000 ? [nf(Math.round(a), 0), 'W'] : [nf(a / 1000, a < 9995 ? 2 : 1), 'kW'];
}
export function fmtEnergy(wh) {
  if (wh == null) return ['–', 'kWh'];
  const k = Math.abs(wh) / 1000;
  return k >= 10000 ? [nf(k / 1000, 1), 'MWh'] : [nf(k, k < 1000 ? 1 : 0), 'kWh'];
}
export const fmtPercent = v => v == null ? '–' : `${Math.round(v)} %`;
