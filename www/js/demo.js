// Simulierte Anlage (10 kWp, 11 kWh Speicher). Antwortet im selben Format wie ein FEMS,
// einschließlich dessen Eigenheiten. Dient als Demo in der App und als Testgegenstelle.
import { splitPower } from './energy.js';

const STEP = 5 * 60000, DAYS = 450, CAP = 11000, MAX = 5000;
const noise = n => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
const smooth = x => { const i = Math.floor(x), f = x - i; return noise(i) * (1 - f) + noise(i + 1) * f; };
const midnight = (d, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime();
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

export class DemoEdge {
  constructor(now = () => new Date(), fault = false) {
    this.now = now;
    this.fault = fault;
    const start = midnight(now(), -DAYS), n = Math.round((midnight(now(), 8) - start) / STEP);
    this.start = start;
    this.rows = new Array(n);
    let soc = 40;
    // Zählerstände vor Beginn des Archivs, wie bei einer älteren Anlage.
    const c = { pv: 9.4e6, load: 6.1e6, buy: 2.2e6, sell: 5.3e6, charge: 2.1e6, discharge: 1.9e6,
      pvToLoad: 2.2e6, pvToEss: 2.1e6, pvToGrid: 5.1e6, gridToLoad: 2.0e6, essToLoad: 1.9e6 };
    for (let i = 0; i < n; i++) {
      const t = start + i * STEP, d = new Date(t);
      const h = d.getHours() + d.getMinutes() / 60;
      const season = -Math.cos(2 * Math.PI * ((d - new Date(d.getFullYear(), 0, 1)) / 864e5 + 10) / 365);
      const half = 5.9 + 2 * season, x = (h - 12.6) / half;
      const day = Math.floor((t - start) / 864e5);
      const cloud = 0.25 + 0.75 * noise(day + 3) * (0.65 + 0.5 * smooth(i / 5));
      const pv = Math.abs(x) < 1 ? Math.round(9200 * (0.62 + 0.33 * season) * Math.cos(x * Math.PI / 2) ** 1.6 * Math.min(1, cloud)) : 0;
      let load = 230 + 160 * smooth(i / 3)
        + 900 * Math.exp(-((h - 7.2) ** 2) / 0.8) + 1500 * Math.exp(-((h - 12.3) ** 2) / 0.5) * noise(day + 9)
        + 1300 * Math.exp(-((h - 19) ** 2) / 3);
      if (noise(Math.floor(i / 7)) > 0.93 && h > 6 && h < 22) load += 1900;
      load = Math.round(load);
      let ess = Math.max(-MAX, Math.min(MAX, load - pv));
      if (ess < 0 && soc >= 100) ess = 0;
      if (ess > 0 && soc <= 6) ess = 0;
      ess = Math.round(ess);
      soc = Math.max(5, Math.min(100, soc - ess / 12 / CAP * 100));
      const grid = load - pv - ess;
      const f = splitPower({ grid, ess, pv, pvDc: pv });
      for (const k of ['pv', 'load', 'pvToLoad', 'pvToEss', 'pvToGrid', 'gridToLoad', 'essToLoad']) c[k] += f[k] / 12;
      c[grid > 0 ? 'buy' : 'sell'] += Math.abs(grid) / 12;
      c[ess > 0 ? 'discharge' : 'charge'] += Math.abs(ess) / 12;
      this.rows[i] = { pv, load, ess, grid, soc: Math.round(soc), c: { ...c } };
    }
  }

  static POWER = { '_sum/EssSoc': 'soc', '_sum/EssDischargePower': 'ess', '_sum/GridActivePower': 'grid',
    '_sum/ProductionActivePower': 'pv', '_sum/ProductionDcActualPower': 'pv', '_sum/ConsumptionActivePower': 'load' };
  static ENERGY = { '_sum/ProductionActiveEnergy': 'pv', '_sum/ConsumptionActiveEnergy': 'load',
    '_sum/GridBuyActiveEnergy': 'buy', '_sum/GridSellActiveEnergy': 'sell',
    '_sum/EssDcChargeEnergy': 'charge', '_sum/EssDcDischargeEnergy': 'discharge',
    '_sum/ProductionToConsumptionEnergy': 'pvToLoad', '_sum/ProductionToEssEnergy': 'pvToEss',
    '_sum/ProductionToGridEnergy': 'pvToGrid', '_sum/GridToConsumptionEnergy': 'gridToLoad',
    '_sum/EssToConsumptionEnergy': 'essToLoad' };

  #index(t) { return Math.floor((t - this.start) / STEP); }

  live(channels) {
    const r = this.rows[this.#index(this.now().getTime())] ?? this.rows.at(-1);
    const wobble = Math.round((noise(this.now().getTime() / 1000) - 0.5) * 40);
    const v = { ...r, load: r.load + wobble, grid: r.grid + wobble };
    return Object.fromEntries(channels.map(ch => [ch,
      DemoEdge.POWER[ch] ? v[DemoEdge.POWER[ch]] : DemoEdge.ENERGY[ch] ? Math.round(r.c[DemoEdge.ENERGY[ch]]) : ch === '_sum/EssCapacity' ? CAP : this.#state(ch)]));
  }

  /** Zustände: 0 in Ordnung, 2 Warnung, 3 Störung. */
  #state(ch) {
    if (ch === 'batteryInverter0/GridUndervoltage') return this.fault ? 1 : 0;
    if (ch === '_sum/State' || ch === 'batteryInverter0/State') return this.fault ? 3 : 0;
    return /\/State$/.test(ch) ? 0 : null;
  }

  #energy(from, to, channels) {
    const last = Math.min(this.#index(to), this.#index(this.now().getTime())) - 1, first = this.#index(from) - 1;
    return Object.fromEntries(channels.map(ch => {
      const k = DemoEdge.ENERGY[ch];
      if (!k || last < 0 || last <= first) return [ch, null];
      const end = this.rows[last].c[k];
      return [ch, first < 0 ? end : end - this.rows[first].c[k]];
    }));
  }

  /** Wetter passend zur simulierten Anlage, im Format von parseWeather. */
  weather() {
    const out = [], first = this.#index(midnight(this.now(), -35));
    for (let i = first; i + 12 <= this.rows.length; i += 12) {
      const pv = this.rows.slice(i, i + 12).reduce((s, r) => s + r.pv, 0) / 12;
      const direct = pv * 0.07 * noise(i), diffuse = (pv - 9 * direct) / 11;
      out.push({ t: this.start + i * STEP, direct, diffuse });
    }
    return out;
  }

  handle(method, p) {
    if (method === 'subscribeChannels') return {};
    if (method === 'getEdgeConfig') {
      return { components: { _sum: { alias: '' }, battery0: { alias: 'Batterie', properties: { enabled: true } },
        batteryInverter0: { alias: 'Batterie-Wechselrichter', properties: { enabled: true } }, meter9: { alias: 'Alter Zähler', properties: { enabled: false } } } };
    }
    if (method === 'componentJsonApi') {
      return { channels: p.payload.params.componentId !== 'batteryInverter0' ? [] : [
        { id: 'State', text: '', level: null }, { id: 'GridUndervoltage', text: 'Unterspannung im Netz', level: 'FAULT' }, { id: 'FanWarning', text: 'Lüfter prüfen', level: 'WARNING' }] };
    }
    const from = parse(p.fromDate), to = midnight(parse(p.toDate), 1);
    if (method === 'queryHistoricTimeseriesEnergy') return { data: this.#energy(from.getTime(), to, p.channels) };
    const ts = [], data = Object.fromEntries(p.channels.map(c => [c, []]));
    if (method === 'queryHistoricTimeseriesData') {
      const nowI = this.#index(this.now().getTime());
      const n = p.resolution.unit === 'Hours' ? 12 : 1;
      for (let t = from.getTime(); t < to; t += n * STEP) {
        const i = this.#index(t), rows = i < 0 ? [] : this.rows.slice(i, Math.min(i + n, nowI));
        ts.push(new Date(t).toISOString());
        for (const c of p.channels) {
          const k = DemoEdge.POWER[c];
          data[c].push(k && rows.length ? rows.reduce((s, r) => s + r[k], 0) / rows.length : null);
        }
      }
    } else if (method === 'queryHistoricTimeseriesEnergyPerPeriod') {
      const next = d => p.resolution.unit === 'Months'
        ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(midnight(d, 1));
      for (let d = from; d.getTime() < to; d = next(d)) {
        const e = this.#energy(d.getTime(), Math.min(to, next(d).getTime()), p.channels);
        ts.push(d.toISOString());
        for (const c of p.channels) data[c].push(e[c]);
      }
    } else throw new Error(`Unbekannte Methode ${method}`);
    return { timestamps: ts, data };
  }
}

/** Gleiche Schnittstelle wie FemsClient, aber ohne Netzwerk. */
export class DemoClient {
  constructor(channels) { this.list = channels; this.channels = {}; this.onLive = this.onStatus = () => {}; }
  async start() {
    this.edge = new DemoEdge();
    this.onStatus('online');
    const tick = () => { this.channels = this.edge.live(this.list); this.onLive(this.channels); };
    tick();
    this.timer = setInterval(tick, 2000);
  }
  stop() { clearInterval(this.timer); }
  wake() {}
  async watch() {}
  weather() { return this.edge.weather(); }
  async rpc(method, params) { return this.edge.handle(method, params); }
}
