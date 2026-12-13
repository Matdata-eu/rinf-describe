// rd:LineProfileViewer: a national line along km, one lane per value of its sections:
// numbers (a range such as the maximum speed of the tracks, a count) as steps, categories
// (energy supply, ETCS level, gauge) as coloured bands, the operational points as ticks.
// rd:table names the table row with the sections (columns start-km, start-offset, end-km,
// end-offset, length, from, to); rd:lanes lists the columns drawn as lanes, and rd:profiles
// those of them that hold a gradient profile (gradient(km) per change, as the tracks give it),
// drawn as the steepest gradient along the km.
import type { Aggregate, Item } from '../api.ts';
import { h, s } from '../dom.ts';
import { formatNumber, parseSteps, termText } from '../format.ts';
import { describeHref } from '../nav.ts';
import { iriLabel } from '../rdf.ts';
import { kmStrip } from './kmstrip.ts';
import type { Widget } from './types.ts';

/** A section along its line: from..to in km (from < to); a and b the km of its start and end point. */
export interface Placed { it: Item; from: number; to: number; a: number; b: number }

const num = (v: string | undefined) => { const x = Number(v); return v !== undefined && v !== '' && Number.isFinite(x) ? x : null; };

/** Where each section lies along the line, in km: from its start km and length (or end km).
 * When most sections lack a km, they are chained from end to start in the order they connect. */
let hatches = 0;

export function place(items: Item[]): Placed[] {
  const at = (it: Item, end: boolean) => {
    const km = num(it.cells[end ? 'end-km' : 'start-km']?.[0]?.value);
    const off = num(it.cells[end ? 'end-offset' : 'start-offset']?.[0]?.value) ?? 0;
    return km === null ? null : km + off / 1000;
  };
  const length = (it: Item) => num(it.cells.length?.[0]?.value);
  const withKm = items.filter((it) => at(it, false) !== null);
  if (withKm.length >= items.length / 2) {
    return withKm.map((it) => {
      const a = at(it, false)!, b = at(it, true);
      const len = length(it);
      const to = len !== null && (b === null || Math.abs(b - a - len) > len * 0.5 + 0.5) ? a + len : b ?? a;
      return { it, from: Math.min(a, to), to: Math.max(a, to), a, b: to };
    }).sort((x, y) => x.from - y.from || x.to - y.to);
  }
  // Chain: start with the sections whose start is no other section's end.
  const ends = new Set(items.map((it) => it.cells.to?.[0]?.iri));
  const byStart = new Map<string, Item[]>();
  for (const it of items) { const k = it.cells.from?.[0]?.iri ?? ''; if (!byStart.has(k)) byStart.set(k, []); byStart.get(k)!.push(it); }
  const out: Placed[] = [];
  const done = new Set<string>();
  let km = 0;
  const walk = (it: Item) => {
    while (it && !done.has(it.iri)) {
      done.add(it.iri);
      const len = length(it) ?? 1;
      out.push({ it, from: km, to: km + len, a: km, b: km + len });
      km += len;
      it = (byStart.get(it.cells.to?.[0]?.iri ?? '') ?? []).find((x) => !done.has(x.iri))!;
    }
  };
  for (const it of items) if (!ends.has(it.cells.from?.[0]?.iri)) walk(it);
  for (const it of items) walk(it);
  return out;
}

/** A gradient profile along the km of the line, from the values of a section's tracks: each
 * value is `gradient(km where it starts)`, one triple per change. Tracks run either way and
 * give the same change with opposite signs, so a stretch shows its steepest gradient either
 * way. Clipped to the section (from..to); from the first change on. */
export function gradientSteps(values: string[], from: number, to: number): { from: number; to: number; value: number }[] {
  const at = new Map<number, number>();
  for (const v of values) for (const st of parseSteps(v)) at.set(st.length, Math.max(at.get(st.length) ?? 0, Math.abs(st.value)));
  const kms = [...at.keys()].sort((x, y) => x - y);
  const out: { from: number; to: number; value: number }[] = [];
  kms.forEach((km, i) => {
    const a = Math.max(km, from), b = Math.min(kms[i + 1] ?? to, to);
    if (b > a) out.push({ from: a, to: b, value: at.get(km)! });
  });
  return out;
}

const PALETTE = ['--lane-0', '--lane-1', '--lane-2', '--lane-3', '--lane-4', '--lane-5'];

/** The value a band shows: the most common one. */
const top = (a: Aggregate | undefined) => a?.values?.[0];

