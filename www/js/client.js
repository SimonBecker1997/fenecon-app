// Verbindung zum FEMS über dessen lokale WebSocket-Schnittstelle (OpenEMS JSON-RPC).
// Die App liest ausschließlich: anmelden, Live-Werte abonnieren, Historie abfragen.

export const LIVE_CHANNELS = {
  soc: '_sum/EssSoc',
  ess: '_sum/EssDischargePower',
  essAc: '_sum/EssActivePower',
  grid: '_sum/GridActivePower',
  pv: '_sum/ProductionActivePower',
  load: '_sum/ConsumptionActivePower',
};
export const ENERGY_CHANNELS = {
  pv: '_sum/ProductionActiveEnergy',
  load: '_sum/ConsumptionActiveEnergy',
  buy: '_sum/GridBuyActiveEnergy',
  sell: '_sum/GridSellActiveEnergy',
  chargeDc: '_sum/EssDcChargeEnergy',
  dischargeDc: '_sum/EssDcDischargeEnergy',
  chargeAc: '_sum/EssActiveChargeEnergy',
  dischargeAc: '_sum/EssActiveDischargeEnergy',
  pvToLoad: '_sum/ProductionToConsumptionEnergy',
  pvToEss: '_sum/ProductionToEssEnergy',
  pvToGrid: '_sum/ProductionToGridEnergy',
  gridToLoad: '_sum/GridToConsumptionEnergy',
  essToLoad: '_sum/EssToConsumptionEnergy',
};
export const SUBSCRIBED = [...Object.values(LIVE_CHANNELS), ...Object.values(ENERGY_CHANNELS), '_sum/EssCapacity', '_sum/State'];

const uuid = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g,
  () => (Math.random() * 16 | 0).toString(16));

/** Mögliche Adressen; je nach FEMS-Version läuft die Schnittstelle woanders. */
export function candidateUrls(input) {
  const host = input.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
  if (!host) return [];
  if (/[:/]/.test(host)) return [`ws://${host}`];
  return [`ws://${host}:8085`, `ws://${host}/websocket`, `ws://${host}:8075`];
}

export class AuthError extends Error {}

export class FemsClient {
  constructor({ host, password, WebSocketImpl = globalThis.WebSocket }) {
    this.urls = candidateUrls(host);
    this.password = password;
    this.WS = WebSocketImpl;
    this.pending = new Map();
    this.channels = {};
    this.extra = [];
    this.onLive = () => {};
    this.onStatus = () => {};
    this.count = 0;
    this.retry = 0;
  }

  /** Löst auf, sobald angemeldet; versucht es danach bei Abbrüchen selbstständig erneut. */
  async start() {
    this.stopped = false;
    this.onStatus('connecting');
    try {
      await this.#connectAny();
      this.retry = 0;
      this.onStatus('online');
    } catch (e) {
      this.onStatus(e instanceof AuthError ? 'auth' : 'offline');
      if (!(e instanceof AuthError)) this.#scheduleRetry();
      throw e;
    }
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.watchdog);
    this.ws?.close();
  }

  /** Nach Rückkehr in die App sofort neu verbinden statt auf den Timer zu warten. */
  wake() {
    if (this.stopped || this.connecting) return;
    if (this.ws?.readyState === 1 && Date.now() - this.lastMessage < 15000) return;
    this.retry = 0;
    if (this.ws?.readyState === 1) this.#lost(this.ws);
    clearTimeout(this.timer);
    this.start().catch(() => {});
  }

  #scheduleRetry() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.start().catch(() => {}), Math.min(30000, 1500 * 2 ** this.retry++));
  }

  async #connectAny() {
    this.connecting = true;
    try {
      let last = new Error('Keine Adresse angegeben');
      const urls = this.good ? [this.good, ...this.urls.filter(u => u !== this.good)] : this.urls;
      for (const url of urls) {
        if (this.stopped) throw new Error('Abgebrochen');
        try {
          await this.#connect(url);
          this.good = url;
          return;
        } catch (e) {
          last = e;
          if (e instanceof AuthError) throw e;
        }
      }
      throw last;
    } finally {
      this.connecting = false;
    }
  }

  async #connect(url) {
    const ws = new this.WS(url);
    this.ws = ws;
    try {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('Zeitüberschreitung')), 5000);
        ws.onopen = () => { clearTimeout(t); resolve(); };
        ws.onerror = ws.onclose = () => { clearTimeout(t); reject(new Error('Nicht erreichbar')); };
      });
      ws.onmessage = m => this.#message(m.data);
      ws.onerror = null;
      ws.onclose = () => this.#lost(ws);
      this.lastMessage = Date.now();
      try {
        await this.#request('authenticateWithPassword', { password: this.password });
      } catch (e) {
        throw e.rpc ? new AuthError('Passwort wurde nicht akzeptiert') : e;
      }
      await this.rpc('subscribeChannels', { count: ++this.count, channels: [...SUBSCRIBED, ...this.extra] });
      // Hängende Verbindungen (z. B. nach WLAN-Wechsel) melden kein close.
      clearInterval(this.watchdog);
      this.watchdog = setInterval(() => {
        if (Date.now() - this.lastMessage > 30000) this.#lost(ws);
      }, 5000);
      this.up = true;
    } catch (e) {
      ws.onclose = ws.onerror = ws.onmessage = null;
      ws.close();
      this.#failPending();
      throw e;
    }
  }

  #lost(ws) {
    if (ws !== this.ws) return;
    ws.onclose = ws.onmessage = null;
    ws.close();
    clearInterval(this.watchdog);
    this.#failPending();
    if (!this.up) return;
    this.up = false;
    this.ws = null;
    if (this.stopped) return;
    this.onStatus('offline');
    this.#scheduleRetry();
  }

  #failPending() {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Verbindung getrennt')); }
    this.pending.clear();
  }

  #message(raw) {
    this.lastMessage = Date.now();
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const p = this.pending.get(msg.id);
    if (p) {
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(Object.assign(new Error(msg.error.message || 'Fehler'), { rpc: true }));
      else p.resolve(msg.result);
    } else if (msg.method === 'edgeRpc' && msg.params?.payload?.method === 'currentData') {
      Object.assign(this.channels, msg.params.payload.params);
      this.onLive(this.channels);
    }
  }

  #request(method, params) {
    return new Promise((resolve, reject) => {
      if (this.ws?.readyState !== 1) return reject(new Error('Nicht verbunden'));
      const id = uuid();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('FEMS antwortet nicht'));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  /** Abonniert vorübergehend weitere Kanäle zusätzlich zu den festen. */
  async watch(extra) {
    this.extra = extra;
    await this.rpc('subscribeChannels', { count: ++this.count, channels: [...SUBSCRIBED, ...extra] });
  }

  /** Aufruf an das Gerät; lokal heißt es immer "0". */
  async rpc(method, params) {
    const r = await this.#request('edgeRpc', {
      edgeId: '0', payload: { jsonrpc: '2.0', id: uuid(), method, params },
    });
    if (r.payload?.error) throw new Error(r.payload.error.message);
    return r.payload?.result ?? {};
  }
}
