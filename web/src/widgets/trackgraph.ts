// rd:TrackGraphViewer: a running track between the operational points at the ends of its
// section of line, with the running tracks of the other sections of line that meet there,
// each pointing to the far end of its section. What is part of the track (tunnels, platform
// edges) sits below. Paths in params: section, start, end, id, direction; rd:neighbours
// names the rows with the tracks at the start and at the end (columns section, from, to,
// id, direction); rd:on the row with the parts (column type).
import type { Item, Term } from '../api.ts';
import { h, s } from '../dom.ts';
import { describeHref } from '../nav.ts';
import { humanize, iriLabel, localName } from '../rdf.ts';
import { directionOf } from './symbol.ts';
import type { Widget } from './types.ts';

const MAX = 6;

export interface Neighbour { iri: string; section: string | null; far: string | null; id: string | null; direction: Term | undefined }

/** The tracks of other sections at an operational point, each with the far end of its section. */
export function neighboursAt(items: Item[], op: string | undefined, own: string, ownSection: string | undefined): Neighbour[] {
  const out: Neighbour[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const section = it.cells.section?.[0]?.iri ?? null;
    if (it.iri === own || (section && section === ownSection) || seen.has(it.iri)) continue;
    seen.add(it.iri);
    const from = it.cells.from?.[0]?.iri, to = it.cells.to?.[0]?.iri;
    out.push({ iri: it.iri, section, far: from === op ? to ?? null : to === op ? from ?? null : to ?? from ?? null, id: it.cells.id?.[0]?.value ?? null, direction: it.cells.direction?.[0] });
  }
  return out.sort((a, b) => (a.far ?? '').localeCompare(b.far ?? '') || (a.id ?? '').localeCompare(b.id ?? ''));
}

const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

