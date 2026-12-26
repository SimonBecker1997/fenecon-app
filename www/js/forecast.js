// Solarprognose und Ladetipp. Reine Rechenlogik plus die Abrufe bei Open-Meteo.
// ChargeForecast.java enthält dieselbe Rechnung für die Benachrichtigung im Hintergrund;
// test/forecast.test.js und ChargeForecastTest.java prüfen beide gegen dieselbe Datei.

const HOUR = 3600000;
export const HISTORY_DAYS = 35;

// ---------- Open-Meteo ----------
async function getJson(url, fetchImpl) {
  const r = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.reason ?? `HTTP ${r.status}`);
  return d;
}
/** Orte zum Suchbegriff; Koordinaten auf etwa 10 km gerundet, mehr braucht die Prognose nicht. */
export async function findPlaces(name, fetchImpl = globalThis.fetch) {
  const d = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=5&language=de&format=json`, fetchImpl);
  const round = v => Math.round(v * 10) / 10, seen = new Set();
  return (d.results ?? []).map(r => ({ name: [r.name, r.admin1, r.country_code].filter(Boolean).join(', '), lat: round(r.latitude), lon: round(r.longitude) }))
    .filter(p => !seen.has(p.name) && seen.add(p.name));
}
export async function fetchWeather(place, fetchImpl = globalThis.fetch) {
  return parseWeather(await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}`
    + `&hourly=direct_radiation,diffuse_radiation&past_days=${HISTORY_DAYS}&forecast_days=7&timeformat=unixtime`, fetchImpl));
}
/** Strahlung ist das Mittel der vorangegangenen Stunde, `t` wird deshalb deren Beginn (ms). */
export function parseWeather(d) {
  return d.hourly.time.map((s, i) => ({ t: s * 1000 - HOUR, direct: d.hourly.direct_radiation[i], diffuse: d.hourly.diffuse_radiation[i] }))
    .filter(w => w.direct != null && w.diffuse != null);
}

// ---------- Modell der Anlage ----------
/** Kleinste Quadrate pv ≈ a·direkt + b·diffus mit a, b ≥ 0; `ridge` zieht zu (a0, b0). */
function solve(rows, a0 = 0, b0 = 0, ridge = 0) {
  let dd = ridge, ff = ridge, df = 0, dp = ridge * a0, fp = ridge * b0;
  for (const r of rows) { dd += r.direct ** 2; ff += r.diffuse ** 2; df += r.direct * r.diffuse; dp += r.direct * r.pv; fp += r.diffuse * r.pv; }
  const det = dd * ff - df * df;
  let a = det > 1e-6 ? (dp * ff - fp * df) / det : 0, b = det > 1e-6 ? (fp * dd - dp * df) / det : 0;
  if (a < 0) { a = 0; b = ff > 0 ? fp / ff : 0; }
  if (b < 0) { b = 0; a = dd > 0 ? dp / dd : 0; }
  return [Math.max(0, a), Math.max(0, b)];
}
const isWeekend = t => [0, 6].includes(new Date(t).getDay()) ? 1 : 0;

/**
 * Lernt je Tagesstunde, wie viel Leistung die Anlage aus direkter und diffuser Strahlung macht.
 * Ausrichtung, Neigung, Größe und Schatten stecken damit in den Faktoren.
 * @param history [{t, pv, load}] Stundenmittel in W, t = Beginn der Stunde (ms)
 * @returns null, wenn weniger als 5 Tage mit Ertrag vorliegen
 */
export function buildModel(history, weather, capacity) {
  const w = new Map(weather.map(x => [x.t, x]));
  const rows = history.filter(h => h.pv != null && w.has(h.t)).map(h => ({ ...w.get(h.t), pv: Math.max(0, h.pv) }))
    .filter(r => r.direct + r.diffuse > 5);
  const days = new Set(rows.filter(r => r.pv > 20).map(r => new Date(r.t).toDateString())).size;
  if (days < 5) return null;
  const [A, B] = solve(rows);
  const direct = [], diffuse = [];
  for (let h = 0; h < 24; h++) {
    // UTC-Stunden, damit die Zeitumstellung den Sonnenstand nicht verschiebt.
    const own = rows.filter(r => new Date(r.t).getUTCHours() === h);
    const energy = own.reduce((s, r) => s + r.direct ** 2 + r.diffuse ** 2, 0) / Math.max(1, own.length);
    const [a, b] = own.length ? solve(own, A, B, energy) : [A, B];
    direct.push(a); diffuse.push(b);
  }
  // Üblicher Verbrauch je Stunde, getrennt nach Werktag und Wochenende. Die höchsten 15 %
  // bleiben weg, damit frühere Autoladungen den Alltag nicht verfälschen.
  const load = [0, 1].map(we => Array.from({ length: 24 }, (_, h) => {
    const at = history.filter(x => x.load != null && new Date(x.t).getHours() === h);
    const same = at.filter(x => isWeekend(x.t) === we), v = (same.length >= 3 ? same : at).map(x => x.load).sort((p, q) => p - q);
    const keep = v.slice(0, Math.max(1, Math.ceil(v.length * 0.85)));
    return v.length ? keep.reduce((s, x) => s + x, 0) / keep.length : 0;
  }));
  return { direct, diffuse, load, capacity: capacity > 0 ? capacity : 0, maxPv: Math.max(...rows.map(r => r.pv)) * 1.2, days };
}

