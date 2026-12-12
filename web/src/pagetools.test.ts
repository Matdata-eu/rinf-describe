import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RowDef } from './api.ts';
import { checkRow, entryText, findFacts, type Fact } from './pagetools.ts';

const XSD = 'http://www.w3.org/2001/XMLSchema#';
const row = (path: string | null, extra: Partial<RowDef> = {}): RowDef => ({
  key: 'k', name: null, path, group: null, order: 0, viewer: null, roles: [], over: null, aggregate: null,
  unit: null, format: null, params: {}, settings: {}, columns: [], ...extra,
});

test('findFacts needs every word and ranks name matches first', () => {
  const facts: Fact[] = [
    { id: 'a', tab: 'overview', tabLabel: 'Overview', group: 'Track', name: 'Gauge', text: '1435 mm' },
    { id: 'b', tab: 'rcc', tabLabel: 'Route compatibility', group: 'Gauging', name: 'Profile', text: 'GC gauge' },
    { id: 'c', tab: 'rcc', tabLabel: 'Route compatibility', group: 'Energy', name: 'Voltage', text: '25 kV' },
  ];
  assert.deepEqual(findFacts(facts, 'gauge').map((f) => f.id), ['a', 'b']);
  assert.deepEqual(findFacts(facts, 'gauge 1435').map((f) => f.id), ['a']);
  assert.deepEqual(findFacts(facts, '  '), []);
});

test('entryText reads values, labels and cells', () => {
  const t = entryText({ values: [{ iri: 'x:a' }, { value: '12' }], items: [{ iri: 'x:b', cells: { c: [{ value: 'cell' }] } }] }, { 'x:a': 'Alpha', 'x:b': 'Beta' });
  assert.equal(t, 'Alpha 12 Beta cell');
});

test('checkRow follows ERA rules on one-step paths only', () => {
  const rule = { min: 1, max: 1, datatype: `${XSD}double`, on: 'era:Track' };
  assert.deepEqual(checkRow(row('<p>'), undefined, rule).map((f) => f.level), ['error']);
  assert.match(checkRow(row('<p>'), { values: [{ value: '1', datatype: `${XSD}double` }, { value: '2', datatype: `${XSD}double` }] }, rule)[0].text, /allows one/);
  assert.match(checkRow(row('<p>'), { values: [{ value: '1' }] }, rule)[0].text, /xsd:string, ERA expects xsd:double/);
  assert.deepEqual(checkRow(row('<p>'), { values: [{ value: '1', datatype: `${XSD}double` }] }, rule), []);
  assert.deepEqual(checkRow(row('<p>/<q>'), undefined, rule), []);
  assert.deepEqual(checkRow(row('<p>', { aggregate: 'count' }), undefined, rule), []);
});
