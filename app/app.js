import * as C from './core.js';
import { Cloud } from './sync.js';
import { focusChart, breakChart, dayName, longDay } from './charts.js';
import { URL_, KEY } from './config.js';

const $ = i => document.getElementById(i), all = (q, r = document) => [...r.querySelectorAll(q)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hide = (id, on) => $(id).classList.toggle('hide', on);
const ls = { get: k => { try { return localStorage.getItem(k) } catch (e) { return null } }, set: (k, v) => { try { localStorage.setItem(k, v) } catch (e) { /* private window */ } } };
const hm = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

const store = new C.Store(localStorage), rawSave = store.save.bind(store);
store.save = () => { try { rawSave() } catch (e) { say('This browser could not save your data. Download a backup in Settings.') } };
store.open(ls.get('focushub.owner') || 'local');

const today = () => C.dateKey(Date.now());
const S = () => ({ ...C.DEFAULTS, ...store.get('settings', 'main') });
const timer = () => store.get('timer', 'main') || C.IDLE;
const quest = () => { const q = store.get('timer', 'question'); return q && q.start ? q : null };
const dayRec = k => store.get('day', k) || {};
const blocks = () => store.list('block'), breaks = () => store.list('break');
const doneOn = k => blocks().filter(b => b.date === k && b.done).length;

const cloud = new Cloud({ url: URL_, key: KEY, store, onChange: () => { prevRem = null; renderAll() }, onState: () => { drawChip(); drawAccount() } });
let syncT; const queue = () => { drawChip(); clearTimeout(syncT); syncT = setTimeout(() => cloud.sync(), 1200) };

function setTimer(t, w = [], u) { store.putAll([...w.map(x => ({ ...x, u })), { kind: 'timer', id: 'main', data: t, u }]); prevRem = null; askEdited = false; queue(); renderAll() }
function setDay(k, patch) { store.put('day', k, { ...dayRec(k), ...patch }); queue() }

/* ---------- sound and alerts ---------- */
let AC = null;
function ac() { try { AC = AC || new AudioContext(); if (AC.state === 'suspended') AC.resume() } catch (e) { /* no sound */ } return AC }
function tone(f, at, len, vol) {
  const c = ac(); if (!c) return; const T = c.currentTime + at, g = c.createGain(); g.connect(c.destination);
  g.gain.setValueAtTime(.0001, T); g.gain.exponentialRampToValueAtTime(Math.max(vol, .0002), T + .04); g.gain.exponentialRampToValueAtTime(.0001, T + len);
  [[f, 1], [f * 2, .2]].forEach(([q, v]) => { const o = c.createOscillator(), h = c.createGain(); h.gain.value = v; o.frequency.value = q; o.connect(h); h.connect(g); o.start(T); o.stop(T + len + .05) });
}
function chime(k) { const s = S(); if (!s.sound || !s.vol) return; const v = s.vol / 200; k === 'end' ? [523.25, 659.25, 783.99].forEach((f, i) => tone(f, i * .6, 1.5, v)) : k === 'one' ? tone(659.25, 0, 1.3, v) : tone(587.33, 0, 1, v * .7) }
async function notify(text, sticky) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const o = { body: text, tag: sticky ? 'focushub-end' : 'focushub', renotify: true, requireInteraction: !!sticky, silent: !!(AC && AC.state === 'running'), icon: 'icon-192.png' };
  try { const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (r && r.active) { await r.showNotification('Focus Hub', o); return true } } catch (e) { /* fall through */ }
  try { delete o.renotify; const n = new Notification('Focus Hub', o); n.onclick = () => { window.focus(); n.close() }; return true } catch (e) { return false }
}
let sayT; function say(text, keep) { $('banner').textContent = text; hide('banner', false); clearTimeout(sayT); if (!keep) sayT = setTimeout(() => hide('banner', true), 20000) }
function nudge(text, kind, sticky) { chime(kind); say(text, sticky); notify(text, sticky) }
$('banner').onclick = () => hide('banner', true);

/* ---------- the clock ---------- */
let last = Date.now(), prevRem = null, prevQ = null, hold = 0, askEdited = false, seenDay = today();
// After sleep or on opening, check the other devices before deciding that a block has ended.
function wake() { store.open(); prevRem = prevQ = null; if (cloud.user) { hold = Date.now() + 5000; cloud.sync().finally(() => { hold = 0; tick() }) } renderAll() }

function finishNow(t, now) {
  const late = Math.floor((now - t.end) / C.MIN), s = S(), r = C.complete(t, s, doneOn(C.dateKey(t.start))), ago = late ? ` It ended ${C.fmtMin(late)} ago.` : '';
  setTimer(r.t, r.w, t.end);
  if (t.mode === 'focus') nudge('Focus block finished.' + (ago || ' Take your break away from the desk.'), 'end', true);
  else if (s.auto && !late && doneOn(today()) < s.cap) { setTimer(C.begin('focus', s, now, goal())); nudge('Break over. The next block has started.', 'one') }
  else nudge('Break over.' + (ago || ' Ready for the next block?'), 'one', true);
}
const crossed = (a, b, at) => a != null && a > at && b <= at;
function reminders(t, rem) {
  if (t.p !== 'run' || prevRem == null) return; const s = S(), f = t.mode === 'focus', left = C.clock(rem / 1000);
  if (f && s.ck && rem > 30000) { const a = Math.floor((t.len - prevRem) / (s.ck * C.MIN)), b = Math.floor((t.len - rem) / (s.ck * C.MIN)); if (b > a) return nudge(`Check-in: are you still on “${t.goal}”? If you drifted, tap the drift button and go back.`) }
  if (s.half && crossed(prevRem, rem, t.len / 2)) return nudge(f ? `Halfway through the block, ${left} left.` : `Break is halfway, ${left} left.`);
  if (crossed(prevRem, rem, t.len * s.short / 100)) nudge(f ? `${left} left in this block. Wrap up what you are on.` : `Break ends in ${left}.`);
}
function questionReminders(q, e) {
  if (prevQ == null || !q.run) return; const s = S(), tg = s.t[q.diff - 1], up = at => prevQ < at && e >= at;
  if (up(s.lim * 60)) nudge(`Over ${s.lim} min on this question. Look at a hint, then log it honestly.`);
  else if (up(tg * 60)) nudge(`Time check: you hit your ${tg} min target on this question.`);
  else if (s.half && up(tg * 30)) nudge(`Halfway to your ${tg} min target. Do you have a plan, or are you stuck?`);
  else if (s.rem && Math.floor(e / (s.rem * 60)) > Math.floor(prevQ / (s.rem * 60))) nudge(`Still on this question: ${C.clock(e)} so far.`);
}

