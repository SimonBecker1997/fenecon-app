// Seite „Prognose“: Ladetipp, Zeitfenster, Verlauf, Wochenausblick und Einstellungen.
import { h } from './dom.js';
import { chart } from './chart.js';
import { loadHourly } from './data.js';
import { HISTORY_DAYS, findPlaces, fetchWeather, buildModel, predict, summarize, chargeTip, bestWindow } from './forecast.js';

const HOUR = 3600000;
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privat */ } };
export const settings = () => ({ place: null, threshold: 10, push: false, hour: 19, ...read('forecast') });
const saveSettings = patch => { const s = { ...settings(), ...patch }; write('forecast', s); return s; };

const android = () => globalThis.Capacitor?.isNativePlatform?.() && globalThis.Capacitor.getPlatform() === 'android';
/** Hält den Hintergrunddienst auf dem Stand der App. */
async function syncNative() {
  const { place, threshold, push, hour } = settings(), model = read('model')?.model;
  if (android()) await globalThis.Capacitor.nativePromise('ChargeTip', 'save', { enabled: Boolean(push && model && place), hour, config: { place, threshold, model } });
}

async function weatherFor(place) {
  const key = `${place.lat},${place.lon}`, old = read('weather'), age = old?.key === key ? Date.now() - old.at : Infinity;
  if (age < HOUR) return old.list;
  try {
    const list = await fetchWeather(place);
    write('weather', { key, at: Date.now(), list });
    return list;
  } catch (e) {
    if (age < 24 * HOUR) return old.list;
    throw e;
  }
}

const RETRY = 10 * 60000;
// Je Verbindung, damit nach einem Wechsel der Anlage nicht das Modell der vorigen herauskommt.
const learning = new WeakMap(), failedAt = new WeakMap();
/** Lernt die Anlage aus ihren Stundenwerten; höchstens einmal gleichzeitig, denn übers Portal kann es dauern. */
function learn(client, weather, key, plant) {
  if (!learning.has(client)) learning.set(client, (async () => {
    const model = buildModel(await loadHourly(client, HISTORY_DAYS), weather, client.channels['_sum/EssCapacity']);
    if (model) { write('model', { key, plant, at: Date.now(), model }); await syncNative().catch(() => {}); }
    return model;
  })().catch(e => { failedAt.set(client, Date.now()); throw e; }).finally(() => learning.delete(client)));
  return learning.get(client);
}

/**
 * Liefert { model, hours, days } oder { missing: 'place' | 'model' }. Das Modell wird bei
 * bestehender Verbindung einmal am Tag neu gelernt; sonst genügt das zuletzt gespeicherte.
 */
export async function loadForecast({ client, demo, online }) {
  const now = Date.now(), { place } = settings();
  let weather, model;
  if (demo) {
    weather = client.weather();
    model = buildModel(await loadHourly(client, HISTORY_DAYS), weather, client.channels['_sum/EssCapacity']);
  } else {
    if (!place) return { missing: 'place' };
    weather = await weatherFor(place);
    // Im Heimnetz hat die Anlage keinen Namen. Ein dort gelerntes Modell gilt deshalb auch online, nur zwei
    // verschiedene Anlagen eines Portal-Kontos dürfen sich keins teilen.
    const plant = client.edge?.id ?? null;
    const key = `${place.lat},${place.lon}`, saved = read('model');
    model = saved?.key === key && (!saved.plant || !plant || saved.plant === plant) ? saved.model : null;
    if (online && (!model || now - saved.at > 20 * HOUR)) {
      if (!client.portal) {
        try { model = await learn(client, weather, key, plant) ?? model; } catch (e) { if (!model) throw e; }
      } else if (now - (failedAt.get(client) ?? 0) > RETRY) {
        // Mit einem brauchbaren Modell nicht auf das Portal warten; das neue zählt ab dem nächsten Öffnen.
        const fresh = learn(client, weather, key, plant);
        if (model) fresh.catch(() => {}); else model = await fresh;
      } else if (!model) throw new Error('Portal antwortet nicht');
    }
  }
  if (!model) return { missing: 'model' };
  const hours = predict(model, weather, now);
  return { model, hours, days: summarize(hours, model.capacity) };
}