// ---------- Prognose ----------
/** Stundenwerte ab heute 0 Uhr: Ertrag und üblicher Verbrauch in W (= Wh je Stunde). */
export function predict(model, weather, now) {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  return weather.filter(w => w.t >= start.getTime()).map(w => {
    const h = new Date(w.t).getUTCHours();
    return { t: w.t, pv: Math.min(model.maxPv, model.direct[h] * w.direct + model.diffuse[h] * w.diffuse),
      load: model.load[isWeekend(w.t)][new Date(w.t).getHours()] };
  });
}
/**
 * Fasst Tage zusammen. `surplus` ist, was nach Haus und Batterie übrig bleibt. Jeder Tag
 * beginnt vorsichtig mit 20 % Ladestand, der Tipp fällt also eher zu knapp als zu großzügig aus.
 */
export function summarize(hours, capacity) {
  const days = new Map();
  for (const h of hours) {
    const key = new Date(h.t).toDateString();
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(h);
  }
  return [...days.values()].filter(list => list.length >= 20).map(list => {
    let stored = capacity * 0.2, pv = 0, load = 0, surplus = 0;
    const spare = list.map(h => {
      pv += h.pv; load += h.load;
      const net = h.pv - h.load, charge = Math.min(Math.max(0, net), capacity - stored);
      stored = Math.max(capacity * 0.1, stored + (net > 0 ? charge : net));
      const rest = Math.max(0, net - charge);
      surplus += rest;
      return rest;
    });
    const peak = Math.max(...spare), good = i => peak > 0 && spare[i] >= peak * 0.3;
    const first = spare.findIndex((_, i) => good(i)), last = spare.findLastIndex((_, i) => good(i));
    return { t: list[0].t, pv, load, surplus,
      window: first < 0 ? null : [new Date(list[first].t).getHours(), new Date(list[last].t).getHours() + 1] };
  });
}

const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const kwh = wh => `${Math.round(wh / 1000)} kWh`;
/** Empfehlung für morgen; `threshold` in kWh. */
export function chargeTip(days, threshold, now) {
  const next = new Date(now); next.setHours(0, 0, 0, 0); next.setDate(next.getDate() + 1);
  const ahead = days.filter(d => d.t >= next.getTime()).slice(0, 4), tomorrow = ahead[0];
  if (!tomorrow || new Date(tomorrow.t).toDateString() !== next.toDateString()) return null;
  if (tomorrow.surplus >= threshold * 1000) {
    return { good: true, title: 'Morgen lohnt sich das Laden',
      text: `Etwa ${kwh(tomorrow.surplus)} Überschuss erwartet, am besten ${tomorrow.window[0]}–${tomorrow.window[1]} Uhr.` };
  }
  const better = ahead.slice(1).find(d => d.surplus >= threshold * 1000);
  return better
    ? { good: false, title: 'Auto besser noch nicht laden', text: `Morgen nur etwa ${kwh(tomorrow.surplus)} Überschuss. Besser am ${DAYS[new Date(better.t).getDay()]}: etwa ${kwh(better.surplus)}.` }
    : { good: false, title: 'Warten lohnt sich nicht', text: `Morgen etwa ${kwh(tomorrow.surplus)} Überschuss, und auch die Tage danach reichen nicht für eine Solarladung.` };
}
/** Bestes Zeitfenster (höchstens 3 Stunden) für Haushaltsgeräte im Rest des heutigen Tages. */
export function bestWindow(hours, now) {
  const today = hours.filter(h => new Date(h.t).toDateString() === new Date(now).toDateString() && h.t + HOUR > now && h.pv - h.load > 500);
  let best = null;
  for (let i = 0; i < today.length; i++) {
    let sum = 0;
    for (let j = i; j < Math.min(today.length, i + 3) && today[j].t === today[i].t + (j - i) * HOUR; j++) {
      sum += today[j].pv - today[j].load;
      if (!best || sum > best.sum) best = { sum, from: new Date(today[i].t).getHours(), to: new Date(today[j].t).getHours() + 1, power: sum / (j - i + 1) };
    }
  }
  return best;
}
