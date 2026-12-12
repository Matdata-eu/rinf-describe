// rd:AlongLineViewer: a section of line as a strip from its start to its end operational
// point, with what lies along it at its km: tunnels and phase separations as bands, signals,
// level crossings and kilometric posts as ticks. The page's own resource (a tunnel on the
// strip of its section) is drawn larger and outlined. rd:table names the row with the section's
// km (params startKm, startOffset, endKm, endOffset, start, end: the route diagram);
// rd:markers lists the (hidden) table rows with the assets, each with the columns km and
// offset (a point), start-km, start-offset, end-km, end-offset (a stretch), or km and
// length in metres (a short stretch). Assets outside the section's km are left out.
import type { Item, RowDef, Term } from '../api.ts';
import { h, s } from '../dom.ts';
import { formatKm, formatNumber } from '../format.ts';
import { describeHref } from '../nav.ts';
import { iriLabel } from '../rdf.ts';
import { kmStrip } from './kmstrip.ts';
import type { Widget } from './types.ts';

const num = (t: Term[] | undefined) => { const v = t?.[0]?.value; const x = Number(v); return v !== undefined && v !== '' && Number.isFinite(x) ? x : null; };
const kmOf = (km: Term[] | undefined, off: Term[] | undefined) => { const k = num(km); return k === null ? null : k + (num(off) ?? 0) / 1000; };

export interface Mark { it: Item; from: number; to: number | null }

/** Where an asset lies: a point (to null) or a stretch, in km; null when it has no km. */
export function markOf(it: Item): Mark | null {
  const c = it.cells;
  const a = kmOf(c['start-km'], c['start-offset']);
  if (a !== null) {
    const b = kmOf(c['end-km'], c['end-offset']);
    return { it, from: Math.min(a, b ?? a), to: Math.max(a, b ?? a) };
  }
  const k = kmOf(c.km, c.offset);
  if (k === null) return null;
  const len = num(c.length);
  return { it, from: k, to: len ? k + len / 1000 : null };
}

const KINDS = ['--lane-0', '--lane-2', '--lane-1', '--lane-3', '--lane-4', '--lane-5'];

