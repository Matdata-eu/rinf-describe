// rd:SymbolViewer: an illustrative, non-dimensioned symbol next to each value's label
// (rd:symbol "loading-gauge" for gauging profiles, "track-gauge" for the track gauge,
// "country" for a country's flag, "platform-height" for a platform beside a rail at its height,
// "direction" for the normal running direction against the kilometres, "energy-supply" for
// the voltage and frequency in OpenRailwayMap's colours).
import type { Term } from '../api.ts';
import { h, s } from '../dom.ts';
import { describeHref } from '../nav.ts';
import { iriLabel } from '../rdf.ts';
import { formatNumber, termText } from '../format.ts';
import { heightMm } from './platform.ts';
import type { Widget } from './types.ts';

function loadingGauge(): SVGElement {
  // A vehicle outline over two rails: the space a gauging profile reserves.
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    s('path', { d: 'M14 60V22c0-8 6-14 14-14h8c8 0 14 6 14 14v38', class: 'outline' }),
    s('path', { d: 'M8 60h48', class: 'base' }),
    s('path', { d: 'M18 66h6M40 66h6', class: 'rail' }));
}

function trackGauge(): SVGElement {
  // Two rails seen end-on with the distance between them.
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    s('path', { d: 'M6 54h52', class: 'base' }),
    s('path', { d: 'M14 44h6v10h-6zM44 44h6v10h-6z', class: 'rail-head' }),
    s('path', { d: 'M20 30h24M20 30l5-4M20 30l5 4M44 30l-5-4M44 30l-5 4', class: 'measure' }),
    s('path', { d: 'M20 24v16M44 24v16', class: 'tick-line' }));
}

// EU authority country codes (ISO 3166-1 alpha-3) of the RINF countries and their neighbours.
const ISO2: Record<string, string> = {
  AUT: 'AT', BEL: 'BE', BGR: 'BG', HRV: 'HR', CYP: 'CY', CZE: 'CZ', DNK: 'DK', EST: 'EE', FIN: 'FI', FRA: 'FR',
  DEU: 'DE', GRC: 'GR', HUN: 'HU', IRL: 'IE', ITA: 'IT', LVA: 'LV', LTU: 'LT', LUX: 'LU', MLT: 'MT', NLD: 'NL',
  POL: 'PL', PRT: 'PT', ROU: 'RO', SVK: 'SK', SVN: 'SI', ESP: 'ES', SWE: 'SE', NOR: 'NO', CHE: 'CH', LIE: 'LI',
  ISL: 'IS', GBR: 'GB', MNE: 'ME', MKD: 'MK', SRB: 'RS', ALB: 'AL', BIH: 'BA', UKR: 'UA', MDA: 'MD', BLR: 'BY',
  RUS: 'RU', TUR: 'TR', AND: 'AD', MCO: 'MC', SMR: 'SM', XKX: 'XK', GEO: 'GE', ARM: 'AM',
};

/** The country's two-letter code from its EU authority IRI (.../country/SWE). */
export function countryCode(iri: string | undefined): string | null {
  const m = iri ? /\/country\/([A-Z]{3})$/.exec(iri) : null;
  return m ? ISO2[m[1]] ?? null : null;
}

function country(v: Term): Node {
  const code = countryCode(v.iri);
  // A flag emoji: two regional indicator letters (systems without flag emoji show the letters).
  const flag = code ? [...code].map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65)).join('') : '🏳';
  return h('span', { class: 'symbol flag', 'aria-hidden': 'true' }, flag);
}

function platformHeight(v: Term, labels: Record<string, string>): SVGElement {
  // A platform beside a rail end-on, drawn as high as the label says (in mm), up to 1000 mm.
  const mm = heightMm(v.iri ? iriLabel(v.iri, labels) : v.value);
  const top = 58 - Math.min(1000, mm ?? 400) * 0.04;
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    s('path', { d: 'M4 62h56', class: 'base' }),
    s('path', { d: 'M42 52h6v6h-6z', class: 'rail-head' }),
    s('path', { d: `M6 62V${top.toFixed(1)}h28V62`, class: mm === null ? 'outline dashed' : 'outline' }));
}

/** The way a track is normally run, against the direction of its kilometres: N(ormal),
 * O(pposite) or B(oth) (era:trackDirection, track-running-directions/10, 20, 30). */