function tick() {
  const now = Date.now(), gap = now - last; last = now;
  if (gap > 30000) return wake();
  if (today() !== seenDay) { seenDay = today(); if (!$('checkin').contains(document.activeElement)) ciKey = defaultDay(); renderAll() }
  let t = timer();
  if (t.p === 'run' && now >= t.end) { if (now < hold) return; finishNow(t, now); t = timer() }
  const rem = C.remain(t, now); reminders(t, rem); prevRem = t.p === 'run' ? rem : null;
  drawClock(t, now); drawQuestion(now);
}
function drawClock(t, now) {
  const s = S(), over = t.p === 'over', rem = C.remain(t, now), el = over ? (now - t.since) / 1000 : Math.ceil(rem / 1000);
  const text = over ? '+' + C.clock(el) : t.p === 'idle' ? C.clock(s.focus * 60) : C.clock(el);
  $('clock').textContent = text; $('clock').className = 'clock' + (over ? ' over' : '');
  $('pbar').style.width = over ? '100%' : t.p === 'idle' ? '0' : Math.min(100, 100 * (1 - rem / t.len)) + '%'; $('pbar').className = C.isBreak(t) ? 'b' : '';
  document.title = over ? `+${C.clock(el)} · ${t.after === 'focus' ? 'Block' : 'Break'} finished` : t.p === 'idle' ? 'Focus Hub' : `${text} · ${C.isFocus(t) ? 'Focus' : 'Break'}`;
  drawAsk(t, now);
}
let askHtml = '';
function drawAsk(t, now) {
  const m = C.overMin(t, now), on = t.p === 'over' && m >= (t.after === 'focus' ? C.ASK_AFTER : 5);
  hide('ask', !on); hide('bNext', !(t.p === 'over' && t.after === 'focus' && !on)); if (!on) { askHtml = ''; return }
  $('askTitle').textContent = `${C.fmtMin(m)} since your ${t.after === 'focus' ? 'block' : 'break'} ended. What was it?`;
  const inp = $('askMin'); inp.max = m; if (!askEdited) inp.value = m;
  const n = Math.max(0, Math.min(m, Math.round(+inp.value || 0))), b = Math.min(n, t.brk || 0);
  const list = t.after === 'focus' ? [['break', `All break (${C.fmtMin(n)})`], ['focus', `All focus (${C.fmtMin(n)})`], ...(n > b ? [['split', `${b}m break + ${C.fmtMin(n - b)} focus`]] : []), ['none', 'Don’t count it']]
    : [['break', `A longer break (+${C.fmtMin(n)})`], ['focus', `Focus (${C.fmtMin(n)})`], ['none', 'Don’t count it']];
  const html = list.map(([k, l]) => `<button data-how="${k}"${!n && k !== 'none' ? ' disabled' : ''}>${l}</button>`).join('');
  if (html !== askHtml) { // keep the pressed or focused button alive when only its label changes
    const old = all('button', $('askBtns'));
    if (old.length === list.length) list.forEach(([k, l], i) => { old[i].dataset.how = k; old[i].textContent = l; old[i].disabled = !n && k !== 'none' }); else $('askBtns').innerHTML = html;
    askHtml = html;
  }
}
function drawTimer() {
  const t = timer(), s = S(), idle = t.p === 'idle', over = t.p === 'over', f = C.isFocus(t), b = C.isBreak(t), n = doneOn(today());
  hide('bGo', !(idle || (over && t.after === 'break'))); hide('bBrk', !(over && t.after === 'focus')); hide('bTook', !((over && t.after === 'focus') || b));
  hide('bPause', !(f || b)); hide('bDrift', !f); hide('bEnd', !(f || b)); hide('bCancel', idle); hide('adj', !f);
  $('bGo').textContent = over ? 'Start next block' : 'Start focus block'; $('bPause').textContent = t.p === 'pause' ? 'Resume' : 'Pause'; $('bEnd').textContent = b ? 'End break' : 'Finish early'; $('bCancel').textContent = over ? 'Done for now' : 'Cancel';
  if (over && t.after === 'focus') $('bBrk').textContent = `Start ${t.kind === 'lng' ? 'long ' : ''}break (${t.brk} min)`;
  $('drifts').textContent = t.drift || 0;
  $('mode').textContent = idle ? 'Ready' : over ? (t.after === 'focus' ? 'Block finished · ' + t.goal : 'Break over') : (f ? 'Focus · ' + t.goal : t.mode === 'lng' ? 'Long break' : 'Short break') + (t.p === 'pause' ? ' · paused' : '');
  $('hint').textContent = idle ? (n >= s.cap ? `You reached your ${s.cap} blocks for today. Resting is part of the plan.` : 'Pick what you will finish in this block.') : over ? (t.after === 'focus' ? 'The clock keeps counting until you choose what comes next.' : '') : b ? 'Stand up, drink water, look at something far away.' : '';
  if (f) { const len = Math.round(t.len / C.MIN); $('adjNote').textContent = len === t.planned ? 'Added minutes are not saved as focus time.' : `The clock runs ${len} min. ${Math.min(len, t.planned)} min will be saved.` }
}