const kwh = wh => `${(wh / 1000).toLocaleString('de-DE', { maximumFractionDigits: wh < 10000 ? 1 : 0 })} kWh`;
const dayName = (t, opt) => new Intl.DateTimeFormat('de-DE', opt).format(t);

/** Kurzfassung für die Startseite. */
export async function forecastTeaser(ctx) {
  const f = await loadForecast(ctx).catch(() => null);
  const tomorrow = f?.days?.[1];
  if (!tomorrow) return null;
  return h('a.card_teaser', { href: '#forecast' }, h('span', null, `Morgen etwa ${kwh(tomorrow.pv)} Solarstrom`),
    h('b', null, chargeTip(f.days, settings().threshold, Date.now())?.title ?? 'Zur Prognose'));
}

export async function renderForecast(main, ctx, isCurrent) {
  const redraw = () => renderForecast(main, ctx, isCurrent);
  if (!main.querySelector('#forecast')) main.replaceChildren(h('div', { id: 'forecast' }, h('div.card_empty', null, 'Prognose wird berechnet …')));
  const box = main.querySelector('#forecast');
  let f, failed;
  try { f = await loadForecast(ctx); } catch (e) { failed = e; }
  if (!isCurrent()) return;
  box.replaceChildren();
  const s = settings();
  if (failed) box.append(h('div.card_empty', null, 'Die Prognose ist gerade nicht verfügbar. Bitte später noch einmal öffnen.'));
  else if (f.missing === 'model') {
    box.append(h('div.card_empty', null, ctx.online
      ? 'Noch zu wenig Daten: Die App braucht mindestens fünf Tage mit Solarertrag, um deine Anlage kennenzulernen.'
      : 'Die App lernt deine Anlage kennen, sobald eine Verbindung besteht.'));
  } else if (!f.missing) results(box, f, s);
  box.append(...forms(s, ctx, redraw, f?.missing === 'place'));
}

