// FEMS-Nachbildung für Tests ohne Anlage. Start: node tools/fake-fems.mjs [port]
// Mit `--portal` verhält sie sich wie das FENECON-Portal: Konto, mehrere Anlagen, Sitzungstoken.
import { WebSocketServer } from 'ws';
import { DemoEdge } from '../www/js/demo.js';

export function startFakeFems(port = 8085, { password = 'user', host } = {}) {
  const edge = new DemoEdge(), wss = new WebSocketServer({ port, host });
  wss.on('connection', ws => {
    let user = false, timer;
    const send = o => ws.readyState === 1 && ws.send(JSON.stringify({ jsonrpc: '2.0', ...o }));
    ws.on('close', () => clearInterval(timer));
    ws.on('message', raw => {
      const { id, method, params } = JSON.parse(raw);
      const fail = message => send({ id, error: { code: 1, message, data: [] } });
      if (method === 'authenticateWithPassword') {
        if (params.password !== password) return fail('Authentication failed');
        user = true;
        return send({ id, result: { token: 'x', user: { id: 'guest', name: 'Guest' }, edges: [] } });
      }
      if (method === 'authenticateWithToken') return send({ id, error: { code: 1003, message: 'Authentication failed', data: [] } });
      if (!user) return fail('User is not authenticated');
      if (method !== 'edgeRpc' || params.edgeId !== '0') return fail(`Unhandled method ${method}`);
      const p = params.payload;
      let result;
      try { result = edge.handle(p.method, p.params); } catch (e) { return fail(e.message); }
      send({ id, result: { payload: { jsonrpc: '2.0', id: p.id, result } } });
      if (p.method === 'subscribeChannels') {
        clearInterval(timer);
        const push = () => send({ method: 'edgeRpc', params: { edgeId: '0', payload: { jsonrpc: '2.0', method: 'currentData', params: edge.live(p.params.channels) } } });
        push();
        timer = setInterval(push, 1000);
      }
    });
  });
  return { wss, edge, ready: new Promise(r => wss.on('listening', r)),
    close: () => { wss.clients.forEach(c => c.terminate()); return new Promise(r => wss.close(r)); } };
}

const edgeInfo = (id, more) => ({ id, comment: id.toUpperCase().replace(/(\d)/, ' $1'), producttype: 'home', version: '2026.12.2', role: 'owner',
  isOnline: true, lastmessage: new Date().toISOString(), sumState: 'OK', firstSetupProtocol: '2025-02-10T09:00:00Z', ...more });

/** Nachbildung des Portals; Antworten und Fehlercodes wie am echten Portal beobachtet (Dezember 2026). */
export function startFakePortal(port = 8086, { username = 'max@example.org', password = 'geheim', edges = [edgeInfo('fems1')], host, delay = 0 } = {}) {
  const edge = new DemoEdge(), wss = new WebSocketServer({ port, host }), tokens = new Set(), log = [];
  const portal = { wss, edge, tokens, log, edges, silent: new Set(), ready: new Promise(r => wss.on('listening', r)),
    close: () => { wss.clients.forEach(c => c.terminate()); return new Promise(r => wss.close(r)); } };
  wss.on('connection', ws => {
    let token = null, subscribed = [], timer;
    const send = o => ws.readyState === 1 && ws.send(JSON.stringify({ jsonrpc: '2.0', ...o }));
    ws.on('close', () => clearInterval(timer));
    ws.on('message', async raw => {
      const { id, method, params } = JSON.parse(raw), inner = params.payload;
      log.push({ method: inner?.method ?? method, params: inner?.params ?? params });
      if (portal.silent.has(inner?.method ?? method)) return;
      const fail = (code, message) => send({ id, error: { code, message, data: [] } }), ok = result => send({ id, result });
      const login = () => { tokens.add(token); ok({ token, user: { id: username, name: 'Max Muster', language: 'DE', hasMultipleEdges: edges.length > 1, settings: {}, globalRole: 'owner' }, edges: [] }); };
      if (portal.broken) return fail(3004, 'An error occurred while authenticating with Auth Service');
      if (method === 'authenticateWithPassword') {
        if (params.username !== username || params.password !== password) return fail(1003, 'Authentication failed');
        token = `t${tokens.size + 1}-${Date.now()}`;
        return login();
      }
      if (method === 'authenticateWithToken') {
        if (!tokens.has(params.token)) return fail(1003, 'Authentication failed');
        token = params.token;
        return login();
      }
      if (method === 'logout') { tokens.delete(token); token = null; return ok({}); }
      if (!token) return fail(1001, 'User is not authenticated. [[user]]');
      if (method === 'getEdges') return ok({ edges: edges.slice(params.page * params.limit, (params.page + 1) * params.limit) });
      const found = edges.find(e => e.id === (params.edgeId ?? params.edges?.[0]));
      if (!found) return fail(1005, 'Access to this resource is denied');
      if (method === 'getEdge') return ok({ edge: found });
      if (method === 'subscribeEdges') { subscribed = params.edges; return ok({}); }
      if (method !== 'edgeRpc') return fail(4001, `Unhandled JSON-RPC method [${method}]`);
      if (delay && inner.method !== 'subscribeChannels') await new Promise(r => setTimeout(r, delay));
      let result;
      try { result = edge.handle(inner.method, inner.params); } catch (e) { return fail(1, e.message); }
      ok({ payload: { jsonrpc: '2.0', id: inner.id, result } });
      if (inner.method === 'subscribeChannels') {
        clearInterval(timer);
        // Ohne vorheriges subscribeEdges schickt das Portal nichts, ebenso wenn die Anlage offline ist.
        const push = first => (first || found.isOnline) && subscribed.includes(found.id)
          && send({ method: 'edgeRpc', params: { edgeId: found.id, payload: { jsonrpc: '2.0', method: 'currentData', params: edge.live(inner.params.channels) } } });
        push(true);
        timer = setInterval(() => push(false), 1000);
      }
    });
  });
  return portal;
}
export { edgeInfo };

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), portal = args.includes('--portal'), port = Number(args.find(a => /^\d+$/.test(a)) ?? (portal ? 8086 : 8085));
  await (portal ? startFakePortal(port) : startFakeFems(port)).ready;
  console.log(portal ? `Portal-Nachbildung auf ws://localhost:${port}, Konto "max@example.org", Passwort "geheim"` : `FEMS-Nachbildung auf ws://localhost:${port}, Passwort "user"`);
}
