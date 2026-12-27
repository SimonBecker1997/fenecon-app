// Dialog hinter dem Nutzersymbol: Wer ist angemeldet, woher kommen die Daten, wechseln und abmelden.
import { h } from './dom.js';
import { loadAccounts, isReady } from './accounts.js';
import { MAX_EDGES } from './client.js';

const ROLES = { admin: 'Administrator', installer: 'Installateur', owner: 'Eigentümer', guest: 'Gast' };
export const KINDS = { local: 'Heimnetz', online: 'Online' };

/** @param on Aktionen: open(kind), setup(kind), chooseEdge(), logout() */
export function accountDialog({ client, demo, on }) {
  const saved = loadAccounts(), kind = demo ? null : client.portal ? 'online' : 'local';
  const user = client.user, role = r => ROLES[r] ?? null;
  const rows = demo ? [['Daten', 'simulierte Anlage']]
    : kind === 'online' ? [['E-Mail', saved.online?.username], ['Anlage', edgeLabel(client.edge)], ['Rolle', role(client.edge?.role)], ['Verbindung', 'FENECON-Portal']]
    : [['Adresse', saved.local?.host], ['Rolle', role(user?.globalRole ?? user?.id)], ['Verbindung', 'Direkt im Heimnetz']];
  const title = demo ? 'Demo' : kind === 'online' ? user?.name || saved.online?.name || saved.online?.username : 'FEMS im Heimnetz';

  const act = (label, run, cls = 'button.btn_alt') => h(cls, { type: 'button', onclick: () => { box.close(); run(); } }, label);
  const others = Object.keys(KINDS).filter(k => k !== kind).map(k => isReady(saved, k)
    ? act(k === 'online' ? 'Zu Online wechseln' : 'Zum Heimnetz wechseln', () => on.open(k))
    : act(k === 'online' ? 'Online anmelden' : 'Heimnetz einrichten', () => on.setup(k)));
  const box = h('dialog', { 'aria-labelledby': 'account-title', onclick: e => { if (e.target === box) box.close(); } },
    h('h2', { id: 'account-title' }, title),
    h('dl', null, ...rows.filter(([, v]) => v).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
    ...others,
    kind === 'online' && user?.hasMultipleEdges ? act('Andere Anlage wählen', on.chooseEdge) : null,
    kind === 'local' ? act('Adresse oder Passwort ändern', () => on.setup('local')) : null,
    act(demo ? 'Demo beenden' : 'Abmelden', on.logout, 'button.btn_alt_danger'),
    h('button.btn', { type: 'button', onclick: () => box.close() }, 'Schließen'));
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}

export const edgeLabel = e => !e ? null : e.name.replace(/\s/g, '').toLowerCase() === e.id.toLowerCase() ? e.name : `${e.name} (${e.id})`;

/** Auswahl, wenn zum Konto mehrere Anlagen gehören. */
export const edgeList = (edges, choose) => h('div', null, ...edges.map(e => h('button.btn_alt', { type: 'button', onclick: () => choose(e) },
  `${edgeLabel(e)}${e.online ? '' : ' · offline'}`)), edges.length < MAX_EDGES ? null : h('p.hint', null, `Angezeigt werden die ersten ${MAX_EDGES} Anlagen.`));