const goal = () => $('goal').value.trim() || 'Study';
$('bGo').onclick = () => { ac(); hide('banner', true); setTimer(C.begin('focus', S(), Date.now(), goal())); tick() };
$('bNext').onclick = () => { ac(); hide('banner', true); setTimer(C.begin('focus', S(), Date.now(), goal()), C.skipBreak(timer())); tick() };
$('bBrk').onclick = () => { ac(); hide('banner', true); setTimer(C.begin(timer().kind || 'brk', S(), Date.now())); tick() };
$('bTook').onclick = () => { const r = C.tookBreak(timer()); hide('banner', true); setTimer(r.t, r.w); say(`Logged a ${r.w[0].data.min} min break.`); tick() };
$('bPause').onclick = () => { setTimer(C.pause(timer(), Date.now())); tick() };
$('bDrift').onclick = () => { const t = timer(); setTimer({ ...t, drift: t.drift + 1 }) };
$('bEnd').onclick = () => { const t = timer(), r = C.finishEarly(t, S(), Date.now(), doneOn(C.dateKey(t.start))); setTimer(r.t, r.w); tick() };
$('bCancel').onclick = () => { if (timer().p === 'over' || confirm('Cancel this timer without saving it?')) { hide('banner', true); setTimer(C.IDLE); tick() } };
$('adj').onclick = e => { const n = +e.target.dataset.add; if (n) { setTimer(C.adjust(timer(), n, Date.now())); tick() } };
$('askMin').oninput = () => { askEdited = true; drawAsk(timer(), Date.now()) };
$('askBtns').onclick = e => {
  const how = e.target.dataset.how, t = timer(); if (!how) return;
  const r = C.classify(t, how, +$('askMin').value, Date.now(), t.last && store.get('break', t.last)); hide('banner', true); setTimer(r.t, r.w);
  say(how === 'none' ? 'Not counted.' : 'Saved: ' + r.w.map(w => w.kind === 'break' ? `${C.fmtMin(w.data.min)} break` : `${C.fmtMin(w.data.min)} focus`).join(' and ') + '.'); tick();
};

/* ---------- focus page ---------- */
const pips = (n, cap) => `<div class="pips" aria-hidden="true">${Array.from({ length: Math.max(n, cap) }, (_, i) => `<i class="${i < n ? 'f' : ''}"></i>`).join('')}</div>`;
function sumDay(k) { return C.summarize(blocks().filter(b => b.date === k), breaks().filter(b => b.date === k)) }
function drawToday() {
  const s = sumDay(today()), cap = S().cap, t = timer();
  const drifts = s.drift + (C.isFocus(t) && C.dateKey(t.start) === today() ? t.drift : 0); // the running block counts too
  $('today').innerHTML = `<div>${pips(s.blocks, cap)}<span>${s.blocks > cap ? `${s.blocks} blocks, goal was ${cap}` : `${s.blocks} of ${cap} blocks`}</span></div><div><b>${Math.round(s.focus)} min</b><span>focus today</span></div><div><b>${C.fmtMin(s.breakMin)}</b><span>${plural(s.taken + s.short, 'break')}${s.skipped ? `, ${s.skipped} skipped` : ''}</span></div><div><b>${drifts}</b><span>${drifts === 1 ? 'drift' : 'drifts'} today</span></div>`;
}
const CHECKS = ['Phone in another room', 'Slept enough', 'Ate and drank water', 'Moved or stretched', 'Reviewed my past suggestions'];
function drawChecks() {
  const c = dayRec(today()).chk || [], tip = C.lastTip(store.list('day'), today());
  $('checks').innerHTML = CHECKS.map((l, i) => `<label class="ck"><input type="checkbox" data-c="${i}"${c[i] ? ' checked' : ''}>${l}</label>`).join('');
  hide('tip', !tip); if (tip) { $('tip').innerHTML = `<small>From you, ${longDay(tip.id)}</small>`; $('tip').append(tip.r.tip.trim()) }
}
$('checks').onchange = e => { const c = CHECKS.map((_, i) => (dayRec(today()).chk || [])[i] ? 1 : 0); c[+e.target.dataset.c] = e.target.checked ? 1 : 0; setDay(today(), { chk: c }) };

const PICKS = [['mood', 'Mood', ['😞', '😕', '😐', '🙂', '😄'], ['Bad', 'Not great', 'Okay', 'Good', 'Great']], ['energy', 'Energy', ['Low', 'Okay', 'High']], ['quality', 'Focus quality', ['Scattered', 'Okay', 'Deep']],
  ['blocker', 'Biggest blocker', ['Nothing', 'Phone', 'Tired', 'Hard material', 'Unclear goal', 'Interruptions']], ['plan', 'Compared to plan', ['Did less', 'About right', 'Did more']]];
