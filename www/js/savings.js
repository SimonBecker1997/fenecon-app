// Ersparnis in Euro. Beide Preise gibt der Nutzer in ct/kWh ein; Vorgaben gibt es bewusst keine.
const KEY = 'prices';

/** Liest „32,5“ oder „32.5“; null, wenn es kein sinnvoller Preis ist. */
export function parsePrice(text) {
  const s = String(text).trim().replace(',', '.');
  const v = /^\d+(\.\d*)?$/.test(s) ? Number(s) : NaN;
  return v >= 0 && v <= 200 ? v : null;
}
export function loadPrices() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY));
    return Number.isFinite(p?.buy) && Number.isFinite(p?.sell) ? p : null;
  } catch { return null; }
}
export const savePrices = p => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* privat */ } };

/** Euro-Beträge zu Energiesummen in Wh. Vermieden ist, was das Haus ohne Anlage zusätzlich bezogen hätte. */
export function savings(e, { buy, sell }) {
  const euro = (wh, ct) => wh / 1000 * ct / 100;
  const avoided = euro(e.load - e.buy, buy), feedIn = euro(e.sell, sell);
  return { avoided, feedIn, total: avoided + feedIn, cost: euro(e.buy, buy) };
}
export const fmtEuro = v => v == null ? '–' : v.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
