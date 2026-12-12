// rd:SeparationViewer: each phase or system separation of a track as a sketch from the side.
// The contact line is fed on both sides; between them a stretch without power, as long as
// the data says, at its km. Above it the signs for what a train does there: switch off the
// main breaker, lower the pantograph. Columns of the row's sh:node: type, km, length,
// breaker, pantograph, change (of supply system).
import type { Item, Term } from '../api.ts';
import { h, s } from '../dom.ts';
import { boolValue, formatNumber } from '../format.ts';
import type { Widget } from './types.ts';

const ERA = 'http://data.europa.eu/949/';
const yes = (t: Term[] | undefined) => (t?.[0] ? boolValue(t[0]) : null);
const num = (t: Term[] | undefined) => { const x = Number(t?.[0]?.value); return t?.[0]?.value && Number.isFinite(x) ? x : null; };

export interface Separation { system: boolean; km: number | null; length: number | null; breaker: boolean | null; pantograph: boolean | null; change: boolean | null }

export function separationOf(it: Item): Separation {
  const c = it.cells;
  return {
    system: (c.type ?? []).some((t) => t.iri === ERA + 'SystemSeparationInfo'),
    km: num(c.km), length: num(c.length), breaker: yes(c.breaker), pantograph: yes(c.pantograph), change: yes(c.change),
  };
}

function sign(x: number, kind: 'breaker' | 'pantograph', on: boolean | null): SVGElement {
  // A square board on a post: an open switch for the breaker, a lowered pantograph for the
  // pantograph. Crossed out when the train need not do it; dashed when the data does not say.
  const g = s('g', { class: `sep-sign${on === false ? ' off' : on === null ? ' unknown' : ''}` });
  g.append(s('path', { d: `M${x} 40V58`, class: 'sep-post' }));
  g.append(s('rect', { x: x - 13, y: 12, width: 26, height: 26, rx: 2, class: 'sep-board' }));
  g.append(kind === 'breaker'
    ? s('path', { d: `M${x - 8} 30h5l8-8M${x + 5} 30h3`, class: 'sep-glyph' })
    : s('path', { d: `M${x - 8} 31h16M${x - 6} 31l6-5 6 5M${x - 7} 21h14`, class: 'sep-glyph' }));
  if (on === false) g.append(s('path', { d: `M${x - 11} 36l22-22`, class: 'sep-cross' }));
  g.append(s('title', {}, `${kind === 'breaker' ? 'Switch off the main breaker' : 'Lower the pantograph'}: ${on === null ? 'not given' : on ? 'yes' : 'no'}`));
  return g;
}

function sketch(sep: Separation, unit: string): Node {
  const W = 360, Y = 70, a = 110, b = 250;
  const svg = s('svg', { viewBox: `0 0 ${W} 132`, class: 'sep-svg', role: 'img',
    'aria-label': `${sep.system ? 'System' : 'Phase'} separation${sep.length !== null ? `, ${formatNumber(sep.length)} ${unit} without power` : ''}${sep.km !== null ? ` at km ${formatNumber(sep.km)}` : ''}` });
  svg.append(s('path', { d: `M8 ${Y}H${a}`, class: `sep-wire fed${sep.system ? ' a' : ''}` }));
  svg.append(s('path', { d: `M${b} ${Y}H${W - 8}`, class: `sep-wire fed${sep.system ? ' b' : ''}` }));
  svg.append(s('path', { d: `M${a - 6} ${Y - 4}H${b + 6}`, class: 'sep-wire dead' }));
  for (const x of [a, b]) svg.append(s('path', { d: `M${x} ${Y - 10}v20`, class: 'sep-insulator' }));
  svg.append(s('path', { d: `M8 112H${W - 8}`, class: 'sep-rail' }));
  svg.append(s('path', { d: `M${a} 92V100M${b} 92V100M${a} 96H${b}`, class: 'sep-measure' }));
  svg.append(s('text', { x: (a + b) / 2, y: 90, class: 'sep-text', 'text-anchor': 'middle' }, sep.length !== null ? `${formatNumber(sep.length)} ${unit} without power` : 'without power'));
  svg.append(s('text', { x: 8, y: Y + 18, class: 'sep-text small-text' }, sep.system ? 'system A' : 'fed'));
  svg.append(s('text', { x: W - 8, y: Y + 18, class: 'sep-text small-text', 'text-anchor': 'end' }, sep.system ? 'system B' : 'fed'));
  svg.append(sign(a - 50, 'breaker', sep.breaker));
  svg.append(sign(a - 18, 'pantograph', sep.pantograph));
  const facts: string[] = [];
  facts.push(sep.breaker === null ? 'Breaker: not given' : sep.breaker ? 'Switch off the breaker' : 'Breaker stays on');
  facts.push(sep.pantograph === null ? 'Pantograph: not given' : sep.pantograph ? 'Lower the pantograph' : 'Pantograph stays up');
  if (sep.change) facts.push('Change of supply system');
  return h('figure', { class: 'separation' },
    h('figcaption', null, h('strong', null, sep.system ? 'System separation' : 'Phase separation'), sep.km !== null ? h('span', { class: 'mono small muted' }, ` km ${formatNumber(sep.km)}`) : null),
    svg, h('p', { class: 'small muted sep-facts' }, facts.join(' · ')));
}

export const SeparationViewer: Widget = {
  wide: true,
  render: ({ entry, row }) => {
    const items = entry.items ?? [];
    if (!items.length) return null;
    const unit = row.columns.find((c) => c.key === 'length')?.unit ?? 'm';
    const seps = items.map(separationOf).sort((x, y) => (x.km ?? Infinity) - (y.km ?? Infinity));
    return h('div', { class: 'separations' }, seps.map((x) => sketch(x, unit)));
  },
};