const FACES = PICKS[0][2];
const defaultDay = () => { const y = C.shiftDay(today(), -1); return new Date().getHours() < 4 && doneOn(y) ? y : today() };
let ciKey = defaultDay();
function drawCheckin() {
  const r = dayRec(ciKey).r || {}, s = sumDay(ciKey), isT = ciKey === today();
  all('button', $('ciDay')).forEach(b => b.classList.toggle('on', C.shiftDay(today(), +b.dataset.d) === ciKey));
  $('ciSum').textContent = `${isT ? 'Today you' : 'You'} did ${plural(s.blocks, 'block')} and ${C.fmtMin(s.focus)} of focus, with ${C.fmtMin(s.breakMin)} of breaks${s.skipped ? ` and ${s.skipped} skipped` : ''}.`;
  const t = dayRec(today()).r || {}; $('ciState').textContent = Object.values(t).some(v => v != null && v !== '') ? '· started for today' : '';
  $('ciPick').innerHTML = PICKS.map(([k, l, o, names]) => `<div class="pick ${k}" role="group" aria-label="${l}"><span>${l}</span>${o.map((x, i) => `<button data-k="${k}" data-v="${i}" aria-pressed="${r[k] === i}"${names ? ` aria-label="${names[i]}" title="${names[i]}"` : ''}>${x}</button>`).join('')}</div>`).join('');
  all('textarea', $('checkin')).forEach(a => { if (a !== document.activeElement) a.value = r[a.dataset.f] || '' });
}
// Folded or open, it stays the way you left it on this device.
$('checkin').open = ls.get('focushub.checkin') === 'open';
$('checkin').addEventListener('toggle', () => ls.set('focushub.checkin', $('checkin').open ? 'open' : 'closed'));
const saveCi = patch => { setDay(ciKey, { r: { ...dayRec(ciKey).r, ...patch } }); $('ciSaved').textContent = 'Saved ' + hm(Date.now()) };
$('ciPick').onclick = e => { const { k, v } = e.target.dataset; if (!k) return; const r = dayRec(ciKey).r || {}; saveCi({ [k]: r[k] === +v ? null : +v }); drawCheckin(); $('ciPick').querySelector(`[data-k=${k}][data-v="${v}"]`).focus() };
$('checkin').oninput = e => { if (e.target.dataset.f) saveCi({ [e.target.dataset.f]: e.target.value }) };
$('ciDay').onclick = e => { if (e.target.dataset.d) { ciKey = C.shiftDay(today(), +e.target.dataset.d); $('ciSaved').textContent = 'Saves as you type.'; drawCheckin() } };

const table = (h, rows, empty = 'Nothing yet.') => rows.length ? `<table><tr>${h.map(x => `<th>${x}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.join('')}</tr>`).join('')}</table>` : `<span class="mut">${empty}</span>`;
const td = (v, w) => `<td${w ? ' class="w"' : ''}>${v}</td>`;
const STATUS = { taken: 'Break', short: 'Break, cut short', skipped: 'Break skipped' };
function logTable(from, to, withDate) {
  const rows = [...blocks().map(b => ({ ...b, k: 'block' })), ...breaks().map(b => ({ ...b, k: 'break' }))].filter(x => x.date >= from && x.date <= to).sort((a, b) => b.start - a.start || (a.k === 'block' ? 1 : -1));
  return [rows.length, table([...(withDate ? ['Day'] : []), 'Time', 'What', 'Minutes', ''], rows.map(x => {
    const what = x.k === 'break' ? STATUS[x.status] : x.extra ? 'Extra focus' : x.done ? 'Block' : 'Block, ended early', g = x.k === 'block' && x.goal ? ' · ' + esc(x.goal) : '';
    return [...(withDate ? [td(dayName(x.date, 30))] : []), td(hm(x.start)), td(what + g, 1), td(`<input type="number" min="0" max="1440" value="${x.min}" data-edit="${x.k}/${esc(x.id)}" aria-label="Minutes">`), td(`<button data-del="${x.k}/${esc(x.id)}">Delete</button>`)];
  }))];
}
document.addEventListener('change', e => {
  const k = e.target.dataset && e.target.dataset.edit; if (!k) return; const [kind, id] = k.split('/'), d = store.get(kind, id); if (!d) return;
  const min = Math.max(0, Math.min(1440, Math.round(+e.target.value || 0)));
  store.put(kind, id, { ...d, min, ...(kind === 'break' ? { status: min < 1 ? 'skipped' : min >= d.planned * .8 ? 'taken' : 'short' } : {}) }); queue(); renderAll();
});
document.addEventListener('click', e => {
  const x = e.target.dataset || {};
  if (x.del && confirm('Delete this entry?')) { const [kind, id] = x.del.split('/'); store.remove(kind, id); queue(); renderAll() }
  if (x.redone) { store.put('question', x.redone, { ...store.get('question', x.redone), redo: false }); queue(); renderAll() }
});

const planKey = () => C.shiftDay(today(), +$('planDay').value), tasks = k => dayRec(k).tasks || [];
function drawPlan() {
  const l = tasks(today()); $('planCount').textContent = l.length ? `(${l.filter(t => t.done).length} of ${l.length} done)` : '';
  $('tasks').innerHTML = l.map((t, i) => `<div class="task${t.done ? ' d' : ''}"><input type="checkbox" data-i="${i}"${t.done ? ' checked' : ''} aria-label="Done"><button data-use="${i}" title="Use as goal">${esc(t.t)}</button></div>`).join('') || '<p class="mut">No list for today. It is optional.</p>';
  $('planList').innerHTML = l.filter(t => !t.done).map(t => `<option value="${esc(t.t)}">`).join('');
  if (document.activeElement !== $('planText')) $('planText').value = tasks(planKey()).map(t => t.t).join('\n');
}
$('tasks').onclick = e => { const { i, use } = e.target.dataset, l = tasks(today()).map(t => ({ ...t })); if (use != null) $('goal').value = l[use].t; if (i != null) { l[i].done = e.target.checked; setDay(today(), { tasks: l }); drawPlan() } };
$('planDay').onchange = drawPlan;
$('bPlan').onclick = () => { const k = planKey(), old = tasks(k); setDay(k, { tasks: $('planText').value.split('\n').map(x => x.trim()).filter(Boolean).map(t => ({ t, done: old.some(o => o.t === t && o.done) })) }); drawPlan(); say('List saved.') };

