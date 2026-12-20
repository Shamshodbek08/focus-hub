// Pure logic: no page, no network. Everything here is covered by tests/core.test.mjs.

export const MIN = 60000;
export const DEFAULTS = { focus: 50, brk: 8, lng: 16, every: 4, cap: 6, lim: 20, rem: 0, ck: 15, half: true, short: 20, vol: 40, auto: false, sound: true, t: [3, 6, 10, 20, 25] };
export const KINDS = ['block', 'break', 'question', 'day', 'settings', 'timer'];
export const IDLE = { p: 'idle' };
export const ASK_AFTER = 2; // minutes past the end of a block before the app asks what that time was

const pad = n => String(n).padStart(2, '0');
export const dateKey = ms => { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) };
export const shiftDay = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dateKey(new Date(y, m - 1, d + n, 12).getTime()) };
export const daysEnding = (key, n) => Array.from({ length: n }, (_, i) => shiftDay(key, i - n + 1));

/* ---------- storage: one record per block / break / day, newest edit wins ---------- */

export class Store {
  constructor(storage, clock = Date.now) { this.storage = storage; this.clock = clock; this.owner = 'local'; this.rows = {}; this.dirty = {} }
  key(owner = this.owner) { return 'focushub.v2:' + owner }
  open(owner = this.owner) {
    this.owner = owner;
    let o = {};
    try { o = JSON.parse(this.storage.getItem(this.key())) || {} } catch (e) { /* unreadable copy: start empty */ }
    this.rows = o.rows || {}; this.dirty = o.dirty || {};
    return this;
  }
  save() { this.storage.setItem(this.key(), JSON.stringify({ rows: this.rows, dirty: this.dirty })) }
  drop(owner) { this.storage.removeItem(this.key(owner)) }
  get(kind, id) { const r = this.rows[kind + '/' + id]; return r && !r.x ? r.d : undefined }
  list(kind) {
    const p = kind + '/', out = [];
    for (const k in this.rows) if (k.startsWith(p) && !this.rows[k].x) out.push({ id: k.slice(p.length), ...this.rows[k].d });
    return out;
  }
  _set(kind, id, d, x, u) {
    const k = kind + '/' + id, prev = this.rows[k];
    u = Math.max(u || this.clock(), prev ? prev.u + 1 : 1);
    this.rows[k] = x ? { d, u, x: 1 } : { d, u }; this.dirty[k] = u;
  }
  put(kind, id, data, u) { this._set(kind, id, data, false, u); this.save() }
  putAll(writes) { writes.forEach(w => this._set(w.kind, w.id, w.data, false, w.u)); this.save() }
  remove(kind, id) { const d = this.get(kind, id); if (d) { this._set(kind, id, d, true); this.save() } }
  pending() {
    return Object.entries(this.dirty).filter(([k]) => this.rows[k]).map(([k, u]) => {
      const i = k.indexOf('/'), r = this.rows[k];
      return { kind: k.slice(0, i), id: k.slice(i + 1), data: r.d, deleted: !!r.x, updated_ms: u };
    });
  }
  sent(rows) { rows.forEach(r => { const k = r.kind + '/' + r.id; if (this.dirty[k] === r.updated_ms) delete this.dirty[k] }); this.save() }
  // Rows from the server. Returns how many changed here.
  merge(rows) {
    let n = 0;
    for (const r of rows) {
      const k = r.kind + '/' + r.id, mine = this.rows[k], u = Number(r.updated_ms);
      if (mine && mine.u >= u) continue;
      this.rows[k] = r.deleted ? { d: r.data, u, x: 1 } : { d: r.data, u }; delete this.dirty[k]; n++;
    }
    if (n) this.save();
    return n;
  }
  // Rows from a backup or the signed-out copy. Never overwrites a newer record; fills gaps in a day.
  bring(rows) {
    let added = 0;
    for (const r of rows) {
      const k = r.kind + '/' + r.id, mine = this.rows[k], u = Number(r.u) || 1;
      if (mine && mine.u >= u) {
        if (r.kind === 'day' && !mine.x) {
          const d = { ...r.data, ...mine.d };
          if (JSON.stringify(Object.keys(d).sort()) !== JSON.stringify(Object.keys(mine.d).sort())) this._set('day', r.id, d, false);
        }
        continue;
      }
      this.rows[k] = r.x ? { d: r.data, u, x: 1 } : { d: r.data, u }; this.dirty[k] = u; added++;
    }
    this.save();
    return added;
  }
  dump() { return Object.entries(this.rows).map(([k, r]) => { const i = k.indexOf('/'); return { kind: k.slice(0, i), id: k.slice(i + 1), data: r.d, u: r.u, ...(r.x ? { x: 1 } : {}) } }) }
}

