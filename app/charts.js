import { fmtMin } from './core.js';

const W = 700, L = 34, R = 8;
const day = d => new Date(d + 'T12:00:00');
export const dayName = (d, n = 7) => n <= 7 ? day(d).toLocaleDateString('en', { weekday: 'short' }) : day(d).toLocaleDateString('en', { day: 'numeric', month: 'short' });
export const longDay = d => day(d).toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'short' });
// A column with a rounded top and a flat base.
const col = (x, y, w, h, r, c) => { r = Math.min(r, h, w / 2); return `<path class="m" fill="var(--${c})" d="M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z"/>` };
const showLabel = (i, n) => n <= 7 || (n - 1 - i) % 5 === 0;
const tip = d => `${longDay(d.date)}\n${fmtMin(d.focus)} focus · ${d.blocks} block${d.blocks === 1 ? '' : 's'}\n${fmtMin(d.breakMin)} break · ${d.taken} taken${d.short ? `, ${d.short} cut short` : ''}${d.skipped ? `, ${d.skipped} skipped` : ''}`;

export function focusChart(days, target) {
  const H = 240, T = 22, B = 24, n = days.length, slot = (W - L - R) / n, w = Math.min(24, slot * .62), ph = H - T - B;
  const peak = Math.max(target, ...days.map(d => d.focus + d.breakMin), 60), step = [60, 120, 180, 240, 360].find(s => peak / s <= 5) || 480, top = Math.ceil(peak / step) * step;
  const y = v => T + ph - ph * v / top, best = days.reduce((a, d, i) => d.focus > days[a].focus ? i : a, 0);
  let s = '';
  for (let v = 0; v <= top; v += step) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v / 60}h</text>`;
  s += `<line class="ref" x1="${L}" x2="${W - R}" y1="${y(target)}" y2="${y(target)}"/>`;
  days.forEach((d, i) => {
    const cx = L + slot * (i + .5), x = cx - w / 2, f = ph * d.focus / top, b = ph * d.breakMin / top, gap = f && b > 3 ? 2 : 0;
    s += `<g>${f ? col(x, y(d.focus), w, f, b ? 0 : 4, 'focus') : ''}${b ? col(x, y(d.focus + d.breakMin), w, Math.max(1, b - gap), 4, 'brk') : ''}`;
    if (d.focus && (i === best || i === n - 1) && !(n > 7 && i !== best)) s += `<text class="val" x="${cx}" y="${y(d.focus + d.breakMin) - 6}" text-anchor="middle">${fmtMin(d.focus)}</text>`;
    if (showLabel(i, n)) s += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${i === n - 1 ? 'Today' : dayName(d.date, n)}</text>`;
    s += `<rect class="hit" tabindex="0" role="img" aria-label="${tip(d)}" data-tip="${tip(d)}" x="${L + slot * i}" y="${T - 18}" width="${slot}" height="${H - T}"/></g>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Focus and break minutes per day">${s}</svg><small class="mut">Dashed line: your daily target, ${fmtMin(target)} of focus</small>`;
}

export function breakChart(days) {
  const most = Math.max(1, ...days.map(d => d.taken + d.short + d.skipped)), n = days.length, slot = (W - L - R) / n, r = Math.min(6, slot / 2 - 2), g = r * 2 + 4, H = most * g + 34;
  let s = '';
  days.forEach((d, i) => {
    const cx = L + slot * (i + .5); let k = 0;
    const put = (c, f) => { for (let j = 0; j < c; j++, k++) s += f(H - 30 - k * g) };
    s += '<g>';
    put(d.taken, y => `<circle class="m" cx="${cx}" cy="${y}" r="${r}" fill="var(--brk)"/>`);
    put(d.short, y => `<circle class="m" cx="${cx}" cy="${y}" r="${r - 1}" fill="none" stroke="var(--brk)" stroke-width="2"/><path class="m" fill="var(--brk)" d="M${cx} ${y - r}A${r} ${r} 0 0 0 ${cx} ${y + r}Z"/>`);
    put(d.skipped, y => `<circle class="m" cx="${cx}" cy="${y}" r="${r - 1}" fill="none" stroke="var(--mut)" stroke-width="1.5" stroke-dasharray="3 2"/>`);
    if (showLabel(i, n)) s += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${i === n - 1 ? 'Today' : dayName(d.date, n)}</text>`;
    s += `<rect class="hit" tabindex="0" role="img" aria-label="${tip(d)}" data-tip="${tip(d)}" x="${L + slot * i}" y="0" width="${slot}" height="${H}"/></g>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Breaks per day">${s}</svg>`;
}