/* ---------- question timer ---------- */
const setQ = q => { store.put('timer', 'question', q || {}); prevQ = null; queue(); drawQuestion(Date.now()) };
const qSec = (q, now) => (q.acc + (q.run ? now - q.since : 0)) / 1000;
function drawQuestion(now) {
  const q = quest(), s = S(), e = q ? qSec(q, now) : 0, tg = q ? s.t[q.diff - 1] : 0;
  if (q) { questionReminders(q, e); prevQ = q.run ? e : null }
  $('qclock').textContent = C.clock(e); $('qclock').className = 'clock sm' + (q && e >= s.lim * 60 ? ' bad' : q && e >= tg * 60 ? ' warn' : '');
  $('qhint').textContent = !q || q.end ? '' : e >= s.lim * 60 ? `Over ${s.lim} min. Look at a hint, then log it honestly.` : e >= tg * 60 ? `Past your ${tg} min target.` : q.run ? `Target: ${tg} min` : 'Paused';
  hide('bQs', !!q); hide('bQp', !q || !!q.end); hide('bQx', !q || !!q.end); hide('bQd', !q); hide('fin', !(q && q.end)); $('bQp').textContent = q && !q.run ? 'Resume' : 'Pause';
}
$('bQs').onclick = () => { ac(); const now = Date.now(); setQ({ start: now, acc: 0, since: now, run: true, subj: $('subj').value.trim() || 'General', topic: $('topic').value.trim() || '-', qid: $('qid').value.trim() || 'Q' + (store.list('question').length + 1), diff: +$('diff').value }) };
const stopQ = (q, now) => q.run ? { ...q, acc: q.acc + now - q.since, run: false } : q;
$('bQp').onclick = () => { const q = quest(), now = Date.now(); setQ(q.run ? stopQ(q, now) : { ...q, since: now, run: true }) };
$('bQx').onclick = () => { const now = Date.now(); setQ({ ...stopQ(quest(), now), end: now }) };
$('bQd').onclick = () => { if (confirm('Discard this question without saving it?')) setQ(null) };
$('res').onchange = () => hide('errW', $('res').value === 'clean');
$('bQsave').onclick = () => {
  const q = quest(), r = $('res').value;
  store.put('question', 'q' + Date.now(), { qid: q.qid, subj: q.subj, topic: q.topic, diff: q.diff, start: q.start, end: q.end, sec: Math.max(1, Math.round(q.acc / 1000)), res: r, err: r === 'clean' ? '' : $('err').value, note: $('note').value.trim(), redo: r !== 'clean' });
  $('note').value = $('qid').value = ''; $('res').value = 'clean'; hide('errW', true); setQ(null); renderAll();
};

