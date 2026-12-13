// rd:StretchViewer: the resource as a lit stretch on a km axis among the ones before and
// after it (a section of line among the sections of its line), each quiet, with its value
// (rd:value: the key of a column, summed up over its tracks with rd:over). rd:around says how
// many either side (default 2). sh:path reaches them, the resource included; with a `line`
// column only those on the resource's own line are kept.
import type { Aggregate } from '../api.ts';
import { h, s } from '../dom.ts';
import { formatNumber, termText } from '../format.ts';
import { describeHref } from '../nav.ts';
import { iriLabel } from '../rdf.ts';
import { place, type Placed } from './lineprofile.ts';
import type { Widget } from './types.ts';

/** The resource and its neighbours in km order: up to `around` either side. */
export function windowOf(placed: Placed[], own: string, around: number): { list: Placed[]; index: number } | null {
  const i = placed.findIndex((p) => p.it.iri === own);
  if (i < 0) return null;
  const a = Math.max(0, i - around), b = Math.min(placed.length, i + around + 1);
  return { list: placed.slice(a, b), index: i - a };
}

const valueText = (a: Aggregate | undefined, unit: string | null, labels: Record<string, string>) => {
  if (!a) return null;
  if (a.max !== undefined) return `${a.min !== undefined && a.min !== a.max ? `${formatNumber(a.min)}–` : ''}${formatNumber(a.max)}${unit ? ` ${unit}` : ''}`;
  if (a.values?.length) return a.values.map((v) => termText(v, labels)).join(', ');
  if (a.count !== undefined) return formatNumber(a.count);
  return null;
};

const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

export const StretchViewer: Widget = {
  wide: true,
  render: ({ iri, entry, row, env, labels }) => {
    const items = entry.items ?? [];
    const line = items.find((it) => it.iri === iri)?.cells.line?.[0]?.iri;
    const placed = place(line ? items.filter((it) => it.cells.line?.some((t) => t.iri === line)) : items);
    const win = windowOf(placed, iri, Number(row.settings.around ?? 2) || 2);
    if (!win || win.list.length < 2) return null;
    const key = row.settings.value;
    const unit = row.columns.find((c) => c.key === key)?.unit ?? null;
    const lo = win.list[0].from, hi = Math.max(...win.list.map((p) => p.to));
    const W = 1000, L = 12, R = 12, Y = 64, H = 126;
    const x = (km: number) => L + ((km - lo) / (hi - lo || 1)) * (W - L - R);
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'stretch-svg', role: 'img', 'aria-label': `This section among the ${win.list.length - 1} next to it on its line` });
    svg.append(s('path', { d: `M${L} ${Y}H${W - R}`, class: 'st-axis' }));
    // Labels are about 20 characters: keep 150 units (of 1000) between them.
    const GAP = 150;
    let lastLabel = -Infinity;
    win.list.forEach((p, i) => {
      const own = i === win.index;
      const x0 = x(p.from), w = Math.max(2, x(p.to) - x0);
      const a = s('a', { href: describeHref(p.it.iri, env) });
      const r = s('rect', { x: x0 + 1, y: Y - 11, width: Math.max(1, w - 2), height: 22, rx: 4, class: `st-band${own ? ' own' : ''}` });
      const val = key ? valueText(p.it.aggregates?.[key], unit, labels) : null;
      r.append(s('title', {}, `${iriLabel(p.it.iri, labels)}${val ? `: ${val}` : ''}, km ${formatNumber(Math.round(p.from * 1000) / 1000)}–${formatNumber(Math.round(p.to * 1000) / 1000)}`));
      a.append(r);
      if (val && w > 60) a.append(s('text', { x: x0 + w / 2, y: Y + 4, class: `st-value${own ? ' own' : ''}`, 'text-anchor': 'middle' }, val));
      svg.append(a);
      // The operational points at its ends, named above, km below: a label only where it keeps
      // clear of the one before it and of the end of the strip, which is always labelled.
      const from = p.it.cells.from?.[0]?.iri;
      if (from) {
        svg.append(s('path', { d: `M${x0} ${Y - 18}V${Y + 18}`, class: 'st-stop' }));
        const room = i === 0 || (x0 - lastLabel > GAP && W - R - x0 > GAP);
        if (room) {
          lastLabel = x0;
          svg.append(s('text', { x: x0, y: Y - 26, class: 'st-name', 'text-anchor': i === 0 ? 'start' : 'middle' }, cut(iriLabel(from, labels), 20)));
          svg.append(s('text', { x: x0, y: Y + 34, class: 'st-km', 'text-anchor': i === 0 ? 'start' : 'middle' }, formatNumber(Math.round(p.from * 1000) / 1000)));
        }
      }
      if (i === win.list.length - 1) {
        const to = p.it.cells.to?.[0]?.iri;
        svg.append(s('path', { d: `M${x(p.to)} ${Y - 18}V${Y + 18}`, class: 'st-stop' }));
        if (to) svg.append(s('text', { x: W - R, y: Y - 26, class: 'st-name', 'text-anchor': 'end' }, cut(iriLabel(to, labels), 20)));
        svg.append(s('text', { x: W - R, y: Y + 34, class: 'st-km', 'text-anchor': 'end' }, formatNumber(Math.round(p.to * 1000) / 1000)));
      }
    });
    const own = win.list[win.index];
    return h('figure', { class: 'stretch' }, h('div', { class: 'profile-wrap' }, svg),
      h('figcaption', { class: 'muted small' }, `This section, km ${formatNumber(Math.round(own.from * 1000) / 1000)} to ${formatNumber(Math.round(own.to * 1000) / 1000)}${key ? `; each with its ${(row.columns.find((c) => c.key === key)?.name ?? key).toLowerCase()}` : ''}. Click one to open it.`));
  },
};