export const LineProfileViewer: Widget = {
  wide: true,
  render: ({ entry, row, page, env, labels }) => {
    const items = entry.items ?? [];
    if (items.length < 1) return null;
    const placed = place(items);
    if (!placed.length) return null;
    const table = page.rows.find((r) => r.key === row.settings.table);
    const lanes = (row.settings.lanes ?? '').split(/\s+/).map((k) => table?.columns.find((c) => c.key === k)).filter((c) => !!c)
      // A lane no section has a value for says nothing.
      .filter((c) => items.some((it) => { const g = it.aggregates?.[c!.key]; return g && (g.count || g.max !== undefined || g.values?.length || g.sum !== undefined); }));
    const profiles = new Set((row.settings.profiles ?? '').split(/\s+/).filter(Boolean));
    const lo = placed[0].from, hi = Math.max(...placed.map((p) => p.to));
    const fullSpan = hi - lo || 1;
    const W = 1000, L = 120, R = 12, LANE = 30, GAP = 8, TOP = 34;
    const H = TOP + lanes.length * (LANE + GAP) + 26;
    const legends: Node[] = [];
    const legendDone = new Set<string>();
    // Category colours stay the same at every zoom: one list per lane, in km order.
    const catsOf = new Map<string, string[]>();
    for (const col of lanes) {
      const cats: string[] = [];
      for (const p of placed) { const t0 = top(p.it.aggregates?.[col.key]); if (t0) { const n = termText(t0, labels); if (!cats.includes(n)) cats.push(n); } }
      catsOf.set(col.key, cats);
    }
    // A pattern id of its own: several profiles can be on one page.
    const hatch = `pr-hatch-${++hatches}`;
    const draw = (w0: number, w1: number) => {
      const span = w1 - w0 || 1;
      const x = (km: number) => L + ((km - w0) / span) * (W - L - R);
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'profile-svg', role: 'img', 'aria-label': `Line profile over ${formatNumber(Math.round(fullSpan * 10) / 10)} km` }) as SVGSVGElement;
      const clip = `pr-clip-${Math.random().toString(36).slice(2, 8)}`;
      svg.append(s('defs', {},
        s('pattern', { id: hatch, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, s('path', { d: 'M0 0V6', class: 'pr-hatch-line' })),
        s('clipPath', { id: clip }, s('rect', { x: L, y: 0, width: W - L - R, height: H }))));
      const g = s('g', { 'clip-path': `url(#${clip})` });
      const visible = placed.filter((p) => p.to >= w0 && p.from <= w1);
      // Operational points: a tick at each section boundary, named where there is room.
      const stops = new Map<number, string>();
      for (const p of visible) {
        for (const [km, op] of [[p.a, p.it.cells.from?.[0]?.iri], [p.b, p.it.cells.to?.[0]?.iri]] as const) {
          if (op && km >= w0 && km <= w1 && ![...stops.keys()].some((k) => Math.abs(x(k) - x(km)) < 1)) stops.set(km, op);
        }
      }
      let lastLabel = -Infinity;
      for (const [km, op] of [...stops.entries()].sort((a, b) => a[0] - b[0])) {
        const px = x(km);
        g.append(s('path', { d: `M${px.toFixed(1)} ${TOP - 6}V${H - 24}`, class: 'pr-stop' }));
        if (px - lastLabel > 90) {
          const a = s('a', { href: describeHref(op, env) });
          a.append(s('text', { x: px, y: TOP - 12, class: 'pr-stop-text', 'text-anchor': px < L + 40 ? 'start' : px > W - 60 ? 'end' : 'middle' }, iriLabel(op, labels).slice(0, 18)));
          svg.append(a);
          lastLabel = px;
        }
      }
      lanes.forEach((col, i) => {
        const y = TOP + i * (LANE + GAP);
        svg.append(s('text', { x: 0, y: y + LANE / 2 + 4, class: 'pr-lane-name' }, col.name ?? col.key));
        svg.insertBefore(s('rect', { x: L, y, width: W - L - R, height: LANE, class: 'pr-lane-bg' }), svg.firstChild!.nextSibling);
        const aggs = placed.map((p) => p.it.aggregates?.[col.key]);
        // A section with no value for the lane is hatched: the data says nothing there.
        placed.forEach((p, j) => {
          const a0 = aggs[j];
          const has = a0 && (a0.count || a0.max !== undefined || a0.values?.length || a0.sum !== undefined);
          if (!has && p.to >= w0 && p.from <= w1) g.append(s('rect', { x: x(p.from), y, width: Math.max(0.5, x(p.to) - x(p.from)), height: LANE, class: 'pr-none', fill: `url(#${hatch})` }));
        });
        if (profiles.has(col.key)) {
          const per = placed.map((p, j) => gradientSteps((aggs[j]?.values ?? []).map((v) => v.value ?? ''), p.from, p.to));
          const peak = Math.max(1e-9, ...per.flat().map((st) => st.value));
          placed.forEach((p, j) => {
            for (const st of per[j]) {
              if (st.to < w0 || st.from > w1) continue;
              const x0 = x(st.from), hgt = Math.max(1, (st.value / peak) * (LANE - 4));
              const r = s('rect', { x: x0, y: y + LANE - hgt, width: Math.max(0.5, x(st.to) - x0), height: hgt, class: 'pr-grad' });
              r.append(s('title', {}, `${iriLabel(p.it.iri, labels)}: ${formatNumber(st.value)}${col.unit ? ` ${col.unit}` : ''} from km ${formatNumber(st.from)}`));
              g.append(r);
            }
          });
          if (per.some((x0) => x0.length)) svg.append(s('text', { x: W - R - 4, y: y + 11, class: 'pr-step-text', 'text-anchor': 'end' }, `max ${formatNumber(Math.round(peak * 10) / 10)}${col.unit ? ` ${col.unit}` : ''}`));
          return;
        }
        const numeric = aggs.some((a) => a?.max !== undefined || a?.count !== undefined);
        if (numeric) {
          const v = (a: Aggregate | undefined) => a?.max ?? a?.count ?? null;
          const max = Math.max(1, ...aggs.map((a) => v(a) ?? 0));
          placed.forEach((p, j) => {
            const val = v(aggs[j]);
            if (val === null || p.to < w0 || p.from > w1) return;
            const hgt = Math.max(2, (val / max) * (LANE - 4));
            const x0 = x(p.from), w = Math.max(1, x(p.to) - x0);
            const r = s('rect', { x: x0, y: y + LANE - hgt, width: w, height: hgt, class: 'pr-step' });
            r.append(s('title', {}, `${iriLabel(p.it.iri, labels)}: ${aggs[j]?.min !== undefined && aggs[j]?.min !== val ? `${formatNumber(aggs[j]!.min!)}–` : ''}${formatNumber(val)}${col.unit ? ` ${col.unit}` : ''}`));
            g.append(r);
            if (w > 34) g.append(s('text', { x: Math.max(x0, L) + Math.min(w, W - R - Math.max(x0, L)) / 2, y: y + LANE - hgt + 11 > y + LANE - 2 ? y + LANE - 3 : y + LANE - hgt + 11, class: 'pr-step-text', 'text-anchor': 'middle' }, formatNumber(val)));
          });
        } else {
          const cats = catsOf.get(col.key) ?? [];
          placed.forEach((p, j) => {
            const t0 = top(aggs[j]);
            if (!t0 || p.to < w0 || p.from > w1) return;
            const name = termText(t0, labels);
            const r = s('rect', { x: x(p.from), y: y + 3, width: Math.max(1, x(p.to) - x(p.from)), height: LANE - 6, class: 'pr-band', style: `fill:var(${PALETTE[cats.indexOf(name) % PALETTE.length]})` });
            r.append(s('title', {}, `${iriLabel(p.it.iri, labels)}: ${aggs[j]!.values!.map((v) => termText(v, labels)).join(', ')}`));
            g.append(r);
          });
          if (cats.length && !legendDone.has(col.key)) {
            legendDone.add(col.key);
            legends.push(h('div', { class: 'pr-legend small' }, h('span', { class: 'muted' }, `${col.name ?? col.key}:`),
              cats.map((c, k) => h('span', { class: 'pr-key' }, h('span', { class: 'pr-swatch', style: `background:var(${PALETTE[k % PALETTE.length]})` }), c))));
          }
        }
      });
      svg.append(g);
      // The km axis.
      const ya = H - 14;
      const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200].find((s0) => span / s0 <= 10) ?? 500;
      for (let k = Math.ceil(w0 / step) * step; k <= w1 + 1e-9; k += step) {
        svg.append(s('path', { d: `M${x(k).toFixed(1)} ${ya - 8}v4`, class: 'pr-axis' }));
        svg.append(s('text', { x: x(k), y: ya + 6, class: 'pr-axis-text', 'text-anchor': 'middle' }, `${formatNumber(Math.round(k * 10) / 10)}`));
      }
      svg.append(s('text', { x: 0, y: ya + 6, class: 'pr-lane-name' }, 'km'));
      return svg;
    };
    // The readout: the section at the km and every lane's value there.
    const readout = (km: number) => {
      const at = placed.filter((p) => km >= p.from && km <= p.to);
      if (!at.length) return h('span', { class: 'muted' }, 'no section here');
      const p = at[0];
      const lines: Node[] = [h('span', { class: 'rd-line' }, h('strong', null, iriLabel(p.it.iri, labels)))];
      for (const col of lanes) {
        const a0 = p.it.aggregates?.[col.key];
        let text: string | null = null;
        if (profiles.has(col.key)) {
          const st = gradientSteps((a0?.values ?? []).map((v) => v.value ?? ''), p.from, p.to).find((x0) => km >= x0.from && km <= x0.to);
          text = st ? `${formatNumber(st.value)}${col.unit ? ` ${col.unit}` : ''}` : null;
        } else if (a0?.max !== undefined) text = `${a0.min !== undefined && a0.min !== a0.max ? `${formatNumber(a0.min)}–` : ''}${formatNumber(a0.max)}${col.unit ? ` ${col.unit}` : ''}`;
        else if (a0?.count !== undefined) text = formatNumber(a0.count);
        else if (a0?.values?.length) text = a0.values.map((v) => termText(v, labels)).join(', ');
        lines.push(h('span', { class: 'rd-line' }, h('span', { class: 'rd-name' }, col.name ?? col.key), text ?? h('span', { class: 'muted' }, 'no data')));
      }
      return h('span', { class: 'rd-lines' }, lines);
    };
    const strip = kmStrip({ full: [lo, hi], geom: { W, L, R, top: TOP - 6, bottom: H - 24 }, draw, readout, label: 'Line profile' });
    const span = fullSpan;
    return h('figure', { class: 'line-profile' }, strip, legends,
      h('figcaption', { class: 'muted small' }, `${placed.length} sections of line along ${formatNumber(Math.round(span * 10) / 10)} km. Numbers show the highest value of the section's tracks; bands their most common value; the gradient is the steepest of its tracks, either way. Hatched: no value in the data.`));
  },
};

