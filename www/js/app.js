import { h } from './dom.js';
import { FemsClient, AuthError, LIVE_CHANNELS, SUBSCRIBED } from './client.js';
import { DemoClient } from './demo.js';
import { loadDay, loadPeriods, lifetimeEnergy, oldestDate, isoDate, addDays } from './data.js';
import { sumEnergy, autarky, selfUse, fmtPower, fmtEnergy, fmtPercent } from './energy.js';
import { renderForecast, forecastTeaser } from './forecast-page.js';
import { syncArchive, readArchive, loadYears, fillFromArchive, archiveStart, compareYears } from './archive.js';
import { loadAccounts, saveAccount, activate, removeAccount, isReady } from './accounts.js';
import { accountDialog, edgeList, KINDS } from './account-dialog.js';
import { savingsCard, compareCard } from './stats-cards.js';
import { loadPrices, savings, fmtEuro } from './savings.js';
import { localAddresses, findFems } from './scan.js';
import { findUpdate, installUpdate } from './update.js';
import { chart, ring } from './chart.js';

// ---------- Hilfen ----------
const app = document.getElementById('app');
const NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  live: 'M13 3 5 14h6l-1 7 8-11h-6z',
  use: 'M4 11 12 4l8 7M6 10v10h12V10M10 20v-6h4v6',
  make: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5',
  stats: 'M4 20h16M7 20v-7M12 20V5M17 20v-10',
  forecast: 'M8 5V3M4 9H2M3.8 4.8 5 6M11.5 6 13 4.8M5 11a3.5 3.5 0 1 1 6-3.5M9 20a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.5 1.5A3.3 3.3 0 0 1 18.5 20z',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4.5 20.5c.8-3.6 3.8-5.5 7.5-5.5s6.7 1.9 7.5 5.5',
  prev: 'm14 6-6 6 6 6', next: 'm10 6 6 6-6 6',
  grid: 'M8 21 11 3h2l3 18M5 8h14M6 8v2M18 8v2M9.7 12h4.6M8.8 17l5.5-5M15.2 17l-5.5-5',
  batt: 'M7 6h10v15H7zM10 3h4v3h-4zM10 17h4M10 13.5h4',
};
function icon(name) {
  const e = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  e.setAttribute('class', 'icon'); e.setAttribute('viewBox', '0 0 24 24'); e.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', ICONS[name]);
  e.append(p);
  return e;
}
const value = ([v, u], tag = 'b') => h(tag, null, v, h('small', null, ` ${u}`));
const dateFmt = (o) => new Intl.DateTimeFormat('de-DE', o);
const F = {
  day: dateFmt({ weekday: 'short', day: 'numeric', month: 'long' }),
  dayYear: dateFmt({ day: 'numeric', month: 'long', year: 'numeric' }),
  month: dateFmt({ month: 'long', year: 'numeric' }), mon: dateFmt({ month: 'short' }),
  monYear: dateFmt({ month: 'short', year: '2-digit' }), time: dateFmt({ hour: '2-digit', minute: '2-digit' }),
};
const COLOR = { pv: 'var(--pv)', home: 'var(--home)', batt: 'var(--batt)', net: 'var(--net)' };

// ---------- Zustand ----------
let client = null, status = 'connecting', demo = false;
let period = 'day', anchor = new Date(), renderToken = 0, todayTotal = null, homeTimer, scanning = null;
let days = {}, syncing = null, cache = new Map();
const TABS = { live: 'Aktuell', use: 'Verbrauch', make: 'Erzeugung', stats: 'Statistik', forecast: 'Prognose' };
const tab = () => TABS[location.hash.slice(1)] ? location.hash.slice(1) : 'live';

/** Schlüssel für die gesammelten Tageswerte; in der Demo wird nichts gespeichert. */
const plantKey = () => demo ? null : client.portal ? client.edge?.id : loadAccounts().local?.host;

function attach(c, isDemo) {
  client?.stop();
  client = c; demo = isDemo; todayTotal = null;
  days = readArchive(plantKey()); syncing = null; cache = new Map();
  c.onLive = () => { if (client === c && tab() === 'live') paintLive(); };
  c.onStatus = st => {
    if (client !== c) return;
    const wasOffline = status !== 'online';
    status = st;
    if (st === 'auth') {
      c.stop();
      if (!c.portal) { setup('local', 'Das FEMS hat das gespeicherte Passwort nicht angenommen.'); return; }
      saveAccount('online', { ...loadAccounts().online, token: null });
      setup('online', 'Deine Anmeldung ist abgelaufen. Bitte melde dich neu an.');
      return;
    }
    if (st === 'online' && c.portal && c.edge) rememberOnline(c);
    if (st === 'online' && wasOffline) collect();
    if (!document.querySelector('nav')) return;
    paintStatus();
    if (st === 'online' && wasOffline) render();
  };
}