export const TrackGraphViewer: Widget = {
  wide: true,
  render: ({ iri, entry, row, page, env, labels }) => {
    const p = entry.params ?? {};
    const start = p.start?.[0]?.iri, end = p.end?.[0]?.iri, section = p.section?.[0]?.iri;
    if (!start && !end) return null;
    const [startKey, endKey] = (row.settings.neighbours ?? '').split(/\s+/);
    const left = neighboursAt(page.doc.rows[startKey]?.items ?? [], start, iri, section);
    const right = neighboursAt(page.doc.rows[endKey]?.items ?? [], end, iri, section);
    const on = page.doc.rows[row.settings.on ?? '']?.items ?? [];
    const W = 1000, rowH = 46;
    const shownL = left.slice(0, MAX), shownR = right.slice(0, MAX);
    const n = Math.max(1, shownL.length + (left.length > MAX ? 1 : 0), shownR.length + (right.length > MAX ? 1 : 0));
    const H = Math.max(150, n * rowH + 40), cy = H / 2;
    const OPL = 330, OPR = 670, NL = 120, NR = 880;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tg-svg', role: 'img',
      'aria-label': `This track between ${start ? iriLabel(start, labels) : '?'} and ${end ? iriLabel(end, labels) : '?'}, with ${left.length} tracks at the start and ${right.length} at the end` });
    const dir = p.direction?.[0] ? directionOf(p.direction[0], labels) : null;
    // The track itself, between its two operational points.
    svg.append(s('path', { d: `M${OPL} ${cy}H${OPR}`, class: 'tg-own' }));
    if (dir && dir !== 'both') {
      const x = (OPL + OPR) / 2 + (dir === 'normal' ? 30 : -30), d = dir === 'normal' ? 1 : -1;
      svg.append(s('path', { d: `M${x - 10 * d} ${cy - 8}L${x} ${cy}L${x - 10 * d} ${cy + 8}`, class: 'tg-arrow' }));
    }
    const ownBox = s('g', { class: 'tg-node own' });
    ownBox.append(s('rect', { x: (OPL + OPR) / 2 - 90, y: cy - 34, width: 180, height: 26, rx: 13 }));
    ownBox.append(s('text', { x: (OPL + OPR) / 2, y: cy - 17, 'text-anchor': 'middle', class: 'tg-name' }, cut(p.id?.[0]?.value ? `Track ${p.id[0].value}` : 'This track', 24)));
    svg.append(ownBox);
    if (section) {
      const a = s('a', { href: describeHref(section, env) });
      a.append(s('text', { x: (OPL + OPR) / 2, y: cy + 22, 'text-anchor': 'middle', class: 'tg-section' }, cut(iriLabel(section, labels), 40)));
      svg.append(a);
    }
    const side = (list: Neighbour[], total: number, op: string | undefined, ox: number, nx: number, anchor: 'start' | 'end') => {
      const count = list.length + (total > list.length ? 1 : 0);
      list.forEach((nb, i) => {
        const y = cy + (i - (count - 1) / 2) * rowH;
        svg.append(s('path', { d: `M${ox} ${cy}C${(ox + nx) / 2} ${cy},${(ox + nx) / 2} ${y},${nx + (anchor === 'start' ? 120 : -120)} ${y}`, class: 'tg-edge' }));
        const a = s('a', { href: describeHref(nb.iri, env) });
        const g = s('g', { class: 'tg-node' });
        const bx = anchor === 'start' ? nx - 110 : nx - 120;
        g.append(s('rect', { x: bx, y: y - 18, width: 230, height: 36, rx: 8 }));
        g.append(s('text', { x: bx + 10, y: y - 3, class: 'tg-name' }, cut(nb.id ? `Track ${nb.id}` : iriLabel(nb.iri, labels), 30)));
        g.append(s('text', { x: bx + 10, y: y + 12, class: 'tg-far' }, nb.far ? cut(`to ${iriLabel(nb.far, labels)}`, 34) : ''));
        g.append(s('title', {}, `${iriLabel(nb.iri, labels)}${nb.section ? ` on ${iriLabel(nb.section, labels)}` : ''}`));
        a.append(g);
        svg.append(a);
      });
      if (total > list.length) {
        const y = cy + (list.length - (count - 1) / 2) * rowH;
        svg.append(s('text', { x: anchor === 'start' ? nx - 100 : nx - 110, y: y + 4, class: 'tg-far' }, `and ${total - list.length} more`));
      }
      if (op) {
        const a = s('a', { href: describeHref(op, env) });
        a.append(s('circle', { cx: ox, cy, r: 9, class: 'tg-op' }));
        a.append(s('text', { x: ox, y: cy - 18, 'text-anchor': 'middle', class: 'tg-op-name' }, cut(iriLabel(op, labels), 22)));
        svg.append(a);
      }
    };
    side(shownL, left.length, start, OPL, NL, 'start');
    side(shownR, right.length, end, OPR, NR, 'end');
    const typeName = (t: Term[] | undefined) => {
      const c = (t ?? []).map((x) => x.iri).find((x) => x && !x.endsWith('InfrastructureElement') && !x.includes('geosparql'));
      return c ? labels[c] ?? humanize(localName(c)) : 'Part';
    };
    const parts = on.length
      ? h('p', { class: 'tg-on small' }, h('span', { class: 'muted' }, 'On this track: '),
        on.slice(0, 20).map((it) => h('a', { class: 'chip', href: describeHref(it.iri, env), title: it.iri }, `${typeName(it.cells.type)} ${iriLabel(it.iri, labels)}`)),
        on.length > 20 ? h('span', { class: 'muted' }, ` and ${on.length - 20} more`) : null)
      : null;
    return h('figure', { class: 'track-graph' }, h('div', { class: 'profile-wrap' }, svg), parts,
      h('figcaption', { class: 'muted small' }, 'The tracks of the sections of line that meet this one at either end, each towards the far end of its section. Not to scale; click a track or an operational point to open it.'));
  },
};