/** Where the km of a line jump: the end of one section and the start of the next do not meet
 * (a km break after a realignment, or a gap in the data). */
export function kmBreaks(placed: Placed[], tolerance = 0.05): { at: number; before: number; after: number }[] {
  const out: { at: number; before: number; after: number }[] = [];
  const sorted = [...placed].sort((x, y) => x.from - y.from);
  for (let i = 1; i < sorted.length; i++) {
    const prevEnd = Math.max(...sorted.slice(0, i).map((p) => p.to));
    const next = sorted[i].from;
    if (Math.abs(next - prevEnd) > tolerance) out.push({ at: (prevEnd + next) / 2, before: prevEnd, after: next });
  }
  return out;
}

// rd:LineStopsViewer: the operational points of a line in km order, from the ends of its
// sections (the rd:table row: columns from, to, from-type, to-type and the km columns): on
// an axis, with the km breaks marked, and as a table.
export const LineStopsViewer: Widget = {
  wide: true,
  render: ({ entry, env, labels }) => {
    const placed = place(entry.items ?? []);
    const seen = new Map<string, { km: number; type?: string }>();
    for (const p of placed) {
      for (const [op, km, type] of [[p.it.cells.from?.[0]?.iri, p.a, p.it.cells['from-type']?.[0]], [p.it.cells.to?.[0]?.iri, p.b, p.it.cells['to-type']?.[0]]] as const) {
        if (op && !seen.has(op)) seen.set(op, { km, type: type ? termText(type, labels) : undefined });
      }
    }
    if (!seen.size) return null;
    const rows = [...seen.entries()].sort((a, b) => a[1].km - b[1].km);
    const breaks = kmBreaks(placed);
    const lo = rows[0][1].km, hi = rows[rows.length - 1][1].km;
    const parts: Node[] = [];
    if (hi > lo) {
      const W = 1000, L = 20, R = 20, Y = 70, H = 112;
      const types = [...new Set(rows.map(([, v]) => v.type ?? ''))];
      const draw = (w0: number, w1: number) => {
        const x = (km: number) => L + ((km - w0) / (w1 - w0)) * (W - L - R);
        const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'stops-svg', role: 'img', 'aria-label': `${rows.length} operational points from km ${formatNumber(lo)} to ${formatNumber(hi)}` }) as SVGSVGElement;
        svg.append(s('path', { d: `M${L} ${Y}H${W - R}`, class: 'stops-axis' }));
        for (const b of breaks) {
          if (b.at < w0 || b.at > w1) continue;
          const px = x(b.at);
          svg.append(s('path', { d: `M${px - 7} ${Y + 7}l6 -14M${px + 1} ${Y + 7}l6 -14`, class: 'stops-break' }));
          const t0 = s('text', { x: px, y: Y + 24, class: 'stops-km strong', 'text-anchor': 'middle' }, `${formatNumber(Math.round(b.before * 1000) / 1000)} // ${formatNumber(Math.round(b.after * 1000) / 1000)}`);
          t0.append(s('title', {}, b.after > b.before ? `The km jump ${formatNumber(Math.round((b.after - b.before) * 1000))} m ahead here` : `The km go back ${formatNumber(Math.round((b.before - b.after) * 1000))} m here`));
          svg.append(t0);
        }
        let last = -Infinity;
        for (const [op, v] of rows) {
          if (v.km < w0 || v.km > w1) continue;
          const px = x(v.km);
          const a = s('a', { href: describeHref(op, env) });
          const k = Math.max(0, types.indexOf(v.type ?? ''));
          a.append(s('circle', { cx: px, cy: Y, r: 5, class: 'stops-dot', style: `stroke:var(${PALETTE[k % PALETTE.length]})` }));
          a.append(s('title', {}, `${iriLabel(op, labels)}${v.type ? ` (${v.type})` : ''}, km ${formatNumber(Math.round(v.km * 1000) / 1000)}`));
          if (px - last > 70) {
            a.append(s('text', { x: px, y: Y - 14, class: 'stops-name', transform: `rotate(-28 ${px} ${Y - 14})` }, iriLabel(op, labels).slice(0, 22)));
            last = px;
          }
          svg.append(a);
        }
        for (const [km, anchor] of [[w0, 'start'], [w1, 'end']] as const) svg.append(s('text', { x: anchor === 'start' ? L : W - R, y: H - 4, class: 'stops-km', 'text-anchor': anchor }, `km ${formatNumber(Math.round(km * 1000) / 1000)}`));
        return svg;
      };
      const readout = (km: number, w0: number, w1: number) => {
        const near = rows.filter(([, v]) => Math.abs(v.km - km) <= (w1 - w0) / 80).slice(0, 4);
        const br = breaks.find((b) => Math.abs(b.at - km) <= (w1 - w0) / 80);
        if (!near.length && !br) return null;
        return h('span', { class: 'rd-lines' },
          near.map(([op, v]) => h('span', { class: 'rd-line' }, iriLabel(op, labels), v.type ? h('span', { class: 'rd-name' }, v.type) : null)),
          br ? h('span', { class: 'rd-line' }, h('span', { class: 'rd-name' }, 'km break'), `${formatNumber(br.before)} // ${formatNumber(br.after)}`) : null);
      };
      parts.push(kmStrip({ full: [lo, hi], geom: { W, L, R, top: 20, bottom: Y + 10 }, draw, readout, label: 'Operational points along the line' }));
      if (types.filter(Boolean).length > 1) parts.push(h('div', { class: 'pr-legend small' }, types.filter(Boolean).map((tp) =>
        h('span', { class: 'pr-key' }, h('span', { class: 'pr-swatch ring', style: `border-color:var(${PALETTE[types.indexOf(tp) % PALETTE.length]})` }), tp))));
      if (breaks.length) parts.push(h('p', { class: 'muted small' }, `${breaks.length} km break${breaks.length > 1 ? 's' : ''}: the km of one section do not continue in the next (// on the axis).`));
    }
    parts.push(h('div', { class: 'table-wrap' }, h('table', { class: 'value-table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'km'), h('th', { scope: 'col' }, 'Operational point'), h('th', { scope: 'col' }, 'Type'))),
      h('tbody', null, rows.map(([op, v]) => h('tr', null,
        h('td', { class: 'mono small' }, formatNumber(Math.round(v.km * 1000) / 1000)),
        h('td', null, h('a', { class: 'iri-link', href: describeHref(op, env), title: op }, iriLabel(op, labels))),
        h('td', null, v.type ?? h('span', { class: 'muted' }, '–'))))))));
    parts.push(h('p', { class: 'table-note muted small' }, `${rows.length} operational points`));
    return h('div', { class: 'line-stops' }, parts);
  },
};