/** Merkt sich Sitzung und Anlage, aber nie das Passwort. */
const rememberOnline = c => saveAccount('online', { username: c.username ?? loadAccounts().online?.username, name: c.user?.name, token: c.token, edge: c.edge });

/** Öffnet einen gespeicherten Zugang. */
function open(kind) {
  const account = activate(kind)[kind];
  status = 'connecting';
  attach(new FemsClient({ ...account, portal: kind === 'online' }), false);
  start();
  client.start().catch(() => {});
}

function logout() {
  const c = client, kind = demo ? null : c.portal ? 'online' : 'local';
  client = null; status = 'offline';
  if (kind === 'online') c.logout(); else c.stop();
  if (kind) { removeAccount(kind); setup(kind); return; }
  const saved = loadAccounts();
  if (isReady(saved, saved.active)) open(saved.active); else setup();
}

/**
 * Sammelt fehlende Tageswerte; läuft höchstens einmal gleichzeitig und bei Fehlern später erneut.
 * Nur im Heimnetz, denn online reicht die Historie ohnehin bis zur Inbetriebnahme zurück.
 */
function collect() {
  const c = client;
  if (c.portal) return Promise.resolve();
  syncing ??= syncArchive(c, plantKey())
    .then(d => { if (c === client) days = d; })
    .catch(() => { if (c === client) { days = readArchive(plantKey()); syncing = null; } });
  return syncing;
}

/** Das Portal braucht oft Sekunden für eine Antwort. Beim Wechsel zwischen den Seiten lädt die App deshalb nicht alles neu. */
function cached(c, key, maxAge, load) {
  if (!c.portal) return load();
  const hit = cache.get(key), store = cache;
  if (hit && Date.now() - hit.at < maxAge) return hit.data;
  const data = load();
  store.set(key, { at: Date.now(), data });
  data.catch(() => store.delete(key));
  return data;
}

// ---------- Einrichtung ----------
function setup(kind, message) {
  scanning?.abort();
  clearInterval(homeTimer);
  const saved = loadAccounts();
  kind ??= saved.active ?? (saved.online && !saved.local ? 'online' : 'local');
  const form = (kind === 'online' ? onlineForm : localForm)(saved, message);
  form.append(h('button.btn_alt', { type: 'button', onclick: async () => {
    const c = new DemoClient(SUBSCRIBED);
    attach(c, true);
    await c.start();
    start();
  } }, 'Demo mit Beispieldaten'));
  if (client && status !== 'auth') form.append(h('button.btn_alt', { type: 'button', onclick: start }, 'Zurück'));
  app.replaceChildren(h('div.setup', null, h('h1', null, 'Anmelden'),
    h('div.seg', { role: 'group', 'aria-label': 'Verbindungsart', style: 'margin:16px 0 12px' }, ...Object.entries(KINDS).map(([k, name]) =>
      h('button', { type: 'button', 'aria-pressed': String(k === kind), onclick: () => { if (k !== kind) setup(k); } }, name))),
    h('div.card', null, form)));
}

function onlineForm(saved, message) {
  const account = saved.online ?? {};
  const mail = h('input', { id: 'mail', inputmode: 'email', value: account.username ?? '', autocomplete: 'username', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', required: true });
  const pass = h('input', { id: 'pass', type: 'password', autocomplete: 'current-password', required: true });
  const error = h('p.error', { role: 'alert' }, message ?? '');
  const go = h('button.btn', { type: 'submit' }, 'Anmelden');
  const idle = () => { go.disabled = false; go.textContent = 'Anmelden'; };
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    go.disabled = true; go.textContent = 'Melde an …'; error.textContent = '';
    const c = new FemsClient({ portal: true, username: mail.value, password: pass.value });
    // Wer die Seite inzwischen verlassen hat, soll nicht nachträglich angemeldet werden.
    const left = () => !form.isConnected && (c.logout(), true);
    const finish = () => { status = 'online'; attach(c, false); rememberOnline(c); start(); };
    try {
      await c.start();
      const before = c.username === account.username && c.edges.find(x => x.id === account.edge?.id);
      if (!c.edge && before) await c.selectEdge(before);
      if (left()) return;
      if (c.edge) { finish(); return; }
      if (!c.edges.length) { c.logout(); error.textContent = 'Zu diesem Konto gehört keine Anlage.'; idle(); return; }
      chooseEdge(c, c.edges, async edge => { await c.selectEdge(edge); finish(); });
    } catch (err) {
      c.stop();
      error.textContent = err instanceof AuthError ? 'E-Mail oder Passwort stimmt nicht.' : 'Das FENECON-Portal antwortet nicht. Hat das Handy Internet?';
      idle();
    }
  } },
  h('label', { for: 'mail' }, 'E-Mail'), mail,
  h('label', { for: 'pass' }, 'Passwort'), pass,
  h('p.hint', null, 'Dieselben Zugangsdaten wie auf portal.fenecon.de. Die App speichert nur die Anmeldung, nicht dein Passwort.'),
  error, go);
  if (isReady(saved, 'online') && !client?.portal) form.prepend(h('button.btn_first', { type: 'button', onclick: () => open('online') }, `Weiter als ${account.name || account.username}`));
  return form;
}

