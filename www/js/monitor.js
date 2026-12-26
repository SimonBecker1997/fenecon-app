// Auswahl der Meldungen, die der Hintergrunddienst (MonitorWorker.java) schickt.
import { h } from './dom.js';
import { loadPrices } from './savings.js';

const KINDS = { faults: 'Störung oder Warnung der Anlage', reports: 'Wochen- und Monatsbericht', usage: 'Ungewöhnlich hoher Verbrauch nachts' };
const load = () => { try { return JSON.parse(localStorage.getItem('monitor')) ?? {}; } catch { return {}; } };
const save = v => { try { localStorage.setItem('monitor', JSON.stringify(v)); } catch { /* privat */ } };
const android = () => globalThis.Capacitor?.isNativePlatform?.() && globalThis.Capacitor.getPlatform() === 'android';

/** Hält Zugang und Preise des Hintergrunddienstes aktuell; ohne gewählte Meldung bekommt er nichts. */
export async function syncMonitor(cfg, { off = false } = {}) {
  const s = load(), any = Object.keys(KINDS).some(k => s[k]);
  if (!android() || !cfg?.host || !any && !off) return;
  await globalThis.Capacitor.nativePromise('Monitor', 'save', { ...Object.fromEntries(Object.keys(KINDS).map(k => [k, Boolean(s[k])])),
    config: any ? { host: cfg.host, password: cfg.password, prices: loadPrices() } : {} });
}

export function monitorCard(cfg) {
  if (!android()) return h('div.card_setup', null, h('h2', null, 'Meldungen'), h('p.hint', null, 'Benachrichtigungen gibt es vorerst nur in der Android-App.'));
  const status = h('p.hint', { role: 'status' }), boxes = {};
  const apply = async change => {
    const before = load();
    save({ ...before, ...change });
    try { await syncMonitor(cfg, { off: true }); status.textContent = ''; return true; } catch (e) {
      save(before);
      status.textContent = e.code === 'PERMISSION' ? 'Benachrichtigungen sind für diese App ausgeschaltet. Bitte in den Android-Einstellungen erlauben.' : 'Das Einrichten hat nicht geklappt.';
      return false;
    } finally { for (const k in KINDS) boxes[k].checked = Boolean(load()[k]); test.hidden = !Object.values(boxes).some(b => b.checked); }
  };
  const test = h('button.btn_alt', { type: 'button', hidden: !Object.keys(KINDS).some(k => load()[k]), onclick: async () => {
    status.textContent = 'Verbinde mit dem FEMS …';
    try { await syncMonitor(cfg); await globalThis.Capacitor.nativePromise('Monitor', 'test', {}); status.textContent = 'Gesendet: der Bericht der letzten Woche.'; }
    catch { status.textContent = 'Der Test hat nicht geklappt. Ist das Handy im Heimnetz?'; }
  } }, 'Jetzt testen');
  return h('div.card_setup', null, h('h2', null, 'Meldungen'),
    ...Object.entries(KINDS).map(([k, name]) => h('label.check', { for: `m-${k}` },
      boxes[k] = h('input', { id: `m-${k}`, type: 'checkbox', checked: Boolean(load()[k]), onchange: e => apply({ [k]: e.target.checked }) }), name)),
    h('p.hint', null, 'Die App prüft das nur, wenn das Handy im heimischen WLAN ist, etwa alle 30 Minuten.'), test, status);
}