/* ---------- review page ---------- */
let range = 7, moodKey = null;
function drawReview() {
  const s = S(), keys = C.daysEnding(today(), range), before = C.daysEnding(C.shiftDay(today(), -range), range), B = blocks(), R = breaks();
  const inR = (a, k) => a.filter(x => x.date >= k[0] && x.date <= k[k.length - 1]), b = inR(B, keys), pb = B.some(x => x.date <= before[0]) ? inR(B, before) : [], r = inR(R, keys), now = C.summarize(b, r), was = C.summarize(pb, []), days = C.byDay(b, r, keys);
  all('button', $('range')).forEach(x => x.classList.toggle('on', +x.dataset.n === range));
  const best = days.reduce((a, d) => d.focus > a.focus ? d : a), diff = now.focus - was.focus, due = now.taken + now.short + now.skipped;
  $('lead').textContent = !b.length ? 'Finish a focus block and your overview appears here.' : `Best day: ${longDay(best.date)}, with ${C.fmtMin(best.focus)} of focus.` + (pb.length ? ` In total, ${diff === 0 ? 'the same as' : `${C.fmtMin(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than`} the ${range} days before.` : '');
  $('heros').innerHTML = `<div class="big"><b>${C.fmtMin(now.focus)}</b><span>focus in ${range} days</span></div><div><b>${now.blocks}</b><span>blocks finished</span></div><div><b>${due ? `${now.taken + now.short} of ${due}` : '–'}</b><span>${due ? 'breaks taken' : 'breaks, counted from now on'}</span></div>`;
  $('chFocus').innerHTML = focusChart(days, s.cap * s.focus);
  $('chBreaks').innerHTML = due ? breakChart(days) : '<p class="mut">The old version did not save breaks. They appear here from your next one.</p>';
  $('tblDays').innerHTML = table(['Day', 'Focus', 'Blocks', 'Break', 'Taken', 'Cut short', 'Skipped', 'Drifts'], [...days].reverse().map(d => [dayName(d.date, 30), C.fmtMin(d.focus), d.blocks, C.fmtMin(d.breakMin), d.taken, d.short, d.skipped, d.drift].map(x => td(x))));
  const rec = keys.map(k => [k, dayRec(k).r || {}]), filled = ([, x]) => x.mood != null || x.feel || x.worked || x.tip;
  if (!rec.some(filled)) { $('moods').innerHTML = '<p class="mut">Fill in “How was your day?” on the Focus page and your days appear here.</p>'; $('moodDay').innerHTML = '' }
  else {
    if (!rec.some(x => x[0] === moodKey && filled(x))) moodKey = rec.filter(filled).pop()[0];
    $('moods').innerHTML = `<div class="moods">${(range > 7 ? rec.filter(filled) : rec).map(x => `<button data-m="${x[0]}"${filled(x) ? '' : ' disabled'} class="${x[0] === moodKey ? 'on' : ''}" aria-label="${longDay(x[0])}"><i>${FACES[x[1].mood] || (filled(x) ? '📝' : '·')}</i>${dayName(x[0], range)}</button>`).join('')}</div>`;
    const x = dayRec(moodKey).r || {}, bits = PICKS.slice(1).filter(p => x[p[0]] != null).map(p => `${p[1]}: ${p[2][x[p[0]]].toLowerCase()}`);
    $('moodDay').innerHTML = `<div class="entry"><b>${longDay(moodKey)}</b>${bits.length ? `<p class="mut">${bits.join(' · ')}</p>` : ''}${[['feel', 'How it felt'], ['worked', 'What worked'], ['tip', 'For tomorrow']].filter(f => x[f[0]]).map(f => `<p><span class="mut">${f[1]}:</span> ${esc(x[f[0]])}</p>`).join('')}</div>`;
  }
  const [n, log] = logTable(keys[0], today(), true); $('logCount').textContent = n ? `(${n})` : ''; $('rangeLog').innerHTML = log;
  drawDetails(b, pb);
}
$('range').onclick = e => { if (e.target.dataset.n) { range = +e.target.dataset.n; drawReview() } };
$('moods').onclick = e => { const b = e.target.closest('[data-m]'); if (b) { moodKey = b.dataset.m; drawReview() } };

const RES = { clean: 'Clean', hint: 'Hint', saw: 'Saw solution', fail: 'Failed' };
function drawDetails(b, pb) {
  const D = store.list('question').sort((x, y) => x.start - y.start), s = S(), real = b.filter(x => !x.extra), I = [], avg = a => C.sum(a, x => x.drift || 0) / a.length;
  const med = a => { a = [...a].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }, group = (a, f) => { const m = {}; a.forEach(x => (m[f(x)] = m[f(x)] || []).push(x)); return Object.entries(m) };
  const clean = a => pct(a.filter(q => q.res === 'clean').length, a.length);
  if (real.length) {
    const h = group(b, x => new Date(x.start).getHours()), hh = x => x.padStart(2, '0') + ':00', top = [...h].sort((x, y) => C.sum(y[1], z => z.min) - C.sum(x[1], z => z.min))[0];
    const calm = group(real, x => new Date(x.start).getHours()).filter(x => x[1].length >= 3).sort((x, y) => avg(x[1]) - avg(y[1]))[0];
    I.push(`Most of your focus starts around ${hh(top[0])}.`); if (calm) I.push(`Fewest drifts: blocks starting around ${hh(calm[0])} (${avg(calm[1]).toFixed(1)} per block). Put your hardest problems there.`);
    const p = pb.filter(x => !x.extra); I.push(`Drifts per block: ${avg(real).toFixed(1)}${p.length ? `, compared with ${avg(p).toFixed(1)} in the ${range} days before` : ''}.`);
    const yes = [], no = []; real.forEach(x => ((dayRec(x.date).chk || [])[0] ? yes : no).push(x)); if (yes.length >= 3 && no.length >= 3) I.push(`Phone in another room: ${avg(yes).toFixed(1)} drifts per block, compared with ${avg(no).toFixed(1)} on other days.`);
  }
  const topics = group(D, q => q.subj + ' / ' + q.topic).sort((x, y) => y[1].length - x[1].length), errs = group(D.filter(q => q.err), q => q.err).sort((x, y) => y[1].length - x[1].length);
  const weak = topics.filter(t => t[1].length >= 3 && clean(t[1]) < 100).sort((x, y) => clean(x[1]) - clean(y[1]))[0];
  if (weak) I.push(`Weakest topic so far: ${esc(weak[0])}, ${clean(weak[1])}% solved cleanly.`); if (errs.length) I.push(`Most common mistake so far: ${esc(errs[0][0])} (${errs[0][1].length} times).`);
  $('ins').innerHTML = I.map(x => `<li>${x}</li>`).join('') || '<li class="mut">Nothing yet.</li>';
  const date = q => dayName(C.dateKey(q.start), 30);
  $('tRedo').innerHTML = table(['Day', 'Question', 'Topic', 'Error', ''], D.filter(q => q.redo).slice(-10).reverse().map(q => [td(date(q)), td(esc(q.qid)), td(esc(q.topic)), td(esc(q.err)), td(`<button data-redone="${esc(q.id)}">Mark redone</button>`)]));
  $('tDiff').innerHTML = table(['Level', 'Count', 'Median', 'Target', 'Clean'], group(D, q => q.diff).map(([d, a]) => [td(esc(d)), td(a.length), td(C.clock(med(a.map(q => q.sec)))), td(s.t[d - 1] + ':00'), td(clean(a) + '%')]));
  $('tTopic').innerHTML = table(['Topic', 'Count', 'Median', 'Clean'], topics.map(([n, a]) => [td(esc(n)), td(a.length), td(C.clock(med(a.map(q => q.sec)))), td(clean(a) + '%')]));
  $('tErr').innerHTML = table(['Error', 'Count'], errs.map(([n, a]) => [td(esc(n)), td(a.length)]));
  $('tLog').innerHTML = table(['Day', 'Question', 'Topic', 'Level', 'Time', 'Result', 'Error', 'Note', ''], [...D].reverse().slice(0, 60).map(q => [td(date(q)), td(esc(q.qid)), td(esc(q.topic)), td(esc(q.diff)), td(C.clock(q.sec)), td(RES[q.res] || ''), td(esc(q.err)), td(esc(q.note), 1), td(`<button data-del="question/${esc(q.id)}">Delete</button>`)]));
}

// Chart tooltips, for mouse and keyboard.
const tt = $('tt'); function tipAt(el, x, y) { tt.textContent = el.dataset.tip; tt.classList.remove('hide'); const r = tt.getBoundingClientRect(); tt.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x + 12)) + 'px'; tt.style.top = Math.max(8, y - r.height - 12) + 'px' }
$('review').addEventListener('pointermove', e => { const el = e.target.closest('[data-tip]'); el ? tipAt(el, e.clientX, e.clientY) : tt.classList.add('hide') });
$('review').addEventListener('pointerleave', () => tt.classList.add('hide'));
$('review').addEventListener('focusin', e => { if (e.target.dataset.tip) { const r = e.target.getBoundingClientRect(); tipAt(e.target, r.left, r.top + 40) } }); $('review').addEventListener('focusout', () => tt.classList.add('hide'));