export function directionOf(v: Term, labels: Record<string, string>): 'normal' | 'opposite' | 'both' | null {
  // Also a signal's orientation: orientations/00 Normal, 01 Opposite.
  const l = (v.iri ? labels[v.iri] ?? '' : v.value ?? '').trim().toUpperCase();
  const code = v.iri?.match(/\/(track-running-directions\/(?:TrackRunningDirections\/)?(10|20|30)|orientations\/(00|01))$/);
  const c = code?.[2] ?? code?.[3];
  if (l === 'N' || l === 'NORMAL' || c === '10' || c === '00') return 'normal';
  if (l === 'O' || l === 'OPPOSITE' || c === '20' || c === '01') return 'opposite';
  if (l === 'B' || l === 'BOTH' || c === '30') return 'both';
  return null;
}

function direction(v: Term, labels: Record<string, string>): SVGElement {
  // An arrow along the kilometres (left to right), against them, or both ways.
  const d = directionOf(v, labels);
  const head = (x: number, dir: 1 | -1) => `M${x} 36l${-10 * dir} -8M${x} 36l${-10 * dir} 8`;
  const path = ['M8 36H56', d !== 'opposite' ? head(56, 1) : '', d === 'opposite' || d === 'both' ? head(8, -1) : ''].join('');
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    s('path', { d: 'M6 52h52', class: 'base' }),
    s('path', { d: path, class: d ? 'outline' : 'outline dashed' }));
}

/** Current, voltage and frequency of an energy supply system label ("AC 25kV-50Hz", "DC 750V"). */
export function supplyOf(label: string): { ac: boolean; volts: number; hz: number | null } | null {
  const m = /^\s*(AC|DC)\s*([\d.]+)\s*(k?)V(?:\s*-\s*([\d.]+)\s*Hz)?/i.exec(label);
  if (!m) return null;
  return { ac: m[1].toUpperCase() === 'AC', volts: Number(m[2]) * (m[3] ? 1000 : 1), hz: m[4] ? Number(m[4]) : null };
}

/** The colour OpenRailwayMap draws an energy supply system with. */
export function supplyColor(sup: { ac: boolean; volts: number; hz: number | null } | null): string {
  if (!sup) return 'var(--line-strong)';
  if (sup.ac) return sup.hz !== null && sup.hz < 20 ? '#2e8b3e' : '#c4262e';
  if (sup.volts >= 3000) return '#1f5fbf';
  if (sup.volts >= 1500) return '#8a3fb5';
  return '#e07a10';
}

function energySupply(v: Term, labels: Record<string, string>): SVGElement {
  // A bolt in the system's map colour, ~ for alternating current.
  const sup = supplyOf(v.iri ? iriLabel(v.iri, labels) : v.value ?? '');
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    s('circle', { cx: 32, cy: 34, r: 24, style: `fill:${supplyColor(sup)}` }),
    s('path', { d: 'M35 14L22 38h10l-4 20 14-26H32z', style: 'fill:#fff' }),
    sup?.ac ? s('path', { d: 'M18 64q4-5 8 0t8 0 8 0 8 0', class: 'outline' }) : s('path', { d: 'M18 64h28', class: 'outline' }));
}

/** The kind of contact line: overhead (10), third rail (20), fourth rail (30) or none (40), from
 * the concept or its label. */
export function contactLineOf(v: Term, labels: Record<string, string>): 'overhead' | 'third-rail' | 'fourth-rail' | 'none' | null {
  const code = /contact-line-systems\/(\d+)$/.exec(v.iri ?? '')?.[1];
  const l = (v.iri ? labels[v.iri] ?? '' : v.value ?? '').toLowerCase();
  if (code === '10' || /overhead|ocl/.test(l)) return 'overhead';
  if (code === '20' || /third rail/.test(l)) return 'third-rail';
  if (code === '30' || /fourth rail/.test(l)) return 'fourth-rail';
  if (code === '40' || /not electrified/.test(l)) return 'none';
  return null;
}

function contactLine(v: Term, labels: Record<string, string>): SVGElement {
  // A track from the side with what powers it: a wire on masts, a rail beside the track, nothing.
  const k = contactLineOf(v, labels);
  const parts: SVGElement[] = [s('path', { d: 'M4 60h56', class: 'base' })];
  if (k === 'overhead') parts.push(s('path', { d: 'M12 60V14M52 60V14M8 18h48M12 24h40', class: 'outline' }), s('path', { d: 'M22 18v6M32 18v6M42 18v6', class: 'tick-line' }));
  else if (k === 'third-rail') parts.push(s('path', { d: 'M4 50h56', class: 'outline' }), s('path', { d: 'M14 50v10M30 50v10M46 50v10', class: 'tick-line' }));
  // A fourth rail: the third beside the track and the return rail between the running rails.
  else if (k === 'fourth-rail') parts.push(s('path', { d: 'M4 46h56M4 54h56', class: 'outline' }), s('path', { d: 'M14 46v14M46 46v14', class: 'tick-line' }));
  else parts.push(s('path', { d: 'M22 20l20 24M42 20L22 44', class: k === 'none' ? 'outline muted-stroke' : 'outline dashed' }));
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' }, ...parts);
}

