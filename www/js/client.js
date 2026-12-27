// Verbindung zum FEMS über dessen WebSocket-Schnittstelle (OpenEMS JSON-RPC), entweder direkt
// im Heimnetz oder über das FENECON-Portal. Beide sprechen dasselbe Protokoll; das Portal kennt
// zusätzlich Benutzerkonten und mehrere Anlagen. Seine Schnittstelle ist nicht dokumentiert.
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
export const SUBSCRIBED = [...Object.values(LIVE_CHANNELS), ...Object.values(ENERGY_CHANNELS), '_sum/EssCapacity'];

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

export const PORTAL_URL = 'wss://portal.fenecon.de/openems-backend-ui2';
const AUTH_FAILED = 1003;
const EDGES_PER_PAGE = 20;
export const MAX_EDGES = 100;

/** Anlage aus der Antwort des Portals; `since` ist der Monat der Inbetriebnahme. */
const toEdge = e => ({ id: e.id, name: e.comment || e.id, role: e.role, online: e.isOnline !== false,
  since: /^\d{4}-\d{2}/.test(e.firstSetupProtocol ?? '') ? `${e.firstSetupProtocol.slice(0, 7)}-01` : null });

export class FemsClient {
  /**
   * Heimnetz: { host, password }. Portal: { portal: true } mit { username, password } für die
   * erste Anmeldung oder { token }, dazu `edge`, sobald die Anlage feststeht.
   */
  constructor({ host, password, portal = false, username, token, edge, url = PORTAL_URL, WebSocketImpl = globalThis.WebSocket }) {
    this.portal = portal;
    this.urls = portal ? [url] : candidateUrls(host);
    // Leerzeichen und Großschreibung behandelt die Anmeldeseite des Portals genauso.
    this.username = username?.trim().toLowerCase();
    this.password = portal ? password?.trim() : password;
    this.token = token;
    this.edge = edge ?? null;
    this.edgeOnline = true;
    this.WS = WebSocketImpl;
    this.pending = new Map();
    this.channels = {};
    this.onLive = () => {};
    this.onStatus = () => {};
    this.count = 0;
    this.retry = 0;
  }

  /** Ab wann es Daten geben kann; im Heimnetz begrenzt das Archiv des FEMS, siehe data.js. */
  get since() {
    if (!this.portal) return undefined;
    const [y, m] = (this.edge?.since ?? '2014-01').split('-').map(Number);
    return new Date(y, m - 1, 1);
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
        const t = setTimeout(() => reject(new Error('Zeitüberschreitung')), this.portal ? 10000 : 5000);
        ws.onopen = () => { clearTimeout(t); resolve(); };
        ws.onerror = ws.onclose = () => { clearTimeout(t); reject(new Error('Nicht erreichbar')); };
      });
      ws.onmessage = m => this.#message(m.data);
      ws.onerror = null;
      ws.onclose = () => this.#lost(ws);
      this.lastMessage = Date.now();
      await this.#login();
      if (this.portal && !this.edge) {
        this.edges = await this.listEdges();
        if (this.edges.length === 1) this.edge = this.edges[0];
      }
      if (!this.portal || this.edge) await this.#subscribe();
      clearInterval(this.watchdog);
      this.watchdog = setInterval(() => this.#watch(ws), 5000);
      this.up = true;
    } catch (e) {
      ws.onclose = ws.onerror = ws.onmessage = null;
      ws.close();
      this.#failPending();
      throw e;
    }
  }

  async #login() {
    try {
      const r = this.token ? await this.#request('authenticateWithToken', { token: this.token })
        : await this.#request('authenticateWithPassword', this.portal ? { username: this.username, password: this.password } : { password: this.password });
      this.user = r.user ?? null;
      if (this.portal) { this.token = r.token; this.password = null; }
    } catch (e) {
      // Das Portal meldet auch eigene Störungen als Fehler. Die dürfen niemanden ausloggen.
      if (e.rpc && (!this.portal || e.code === AUTH_FAILED)) throw new AuthError('Anmeldung wurde nicht akzeptiert');
      throw e;
    }
  }

  async #subscribe() {
    if (this.portal) await this.#request('subscribeEdges', { edges: [this.edge.id] });
    await this.rpc('subscribeChannels', { count: ++this.count, channels: SUBSCRIBED });
    // Erst danach, denn das Portal schickt sofort die letzten bekannten Werte, auch von einer Anlage ohne Verbindung.
    if (this.portal) await this.#checkEdge();
  }

  /** Fragt das Portal, ob die Anlage gerade mit ihm verbunden ist. */
  async #checkEdge() {
    const r = await this.#request('getEdge', { edgeId: this.edge.id });
    this.#setEdgeOnline(r.edge?.isOnline !== false);
  }

  #setEdgeOnline(value) {
    if (this.edgeOnline === value) return;
    this.edgeOnline = value;
    if (this.up) this.onStatus('online');
  }

  /** Hängende Verbindungen (z. B. nach WLAN-Wechsel) melden kein close. */
  #watch(ws) {
    if (Date.now() - this.lastMessage <= 30000 || this.checking) return;
    if (!this.portal || !this.edge) return this.#lost(ws);
    // Ist die Anlage offline, schweigt auch das Portal. Tot ist die Verbindung erst, wenn es nicht mehr antwortet.
    this.checking = true;
    this.#checkEdge().catch(e => { if (!e.rpc) this.#lost(ws); }).finally(() => { this.checking = false; });
  }

  /** Anlagen des Portal-Kontos. */
  async listEdges() {
    const out = [];
    for (let page = 0; page < MAX_EDGES / EDGES_PER_PAGE; page++) {
      const { edges = [] } = await this.#request('getEdges', { page, limit: EDGES_PER_PAGE, searchParams: {} });
      out.push(...edges.map(toEdge));
      if (edges.length < EDGES_PER_PAGE) break;
    }
    return out;
  }

  async selectEdge(edge) {
    this.edge = edge;
    this.channels = {};
    await this.#subscribe();
  }

  /** Macht das Sitzungstoken im Portal ungültig und trennt; ohne Verbindung bleibt es beim Trennen. */
  async logout() {
    const ws = this.ws;
    const done = this.portal && this.up ? this.#request('logout', {}).catch(() => {}) : null;
    await Promise.race([done, new Promise(r => setTimeout(r, 3000))]);
    if (ws === this.ws) this.stop();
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
      if (msg.error) p.reject(Object.assign(new Error(msg.error.message || 'Fehler'), { rpc: true, code: msg.error.code }));
      else p.resolve(msg.result);
    } else if (msg.method === 'edgeRpc' && msg.params?.payload?.method === 'currentData') {
      Object.assign(this.channels, msg.params.payload.params);
      if (this.portal) this.#setEdgeOnline(true);
      this.onLive(this.channels);
    }
  }

  #request(method, params) {
    return new Promise((resolve, reject) => {
      if (this.ws?.readyState !== 1) return reject(new Error('Nicht verbunden'));
      const id = uuid();
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Keine Antwort'));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  /** Aufruf an die Anlage; im Heimnetz heißt sie immer "0". */
  async rpc(method, params) {
    const r = await this.#request('edgeRpc', {
      edgeId: this.portal ? this.edge.id : '0', payload: { jsonrpc: '2.0', id: uuid(), method, params },
    });
    if (r.payload?.error) throw new Error(r.payload.error.message);
    return r.payload?.result ?? {};
  }
}
