// Server tiruan yang meniru perilaku DocServer.java (untuk menguji lan.js + game di browser).
const { WebSocketServer } = require('ws');
exports.start = function (port) {
  const wss = new WebSocketServer({ port, host: '127.0.0.1' });
  const docs = new Map(), holds = new Map(), subs = new Map();
  const send = (c, o) => { try { c.send(typeof o === 'string' ? o : JSON.stringify(o)); } catch (e) {} };
  const snap = (p) => { const d = docs.get(p); const r = { type: 'snap', path: p, exists: d !== undefined }; if (d !== undefined) r.data = d; return r; };
  const notify = (p) => { for (const [c, set] of subs) if (set.has(p)) send(c, snap(p)); };
  const ok = (id) => ({ id, ok: true });
  const fail = (c, id, code, message) => send(c, { id, ok: false, code, message });
  wss.on('connection', (c) => {
    c.on('close', () => subs.delete(c));
    c.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      const op = m.op || '', id = m.id | 0, path = m.path || '';
      if (op === 'ping') return send(c, { type: 'pong' });
      if (!path || path.length > 200) return fail(c, id, 'invalid_argument', 'Path tidak valid.');
      if (op === 'get') { const d = docs.get(path); const r = ok(id); r.exists = d !== undefined; if (d !== undefined) r.data = d; send(c, r); }
      else if (op === 'set') { if (!m.data || typeof m.data !== 'object') return fail(c, id, 'invalid_argument', 'Data tidak valid.'); docs.set(path, m.data); send(c, ok(id)); notify(path); }
      else if (op === 'update') { const cur = docs.get(path); if (!m.data) return fail(c, id, 'invalid_argument', 'x'); if (cur === undefined) return fail(c, id, 'not_found', 'Room tidak ditemukan.'); Object.assign(cur, m.data); send(c, ok(id)); notify(path); }
      else if (op === 'delete') { docs.delete(path); send(c, ok(id)); notify(path); }
      else if (op === 'sub') { if (!subs.has(c)) subs.set(c, new Set()); subs.get(c).add(path); send(c, snap(path)); }
      else if (op === 'unsub') { const s = subs.get(c); if (s) s.delete(path); }
      else if (op === 'acquire') { const now = Date.now(), h = holds.get(path); const got = !h || h.until <= now || h.holder === m.holder; if (got) holds.set(path, { holder: m.holder, until: now + (m.ttl || 8000) }); const r = ok(id); r.acquired = got; send(c, r); }
      else fail(c, id, 'invalid_argument', 'Perintah tidak dikenal.');
    });
  });
  return wss;
};