/* ---------- backups ---------- */

const num = v => typeof v === 'number' && isFinite(v);
export function readBackup(o) {
  if (o && o.v === 2 && Array.isArray(o.rows)) {
    const rows = o.rows.filter(r => r && KINDS.includes(r.kind) && typeof r.id === 'string' && r.id && r.data && typeof r.data === 'object' && r.kind !== 'timer');
    return rows;
  }
  if (!o || !Array.isArray(o.D)) throw new Error('That file is not a Focus Hub backup.');
  const rows = [], add = (kind, id, data) => rows.push({ kind, id: String(id), data, u: 1 });
  (o.B || []).filter(b => b && num(b.start) && num(b.min)).forEach(b => add('block', 'b' + b.start, { date: b.date || dateKey(b.start), start: b.start, end: b.end, min: b.min, goal: String(b.goal || ''), drift: b.drift || 0, done: !!b.done }));
  o.D.filter(q => q && num(q.start) && num(q.sec)).forEach(q => { const { id, ...d } = q; add('question', 'q' + id, d) });
  Object.entries(o.PL || {}).forEach(([date, p]) => {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !p) return;
    const d = {}; if ((p.chk || []).some(Boolean)) d.chk = p.chk; if ((p.tasks || []).length) d.tasks = p.tasks;
    if (Object.keys(d).length) add('day', date, d);
  });
  if (o.S) add('settings', 'main', o.S);
  return rows;
}

/* ---------- timer ----------
   idle   {p:'idle'}
   run    {p:'run'|'pause', mode:'focus'|'brk'|'lng', planned, len, start, end, left, goal, drift}
   over   {p:'over', after:'focus'|'break', since, goal, kind, brk, last}
   Every step returns {t, w}: the next timer and the records to write. All times are real
   timestamps, so a sleeping tab or a laptop that is switched off changes nothing. */

export const isFocus = t => (t.p === 'run' || t.p === 'pause') && t.mode === 'focus';
export const isBreak = t => (t.p === 'run' || t.p === 'pause') && t.mode !== 'focus';
export const remain = (t, now) => t.p === 'run' ? t.end - now : t.p === 'pause' ? t.left : 0;
export const overMin = (t, now) => t.p === 'over' ? Math.max(0, Math.floor((now - t.since) / MIN)) : 0;
// Added minutes run on the clock but are never credited; removed minutes are not credited either.
export const credit = (t, elapsed) => Math.min(t.planned, Math.max(0, Math.round(elapsed / MIN)));

export function begin(mode, S, now, goal = '') {
  return { p: 'run', mode, planned: S[mode], len: S[mode] * MIN, start: now, end: now + S[mode] * MIN, left: 0, goal, drift: 0 };
}
const breakRec = (start, min, planned, kind, status) => ({ kind: 'break', id: 'r' + start, data: { date: dateKey(start), start, end: start + min * MIN, min, planned, kind, status } });
const extraRec = (start, min, goal) => ({ kind: 'block', id: 'x' + start, data: { date: dateKey(start), start, end: start + min * MIN, min, goal: goal || 'Extra focus', drift: 0, done: false, extra: true } });
const blockRec = (t, end, min, done) => ({ kind: 'block', id: 'b' + t.start, data: { date: dateKey(t.start), start: t.start, end, min, goal: t.goal, drift: t.drift, done } });
const statusFor = (min, planned) => min >= planned * .8 ? 'taken' : 'short';
const afterFocus = (t, at, S, doneThatDay) => {
  const kind = doneThatDay > 0 && doneThatDay % S.every === 0 ? 'lng' : 'brk';
  return { p: 'over', after: 'focus', since: at, goal: t.goal, kind, brk: S[kind] };
};