/* ---------- settings ---------- */
const CFG = [['focus', 'Focus (min)'], ['brk', 'Short break (min)'], ['lng', 'Long break (min)'], ['every', 'Long break after N blocks'], ['cap', 'Blocks per day'], ['ck', 'Check-in every (min, 0 = off)'], ['short', 'Warn when this % is left'], ['vol', 'Volume (0 to 100)'], ['lim', 'Question hint limit (min)'], ['rem', 'Question reminder (min, 0 = off)']], ZERO = ['ck', 'vol', 'rem'];
function drawSettings() {
  const s = S(); if ($('set').contains(document.activeElement) && document.activeElement.matches('[data-n],[data-l]')) return;
  $('cfg').innerHTML = CFG.map(([k, l]) => `<label>${l}<input type="number" min="${ZERO.includes(k) ? 0 : 1}" data-n="${k}" value="${esc(s[k])}"></label>`).join('');
  $('tg').innerHTML = s.t.map((v, i) => `<label>Level ${i + 1}<input type="number" min="1" data-l="${i}" value="${esc(v)}"></label>`).join(''); all('[data-s]').forEach(x => { x.checked = !!s[x.dataset.s] });
  const at = +ls.get('focushub.backup'); $('bkState').textContent = at ? 'Last backup downloaded ' + new Date(at).toLocaleDateString() + '.' : 'No backup downloaded from this browser yet.'; drawNotify();
}
$('set').addEventListener('change', e => {
  const x = e.target, d = x.dataset, s = S(); if (d.n) s[d.n] = Math.min(d.n === 'vol' || d.n === 'short' ? 100 : 999, Math.max(ZERO.includes(d.n) ? 0 : 1, Math.round(+x.value || 0))); else if (d.l) s.t = s.t.map((v, i) => i === +d.l ? Math.max(1, Math.round(+x.value || 1)) : v); else if (d.s) s[d.s] = x.checked; else return;
  if (d.n) x.value = s[d.n]; store.put('settings', 'main', s); queue(); drawTimer(); drawToday(); tick();
});
function drawNotify() { const p = 'Notification' in window ? Notification.permission : 'none'; hide('nOn', p !== 'default'); $('nState').textContent = { granted: 'Notifications are on.', denied: 'Notifications are blocked. Click the icon left of the address bar, allow them, then reload.', default: 'Notifications are off.', none: 'This browser does not support notifications.' }[p] }
$('nOn').onclick = async () => { try { await Notification.requestPermission() } catch (e) { /* closed */ } drawNotify() };
$('nTest').onclick = async () => { chime('end'); say((await notify('This is how the end of a block looks.', true)) ? 'Sent. If nothing appeared, check that Windows notifications are on for Edge.' : 'Notifications are not on yet, so you only got this message.') };

function save(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000) }
$('bkExport').onclick = () => { save(`focus-hub-backup-${today()}.json`, JSON.stringify({ v: 2, exported: Date.now(), rows: store.dump() }), 'application/json'); ls.set('focushub.backup', Date.now()); drawSettings() };
const csv = rows => '﻿' + rows.map(r => r.map(v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"' }).join(',')).join('\r\n');
$('csvB').onclick = () => save('focus-blocks.csv', csv([['date', 'start', 'end', 'type', 'minutes', 'goal', 'drifts'], ...[...blocks(), ...breaks()].sort((a, b) => a.start - b.start).map(b => [b.date, hm(b.start), hm(b.end), b.status ? STATUS[b.status] : b.extra ? 'Extra focus' : b.done ? 'Block' : 'Block, ended early', b.min, b.goal, b.drift])]), 'text/csv');
$('csvQ').onclick = () => save('questions.csv', csv([['date', 'question', 'subject', 'topic', 'difficulty', 'seconds', 'result', 'error', 'note'], ...store.list('question').sort((a, b) => a.start - b.start).map(q => [C.dateKey(q.start), q.qid, q.subj, q.topic, q.diff, q.sec, q.res, q.err, q.note])]), 'text/csv');
$('bkImport').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const rows = C.readBackup(JSON.parse(await f.text())), n = store.bring(rows), c = k => rows.filter(r => r.kind === k && !r.x).length; queue(); renderAll(); say(n ? `Imported. The file has ${c('block')} blocks, ${c('break')} breaks and ${c('question')} questions; ${n} entries were new here.` : 'Everything in that file was already here.', true) }
  catch (err) { say(err instanceof SyntaxError ? 'That file is not a Focus Hub backup.' : err.message) }
};

