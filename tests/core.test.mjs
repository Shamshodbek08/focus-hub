// Run from the "focus hub" folder:  node --test tests/core.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as C from '../app/core.js';

const S = { ...C.DEFAULTS }, T0 = new Date(2026, 11, 14, 10, 0).getTime(), m = n => n * C.MIN;
const mem = () => { const o = {}; return { getItem: k => o[k] ?? null, setItem: (k, v) => { o[k] = v }, removeItem: k => { delete o[k] } } };
const over = () => C.complete(C.begin('focus', S, T0, 'Physics'), S, 0).t;

test('a block noticed hours late is logged at the time it really ended', () => {
  const { t, w } = C.complete(C.begin('focus', S, T0, 'Physics'), S, 0);
  assert.equal(w[0].data.min, 50); assert.equal(w[0].data.end, T0 + m(50));
  assert.equal(C.overMin(t, T0 + m(113)), 63);
});
test('added minutes run on the clock but only 50 are saved', () => {
  const t = C.adjust(C.begin('focus', S, T0), 5, T0 + m(10));
  assert.equal(C.remain(t, T0 + m(10)), m(45)); assert.equal(C.complete(t, S, 0).w[0].data.min, 50);
});
test('removed minutes shorten the clock and the saved time', () => {
  const t = C.adjust(C.begin('focus', S, T0), -5, T0 + m(10));
  assert.equal(C.complete(t, S, 0).w[0].data.min, 45);
  assert.equal(C.complete(C.adjust(t, 5, T0 + m(11)), S, 0).w[0].data.min, 50);
});
test('minus cannot push the clock below one minute, and never adds time', () => {
  const t = C.begin('focus', S, T0);
  assert.equal(C.remain(C.adjust(t, -5, T0 + m(48)), T0 + m(48)), m(1));
  assert.equal(C.adjust(t, -5, T0 + m(49.5)), t);
});
test('minutes can be adjusted while paused', () => {
  const p = C.pause(C.begin('focus', S, T0), T0 + m(20)), q = C.adjust(p, -10, T0 + m(60));
  assert.equal(q.left, m(20)); assert.equal(C.pause(q, T0 + m(60)).end, T0 + m(80));
});
test('overtime: all break, all focus, break then focus, do not count', () => {
  const now = T0 + m(113);
  let r = C.classify(over(), 'break', 63, now); assert.deepEqual([r.w.length, r.w[0].data.min, r.w[0].data.status, r.t.p], [1, 63, 'taken', 'idle']);
  r = C.classify(over(), 'focus', 63, now); assert.equal(r.w[0].data.min, 63); assert.equal(r.w[0].data.extra, true); assert.equal(r.t.after, 'focus', 'break is still due');
  r = C.classify(over(), 'split', 63, now); assert.deepEqual(r.w.map(x => x.data.min), [8, 55]); assert.equal(r.w[1].data.start, T0 + m(58));
  r = C.classify(over(), 'none', 63, now); assert.equal(r.w.length, 0);
});
test('overtime minutes can be lowered but never above the real time', () => {
  assert.equal(C.classify(over(), 'focus', 20, T0 + m(113)).w[0].data.min, 20);
  assert.equal(C.classify(over(), 'focus', 900, T0 + m(113)).w[0].data.min, 63);
  assert.deepEqual(C.classify(over(), 'split', 5, T0 + m(113)).w.map(x => [x.data.min, x.data.status]), [[5, 'short']]);
});
test('extra focus adds minutes, not blocks', () => {
  const b = [...C.complete(C.begin('focus', S, T0), S, 0).w, ...C.classify(over(), 'focus', 63, T0 + m(113)).w].map(x => x.data), s = C.summarize(b, []);
  assert.equal(s.focus, 113); assert.equal(s.blocks, 1); assert.equal(s.sessions, 1);
});
test('took the break logs the full break, after a block or during a break', () => {
  assert.equal(C.tookBreak(over()).w[0].data.min, 8);
  assert.equal(C.tookBreak(C.begin('lng', S, T0)).w[0].data.min, 16);
});
test('breaks: skipped, cut short, taken, extended', () => {
  assert.equal(C.skipBreak(over())[0].data.status, 'skipped');
  assert.equal(C.finishEarly(C.begin('brk', S, T0), S, T0 + m(3), 0).w[0].data.status, 'short');
  assert.equal(C.finishEarly(C.begin('brk', S, T0), S, T0 + 20000, 0).w[0].data.status, 'skipped');
  const d = C.complete(C.begin('brk', S, T0), S, 0); assert.equal(d.w[0].data.status, 'taken');
  assert.equal(C.classify(d.t, 'break', 12, T0 + m(20), d.w[0].data).w[0].data.min, 20);
  assert.equal(C.skipBreak(d.t).length, 0);
});
test('every 4th block of the day earns the long break', () => {
  assert.equal(C.complete(C.begin('focus', S, T0), S, 3).t.kind, 'lng'); assert.equal(C.complete(C.begin('focus', S, T0), S, 2).t.kind, 'brk');
});
test('finishing early saves the real minutes; under a minute saves nothing', () => {
  const r = C.finishEarly(C.begin('focus', S, T0), S, T0 + m(22), 0); assert.equal(r.w[0].data.min, 22); assert.equal(r.w[0].data.done, false);
  assert.equal(C.finishEarly(C.begin('focus', S, T0), S, T0 + 30000, 0).w.length, 0);
});
test('two devices finishing the same block produce one record', () => {
  const t = C.begin('focus', S, T0); assert.equal(C.complete(t, S, 0).w[0].id, C.complete(t, S, 0).w[0].id);
});
test('sync: newest edit wins, edits made during a send stay pending', () => {
  let now = 1000; const a = new C.Store(mem(), () => now).open(), b = new C.Store(mem(), () => now).open();
  a.put('block', 'b1', { min: 50 }); const sending = a.pending(); now = 2000; a.put('block', 'b1', { min: 45 }); a.sent(sending);
  assert.equal(a.pending().length, 1); b.merge(sending); assert.equal(b.get('block', 'b1').min, 50);
  b.merge(a.pending()); assert.equal(b.get('block', 'b1').min, 45); assert.equal(b.merge(sending), 0); assert.equal(b.pending().length, 0);
  a.remove('block', 'b1'); b.merge(a.pending()); assert.equal(b.list('block').length, 0);
});
test('data survives a reload and is separate per account', () => {
  const s = mem(), a = new C.Store(s).open('u1'); a.put('day', '2026-12-14', { r: { tip: 'x' } });
  assert.equal(new C.Store(s).open('u1').get('day', '2026-12-14').r.tip, 'x'); assert.equal(new C.Store(s).open('u2').list('day').length, 0);
});
test('importing twice adds nothing and keeps newer edits and today’s check-in', () => {
  const a = new C.Store(mem()).open(); a.put('day', '2026-12-14', { r: { mood: 4 } });
  const rows = C.readBackup({ D: [], B: [{ date: '2026-12-14', start: T0, end: T0 + m(60), min: 50, goal: 'g', drift: 1, done: true }], PL: { '2026-12-14': { tasks: [], chk: [1, 1, 0, 0] } } });
  a.bring(rows); assert.deepEqual(a.get('day', '2026-12-14'), { chk: [1, 1, 0, 0], r: { mood: 4 } });
  a.put('block', 'b' + T0, { ...a.get('block', 'b' + T0), min: 40 }); assert.equal(a.bring(rows), 0); assert.equal(a.get('block', 'b' + T0).min, 40);
  assert.throws(() => C.readBackup({ hello: 1 }));
});
test('an exported backup restores everything', () => {
  const a = new C.Store(mem()).open(), b = new C.Store(mem()).open(); a.put('break', 'r1', { min: 8 }); a.put('block', 'b1', { min: 1 }); a.remove('block', 'b1');
  b.bring(C.readBackup(JSON.parse(JSON.stringify({ v: 2, rows: a.dump() })))); assert.equal(b.list('break').length, 1); assert.equal(b.list('block').length, 0);
});
test('past suggestion is the latest one before today', () => {
  const d = [{ id: '2026-12-10', r: { tip: 'old' } }, { id: '2026-12-12', r: { tip: 'sleep' } }, { id: '2026-12-13', r: { tip: ' ' } }, { id: '2026-12-14', r: { tip: 'today' } }];
  assert.equal(C.lastTip(d, '2026-12-14').r.tip, 'sleep');
});
test('day keys cross months and years', () => { assert.equal(C.shiftDay('2027-01-01', -1), '2026-12-31'); assert.equal(C.daysEnding('2026-12-02', 3)[0], '2026-11-30') });

const real = new URL('../focus-hub-data.json', import.meta.url);
test('your real data imports completely', { skip: !fs.existsSync(real) }, () => {
  const o = JSON.parse(fs.readFileSync(real, 'utf8')), a = new C.Store(mem()).open(); a.bring(C.readBackup(o));
  assert.equal(a.list('block').length, o.B.length); assert.equal(a.list('question').length, o.D.length);
  assert.equal(C.sum(a.list('block'), b => b.min), C.sum(o.B, b => b.min)); assert.equal(C.sum(a.list('block'), b => b.drift), C.sum(o.B, b => b.drift));
  assert.equal(a.get('settings', 'main').focus, o.S.focus);
});