/** The material of a pantograph's contact strip: copper (10, 40), carbon (20, 50, 60) or carbon
 * clad with copper (70). */
export function stripOf(v: Term, labels: Record<string, string>): 'copper' | 'carbon' | 'clad' | null {
  const code = /contact-strip-materials\/(\d+)$/.exec(v.iri ?? '')?.[1];
  const l = (v.iri ? labels[v.iri] ?? '' : v.value ?? '').toLowerCase();
  if (code === '70' || /cladded|clad/.test(l)) return 'clad';
  if (code === '10' || code === '40' || /^copper/.test(l)) return 'copper';
  if (code === '20' || code === '50' || code === '60' || /carbon/.test(l)) return 'carbon';
  return null;
}

function contactStrip(v: Term, labels: Record<string, string>): SVGElement {
  // A pantograph head under the wire, its strip in the colour of its material.
  const m = stripOf(v, labels);
  const fill = m === 'copper' ? 'var(--strip-copper)' : m === 'carbon' || m === 'clad' ? 'var(--strip-carbon)' : 'none';
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    s('path', { d: 'M4 12h56', class: 'base' }),
    s('rect', { x: 10, y: 16, width: 44, height: 7, rx: 3, style: `fill:${fill}`, class: m ? null : 'outline dashed' }),
    ...(m === 'clad' ? [s('path', { d: 'M12 17.5h40', style: 'stroke:var(--strip-copper);stroke-width:2.5;stroke-linecap:round' })] : []),
    s('path', { d: 'M8 23c4 0 4 4 8 4M56 23c-4 0-4 4-8 4M20 27l12 18 12-18M32 45v14M20 59h24', class: 'outline' }));
}

/** Passenger (01) or freight (02) traffic. */
export function trafficOf(v: Term, labels: Record<string, string>): 'passenger' | 'freight' | null {
  const code = /traffic-types\/(\d+)$/.exec(v.iri ?? '')?.[1];
  const l = (v.iri ? labels[v.iri] ?? '' : v.value ?? '').toLowerCase();
  if (code === '01' || /passenger/.test(l)) return 'passenger';
  if (code === '02' || /freight/.test(l)) return 'freight';
  return null;
}

function traffic(v: Term, labels: Record<string, string>): SVGElement {
  // A coach with windows, or a wagon with a container.
  const k = trafficOf(v, labels);
  const body = k === 'freight'
    ? [s('path', { d: 'M6 46h52M10 46V40h44v6', class: 'outline' }), s('rect', { x: 12, y: 22, width: 40, height: 18, rx: 1, class: 'outline' }), s('path', { d: 'M22 24v14M32 24v14M42 24v14', class: 'tick-line' })]
    : [s('rect', { x: 6, y: 20, width: 52, height: 26, rx: 6, class: k ? 'outline' : 'outline dashed' }), s('path', { d: 'M12 27h8v7h-8zM24 27h8v7h-8zM36 27h8v7h-8zM48 27h4v12', class: 'tick-line' })];
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    ...body, s('circle', { cx: 18, cy: 52, r: 4, class: 'outline' }), s('circle', { cx: 46, cy: 52, r: 4, class: 'outline' }), s('path', { d: 'M4 60h56', class: 'base' }));
}

/** How far up the TEN-T layers a line sits: 3 core, 2 extended core, 1 comprehensive, 0 off the
 * network (tentNetworkLevel 01-03, tenClassification 10-60). */
export function tenLevelOf(v: Term, labels: Record<string, string>): number | null {
  const l = (v.iri ? labels[v.iri] ?? '' : v.value ?? '').toLowerCase();
  if (/off ten/.test(l) || /ten-classifications\/40$/.test(v.iri ?? '')) return 0;
  if (/extended core/.test(l) || /ten-t-network-levels\/02$|ten-classifications\/(50|60)$/.test(v.iri ?? '')) return 2;
  if (/core/.test(l) || /ten-t-network-levels\/01$|ten-classifications\/(20|30)$/.test(v.iri ?? '')) return 3;
  if (/comprehensive/.test(l) || /ten-t-network-levels\/03$|ten-classifications\/10$/.test(v.iri ?? '')) return 1;
  return null;
}