function results(box, f, s) {
  const now = Date.now(), tip = chargeTip(f.days, s.threshold, now), win = bestWindow(f.hours, now);
  if (tip) box.append(h('div.card_advice', null, h('div.tile-label', null, 'Auto laden'), h('div.advice-title', null, tip.title), h('p', null, tip.text)));
  box.append(h('div.card_advice', null, h('div.tile-label', null, 'Bestes Zeitfenster heute'),
    h('div.advice-title', null, win ? `${win.from}–${win.to} Uhr` : 'Heute kein Überschuss mehr'),
    win ? h('p', null, `Dann sind im Schnitt etwa ${(win.power / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} kW übrig, gut für Wasch- oder Spülmaschine.`) : null));

  const two = f.hours.slice(0, 48), time = i => dayName(two[i].t, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  add(box, { title: 'Heute und morgen', kind: 'line', unit: 'kW', count: two.length, label: time,
    ticks: two.flatMap((x, i) => i % 12 ? [] : [{ i, text: i % 24 ? '12:00' : dayName(x.t, { weekday: 'long' }) }]),
    series: [{ name: 'Solarprognose', color: 'var(--pv)', values: two.map(x => x.pv / 1000) }, { name: 'Üblicher Verbrauch', color: 'var(--home)', values: two.map(x => x.load / 1000) }] });
  const d = f.days, name = i => dayName(d[i].t, { weekday: 'long', day: 'numeric', month: 'long' });
  add(box, { title: 'Nächste Tage', kind: 'group', unit: 'kWh', count: d.length, label: name, ticks: d.map((x, i) => ({ i, text: dayName(x.t, { weekday: 'short' }) })),
    series: [{ name: 'Solarertrag', color: 'var(--pv)', values: d.map(x => x.pv / 1000) }, { name: 'Überschuss', color: 'var(--net)', values: d.map(x => x.surplus / 1000) }] });
  box.append(h('p.hint', null, `Gelernt aus ${f.model.days} Tagen deiner Anlage. Überschuss ist, was nach Haus und Batterie übrig bleibt.`
    + `${f.model.capacity ? '' : ' Die Batteriegröße ist nicht bekannt, der Überschuss fällt deshalb eher zu hoch aus.'} Wetterprognosen können danebenliegen.`));
}
function add(box, o) {
  const plot = h('div'), f = v => v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  box.append(h('div.card', null, h('h2', null, o.title), plot,
    h('div.legend', null, ...o.series.map(s => h('span', null, h('i', { style: `background:${s.color}` }), s.name))),
    h('details', null, h('summary', null, 'Als Tabelle'), h('div.scroll', null, h('table', null,
      h('thead', null, h('tr', null, h('th', null, o.unit), ...o.series.map(s => h('th', null, s.name)))),
      h('tbody', null, ...Array.from({ length: o.count }, (_, i) => h('tr', null, h('td', null, o.label(i)), ...o.series.map(s => h('td', null, f(s.values[i])))))))))));
  chart(plot, o);
}

function forms(s, ctx, redraw, first) {
  const note = h('p.hint', { role: 'status' }, 'Nur die grob gerundeten Koordinaten gehen an den Wetterdienst Open-Meteo, keine Anlagendaten.');
  const input = h('input', { id: 'place', value: s.place?.name ?? '', placeholder: 'z. B. Deggendorf', autocomplete: 'off', required: true });
  const hits = h('div');
  const place = h('form.card_setup', { onsubmit: async e => {
    e.preventDefault();
    hits.replaceChildren();
    note.textContent = 'Suche …';
    try {
      const found = await findPlaces(input.value.trim());
      note.textContent = found.length ? 'Welcher Ort ist es?' : 'Nichts gefunden. Bitte den Ortsnamen statt der Postleitzahl eingeben.';
      hits.append(...found.map(p => h('button.btn_alt', { type: 'button', onclick: () => { saveSettings({ place: p }); redraw(); } }, p.name)));
    } catch { note.textContent = 'Die Ortssuche ist gerade nicht erreichbar.'; }
  } }, first ? h('h2', null, 'Wo steht deine Anlage?') : null, h('label', { for: 'place' }, 'Ort der Anlage'), input, h('button.btn_alt', { type: 'submit' }, 'Ort suchen'), hits, note);
  if (first) return [place];
  if (ctx.demo) return [h('p.hint', null, 'In der Demo stammen auch die Wetterdaten aus der Simulation.')];

  const status = h('p.hint', { role: 'status' });
  const change = async patch => {
    const before = settings();
    saveSettings(patch);
    try { await syncNative(); return true; } catch (e) {
      saveSettings({ push: false });
      status.textContent = e.code === 'PERMISSION' ? 'Benachrichtigungen sind für diese App ausgeschaltet. Bitte in den Android-Einstellungen erlauben.' : 'Das Einrichten hat nicht geklappt.';
      return before.push === settings().push;
    }
  };
  const limit = h('input', { id: 'limit', type: 'number', min: 1, max: 100, inputmode: 'numeric', value: s.threshold,
    onchange: async e => { const v = Math.min(100, Math.max(1, Math.round(Number(e.target.value)) || 10)); await change({ threshold: v }); redraw(); } });
  const parts = [h('h2', null, 'Ladetipp'), h('label', { for: 'limit' }, 'Laden lohnt sich ab (kWh Überschuss)'), limit];
  if (android()) {
    const hour = h('select', { id: 'hour', onchange: e => change({ hour: Number(e.target.value) }) },
      ...Array.from({ length: 24 }, (_, i) => h('option', { value: i, selected: i === s.hour }, `${i}:00 Uhr`)));
    const push = h('input', { id: 'push', type: 'checkbox', checked: s.push, onchange: async e => {
      status.textContent = '';
      await change({ push: e.target.checked });
      e.target.checked = settings().push;
      if (settings().push) status.textContent = 'Eingeschaltet. Android kann die Nachricht etwas später zustellen.';
    } });
    parts.push(h('label.check', { for: 'push' }, push, 'Jeden Abend benachrichtigen'), h('label', { for: 'hour' }, 'Uhrzeit'), hour,
      h('button.btn_alt', { type: 'button', onclick: async () => {
        status.textContent = 'Sende …';
        saveSettings({ push: true }); push.checked = true;
        if (!await change({ push: true }) || !settings().push) { push.checked = false; return; }
        try { await globalThis.Capacitor.nativePromise('ChargeTip', 'test', {}); status.textContent = 'Gesendet und eingeschaltet.'; } catch { status.textContent = 'Der Test hat nicht geklappt. Hat das Handy Internet?'; }
      } }, 'Jetzt testen'), status);
  } else parts.push(h('p.hint', null, 'Benachrichtigungen gibt es vorerst nur in der Android-App.'));
  return [h('div.card_setup', null, ...parts), place];
}
