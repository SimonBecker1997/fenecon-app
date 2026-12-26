// FEMS-Nachbildung für Tests ohne Anlage. Start: node tools/fake-fems.mjs [port] [stoerung]
import { WebSocketServer } from 'ws';
import { DemoEdge } from '../www/js/demo.js';

export function startFakeFems(port = 8085, { password = 'user', host, fault = false } = {}) {
  const edge = new DemoEdge(undefined, fault), wss = new WebSocketServer({ port, host });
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
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? 8085);
  await startFakeFems(port, { fault: process.argv[3] === 'stoerung' }).ready;
  console.log(`FEMS-Nachbildung auf ws://localhost:${port}, Passwort "user"`);
}