function tenLevel(v: Term, labels: Record<string, string>): SVGElement {
  // Three stacked layers, comprehensive at the bottom and core on top, lit up to the line's level.
  const lvl = tenLevelOf(v, labels);
  return s('svg', { viewBox: '0 0 64 72', class: 'symbol', 'aria-hidden': 'true' },
    ...[0, 1, 2].map((i) => s('path', { d: `M10 ${52 - i * 14}l22-8 22 8-22 8z`, class: lvl !== null && lvl > i ? 'layer on' : 'layer' })));
}

const SYMBOLS: Record<string, (v: Term, labels: Record<string, string>) => Node> = {
  'loading-gauge': loadingGauge, 'track-gauge': trackGauge, country, 'platform-height': platformHeight, direction,
  'energy-supply': energySupply, 'contact-line': contactLine, 'contact-strip': contactStrip, traffic, 'ten-level': tenLevel,
};

/** A line under the value saying what the symbol means: "standard gauge", "trains run both ways". */
export function symbolHint(symbol: string, v: Term, labels: Record<string, string>): string | null {
  const label = v.iri ? iriLabel(v.iri, labels) : v.value ?? '';
  switch (symbol) {
    case 'direction': {
      const d = directionOf(v, labels);
      return d === 'normal' ? 'trains run towards higher km' : d === 'opposite' ? 'trains run towards lower km' : d === 'both' ? 'trains run both ways' : null;
    }
    case 'track-gauge': {
      const mm = Number(/(\d{3,4})/.exec(label)?.[1]);
      if (!Number.isFinite(mm)) return null;
      if (mm === 1435) return 'standard gauge';
      if (mm === 1520 || mm === 1524) return '1520/1524 mm broad gauge';
      if (mm === 1668) return 'Iberian broad gauge';
      if (mm === 1600) return 'Irish broad gauge';
      if (mm === 1000) return 'metre gauge';
      return mm > 1435 ? 'broad gauge' : 'narrow gauge';
    }
    case 'energy-supply': {
      const sup = supplyOf(label);
      if (!sup) return null;
      const volts = sup.volts >= 1000 ? `${formatNumber(sup.volts / 1000)} kV` : `${formatNumber(sup.volts)} V`;
      return `${sup.ac ? 'alternating' : 'direct'} current, ${volts}${sup.hz !== null ? ` ${formatNumber(sup.hz)} Hz` : ''}`;
    }
    case 'platform-height': {
      const mm = heightMm(label);
      return mm === 550 || mm === 760 ? 'a TSI height' : mm !== null ? 'not a TSI height' : null;
    }
    case 'contact-line': {
      const k = contactLineOf(v, labels);
      return k === 'overhead' ? 'a wire above the track' : k === 'third-rail' ? 'a rail beside the track' : k === 'fourth-rail' ? 'a rail beside the track, a return rail between' : k === 'none' ? 'no electric power' : null;
    }
    case 'contact-strip': {
      const m = stripOf(v, labels);
      return m === 'copper' ? 'metal strip' : m === 'carbon' ? 'carbon strip' : m === 'clad' ? 'carbon clad with copper' : null;
    }
    case 'ten-level': {
      const l = tenLevelOf(v, labels);
      return l === 3 ? 'top layer of the TEN-T' : l === 2 ? 'middle layer of the TEN-T' : l === 1 ? 'base layer of the TEN-T' : l === 0 ? 'not on the TEN-T' : null;
    }
    default: return null;
  }
}

export const SymbolViewer: Widget = {
  render: ({ entry, env, labels, row }) => {
    const values = entry.values ?? [];
    if (!values.length) return null;
    const kind = row.settings.symbol ?? '';
    const draw = SYMBOLS[kind] ?? loadingGauge;
    return h('div', { class: 'symbols' }, values.map((v) => {
      const hint = symbolHint(kind, v, labels);
      return h('figure', { class: 'symbol-tile' },
        draw(v, labels),
        h('figcaption', null, v.iri
          ? h('a', { class: 'iri-link', href: describeHref(v.iri, env), title: v.iri }, iriLabel(v.iri, labels))
          : termText(v, labels), hint ? h('span', { class: 'symbol-hint' }, hint) : null));
    }));
  },
};
