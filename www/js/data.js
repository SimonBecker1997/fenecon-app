// Lädt Zeiträume vom FEMS oder über das Portal und bringt sie in eine einheitliche Form.
import { ENERGY_CHANNELS } from './client.js';
import { splitPower, completeEnergy, integrate } from './energy.js';

const STEP_MIN = 5;
// FEMS speichert die lokale Historie rund 450 Tage (Rrd4j "Version3" in OpenEMS).
const ARCHIVE_DAYS = 450;

export const isoDate = d =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const range = (from, to) => ({ timezone: timezone(), fromDate: isoDate(from), toDate: isoDate(to) });

function energyFrom(get) {
  const e = Object.fromEntries(Object.entries(ENERGY_CHANNELS).map(([k, ch]) => [k, get(ch) ?? null]));
  // Bei Hybrid-Wechselrichtern enthält der AC-Zähler auch PV-Strom; der DC-Zähler ist genauer.
  e.charge = e.chargeDc ?? e.chargeAc;
  e.discharge = e.dischargeDc ?? e.dischargeAc;
  return completeEnergy(e);
}

/** Zählerstände seit Inbetriebnahme aus den Live-Werten. */
export const lifetimeEnergy = channels => energyFrom(ch => channels[ch]);

/** Leistungsverlauf eines Tages und dessen Summen. */
export async function loadDay(client, date, now = new Date()) {
  const C = { grid: '_sum/GridActivePower', ess: '_sum/EssDischargePower', pv: '_sum/ProductionActivePower',
    pvDc: '_sum/ProductionDcActualPower', soc: '_sum/EssSoc' };
  // Zähler werden nur stündlich gespeichert, deshalb heute aus dem Verlauf summieren.
  const totals = isoDate(date) === isoDate(now) ? null : loadTotal(client, date, date).catch(() => null);
  const r = await client.rpc('queryHistoricTimeseriesData', {
    ...range(date, date), channels: Object.values(C), resolution: { value: STEP_MIN, unit: 'Minutes' },
  });
  const points = (r.timestamps ?? []).map((ts, i) => {
    const p = { time: new Date(ts) };
    for (const [k, ch] of Object.entries(C)) p[k] = r.data?.[ch]?.[i] ?? null;
    p.flow = splitPower(p);
    return p;
  });
  const total = await totals;
  return { points, total: total ?? integrate(points, STEP_MIN / 60) };
}

async function loadTotal(client, from, to) {
  const r = await client.rpc('queryHistoricTimeseriesEnergy', {
    ...range(from, to), channels: Object.values(ENERGY_CHANNELS),
  });
  return energyFrom(ch => r.data?.[ch]);
}

/** Energie je Tag (`Days`) oder Monat (`Months`). */
export async function loadPeriods(client, from, to, unit, now = new Date()) {
  const r = await client.rpc('queryHistoricTimeseriesEnergyPerPeriod', {
    ...range(from, to), channels: Object.values(ENERGY_CHANNELS), resolution: { value: 1, unit },
  });
  // Liegt der Beginn vor dem Archiv, liefert FEMS statt der Differenz den kompletten
  // Zählerstand. Solche Zeiträume wären Ausreißer und werden verworfen.
  const oldest = oldestDate(client, now);
  return (r.timestamps ?? []).map((ts, i) => {
    const time = new Date(ts);
    return { time, energy: time < oldest ? null : energyFrom(ch => r.data?.[ch]?.[i]) };
  });
}

/** Ältester Tag mit Daten: im Heimnetz der Beginn des Archivs, online die Inbetriebnahme. */
export const oldestDate = (client, now = new Date()) => client?.since ?? addDays(now, -ARCHIVE_DAYS + 1);

// Mehr Tage fragt auch die Oberfläche des Portals nie stundenweise ab. Kleine Abfragen schonen es.
const PORTAL_HOURLY_DAYS = 6;

/** Stundenmittel von Ertrag und Verbrauch der letzten Tage (ohne heute) für die Prognose. */
export async function loadHourly(client, days, now = new Date()) {
  const pv = '_sum/ProductionActivePower', load = '_sum/ConsumptionActivePower';
  const step = client.portal ? PORTAL_HOURLY_DAYS : days, out = [];
  for (let back = days; back > 0; back -= step) {
    const r = await client.rpc('queryHistoricTimeseriesData', {
      ...range(addDays(now, -back), addDays(now, -Math.max(1, back - step + 1))), channels: [pv, load], resolution: { value: 1, unit: 'Hours' },
    });
    out.push(...(r.timestamps ?? []).map((ts, i) => ({ t: new Date(ts).getTime(), pv: r.data?.[pv]?.[i] ?? null, load: r.data?.[load]?.[i] ?? null })));
  }
  return out;
}