// The clock reached zero. Logged at the time it really ended, however late the page notices.
export function complete(t, S, doneThatDay) {
  if (t.mode === 'focus') return { t: afterFocus(t, t.end, S, doneThatDay + 1), w: [blockRec(t, t.end, credit(t, t.len), true)] };
  const r = breakRec(t.start, Math.round(t.len / MIN), t.planned, t.mode, 'taken'); r.data.end = t.end;
  return { t: { p: 'over', after: 'break', since: t.end, last: r.id }, w: [r] };
}
export function finishEarly(t, S, now, doneThatDay) {
  const el = t.len - Math.max(0, remain(t, now));
  if (t.mode === 'focus') return el < MIN ? { t: IDLE, w: [] } : { t: afterFocus(t, now, S, doneThatDay), w: [blockRec(t, now, credit(t, el), false)] };
  const min = Math.round(el / MIN), r = breakRec(t.start, min, t.planned, t.mode, min < 1 ? 'skipped' : statusFor(min, t.planned)); r.data.end = now;
  return { t: IDLE, w: [r] };
}
export function adjust(t, n, now) {
  if (!isFocus(t)) return t;
  const ms = Math.max(n * MIN, MIN - remain(t, now)); // always leave a minute on the clock
  if (n < 0 && ms >= 0) return t;
  return { ...t, len: t.len + ms, ...(t.p === 'run' ? { end: t.end + ms } : { left: t.left + ms }) };
}
export function pause(t, now) {
  return t.p === 'run' ? { ...t, p: 'pause', left: Math.max(0, t.end - now) } : t.p === 'pause' ? { ...t, p: 'run', end: now + t.left } : t;
}
export function tookBreak(t) {
  if (t.p === 'over' && t.after === 'focus') return { t: IDLE, w: [breakRec(t.since, t.brk, t.brk, t.kind, 'taken')] };
  if (isBreak(t)) return { t: IDLE, w: [breakRec(t.start, t.planned, t.planned, t.mode, 'taken')] };
  return { t, w: [] };
}
// What was the time since the timer ended? how: 'break' | 'focus' | 'split' | 'none'
export function classify(t, how, minutes, now, lastBreak) {
  const max = overMin(t, now), n = Math.min(max, Math.max(0, Math.round(minutes)));
  if (t.p !== 'over') return { t, w: [] };
  if (how === 'none' || n < 1) return { t: IDLE, w: [] };
  if (t.after === 'break') {
    if (how === 'break' && lastBreak) return { t: IDLE, w: [{ kind: 'break', id: t.last, data: { ...lastBreak, min: lastBreak.min + n, end: t.since + n * MIN } }] };
    return { t: IDLE, w: [extraRec(t.since, n, t.goal)] };
  }
  if (how === 'break') return { t: IDLE, w: [breakRec(t.since, n, t.brk, t.kind, statusFor(n, t.brk))] };
  if (how === 'focus') return { t: { ...t, since: now }, w: [extraRec(t.since, n, t.goal)] }; // the break is still due
  const b = Math.min(n, t.brk), w = [breakRec(t.since, b, t.brk, t.kind, statusFor(b, t.brk))];
  if (n > b) w.push(extraRec(t.since + b * MIN, n - b, t.goal));
  return { t: IDLE, w };
}
// Going straight to the next block means the break that was due got skipped.
export const skipBreak = t => t.p === 'over' && t.after === 'focus' ? [{ ...breakRec(t.since, 0, t.brk, t.kind, 'skipped') }] : [];

/* ---------- numbers ---------- */

export const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
export function summarize(blocks, breaks) {
  const real = blocks.filter(b => !b.extra);
  return {
    blocks: real.filter(b => b.done).length, sessions: real.length, focus: sum(blocks, b => b.min), drift: sum(blocks, b => b.drift || 0),
    breakMin: sum(breaks, b => b.min), taken: breaks.filter(b => b.status === 'taken').length, short: breaks.filter(b => b.status === 'short').length, skipped: breaks.filter(b => b.status === 'skipped').length,
  };
}
export function byDay(blocks, breaks, keys) {
  const m = {}; keys.forEach(k => m[k] = { b: [], r: [] });
  blocks.forEach(b => m[b.date] && m[b.date].b.push(b)); breaks.forEach(r => m[r.date] && m[r.date].r.push(r));
  return keys.map(k => ({ date: k, ...summarize(m[k].b, m[k].r) }));
}
export const lastTip = (days, before) => days.filter(d => d.id < before && d.r && (d.r.tip || '').trim()).sort((a, b) => a.id < b.id ? 1 : -1)[0];
export const fmtMin = m => { m = Math.round(m); return m >= 60 ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + pad(m % 60) + 'm' : '') : m + 'm' };
export const clock = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60) };
