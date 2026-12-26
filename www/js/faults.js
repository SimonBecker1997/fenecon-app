// Findet heraus, welche Komponente der Anlage eine Warnung oder Störung meldet und warum.
import { h } from './dom.js';

const WARNING = 2;
const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ Math.random() * 16 >> c / 4).toString(16));

/** Wartet, bis das FEMS zu allen Kanälen einen Wert geschickt hat. */
async function read(client, channels) {
  await client.watch(channels);
  for (let i = 0; i < 25 && !channels.every(c => c in client.channels); i++) await new Promise(r => setTimeout(r, 200));
  return client.channels;
}
/** Meldetexte einer Komponente; ältere FEMS-Versionen kennen die Abfrage nicht. */
async function messages(client, componentId) {
  const r = await client.rpc('componentJsonApi', { componentId: '_componentManager',
    payload: { jsonrpc: '2.0', id: uuid(), method: 'getStateChannelsOfComponent', params: { componentId } } }).catch(() => ({}));
  const list = r.channels ?? r.payload?.result?.channels ?? r.result?.channels ?? [];
  return list.filter(c => ['WARNING', 'FAULT'].includes(String(c.level).toUpperCase()));
}

/** Liefert [{ name, texts }] der betroffenen Komponenten. */
export async function loadFaults(client) {
  const { components = {} } = await client.rpc('getEdgeConfig', {});
  const ids = Object.keys(components).filter(id => id !== '_sum' && components[id].properties?.enabled !== false);
  const forget = list => list.forEach(c => delete client.channels[c]);
  try {
    const states = ids.map(id => `${id}/State`);
    forget(states);
    const now = client.edge ? client.edge.live(states) : await read(client, states);
    const bad = ids.filter(id => now[`${id}/State`] >= WARNING).slice(0, 5), out = [];
    for (const id of bad) {
      const list = await messages(client, id), addresses = list.map(c => `${id}/${c.id}`);
      forget(addresses);
      const v = !addresses.length ? {} : client.edge ? client.edge.live(addresses) : await read(client, addresses);
      out.push({ name: components[id].alias || id, texts: list.filter(c => v[`${id}/${c.id}`]).map(c => c.text || c.id) });
    }
    return out;
  } finally { await client.watch([]).catch(() => {}); }
}

/** @param list null, solange die Einzelheiten geladen werden */
export function faultCard(level, list) {
  return h('div.card_fault', { role: 'alert' }, h('h2', null, level >= 3 ? 'Das FEMS meldet eine Störung' : 'Das FEMS meldet eine Warnung'),
    list === null ? h('p.hint', null, 'Einzelheiten werden geladen …')
      : list.length ? h('ul', null, ...list.map(f => h('li', null, h('b', null, f.name), f.texts.length ? `: ${f.texts.join(', ')}` : '')))
        : h('p.hint', null, 'Einzelheiten liefert dein FEMS hier nicht. Sie stehen im FENECON-Monitoring.'),
    h('p.hint', null, 'Bleibt die Meldung bestehen, hilft dein Installateur oder der FENECON-Service.'));
}