/** Zeigt die Anlagen des Kontos; `use` erhält die gewählte. */
function chooseEdge(c, edges, use, back) {
  const error = h('p.error', { role: 'alert' });
  const list = edgeList(edges, async edge => {
    list.querySelectorAll('button').forEach(b => { b.disabled = true; });
    try { await use(edge); } catch {
      error.textContent = 'Die Anlage lässt sich gerade nicht öffnen. Bitte noch einmal versuchen.';
      list.querySelectorAll('button').forEach(b => { b.disabled = false; });
    }
  });
  app.replaceChildren(h('div.setup', null, h('h1', null, 'Anlage wählen'), h('div.card', { style: 'margin-top:16px' },
    h('p.hint', { style: 'margin-top:0' }, 'Zu deinem Konto gehören mehrere Anlagen.'), list, error,
    h('button.btn', { type: 'button', onclick: back ?? (() => { c.logout(); setup('online'); }) }, back ? 'Zurück' : 'Abbrechen'))));
}
async function switchEdge() {
  const c = client, box = h('div.card_empty', null, 'Anlagen werden geladen …');
  clearInterval(homeTimer);
  document.getElementById('main').replaceChildren(box);
  try {
    const edges = await c.listEdges();
    if (c !== client || !box.isConnected) return;
    chooseEdge(c, edges, edge => { saveAccount('online', { ...loadAccounts().online, edge }); open('online'); }, start);
  } catch { box.textContent = 'Die Anlagen lassen sich gerade nicht laden.'; }
}

function localForm(accounts, message) {
  const saved = accounts.local ?? {};
  // Läuft die App im Browser auf einem Server im Heimnetz, ist dessen Name keine sinnvolle Vorgabe.
  const host = h('input', { id: 'host', value: saved.host ?? '', placeholder: 'z. B. 192.168.178.50', inputmode: 'url', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false', required: true });
  const pass = h('input', { id: 'pass', type: 'password', value: saved.password ?? 'user', autocomplete: 'off' });
  const error = h('p.error', { role: 'alert' }, message ?? '');
  const go = h('button.btn', { type: 'submit' }, 'Verbinden');
  const found = h('p.hint', { role: 'status' }, 'Steht in der Geräteliste deines Routers, meist als „fems…“.');
  const search = h('button.btn_alt', { type: 'button', onclick: () => scanning ? scanning.abort() : runSearch() }, 'Automatisch suchen');
  async function runSearch() {
    const mine = scanning = new AbortController();
    search.textContent = 'Suche abbrechen';
    found.textContent = 'Suche startet …';
    let text;
    try {
      const ips = await localAddresses();
      if (!ips.length) text = globalThis.Capacitor?.isNativePlatform?.()
        ? 'Das Handy ist in keinem WLAN. Bitte mit dem Heimnetz verbinden und erneut suchen.'
        : 'Im Browser geht die Suche nur, wenn die App über eine Adresse wie 192.168.… geöffnet ist.';
      else {
        const net = [...new Set(ips.map(ip => ip.replace(/\d+$/, 'x')))].join(', ');
        const ip = await findFems(ips, { signal: mine.signal, onProgress: p => { if (!mine.signal.aborted) found.textContent = `Durchsuche ${net} … ${Math.round(p * 100)} %`; } });
        if (ip) { host.value = ip; error.textContent = ''; }
        text = ip ? `FEMS gefunden: ${ip}` : mine.signal.aborted ? 'Suche abgebrochen.'
          : `Kein FEMS in ${net} gefunden.${globalThis.Capacitor?.getPlatform?.() === 'ios' ? ' Hat iOS nach dem Zugriff auf das lokale Netzwerk gefragt? Dann erlauben und erneut suchen.' : ''}`;
      }
    } catch { text = 'Die Suche ist fehlgeschlagen. Bitte die Adresse von Hand eingeben.'; }
    if (scanning === mine) scanning = null;
    search.textContent = 'Automatisch suchen';
    found.textContent = text;
  }
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    scanning?.abort();
    go.disabled = true; go.textContent = 'Verbinde …'; error.textContent = '';
    const cfg = { host: host.value.trim(), password: pass.value };
    const c = new FemsClient(cfg);
    try {
      await c.start();
      if (!form.isConnected) { c.stop(); return; }
      saveAccount('local', cfg);
      status = 'online';
      attach(c, false);
      start();
    } catch (err) {
      c.stop();
      error.textContent = err instanceof AuthError
        ? 'Das FEMS ist erreichbar, hat das Passwort aber nicht angenommen.'
        : `Unter „${cfg.host}“ antwortet kein FEMS. Stimmt die Adresse, und ist das Handy im selben WLAN?`;
      go.disabled = false; go.textContent = 'Verbinden';
    }
  } },
  h('label', { for: 'host' }, 'IP-Adresse des FEMS'), host,
  search, found,
  h('label', { for: 'pass' }, 'Passwort'), pass,
  h('p.hint', null, 'Das lokale Gast-Passwort ist ab Werk „user“. Es reicht zum Lesen.'),
  error, go);
  return form;
}

