// Gespeicherte Zugänge: Heimnetz und Online stehen nebeneinander, höchstens einer ist aktiv.
//   local:  { host, password }
//   online: { username, name, token, edge }  – das Passwort des Portals wird nie gespeichert
const KEY = 'fems';

export function loadAccounts() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch { /* unlesbar oder privat */ }
  // Früher gab es nur den Zugang im Heimnetz, ohne Unterteilung.
  if (s?.host) return { active: 'local', local: { host: s.host, password: s.password } };
  return s ?? {};
}
const store = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* privat */ } return s; };

/** Speichert einen Zugang und macht ihn zum aktiven. */
export const saveAccount = (kind, data) => store({ ...loadAccounts(), [kind]: data, active: kind });
export const activate = kind => store({ ...loadAccounts(), active: kind });
export function removeAccount(kind) {
  const s = loadAccounts();
  delete s[kind];
  if (s.active === kind) delete s.active;
  return store(s);
}
/** Lässt sich der Zugang ohne neue Eingabe öffnen? */
export const isReady = (s, kind) => kind === 'online' ? Boolean(s.online?.token && s.online.edge) : kind === 'local' && Boolean(s.local?.host);
