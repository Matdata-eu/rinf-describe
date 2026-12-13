// What the page adds around the cards: the identity line (what the resource is part of and
// what its class is), the side menu with Find a fact, and the two lenses: the shape lens
// shows where each row comes from, the quality lens checks the rows against ERA's SHACL shapes.
import type { DescribeResponse, Rule, RowDef, RowEntry, Term } from './api.ts';
import { h } from './dom.ts';
import { classIcon } from './class-icons.ts';
import { describeHref } from './nav.ts';
import { humanize, iriLabel, localName, pathText, prefixed, simplePredicate } from './rdf.ts';

/** The path up: what the resource is part of, the outermost first, ending at the page itself. */
export function trailNav(r: DescribeResponse): HTMLElement | null {
  if (!r.trail?.length) return null;
  const steps = [...r.trail].reverse();
  return h('nav', { class: 'trail', 'aria-label': 'Part of' },
    h('ol', null, steps.map((t) => {
      const cls = t.classLabel ?? (t.class ? className(t.class, r) : '');
      const label = t.label ?? iriLabel(t.iri, r.labels);
      // No class before a label that already says it ("Section of line A - B").
      const showClass = cls && !label.toLowerCase().startsWith(cls.toLowerCase());
      return h('li', null,
        h('a', { href: describeHref(t.iri, r.env), 'data-nav': true, title: cls ? `${cls}: ${t.iri}` : t.iri },
          t.class ? classIcon(t.class, 14) : null,
          showClass ? h('span', { class: 'trail-class' }, cls) : null,
          ' ', label));
    }),
    h('li', { 'aria-current': 'page' }, r.title ?? iriLabel(r.iri, r.labels))));
}

function className(c: string, r: DescribeResponse): string {
  return r.pages.find((p) => p.class === c)?.label ?? r.labels[c] ?? humanize(localName(c));
}

/** One sentence on what this kind of thing is, from ERA's ontology. */
export function definitionLine(r: DescribeResponse): HTMLElement | null {
  const d = r.definition;
  if (!d?.text) return null;
  return h('p', { class: 'definition', title: `ERA's definition of ${prefixed(d.class)}` }, d.text);
}

/** A row of the page as Find a fact searches it. */
export interface Fact { id: string; tab: string; tabLabel: string; group: string; name: string; text: string }

/** Plain text of a row's values, for searching. */
export function entryText(e: RowEntry | undefined, labels: Record<string, string>): string {
  if (!e) return '';
  const term = (t: Term) => (t.iri ? iriLabel(t.iri, labels) : t.value ?? '');
  const out: string[] = [];
  for (const t of e.values ?? []) out.push(term(t));
  for (const v of e.aggregate?.values ?? []) out.push(term(v));
  for (const it of e.items?.slice(0, 50) ?? []) {
    out.push(labels[it.iri] ?? '');
    for (const ts of Object.values(it.cells)) for (const t of ts) out.push(term(t));
  }
  for (const ts of Object.values(e.params ?? {})) for (const t of ts) out.push(term(t));
  return out.filter(Boolean).join(' ');
}

/** Facts whose name, group or value hold every word of the query, best first: a name match
 * before a value match. */