// ---------- Rahmen ----------
function start() {
  scanning?.abort();
  app.replaceChildren(
    h('header', null, h('h1', { id: 'title' }), h('div.head-right', null,
      demo || client.portal ? h('span.tag', null, demo ? 'Demo' : KINDS.online) : null,
      h('button.icon-btn', { type: 'button', 'aria-label': 'Anmeldung', 'aria-haspopup': 'dialog', onclick: () => accountDialog({ client, demo,
        on: { open, setup, logout, chooseEdge: switchEdge } }) }, icon('user')))),
    h('div', { id: 'status', role: 'status' }), h('main', { id: 'main' }),
    h('nav', { 'aria-label': 'Bereiche' }, h('div', null, ...Object.entries(TABS).map(([k, name]) => h('a', { href: `#${k}`, 'data-tab': k }, icon(k), name)))));
  if (status === 'online') collect();
  render();
}
function paintStatus() {
  const box = document.getElementById('status');
  if (!box) return;
  const target = client.portal ? 'FENECON-Portal' : 'FEMS', silent = client.portal && !client.edgeOnline;
  const text = status === 'connecting' ? `Verbinde mit dem ${target} …`
    : status !== 'online' ? `Keine Verbindung zum ${target}. Neuer Versuch läuft automatisch.`
    : silent ? 'Deine Anlage ist gerade nicht mit dem Portal verbunden. Du siehst die zuletzt gemeldeten Werte.' : null;
  if (box.textContent !== (text ?? '')) box.replaceChildren(...(text ? [h('div.card_notice', null, text)] : []));
  document.querySelector('.flow')?.classList.toggle('stale', status !== 'online' || silent);
}
function render() {
  if (!document.getElementById('main')) return;
  const t = tab();
  clearInterval(homeTimer);
  document.getElementById('title').textContent = TABS[t];
  document.querySelectorAll('nav a').forEach(a => a.dataset.tab === t ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  paintStatus();
  const ctx = { client, demo, online: status === 'online' };
  if (t === 'live') renderLive(ctx);
  else if (t === 'forecast') { renderToken++; const c = client; renderForecast(document.getElementById('main'), ctx, () => tab() === t && client === c && document.getElementById('main') !== null); }
  else renderHistory(t);
}

// ---------- Aktuell ----------
const NODES = {
  pv: { x: 180, y: 62, cap: 'Solar', icon: 'make', color: COLOR.pv, path: 'M180 112V180' },
  net: { x: 62, y: 180, cap: 'Netz', icon: 'grid', color: COLOR.net, path: 'M112 180H180' },
  home: { x: 298, y: 180, cap: 'Haus', icon: 'use', color: COLOR.home, path: 'M180 180H248' },
  batt: { x: 180, y: 298, cap: 'Batterie', icon: 'batt', color: COLOR.batt, path: 'M180 248V180' },
};
const svgEl = (tag, attrs, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
function renderLive(ctx) {
  const map = svgEl('svg', { viewBox: '0 0 360 360', class: 'map', role: 'img', 'aria-labelledby': 'summary' });
  for (const n of Object.values(NODES)) map.append(svgEl('path', { d: n.path, class: 'wire' }));
  for (const [k, n] of Object.entries(NODES)) map.append(svgEl('path', { d: n.path, class: 'pulse', id: `p-${k}`, stroke: n.color, visibility: 'hidden' }));
  map.append(svgEl('circle', { cx: 180, cy: 180, r: 6, class: 'hub' }));
  for (const [k, n] of Object.entries(NODES)) {
    map.append(svgEl('circle', { cx: n.x, cy: n.y, r: 50, class: 'node', stroke: n.color, id: `n-${k}` }));
    const g = svgEl('path', { d: ICONS[n.icon], class: 'glyph', transform: `translate(${n.x - 12} ${n.y - 38})` });
    map.append(g, svgEl('text', { x: n.x, y: n.y + 10, class: 'val', id: `v-${k}` }, '–'),
      svgEl('text', { x: n.x, y: n.y + 28, class: 'cap', id: `c-${k}` }, n.cap));
  }
  // Der Ring der Batterie zeigt zugleich den Ladestand.
  const b = map.querySelector('#n-batt');
  b.before(svgEl('circle', { cx: 180, cy: 298, r: 50, class: 'node-track' }));
  b.setAttribute('transform', 'rotate(-90 180 298)');
  document.getElementById('main').replaceChildren(
    h('div.card_flow', null, map, h('p.summary', { id: 'summary' })),
    h('h2', { style: 'margin:20px 0 10px' }, 'Heute'), h('div.tiles', { id: 'tiles' }), h('div', { id: 'today-note', role: 'status' }), h('div', { id: 'teaser' }));
  forecastTeaser(ctx).then(card => { if (card && client === ctx.client) document.getElementById('teaser')?.replaceChildren(card); });
  paintStatus();
  paintTiles();
  paintLive();
  refreshToday();
  homeTimer = setInterval(refreshToday, 5 * 60000);
}
async function refreshToday() {
  const c = client;
  try {
    const d = await cached(c, 'today', 60000, () => loadDay(c, new Date()));
    if (c === client) { todayTotal = d.total; paintTiles(); document.getElementById('today-note')?.replaceChildren(); }
  } catch {
    // Ohne Verbindung steht das schon oben. Das Portal kann aber auch Live-Werte schicken und die Historie schuldig bleiben.
    if (c === client && status === 'online') document.getElementById('today-note')?.replaceChildren(h('p.hint', { style: 'margin:0 0 12px' },
      `${c.portal ? 'Das FENECON-Portal' : 'Das FEMS'} hat die Werte von heute nicht geliefert. Die App versucht es in ein paar Minuten erneut.`));
  }
}
function paintTiles() {
  const e = todayTotal, tile = (label, v) => h('div.card', null, h('div.tile-label', null, label), v);
  document.getElementById('tiles')?.replaceChildren(
    tile('Erzeugt', value(fmtEnergy(e?.pv), 'div.tile-value')), tile('Verbraucht', value(fmtEnergy(e?.load), 'div.tile-value')),
    tile('Autarkie', h('div.tile-value', null, fmtPercent(autarky(e)))), tile('Eigenverbrauch', h('div.tile-value', null, fmtPercent(selfUse(e)))),
    ...(e && loadPrices() ? [tile('Gespart', h('div.tile-value', null, fmtEuro(savings(e, loadPrices()).total)))] : []));
}
function paintLive() {
  const ch = client?.channels ?? {}, v = Object.fromEntries(Object.entries(LIVE_CHANNELS).map(([k, c]) => [k, ch[c] ?? null]));
  const ess = v.ess ?? v.essAc, idle = 15;
  const set = (k, w, cap, dir) => {
    const val = document.getElementById(`v-${k}`);
    if (!val) return;
    val.textContent = fmtPower(w).join(' ');
    document.getElementById(`c-${k}`).textContent = cap;
    const p = document.getElementById(`p-${k}`), on = w != null && Math.abs(w) > idle;
    p.setAttribute('visibility', on ? 'visible' : 'hidden');
    p.classList.toggle('rev', dir < 0);
    // Schnellere Punkte bei mehr Leistung, in Stufen, damit die Animation nicht ständig springt.
    if (on) p.style.animationDuration = `${[1.4, 1, .7, .45][Math.abs(w) < 500 ? 0 : Math.abs(w) < 2000 ? 1 : Math.abs(w) < 5000 ? 2 : 3]}s`;
  };
  set('pv', v.pv, 'Solar', 1);
  set('home', v.load, 'Haus', 1);
  set('net', v.grid, v.grid > idle ? 'Netzbezug' : v.grid < -idle ? 'Einspeisung' : 'Netz', v.grid < 0 ? -1 : 1);
  set('batt', ess, v.soc == null ? 'Batterie' : `${ess < -idle ? 'lädt' : ess > idle ? 'entlädt' : 'Batterie'} · ${Math.round(v.soc)} %`, ess < 0 ? -1 : 1);
  const C = 2 * Math.PI * 50;
  document.getElementById('n-batt')?.setAttribute('stroke-dasharray', `${C * (v.soc ?? 100) / 100} ${C}`);
  const t = w => fmtPower(w).join(' ');
  const line = v.grid == null ? 'Warte auf Messwerte …'
    : v.grid < -50 ? `${t(v.grid)} gehen ins Netz.`
    : v.grid > 50 ? `${t(v.grid)} kommen aus dem Netz.`
    : 'Das Haus versorgt sich gerade selbst.';
  const s = document.getElementById('summary');
  if (s && s.textContent !== line) s.textContent = line;
}

// ---------- Zeiträume ----------
const PERIODS = { day: 'Tag', month: 'Monat', year: 'Jahr', all: 'Gesamt' };
const startOf = (d, p) => p === 'day' ? addDays(d, 0) : p === 'month' ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date(d.getFullYear(), 0, 1);
const move = (d, p, n) => p === 'day' ? addDays(d, n) : p === 'month' ? new Date(d.getFullYear(), d.getMonth() + n, 1) : new Date(d.getFullYear() + n, 0, 1);

function periodBar() {
  const now = new Date(), cur = startOf(anchor, period);
  const nextOk = move(cur, period, 1) <= now, prevOk = cur > (period === 'day' ? oldestDate(client) : new Date(Math.min(oldestDate(client), archiveStart(days) ?? Infinity)));
  const label = period === 'day' ? (isoDate(cur) === isoDate(now) ? 'Heute' : isoDate(cur) === isoDate(addDays(now, -1)) ? 'Gestern'
    : (cur.getFullYear() === now.getFullYear() ? F.day : F.dayYear).format(cur)) : period === 'month' ? F.month.format(cur) : String(cur.getFullYear());
  const step = n => () => { anchor = move(cur, period, n); render(); };
  return [
    h('div.seg', { role: 'group', 'aria-label': 'Zeitraum' }, ...Object.entries(PERIODS).map(([k, n]) =>
      h('button', { type: 'button', 'aria-pressed': String(k === period), onclick: () => { period = k; if (anchor > now) anchor = now; render(); } }, n))),
    period === 'all' ? h('div.stepper', null, h('span', { style: 'margin:auto;font-weight:600' }, 'Seit Inbetriebnahme')) : h('div.stepper', null,
      h('button', { type: 'button', 'aria-label': 'Zurück', disabled: !prevOk, onclick: step(-1) }, icon('prev')),
      h('div.when', { 'aria-live': 'polite' }, label, period === 'day' ? h('input', { type: 'date', 'aria-label': 'Datum wählen', value: isoDate(cur), max: isoDate(now), min: isoDate(oldestDate(client)),
        onclick: e => { try { e.target.showPicker(); } catch { /* öffnet von selbst */ } },
        onchange: e => { if (e.target.value) { const [y, m, d] = e.target.value.split('-').map(Number); anchor = new Date(y, m - 1, d); render(); } } }) : null),
      h('button', { type: 'button', 'aria-label': 'Weiter', disabled: !nextOk, onclick: step(1) }, icon('next'))),
  ];
}

const loadCurrent = c => cached(c, `${period} ${isoDate(startOf(anchor, period))}`, 5 * 60000, () => loadPeriod(c));

/** Liefert { total, count, label, ticks, get } unabhängig vom gewählten Zeitraum. */
async function loadPeriod(c) {
  const now = new Date(), from = startOf(anchor, period);
  if (period === 'day') {
    const { points, total } = await loadDay(c, from, now);
    const hour = i => points[i].time.getHours();
    const ticks = points.flatMap((p, i) => p.time.getMinutes() === 0 && hour(i) % 6 === 0 ? [{ i, text: String(hour(i)).padStart(2, '0') + ':00' }] : []);
    return { kind: 'day', total, points, count: points.length, ticks, label: i => F.time.format(points[i].time) };
  }
  if (period === 'month') {
    const items = fillFromArchive(await loadPeriods(c, from, addDays(move(from, 'month', 1), -1), 'Days', now), 'Days', days);
    return { kind: 'bars', items, count: items.length, total: sumEnergy(items.map(i => i.energy)),
      ticks: items.flatMap((it, i) => i === 0 || (i + 1) % 5 === 0 && i < 30 ? [{ i, text: `${it.time.getDate()}.` }] : []), label: i => F.day.format(items[i].time) };
  }
  const all = period === 'all';
  const start = all ? new Date(now.getFullYear(), now.getMonth() - 13, 1) : from;
  const items = fillFromArchive(await loadPeriods(c, start, all ? now : new Date(from.getFullYear(), 11, 31), 'Months', now), 'Months', days);
  return { kind: 'bars', items, count: items.length, all, total: all ? lifetimeEnergy(c.channels) : sumEnergy(items.map(i => i.energy)),
    ticks: items.flatMap((it, i) => all && i % 3 ? [] : [{ i, text: all ? F.monYear.format(it.time) : F.mon.format(it.time).slice(0, 1) }]), label: i => F.month.format(items[i].time) };
}

async function renderHistory(t) {
  const main = document.getElementById('main'), token = ++renderToken, c = client;
  const old = main.querySelector('#content');
  const wait = c.portal ? h('div.card_empty', null, 'Daten werden geladen …') : null;
  // Bisherige Diagramme bleiben beim Laden blass stehen, ein alter Hinweis dagegen nicht.
  const content = old && main.dataset.tab === t && !old.querySelector(':scope > .empty') ? old : h('div', { id: 'content' }, wait);
  main.dataset.tab = t;
  content.classList.add('loading');
  main.replaceChildren(...periodBar(), content);
  let d = null, failed = false;
  try { d = await loadCurrent(c); } catch { failed = true; }
  if (token !== renderToken || c !== client || tab() !== t) return;
  content.classList.remove('loading');
  if (failed || !d.total) {
    content.replaceChildren(h('div.card_empty', null, !failed ? 'Für diesen Zeitraum gibt es keine Daten.'
      : status !== 'online' ? 'Daten erscheinen, sobald die Verbindung steht.' : `Das ${c.portal ? 'FENECON-Portal' : 'FEMS'} hat nicht geantwortet.`,
    failed && status === 'online' ? h('button.btn_alt', { type: 'button', onclick: render }, 'Erneut versuchen') : null));
    return;
  }
  content.replaceChildren();
  ({ use: viewUse, make: viewMake, stats: viewStats })[t](content, d);
  if (d.total.estimated) content.append(h('p.hint', null, 'Die Aufteilung ist aus den Hauptzählern geschätzt, weil dein FEMS für diesen Zeitraum keine Einzelwerte liefert.'));
}

const row = (color, name, wh, share) => h('li', null, h('i', { style: `background:${color}` }), h('span', null, name),
  h('b', null, fmtEnergy(wh).join(' ')), share === undefined ? null : h('em', null, fmtPercent(share)));
function shareCard(title, total, parts) {
  return h('div.card', null,
    h('div.ring-wrap', null, ring(parts, title), h('div.total', null, h('span', null, title), value(fmtEnergy(total)))),
    h('ul.list', null, ...parts.map(p => row(p.color, p.name, p.value, total > 0 ? 100 * p.value / total : null))));
}

/** Diagrammkarte mit Legende und Tabelle. `defs`: [{name, color, key}] aus der Energieaufteilung. */
function chartCard(content, title, d, defs, kinds) {
  const day = d.kind === 'day';
  const series = defs.map(s => ({ ...s, values: day
    ? d.points.map(p => p.flow ? p.flow[s.key] / 1000 : null) : d.items.map(i => i.energy ? i.energy[s.key] / 1000 : null) }));
  const box = h('div');
  content.append(h('div.card', null, h('h2', null, title), box,
    h('div.legend', null, ...defs.map(s => h('span', null, h('i', { style: `background:${s.color}` }), s.name))),
    table(d, series, day)));
  chart(box, { kind: kinds[day ? 0 : 1], title, series, count: d.count, ticks: d.ticks, label: d.label, unit: day ? 'kW' : 'kWh' });
}
function table(d, series, day) {
  // Tageswerte stündlich verdichten; 288 Zeilen liest niemand.
  let rows;
  if (day) {
    const hours = new Map();
    d.points.forEach((p, i) => {
      if (!p.flow) return;
      const k = `${String(p.time.getHours()).padStart(2, '0')}:00`;
      if (!hours.has(k)) hours.set(k, series.map(() => 0));
      series.forEach((s, j) => { hours.get(k)[j] += s.values[i] / 12; });
    });
    rows = [...hours];
  } else rows = d.items.map((_, i) => [d.label(i), series.map(s => s.values[i])]).filter(r => r[1].some(v => v != null));
  const f = v => v == null ? '–' : v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return h('details', null, h('summary', null, 'Als Tabelle'), h('div.scroll', null, h('table', null,
    h('thead', null, h('tr', null, h('th', null, 'kWh'), ...series.map(s => h('th', null, s.name)))),
    h('tbody', null, ...rows.map(([k, v]) => h('tr', null, h('td', null, k), ...v.map(x => h('td', null, f(x)))))))));
}
const suffix = d => d.all ? ' der letzten 14 Monate' : '';

function viewUse(content, d) {
  const e = d.total;
  const defs = [{ name: 'Solar', color: COLOR.pv, key: 'pvToLoad' }, { name: 'Batterie', color: COLOR.batt, key: 'essToLoad' }, { name: 'Netz', color: COLOR.net, key: 'gridToLoad' }];
  const names = ['Direkt von Solar', 'Aus der Batterie', 'Aus dem Netz'];
  content.append(shareCard('Verbrauch', e.load, defs.map((s, i) => ({ ...s, name: names[i], value: e[s.key] }))));
  chartCard(content, `Verbrauch nach Quelle${suffix(d)}`, d, defs, ['area', 'stack']);
}
function viewMake(content, d) {
  const e = d.total;
  const defs = [{ name: 'Haus', color: COLOR.home, key: 'pvToLoad' }, { name: 'Batterie', color: COLOR.batt, key: 'pvToEss' }, { name: 'Netz', color: COLOR.net, key: 'pvToGrid' }];
  const names = ['Direkt ins Haus', 'In die Batterie', 'Ins Netz'];
  content.append(shareCard('Erzeugung', e.pv, defs.map((s, i) => ({ ...s, name: names[i], value: e[s.key] }))));
  content.append(h('div.card', null, h('h2', null, 'Woher die Energie kam'), h('ul.list_plain', null,
    row(COLOR.pv, 'Solaranlage', e.pv), row(COLOR.batt, 'Batterie (entladen)', e.discharge), row(COLOR.net, 'Netz (bezogen)', e.buy))));
  chartCard(content, `Erzeugung nach Ziel${suffix(d)}`, d, defs, ['area', 'stack']);
}
function viewStats(content, d) {
  const e = d.total, tile = (label, v) => h('div.card', null, h('div.tile-label', null, label), h('div.tile-value', null, v));
  content.append(h('div.tiles', null, tile('Autarkie', fmtPercent(autarky(e))), tile('Eigenverbrauch', fmtPercent(selfUse(e)))));
  content.append(savingsCard(e, render));
  if (period === 'month' || period === 'year') viewCompare(content);
  chartCard(content, `Erzeugung und Verbrauch${suffix(d)}`, d,
    [{ name: 'Erzeugung', color: COLOR.pv, key: 'pv' }, { name: 'Verbrauch', color: COLOR.home, key: 'load' }], ['line', 'group']);
  if (d.kind === 'day' && d.points.some(p => p.soc != null)) {
    const box = h('div');
    content.append(h('div.card', null, h('h2', null, 'Ladestand der Batterie'), box));
    chart(box, { kind: 'line', title: 'Ladestand der Batterie', unit: '%', max: 100, height: 160, count: d.count, ticks: d.ticks, label: d.label,
      series: [{ name: 'Ladestand', color: COLOR.batt, values: d.points.map(p => p.soc) }] });
  }
  content.append(h('div.card', null, h('h2', null, 'Bilanz'), h('ul.list_plain', null,
    row(COLOR.pv, 'Erzeugt', e.pv), row(COLOR.home, 'Verbraucht', e.load), row(COLOR.net, 'Aus dem Netz bezogen', e.buy), row(COLOR.net, 'Ins Netz eingespeist', e.sell),
    row(COLOR.batt, 'Batterie geladen', e.charge), row(COLOR.batt, 'Batterie entladen', e.discharge))));
}

async function viewCompare(content) {
  const c = client, from = startOf(anchor, period), to = addDays(move(from, period, 1), -1);
  const slot = h('div', null, h('div.card_empty', null, 'Vorjahreswerte werden geladen …'));
  content.append(slot);
  let ok = true;
  if (c.portal) {
    try {
      const d = await cached(c, `years ${isoDate(from)} ${isoDate(to)}`, 5 * 60000, () => loadYears(c, plantKey(), from, to));
      if (c === client) days = { ...days, ...d };
    } catch { ok = false; }
  } else { await collect(); ok = syncing !== null; }
  if (c !== client || !slot.isConnected) return;
  const result = compareYears(days, from, to);
  slot.replaceChildren(result || ok ? compareCard(result) : h('div.card_empty', null, 'Die Vorjahreswerte lassen sich gerade nicht laden.'));
}

// ---------- Update ----------
async function offerUpdate() {
  const update = await findUpdate();
  if (!update) return;
  const android = globalThis.Capacitor.getPlatform() === 'android';
  const text = h('p', { role: 'status' }, android ? 'Jetzt herunterladen und installieren?'
    : 'iOS erlaubt keine Installation aus der App. Die neue Datei liegt auf der Release-Seite.');
  const go = h('button.btn', { type: 'button', onclick: async () => {
    if (!android) { window.open(update.page, '_blank'); box.close(); return; }
    go.disabled = true; text.textContent = 'Wird heruntergeladen …';
    try {
      await installUpdate(update);
      box.close();
    } catch (e) {
      text.textContent = e.code === 'PERMISSION'
        ? 'Android braucht einmalig deine Erlaubnis: „Installieren aus dieser Quelle“ einschalten, zurückkehren und erneut tippen.'
        : 'Das Herunterladen hat nicht geklappt. Bitte später noch einmal versuchen.';
      go.disabled = false;
    }
  } }, android ? 'Aktualisieren' : 'Release-Seite öffnen');
  const box = h('dialog', { 'aria-labelledby': 'update-title' }, h('h2', { id: 'update-title' }, `Version ${update.version} ist verfügbar`), text, go,
    h('button.btn_alt', { type: 'button', onclick: () => box.close() }, 'Später'));
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}

// ---------- Start ----------
offerUpdate();
addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  client?.wake();
  if (tab() === 'live') refreshToday();
});
let width = innerWidth;
addEventListener('resize', () => {
  if (innerWidth === width) return;
  width = innerWidth;
  if (tab() !== 'live' && tab() !== 'forecast') render();
});
const accounts = loadAccounts();
if (isReady(accounts, accounts.active)) open(accounts.active); else setup();
