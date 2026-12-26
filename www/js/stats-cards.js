// Karten der Statistikseite: Ersparnis in Euro und Vergleich zum Vorjahr.
import { h } from './dom.js';
import { autarky, fmtPercent } from './energy.js';
import { parsePrice, loadPrices, savePrices, savings, fmtEuro } from './savings.js';

/** Zeigt die Ersparnis oder, solange Preise fehlen, das Eingabefeld dafür. */
export function savingsCard(energy, onChange) {
  const prices = loadPrices();
  const field = (id, label, v, example) => [h('label', { for: id }, label),
    h('input', { id, inputmode: 'decimal', autocomplete: 'off', required: true, placeholder: example, value: v == null ? '' : String(v).replace('.', ',') })];
  const error = h('p.error', { role: 'alert' });
  const form = h('form.setup_prices', { onsubmit: e => {
    e.preventDefault();
    const buy = parsePrice(form.querySelector('#price-buy').value), sell = parsePrice(form.querySelector('#price-sell').value);
    if (buy == null || sell == null) { error.textContent = 'Bitte beide Preise in Cent eingeben, zum Beispiel 32,5.'; return; }
    savePrices({ buy, sell });
    onChange();
  } },
  ...field('price-buy', 'Strompreis (ct/kWh)', prices?.buy, 'steht auf der Stromrechnung'),
  ...field('price-sell', 'Einspeisevergütung (ct/kWh)', prices?.sell, '0, wenn du keine bekommst'),
  error, h('button.btn_alt', { type: 'submit' }, 'Speichern'));
  if (!prices) return h('div.card', null, h('h2', null, 'Ersparnis in Euro'),
    h('p.hint', null, 'Mit deinen Preisen rechnet die App aus, was die Anlage einbringt. Sie bleiben auf dem Handy.'), form);
  const s = savings(energy, prices), line = (name, v) => h('li', null, h('span', null, name), h('b', null, fmtEuro(v)));
  return h('div.card', null, h('div.tile-label', null, 'Ersparnis'), h('div.tile-value', null, fmtEuro(s.total)),
    h('ul.list_money', null, line('Nicht gekaufter Strom', s.avoided), line('Einspeisevergütung', s.feedIn), line('Bezahlter Netzstrom', s.cost)),
    h('p.hint', null, 'Gerechnet mit deinen jetzigen Preisen, ohne Grundgebühr und Anschaffungskosten.'),
    h('details', null, h('summary', null, 'Preise ändern'), form));
}

/** @param c Ergebnis von compareYears oder null */
export function compareCard(c) {
  const box = (...kids) => h('div.card', null, h('h2', null, 'Vergleich zum Vorjahr'), ...kids);
  if (!c) return box(h('p.hint', null, 'Für diesen Zeitraum gibt es keine Werte aus dem Vorjahr. Das FEMS speichert rund 15 Monate; ab jetzt hebt die App die Tageswerte selbst auf.'));
  const prices = loadPrices(), y = c.last.getFullYear(), day = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' });
  const wh = v => (v / 1000).toLocaleString('de-DE', { maximumFractionDigits: 0 });
  const change = (a, b) => b > 0 ? `${a >= b ? '+' : '−'}${Math.abs(Math.round(100 * (a - b) / b))} %` : '–';
  const rows = [['Erzeugt', 'pv'], ['Verbraucht', 'load'], ['Netzbezug', 'buy'], ['Eingespeist', 'sell']]
    .map(([name, k]) => [name, wh(c.now[k]), wh(c.before[k]), change(c.now[k], c.before[k])]);
  const a = autarky(c.now), b = autarky(c.before);
  if (a != null && b != null) {
    const diff = Math.round(a) - Math.round(b);
    rows.push(['Autarkie', fmtPercent(a), fmtPercent(b), `${diff < 0 ? '−' : '+'}${Math.abs(diff)} Pkt.`]);
  }
  if (prices) {
    const [p, q] = [c.now, c.before].map(e => savings(e, prices).total);
    rows.push(['Ersparnis', fmtEuro(p), fmtEuro(q), change(p, q)]);
  }
  const span = c.count === 1 ? day.format(c.first) : `${day.format(c.first)} – ${day.format(c.last)}`;
  return box(h('div.tile-label', { style: 'margin:-8px 0 8px' }, span), h('div.scroll', null, h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'kWh'), h('th', null, String(y)), h('th', null, String(y - 1)), h('th', null, 'Änderung'))),
    h('tbody', null, ...rows.map(r => h('tr', null, ...r.map(x => h('td', null, x))))))),
  h('p.hint', null, `Verglichen werden ${c.count === 1 ? 'nur 1 Tag' : `${c.count} Tage`}, für die es Werte aus beiden Jahren gibt. Heute zählt noch nicht mit.`));
}
