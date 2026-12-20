// Run from the "focus hub" folder:  node --test tests/sync.test.mjs
// Two devices against a stand-in server that follows the same rules as the real table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../app/core.js';
import { Cloud } from '../app/sync.js';

const mem = () => { const o = {}; return { getItem: k => o[k] ?? null, setItem: (k, v) => { o[k] = v }, removeItem: k => { delete o[k] } } };
function server() {
  const rows = new Map(); let seq = 0, refresh = 'r0', n = 0;
  const api = { rows, down: false, refreshes: 0, rejectRefresh: false };
  const reply = (status, body) => ({ ok: status < 300, status, text: async () => body == null ? '' : JSON.stringify(body) });
  const session = () => ({ access_token: 'a' + ++n, refresh_token: refresh = 'r' + n, expires_in: 3600, user: { id: 'u1', email: 'a@example.test' } });
  api.fetch = async (url, o = {}) => {
    if (api.down) throw new TypeError('network');
    const u = new URL(url);
    if (u.pathname.endsWith('/token')) {
      if (u.searchParams.get('grant_type') === 'password') return reply(200, session());
      api.refreshes++; if (api.rejectRefresh || JSON.parse(o.body).refresh_token !== refresh) return reply(400, { msg: 'Invalid Refresh Token' }); return reply(200, session());
    }
    if (!o.headers.Authorization) return reply(401, { message: 'no token' });
    if (o.method === 'POST') {
      for (const r of JSON.parse(o.body)) { const k = r.kind + '/' + r.id, old = rows.get(k); if (!old || r.updated_ms >= old.updated_ms) rows.set(k, { ...r, seq: ++seq }) }
      return reply(201, null);
    }
    const from = +u.searchParams.get('seq').slice(3), lim = +u.searchParams.get('limit');
    return reply(200, [...rows.values()].filter(r => r.seq > from).sort((a, b) => a.seq - b.seq).slice(0, lim).map(({ user_id, ...r }) => r));
  };
  return api;
}
async function device(s) {
  const storage = mem(), store = new Store(storage).open('u1'), c = new Cloud({ url: 'https://x.test', key: 'k', store, storage, fetch_: s.fetch });
  await c.signIn('a@example.test', 'pw'); return { store, c, storage };
}

test('a block from one device appears on the other', async () => {
  const s = server(), a = await device(s), b = await device(s);
  a.store.put('block', 'b1', { min: 50 }); await a.c.sync(); await b.c.sync();
  assert.equal(b.store.get('block', 'b1').min, 50); assert.equal(a.store.pending().length, 0); assert.equal(a.c.state, 'ok');
});
test('more rows than one page all arrive', async () => {
  const s = server(), a = await device(s), b = await device(s);
  a.store.putAll(Array.from({ length: 1234 }, (_, i) => ({ kind: 'block', id: 'b' + i, data: { min: i } }))); await a.c.sync(); await b.c.sync();
  assert.equal(b.store.list('block').length, 1234);
});
test('offline work is kept and sent later', async () => {
  const s = server(), a = await device(s); s.down = true; a.store.put('block', 'b1', { min: 50 }); await a.c.sync();
  assert.equal(a.c.state, 'offline'); assert.equal(a.store.pending().length, 1); s.down = false; await a.c.sync(); assert.equal(s.rows.size, 1);
});
test('an old copy never overwrites a newer edit, and deletes travel', async () => {
  const s = server(), a = await device(s), b = await device(s);
  a.store.put('block', 'b1', { min: 45 }, 9000); b.store.put('block', 'b1', { min: 50 }, 5000); await a.c.sync(); await b.c.sync();
  assert.equal(b.store.get('block', 'b1').min, 45); a.store.remove('block', 'b1'); await a.c.sync(); await b.c.sync(); assert.equal(b.store.list('block').length, 0);
});
test('an expired sign-in renews; a rejected one asks to sign in and keeps the data', async () => {
  const s = server(), a = await device(s); a.c.keep({ ...a.c.s, exp: 0 }); s.refreshes = 0; await a.c.sync(); assert.equal(s.refreshes, 1); assert.equal(a.c.state === 'ok' || a.c.error, true);
  a.store.put('block', 'b1', { min: 1 }); a.c.keep({ ...a.c.s, exp: 0 }); s.rejectRefresh = true; await a.c.sync(); assert.equal(a.c.state, 'signin'); assert.equal(a.store.pending().length, 1);
});
test('switching accounts mid-sync never mixes data', async () => {
  const s = server(), a = await device(s); a.store.put('block', 'b1', { min: 1 }); await a.c.sync();
  const b = await device(s), run = b.c.sync(); b.store.open('local'); assert.equal(await run, false); assert.equal(b.store.list('block').length, 0);
});
