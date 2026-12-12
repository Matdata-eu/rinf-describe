// rd:ScaleViewer: a value on an ordered scale, every step of rd:steps in a row with the value's
// lit ("A B1 B2 C2 ... E5" for the load capability line category, "0 1 2 3" for the ETCS
// level). A value off the scale is written as it is.
import { h } from '../dom.ts';
import { describeHref } from '../nav.ts';
import { iriLabel } from '../rdf.ts';
import { termText } from '../format.ts';
import type { Widget } from './types.ts';

/** The steps of rd:steps, in order. */
export const stepsOf = (text: string | undefined) => (text ?? '').split(/\s+/).filter(Boolean);

export const ScaleViewer: Widget = {
  render: ({ entry, row, env, labels }) => {
    const values = entry.values ?? entry.aggregate?.values ?? [];
    if (!values.length) return null;
    const steps = stepsOf(row.settings.steps);
    const names = values.map((v) => (v.iri ? iriLabel(v.iri, labels) : termText(v, labels)).trim());
    const on = new Set(names.filter((n) => steps.includes(n)));
    const off = values.filter((_, i) => !steps.includes(names[i]));
    const link = (n: string) => {
      const v = values[names.indexOf(n)];
      return v?.iri ? h('a', { href: describeHref(v.iri, env), title: v.iri }, n) : n;
    };
    return h('div', { class: 'scale-steps' },
      on.size ? h('span', { class: 'steps', role: 'img', 'aria-label': `${[...on].join(', ')} on the scale ${steps.join(', ')}` },
        steps.map((st) => h('span', { class: `step${on.has(st) ? ' on' : ''}` }, on.has(st) ? link(st) : st))) : null,
      off.map((v) => h('span', { class: 'lit' }, v.iri ? h('a', { class: 'iri-link', href: describeHref(v.iri, env), title: v.iri }, iriLabel(v.iri, labels)) : termText(v, labels))));
  },
};
