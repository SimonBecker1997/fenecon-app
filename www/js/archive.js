// Eigene Sammlung der Tageswerte. FEMS vergisst nach rund 15 Monaten, der Vergleich zum
// Vorjahr und ältere Monate brauchen aber mehr. Ein Eintrag je Tag: Werte in Wh oder null,
// wenn das FEMS für den Tag nichts hatte.
import { loadPeriods, oldestDate, isoDate, addDays } from './data.js';
import { sumEnergy } from './energy.js';

const KEY = 'archive';
const FIELDS = ['pv', 'load', 'buy', 'sell', 'charge', 'discharge', 'pvToLoad', 'pvToEss', 'pvToGrid', 'gridToLoad', 'essToLoad'];
const pack = e => e && [...FIELDS.map(k => Math.round(e[k])), e.estimated ? 1 : 0];
const unpack = v => v && { ...Object.fromEntries(FIELDS.map((k, i) => [k, v[i]])), estimated: v[FIELDS.length] === 1 };
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

const readAll = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
const writeAll = all => { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* voll oder privat */ } };
export const readArchive = key => (key && readAll()[key]) || {};

/** Dieselbe Anlage unter neuer IP-Adresse? Dann stimmen die gemeinsamen Tage überein. */
function samePlant(a, b) {
  const common = Object.keys(a).filter(d => a[d] && b[d]).slice(-30);
  return common.length >= 5 && common.every(d => [0, 1].every(i => Math.abs(a[d][i] - b[d][i]) <= 50 + a[d][i] * 0.01));
}

/**
 * Holt fehlende Tage bis gestern vom FEMS, monatsweise, damit einzelne Abfragen klein bleiben.
 * @param key Adresse der Anlage; ohne key (Demo) wird nichts gespeichert
 */
export async function syncArchive(client, key, now = new Date()) {
  const days = { ...readArchive(key) }, isNew = !Object.keys(days).length;
  const end = addDays(now, -1), first = addDays(oldestDate(client, now), 1);
  const last = Object.keys(days).sort().at(-1);
  // Die letzten zwei Tage erneut holen: Zähler speichert das FEMS nur stündlich.
  let from = last ? addDays(parse(last), -1) : first;
  if (from < first) from = first;
  while (from <= end) {
    const monthEnd = new Date(from.getFullYear(), from.getMonth() + 1, 0), to = monthEnd < end ? monthEnd : end;
    for (const { time, energy } of await loadPeriods(client, from, to, 'Days', now)) {
      const d = isoDate(time);
      if (energy || !days[d]) days[d] = pack(energy);
    }
    if (key) writeAll({ ...readAll(), [key]: days });
    from = addDays(to, 1);
  }
  if (key && isNew) {
    const all = readAll();
    for (const [other, old] of Object.entries(all)) {
      if (other === key || !samePlant(days, old)) continue;
      for (const [d, v] of Object.entries(old)) days[d] ??= v;
      delete all[other];
      writeAll({ ...all, [key]: days });
    }
  }
  return days;
}

const CHUNK_DAYS = 90;
/**
 * Online braucht es keine Sammlung, denn das Portal kennt die ganze Historie. Für den Vorjahresvergleich
 * holt die App deshalb nur die Tage des Zeitraums und des Vorjahres, die sie noch nicht hat.
 */
export async function loadYears(client, key, from, to, now = new Date()) {
  const days = { ...readArchive(key) }, yesterday = addDays(now, -1), end = to < yesterday ? to : yesterday;
  // Fehlende Werte der letzten Woche kann eine Anlage nach einer Störung noch nachliefern.
  const recent = isoDate(addDays(now, -7)), missing = d => { const k = isoDate(d); return !(k in days) || (!days[k] && k >= recent); };
  for (const back of [0, 1]) {
    const shift = d => new Date(d.getFullYear() - back, d.getMonth(), d.getDate()), last = shift(end);
    for (let a = shift(from); a <= last; a = addDays(a, CHUNK_DAYS)) {
      const need = [];
      for (let i = 0, d = a; i < CHUNK_DAYS && d <= last; d = addDays(a, ++i)) if (missing(d)) need.push(d);
      if (!need.length || need.at(-1) < oldestDate(client, now)) continue;
      for (const { time, energy } of await loadPeriods(client, need[0], need.at(-1), 'Days', now)) days[isoDate(time)] = pack(energy);
      if (key) writeAll({ ...readAll(), [key]: days });
    }
  }
  return days;
}

/** Ergänzt Tage und vollständig gesammelte Monate, die das FEMS nicht mehr kennt. */
export function fillFromArchive(items, unit, days) {
  return items.map(it => {
    if (it.energy) return it;
    if (unit === 'Days') return { ...it, energy: unpack(days[isoDate(it.time)]) ?? null };
    const { time } = it, list = [];
    for (let d = time; d.getMonth() === time.getMonth(); d = addDays(d, 1)) {
      if (!(isoDate(d) in days)) return it;
      list.push(unpack(days[isoDate(d)]));
    }
    return { ...it, energy: sumEnergy(list) };
  });
}
export const archiveStart = days => { const d = Object.keys(days).filter(k => days[k]).sort()[0]; return d ? parse(d) : null; };

/**
 * Vergleicht from bis to mit denselben Kalendertagen des Vorjahres. Gezählt werden nur Tage,
 * die es in beiden Jahren gibt, sonst sähe ein angebrochener Zeitraum immer schlechter aus.
 */
export function compareYears(days, from, to) {
  const now = [], before = [];
  let first = null, last = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const old = new Date(d.getFullYear() - 1, d.getMonth(), d.getDate());
    const a = days[isoDate(d)], b = old.getMonth() === d.getMonth() ? days[isoDate(old)] : null;
    if (!a || !b) continue;
    now.push(unpack(a)); before.push(unpack(b));
    first ??= d; last = d;
  }
  return now.length ? { now: sumEnergy(now), before: sumEnergy(before), first, last, count: now.length } : null;
}