export const AlongLineViewer: Widget = {
  wide: true,
  render: ({ iri, entry, row, page, env, labels }) => {
    const route = entry.params ?? {};
    const a = kmOf(route.startKm, route.startOffset), b = kmOf(route.endKm, route.endOffset);
    if (a === null || b === null || a === b) return null;
    const lo = Math.min(a, b), hi = Math.max(a, b), slack = 0.05;
    const kinds: { def: RowDef; marks: Mark[] }[] = [];
    for (const key of (row.settings.markers ?? '').split(/\s+/).filter(Boolean)) {
      const def = page.rows.find((r) => r.key === key);
      const marks = (page.doc.rows[key]?.items ?? []).map(markOf)
        .filter((m): m is Mark => !!m && (m.to ?? m.from) >= lo - slack && m.from <= hi + slack);
      if (def && marks.length) kinds.push({ def, marks });
    }
    if (!kinds.length) return null;
    // Positions run from the start point (0) to the end point (length), whichever way the km run.
    const dir = b > a ? 1 : -1, len = hi - lo;
    const pos = (km: number) => (Math.min(hi, Math.max(lo, km)) - a) * dir;
    const W = 1000, L = 16, R = 16, Y = 56, H = 120;
    const name = (m: Mark, def: RowDef) => `${def.name ?? def.key}: ${iriLabel(m.it.iri, labels)}`;
    const span = (m: Mark) => `km ${formatNumber(Math.round(m.from * 1000) / 1000)}${m.to !== null && m.to !== m.from ? `–${formatNumber(Math.round(m.to * 1000) / 1000)}` : ''}`;
    const draw = (p0: number, p1: number) => {
      const x = (p: number) => L + ((p - p0) / (p1 - p0)) * (W - L - R);
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'along-svg', role: 'img', 'aria-label': `What lies along the section, km ${formatNumber(lo)} to ${formatNumber(hi)}` }) as SVGSVGElement;
      const clip = `al-clip-${Math.random().toString(36).slice(2, 8)}`;
      const defs = s('defs', {}, s('clipPath', { id: clip }, s('rect', { x: L - 8, y: 0, width: W - L - R + 16, height: H })));
      svg.append(defs, s('path', { d: `M${Math.max(L, x(0))} ${Y}H${Math.min(W - R, x(len))}`, class: 'al-line' }));
      const g = s('g', { 'clip-path': `url(#${clip})` });
      for (const p of [0, len]) if (p >= p0 && p <= p1) g.append(s('circle', { cx: x(p), cy: Y, r: 6, class: 'al-end' }));
      kinds.forEach(({ def, marks }, i) => {
        const color = `var(${KINDS[i % KINDS.length]})`;
        for (const m of marks) {
          const f = pos(m.from), t = m.to !== null ? pos(m.to) : null;
          const link = s('a', { href: describeHref(m.it.iri, env) });
          const tip = `${name(m, def)}, ${span(m)}`;
          if (t !== null && t !== f) {
            const x0 = x(Math.min(f, t)), w = Math.max(3, Math.abs(x(t) - x(f)));
            if (x0 + w < L - 8 || x0 > W - R + 8) continue;
            const own = m.it.iri === iri;
            const r = s('rect', { x: x0, y: Y - (own ? 13 : 9), width: w, height: own ? 26 : 18, rx: 3, class: `al-band${own ? ' own' : ''}`, style: `fill:${color}` });
            r.append(s('title', {}, tip));
            link.append(r);
          } else {
            const px = x(f), y0 = Y + 10 + (i % 3) * 14;
            if (px < L - 8 || px > W - R + 8) continue;
            const tick = s('path', { d: `M${px.toFixed(1)} ${Y + 4}V${y0}M${(px - 4).toFixed(1)} ${y0 + 6}h8`, class: 'al-tick', style: `stroke:${color}` });
            tick.append(s('title', {}, tip));
            link.append(tick);
          }
          g.append(link);
        }
      });
      svg.append(g);
      const zoomed = p0 > 0 || p1 < len;
      const end = (iri: Term[] | undefined, p: number, anchor: 'start' | 'end') => {
        const op = iri?.[0]?.iri;
        const km = a + p * dir;
        const tx = anchor === 'start' ? L : W - R;
        const shownKm = zoomed ? a + (anchor === 'start' ? p0 : p1) * dir : km;
        if (!zoomed) svg.append(s('text', { x: tx, y: 22, class: 'al-end-text', 'text-anchor': anchor }, op ? iriLabel(op, labels) : ''));
        svg.append(s('text', { x: tx, y: 38, class: 'al-km-text', 'text-anchor': anchor }, formatKm(Math.trunc(shownKm), Math.round((shownKm - Math.trunc(shownKm)) * 1000)) ?? ''));
      };
      end(route.start, 0, 'start');
      end(route.end, len, 'end');
      return svg;
    };
    const readout = (p: number, p0: number, p1: number) => {
      const km = a + p * dir;
      const near = (p1 - p0) / 150;
      const lines: Node[] = [];
      const seen = new Set<string>();
      kinds.forEach(({ def, marks }) => {
        for (const m of marks) {
          const hit = m.to !== null && m.to !== m.from ? km >= m.from - near && km <= m.to + near : Math.abs(km - m.from) <= near * 2;
          if (hit && !seen.has(m.it.iri) && lines.length < 6 && seen.add(m.it.iri)) lines.push(h('span', { class: 'rd-line' }, h('span', { class: 'rd-name' }, def.name ?? def.key), iriLabel(m.it.iri, labels)));
        }
      });
      return lines.length ? h('span', { class: 'rd-lines' }, lines) : h('span', { class: 'muted' }, 'nothing here');
    };
    const strip = kmStrip({ full: [0, len], geom: { W, L, R, top: 10, bottom: H - 6 }, draw, readout, label: 'What lies along the section', toKm: (p) => a + p * dir });
    const legend = h('div', { class: 'pr-legend small' }, kinds.map(({ def, marks }, i) =>
      h('span', { class: 'pr-key' }, h('span', { class: 'pr-swatch', style: `background:var(${KINDS[i % KINDS.length]})` }), `${def.name ?? def.key} (${marks.length})`)));
    return h('figure', { class: 'along-line' }, strip, legend,
      h('figcaption', { class: 'muted small' }, 'Placed at their km on the line; click one to open it.'));
  },
};