export function findFacts(facts: Fact[], q: string, max = 12): Fact[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored: [number, Fact][] = [];
  for (const f of facts) {
    const name = `${f.name} ${f.group}`.toLowerCase();
    const all = `${name} ${f.text.toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) continue;
    scored.push([words.filter((w) => name.includes(w)).length, f]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, max).map(([, f]) => f);
}

export interface Section { id: string; label: string }

/** The side menu: Find a fact, the cards of the current tab, and the lenses. On a narrow
 * screen it folds into one line above the tabs. */
export function sideMenu(facts: Fact[], go: (f: Fact) => void, lens: (name: 'shape' | 'quality', on: boolean) => void): {
  el: HTMLElement; setSections: (s: Section[]) => void;
} {
  const input = h('input', { type: 'search', class: 'find-input', placeholder: 'Find a fact', 'aria-label': 'Find a fact on this page', autocomplete: 'off',
    role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'find-hits', 'aria-autocomplete': 'list' });
  const hits = h('ul', { class: 'find-hits', id: 'find-hits', role: 'listbox', 'aria-label': 'Facts found', hidden: true });
  const status = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const setActive = () => {
    [...hits.children].forEach((li, i) => { li.classList.toggle('active', i === active); li.setAttribute('aria-selected', String(i === active)); });
    if (active >= 0) input.setAttribute('aria-activedescendant', `find-hit-${active}`); else input.removeAttribute('aria-activedescendant');
  };
  const open = (on: boolean) => { hits.hidden = !on; input.setAttribute('aria-expanded', String(on)); if (!on) input.removeAttribute('aria-activedescendant'); };
  let found: Fact[] = [];
  let active = -1;
  const show = () => {
    found = findFacts(facts, input.value);
    active = found.length ? 0 : -1;
    open(!!input.value.trim());
    status.textContent = input.value.trim() ? (found.length ? `${found.length} found` : 'Nothing found') : '';
    hits.replaceChildren(...(found.length
      ? found.map((f, i) => {
        const li = h('li', { role: 'option', id: `find-hit-${i}` },
          h('span', { class: 'find-name' }, f.name), h('span', { class: 'find-where muted small' }, `${f.tabLabel} · ${f.group}`),
          f.text ? h('span', { class: 'find-value small' }, f.text.length > 80 ? `${f.text.slice(0, 80)}…` : f.text) : null);
        li.addEventListener('mousedown', (e) => { e.preventDefault(); pick(f); });
        return li;
      })
      : [h('li', { class: 'empty muted small', role: 'presentation' }, 'Nothing on this page matches.')]));
    setActive();
  };
  const pick = (f: Fact) => { open(false); go(f); };
  input.addEventListener('input', show);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!found.length) return;
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
      setActive();
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(found[active]);
    } else if (e.key === 'Escape') {
      input.value = '';
      open(false);
    }
  });
  input.addEventListener('blur', () => open(false));
  input.addEventListener('focus', () => { if (input.value.trim()) show(); });

  const list = h('ul', { class: 'side-sections' });
  const sections = h('div', { class: 'side-block' }, h('h2', { class: 'side-title' }, 'On this tab'), list);
  const setSections = (ss: Section[]) => {
    sections.hidden = !ss.length;
    list.replaceChildren(...ss.map((s) => {
      const a = h('a', { href: `#${s.id}` }, s.label);
      a.addEventListener('click', (e) => { e.preventDefault(); flash(document.getElementById(s.id)); });
      return h('li', null, a);
    }));
  };
  const toggle = (name: 'shape' | 'quality', label: string, hint: string) => {
    const box = h('input', { type: 'checkbox' });
    box.addEventListener('change', () => lens(name, box.checked));
    return h('label', { class: 'lens', title: hint }, box, ' ', label);
  };
  const lenses = h('div', { class: 'side-block' }, h('h2', { class: 'side-title' }, 'Lenses'),
    toggle('shape', 'Where it comes from', 'Show the property path behind each row and what ERA\'s SHACL shapes expect of it'),
    toggle('quality', 'Check against ERA', 'Mark rows that ERA\'s SHACL shapes require but the data lacks, or that hold more values or another datatype than allowed'));
  const el = h('aside', { class: 'side-menu', 'aria-label': 'On this page' },
    h('div', { class: 'find' }, input, hits, status), sections, lenses);
  return { el, setSections };
}

/** Scroll to an element and mark it for a moment. */
export function flash(el: Element | null): void {
  if (!el) return;
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
  el.classList.remove('flash');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash');
}

const XSD = 'http://www.w3.org/2001/XMLSchema#';

function ruleText(rule: Rule): string {
  const type = rule.datatype ? prefixed(rule.datatype) : rule.class ? prefixed(rule.class) : null;
  const many = rule.min === undefined && rule.max === undefined ? null : `${rule.min ?? 0}..${rule.max ?? '*'}`;
  return [type, many && `[${many}]`].filter(Boolean).join(' ');
}

/** Under the shape lens: the row's path, its viewer, and ERA's rule for the property. */
export function shapeNote(row: RowDef, rule: Rule | undefined): HTMLElement | null {
  if (!row.path && !row.viewer) return null;
  return h('div', { class: 'lens-note shape-note mono small' },
    row.path ? h('span', { title: 'Property path' }, pathText(row.path)) : null,
    row.viewer ? h('span', { class: 'muted', title: 'Viewer' }, ` · ${localName(row.viewer)}`) : null,
    rule ? h('span', { class: 'shape-rule', title: `ERA's SHACL shapes on ${prefixed(rule.on)}` }, ` · ERA: ${ruleText(rule)}`) : null);
}

export type Finding = { level: 'error' | 'warn'; text: string };

/** What ERA's SHACL shapes say is wrong with a row: only for rows that read one property of the
 * resource itself, since a longer path counts values of other resources. */
export function checkRow(row: RowDef, entry: RowEntry | undefined, rule: Rule | undefined): Finding[] {
  if (!rule || !simplePredicate(row.path) || row.aggregate) return [];
  const values = entry?.values ?? [];
  const n = values.length || entry?.items?.length || 0;
  const out: Finding[] = [];
  if (rule.min && n < rule.min) out.push({ level: 'error', text: n ? `${n} value${n > 1 ? 's' : ''}, ERA requires at least ${rule.min}` : `Missing: ERA requires ${rule.min === 1 ? 'a value' : `at least ${rule.min} values`}` });
  if (rule.max !== undefined && n > rule.max) out.push({ level: 'warn', text: `${n} values, ERA allows ${rule.max === 1 ? 'one' : `at most ${rule.max}`}` });
  if (rule.datatype) {
    const want = rule.datatype;
    const off = values.filter((v) => !v.iri && (v.datatype ?? `${XSD}string`) !== want && !(v.lang && want.endsWith('langString')));
    if (off.length) out.push({ level: 'warn', text: `Stored as ${prefixed(off[0].datatype ?? `${XSD}string`)}, ERA expects ${prefixed(want)}` });
    if (values.some((v) => v.iri)) out.push({ level: 'warn', text: `A link where ERA expects a ${prefixed(want)} value` });
  }
  return out;
}

export function qualityNote(found: Finding[]): HTMLElement | null {
  if (!found.length) return null;
  return h('div', { class: 'lens-note quality-note small' },
    found.map((f) => h('span', { class: `finding ${f.level}` }, f.text)));
}
