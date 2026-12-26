// Sucht das FEMS im Heimnetz: eigene IP → Netz (/24) → alle Adressen darin prüfen.

const uuid = () => crypto.getRandomValues(new Uint8Array(16))
  .reduce((s, b, i) => s + ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0'), '');
const PRIVATE = /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/;
export const isPrivateIp = ip => PRIVATE.test(ip);

/** IPv4-Adressen des Handys im Heimnetz. */
export async function localAddresses() {
  const cap = globalThis.Capacitor;
  if (cap?.isNativePlatform?.()) return (await cap.nativePromise('LocalNetwork', 'getAddresses', {})).addresses ?? [];
  // Der Browser verrät die eigene IP nicht. Kommt die App von einem Rechner im
  // Heimnetz, steht dessen Adresse aber in der URL, und das Netz ist dasselbe.
  return isPrivateIp(location.hostname) ? [location.hostname] : [];
}

/** Alle anderen Adressen in den /24-Netzen der übergebenen IPs. */
export function hostsAround(ips) {
  const nets = [...new Set(ips.map(ip => ip.split('.').slice(0, 3).join('.')))];
  return nets.flatMap(net => Array.from({ length: 254 }, (_, i) => `${net}.${i + 1}`)).filter(h => !ips.includes(h));
}

/**
 * Antwortet dort ein FEMS? Schickt absichtlich nur ein ungültiges Token und nie das
 * Passwort, denn bei der Suche werden auch fremde Geräte angesprochen.
 */
export function probe(url, { timeout = 1500, signal, WebSocketImpl = globalThis.WebSocket } = {}) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(false);
    let ws, timer;
    const done = ok => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (ws) { ws.onopen = ws.onmessage = ws.onclose = null; ws.onerror = () => {}; try { ws.close(); } catch { /* schon zu */ } }
      resolve(ok);
    };
    const stop = () => done(false);
    signal?.addEventListener('abort', stop);
    timer = setTimeout(stop, timeout);
    try { ws = new WebSocketImpl(url); } catch { return done(false); }
    const id = uuid();
    ws.onopen = () => {
      clearTimeout(timer);
      timer = setTimeout(stop, 3000);
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, method: 'authenticateWithToken', params: { token: 'suche' } }));
    };
    ws.onmessage = m => {
      try { const r = JSON.parse(m.data); done(r.jsonrpc === '2.0' && r.id === id && r.error != null); } catch { done(false); }
    };
    ws.onerror = ws.onclose = stop;
  });
}

/**
 * Lauscht dort überhaupt etwas? Bewusst per HTTP: Chromium (auch das Android-WebView) verzögert
 * neue WebSockets nach vielen Fehlversuchen um 5 bis 10 s. Ein Scan nur mit WebSockets würde
 * deshalb das FEMS übersehen und auch das Verbinden danach blockieren. Der WebSocket-Port des
 * FEMS beantwortet einfache HTTP-Aufrufe mit 404, das genügt als Lebenszeichen.
 */
async function answers(url, { timeout = 1500, signal, fetchImpl = globalThis.fetch }) {
  const ctl = new AbortController(), stop = () => ctl.abort();
  if (signal?.aborted) return false;
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, timeout);
  try {
    await fetchImpl(url.replace(/^ws/, 'http'), { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: ctl.signal });
    return true;
  } catch { return false; } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    ctl.abort();
  }
}
const isFems = async (url, opt) => await answers(url, opt) && probe(url, { ...opt, timeout: 4000 });

// Zuerst der übliche Port; nur ohne Treffer die selteneren Varianten (vgl. candidateUrls).
const PASSES = [h => [`ws://${h}:8085`], h => [`ws://${h}/websocket`, `ws://${h}:8075`]];

/** Liefert die IP des ersten gefundenen FEMS oder null. `onProgress` erhält 0 bis 1. */
export async function findFems(ips, { onProgress = () => {}, signal, parallel = 40, ...opt } = {}) {
  const hosts = hostsAround(ips);
  let found = null, tested = 0;
  for (const urls of PASSES) {
    const hit = new AbortController(), stop = () => hit.abort();
    signal?.addEventListener('abort', stop);
    let next = 0;
    await Promise.all(Array.from({ length: parallel }, async () => {
      while (next < hosts.length && !found && !signal?.aborted) {
        const host = hosts[next++];
        const ok = (await Promise.all(urls(host).map(u => isFems(u, { ...opt, signal: hit.signal })))).some(Boolean);
        onProgress(++tested / (hosts.length * PASSES.length));
        if (ok && !found) { found = host; hit.abort(); }
      }
    }));
    signal?.removeEventListener('abort', stop);
    if (found || signal?.aborted) break;
  }
  return signal?.aborted ? null : found;
}