/* ---------- account ---------- */
const hash = new URLSearchParams(location.hash.slice(1)); let recovery = hash.get('type') === 'recovery' ? hash.get('access_token') : null, accHtml = '';
let accMsg = hash.get('error_description') || (hash.get('type') === 'signup' ? 'Email confirmed. Sign in below.' : '');
if (location.hash) history.replaceState(null, '', location.pathname);
function drawChip() {
  const n = store.pending().length, st = cloud.state, signed = !!cloud.user;
  const [t, w] = !signed ? ['Sign in to save online', 1] : st === 'signin' ? ['Sign in again', 1] : st === 'offline' ? ['Offline, saved here', 0] : st === 'error' ? ['Not saved online', 1] : st === 'busy' || n ? ['Saving…', 0] : ['Saved online', 0];
  $('chip').textContent = t; $('chip').classList.toggle('attn', !!w);
}
function drawAccount() {
  const form = !cloud.user || cloud.state === 'signin';
  const html = recovery ? `<form data-a="reset"><label>New password<input type="password" name="p" minlength="8" autocomplete="new-password" required></label><button class="pri">Save new password</button></form>`
    : form ? `<p>${cloud.user ? 'Your sign-in expired. Your data is still in this browser.' : 'Sign in to save your data online and see it on any device. Until then it stays in this browser.'}</p><form data-a="in"><label>Email<input type="email" name="e" autocomplete="username" required value="${esc(cloud.user ? cloud.user.email : '')}"></label><label>Password (8 characters or more)<input type="password" name="p" minlength="8" autocomplete="current-password" required></label><div class="btns left"><button class="pri" value="in">Sign in</button><button value="up">Create account</button><button type="button" data-a="forgot">Forgot password</button></div></form>`
      : `<p>Signed in as <b>${esc(cloud.user.email)}</b>.</p><div class="btns left"><button data-a="now">Save now</button><button data-a="out">Sign out</button></div>`;
  if (html !== accHtml) { $('acc').innerHTML = html + '<p id="accMsg" role="status"></p>'; accHtml = html }
  $('accMsg').textContent = accMsg || (cloud.user && cloud.state === 'error' ? 'Could not save online: ' + cloud.error : cloud.lastOk && cloud.user ? 'Last saved online at ' + hm(cloud.lastOk) + '.' : '');
}
const msg = t => { accMsg = t; drawAccount() };
async function entered() {
  const uid = cloud.user.id, mine = store.owner === 'local' ? store.dump() : []; store.open(uid); ls.set('focushub.owner', uid); accMsg = '';
  await cloud.sync(); if (mine.length) { store.bring(mine); store.drop('local') } prevRem = null; renderAll(); cloud.sync();
}
$('acc').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target, p = f.p.value, btn = e.submitter; btn.disabled = true; msg('One moment…');
  try {
    if (f.dataset.a === 'reset') { await cloud.setPassword(recovery, p); recovery = null; msg('Password changed. Sign in with the new one.') }
    else if (btn.value === 'up' && !await cloud.signUp(f.e.value.trim(), p)) msg('Check your email and open the link to confirm, then come back and sign in.');
    else { if (btn.value !== 'up') await cloud.signIn(f.e.value.trim(), p); await entered() }
  } catch (err) { msg(err.status ? err.message : 'Could not reach the server. Check your connection.') } finally { btn.disabled = false }
});
$('acc').addEventListener('click', async e => {
  const a = e.target.dataset.a;
  if (a === 'now') { msg(''); cloud.sync() }
  if (a === 'forgot') { const m = $('acc').querySelector('[name=e]').value.trim(); if (!m) return msg('Type your email first.'); try { await cloud.recover(m); msg('If that account exists, a reset link is on its way.') } catch (err) { msg(err.message) } }
  if (a === 'out') {
    await cloud.sync(); const left = store.pending().length, uid = store.owner; if (left && !confirm(`${plural(left, 'change')} could not be saved online yet. They stay in this browser until you sign in again. Sign out?`)) return;
    await cloud.signOut(); if (!left) store.drop(uid); store.open('local'); ls.set('focushub.owner', 'local'); msg('Signed out.'); renderAll();
  }
});
$('chip').onclick = () => show('set');

/* ---------- start ---------- */
let tab = 'focus';
function show(t) { tab = t; all('.tab').forEach(x => x.classList.toggle('hide', x.id !== t)); all('button', $('nav')).forEach(b => { b.classList.toggle('on', b.dataset.t === t); b.dataset.t === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current') }); tt.classList.add('hide'); renderAll() }
$('nav').onclick = e => { if (e.target.dataset.t) show(e.target.dataset.t) };
function renderAll() {
  drawTimer(); drawClock(timer(), Date.now()); drawToday(); drawChecks(); drawCheckin(); drawPlan(); drawQuestion(Date.now()); drawChip(); drawAccount();
  if (tab === 'review') drawReview(); if (tab === 'set') drawSettings();
  const D = store.list('question'), opts = a => [...new Set(a)].map(x => `<option value="${esc(x)}">`).join(''); $('subs').innerHTML = opts(['Physics', 'Calculus', ...D.map(q => q.subj)]); $('tops').innerHTML = opts(D.map(q => q.topic));
}
addEventListener('storage', e => { if (e.key === store.key()) { store.open(); prevRem = null; renderAll() } else if (e.key === 'focushub.auth') { cloud.load(); const o = ls.get('focushub.owner') || 'local'; if (o !== store.owner) store.open(o); renderAll() } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { store.open(); prevRem = null; renderAll(); cloud.sync() } });
addEventListener('online', () => cloud.sync());
document.addEventListener('pointerdown', () => ac(), { once: true });
setInterval(() => { if (!document.hidden) cloud.sync() }, 30000);
if (timer().goal) $('goal').value = timer().goal;
const q0 = quest(); if (q0) { $('qBox').open = true; $('subj').value = q0.subj; $('topic').value = q0.topic === '-' ? '' : q0.topic; $('qid').value = q0.qid; $('diff').value = q0.diff }
show(recovery || accMsg ? 'set' : 'focus'); wake(); tick();
setInterval(tick, 1000); // enough on its own while the page is visible; the worker keeps pace in the background
try { new Worker('ticker.js').onmessage = tick } catch (e) { /* the interval above still runs */ }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
