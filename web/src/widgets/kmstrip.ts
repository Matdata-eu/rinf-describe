// A drawing along a km axis that can be read and zoomed: moving the pointer (or the arrow
// keys once it has focus) puts a cursor on a km and a readout says what lies there; dragging
// over a stretch, or Ctrl + scroll, zooms in, and Reset goes back to the whole length. The
// widget draws the SVG for a window of km; this redraws it when the window changes.
import { h, s } from '../dom.ts';
import { formatNumber } from '../format.ts';

export interface StripGeometry { W: number; L: number; R: number; top: number; bottom: number }

export interface StripOptions {
  /** The whole length, in km (lo < hi). */
  full: [number, number];
  geom: StripGeometry;
  /** The SVG for a window of km, in the viewBox 0 0 W H. */
  draw: (lo: number, hi: number) => SVGSVGElement;
  /** What the readout says at a km; null to show the km alone. */
  readout: (km: number, lo: number, hi: number) => Node | string | null;
  label: string;
  /** The km written for a position, when positions run against the km (a section drawn from
   * its start to its end whatever way its km run). */
  toKm?: (p: number) => number;
}

const round = (km: number) => Math.round(km * 1000) / 1000;

export function kmStrip(o: StripOptions): HTMLElement {
  const { W, L, R, top, bottom } = o.geom;
  let [lo, hi] = o.full;
  let cursor: number | null = null;
  const stage = h('div', { class: 'km-stage', tabindex: '0', role: 'group', 'aria-label': `${o.label}. Arrow keys move along the km, plus and minus zoom.` });
  // Announced only when moved with the keys: a pointer moves it on every pixel.
  const readout = h('div', { class: 'km-readout small', 'aria-live': 'off' });
  const reset = h('button', { class: 'btn ghost small km-reset', type: 'button', hidden: true }, 'Show all');
  const hint = h('p', { class: 'muted small km-hint' }, 'Point at the strip to read it at a km; drag over a stretch or Ctrl + scroll to zoom.');
  let svg: SVGSVGElement;
  let line: SVGElement, box: SVGElement;

  const xOf = (km: number) => L + ((km - lo) / (hi - lo)) * (W - L - R);
  const kmAt = (clientX: number) => {
    const r = svg.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * W;
    return lo + ((Math.min(W - R, Math.max(L, x)) - L) / (W - L - R)) * (hi - lo);
  };
  function show(km: number | null) {
    cursor = km;
    if (km === null) { line.setAttribute('visibility', 'hidden'); readout.replaceChildren(); readout.hidden = true; return; }
    const x = xOf(km);
    line.setAttribute('visibility', 'visible');
    line.setAttribute('d', `M${x.toFixed(1)} ${top}V${bottom}`);
    const said = o.readout(km, lo, hi);
    readout.hidden = false;
    readout.replaceChildren(h('span', { class: 'mono km-readout-km' }, `km ${formatNumber(round(o.toKm ? o.toKm(km) : km))}`), said ?? '');
    const r = svg.getBoundingClientRect(), f = readout.parentElement!.getBoundingClientRect();
    readout.style.left = `${r.left - f.left + (x / W) * r.width}px`;
    readout.classList.toggle('flip', x > W * 0.6);
  }
  function render() {
    svg = o.draw(lo, hi);
    line = s('path', { class: 'km-cursor', visibility: 'hidden' });
    box = s('rect', { class: 'km-select', visibility: 'hidden', y: top, height: bottom - top });
    svg.append(box, line);
    stage.replaceChildren(svg);
    reset.hidden = lo === o.full[0] && hi === o.full[1];
    if (cursor !== null && cursor >= lo && cursor <= hi) show(cursor); else show(null);
  }
  function zoom(a: number, b: number) {
    const [f0, f1] = o.full;
    const minSpan = Math.max((f1 - f0) / 200, 0.02);
    if (b - a < minSpan) { const m = (a + b) / 2; a = m - minSpan / 2; b = m + minSpan / 2; }
    lo = Math.max(f0, a); hi = Math.min(f1, b);
    render();
  }
  let dragFrom: number | null = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element).closest('a')) return;
    dragFrom = kmAt(e.clientX);
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    readout.setAttribute('aria-live', 'off');
    const km = kmAt(e.clientX);
    show(km);
    if (dragFrom !== null) {
      const a = xOf(Math.min(dragFrom, km)), b = xOf(Math.max(dragFrom, km));
      box.setAttribute('visibility', b - a > 2 ? 'visible' : 'hidden');
      box.setAttribute('x', String(a)); box.setAttribute('width', String(b - a));
    }
  });
  stage.addEventListener('pointerup', (e) => {
    if (dragFrom === null) return;
    const km = kmAt(e.clientX);
    const a = Math.min(dragFrom, km), b = Math.max(dragFrom, km);
    dragFrom = null;
    box.setAttribute('visibility', 'hidden');
    if (xOf(b) - xOf(a) > 8) zoom(a, b);
  });
  stage.addEventListener('pointerleave', () => { if (dragFrom === null) show(null); });
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const km = kmAt(e.clientX), f = e.deltaY > 0 ? 1.4 : 1 / 1.4;
    zoom(km - (km - lo) * f, km + (hi - km) * f);
  }, { passive: false });
  stage.addEventListener('keydown', (e) => {
    readout.setAttribute('aria-live', 'polite');
    const step = (hi - lo) / 100;
    const at = cursor ?? (lo + hi) / 2;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      show(Math.min(hi, Math.max(lo, at + (e.key === 'ArrowRight' ? step : -step) * (e.shiftKey ? 10 : 1))));
    } else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom(at - (at - lo) / 1.5, at + (hi - at) / 1.5); }
    else if (e.key === '-') { e.preventDefault(); zoom(at - (at - lo) * 1.5, at + (hi - at) * 1.5); }
    else if (e.key === 'Escape') show(null);
  });
  reset.addEventListener('click', () => zoom(o.full[0], o.full[1]));
  render();
  return h('div', { class: 'km-strip' }, h('div', { class: 'km-tools' }, hint, reset), h('div', { class: 'km-frame' }, h('div', { class: 'profile-wrap' }, stage), readout));
}
