// The equipment of a design in Pylon as pure rules: how it is read, how it meets what was read
// from the quote made with it, and which lines of a list are the design's.
import { describe, expect, it } from 'vitest';
import { designPartsOf, isOfDesign, matchQuoteItems, withDesign, type DesignEntry, type DesignPart, type QuoteItem } from '../src';

const part = (sku: string, kind: DesignPart['kind'], description: string, quantity = 1): DesignPart => ({ sku, kind, description, quantity });
const PANELS = part('sku-panel', 'PANEL', 'Helio 440W All Black', 24);
const INVERTER = part('sku-inv', 'INVERTER', 'Corona X 10.0', 1);
const BATTERY = part('sku-bat', 'BATTERY', 'Nimbus NB-13.5', 2);
const design = [PANELS, INVERTER, BATTERY];
const entry = (id: string, name: string, category: string, pylonSku: string | null = null, isActive = true): DesignEntry => ({ id, name, category, pylonSku, isActive });
const item = (text: string, quantity = 1, kind: QuoteItem['kind'] = 'GOODS', catalogueId: string | null = null): QuoteItem => ({ text, quantity, kind, catalogueId });
const said = (items: readonly QuoteItem[]) => items.map((i) => [i.text, i.quantity, i.kind, i.catalogueId]);

describe('the equipment of a design', () => {
  it('is read with each component once, in the order of the kinds, and without what cannot be used', () => {
    expect(
      designPartsOf([
        { sku: 'bat', kind: 'BATTERY', description: 'Nimbus  NB-13.5', quantity: 1 },
        { sku: 'pan', kind: 'PANEL', description: 'Helio 440W', quantity: 12 },
        { sku: 'pan', kind: 'PANEL', description: 'Helio 440W', quantity: 12 },
        { sku: ' ', kind: 'PANEL', description: 'No number', quantity: 1 },
        { sku: 'none', kind: 'PANEL', description: 'None of it', quantity: 0 },
        { sku: 'odd', kind: 'SPACESHIP', description: '', quantity: 3 },
        null,
        'text',
      ]),
    ).toEqual([part('pan', 'PANEL', 'Helio 440W', 24), part('bat', 'BATTERY', 'Nimbus NB-13.5', 1), part('odd', 'OTHER', 'odd', 3)]);
    // Nothing said is not the same as nothing in it.
    expect(designPartsOf(null)).toBeNull();
    expect(designPartsOf(undefined)).toBeNull();
    expect(designPartsOf({})).toBeNull();
    expect(designPartsOf([])).toEqual([]);
  });
});

describe('a quote with its design', () => {
  it('is the design’s components alone while the quote has not been read', () => {
    expect(said(withDesign([], design, []))).toEqual([['Helio 440W All Black', 24, 'GOODS', null], ['Corona X 10.0', 1, 'GOODS', null], ['Nimbus NB-13.5', 2, 'GOODS', null]]);
    // An entry that carries the component's number in Pylon is it, whatever it is called here.
    expect(said(withDesign([], [PANELS], [entry('p', 'House panel', 'PANEL', 'sku-panel')]))).toEqual([['House panel', 24, 'GOODS', 'p']]);
    expect(said(withDesign([], [PANELS], [entry('p', 'House panel', 'PANEL', 'sku-panel', false)]))).toEqual([['Helio 440W All Black', 24, 'GOODS', null]]);
  });

  it('keeps the quote’s words and takes the design’s numbers, and adds what the quote does not list', () => {
    const catalogue = [entry('p', 'Helio 440W All Black', 'PANEL', 'sku-panel'), entry('i', 'Corona X 10.0', 'INVERTER', 'sku-inv')];
    const read = [item('Helio 440W All Black', 20), item('Corona X 10.0 (10kW)'), item('Installation', 1, 'WORK'), item('Grid application', 1, 'FEE')];
    expect(said(withDesign(read, design, catalogue))).toEqual([
      ['Helio 440W All Black', 24, 'GOODS', 'p'],
      ['Corona X 10.0 (10kW)', 1, 'GOODS', 'i'],
      ['Installation', 1, 'WORK', null],
      ['Grid application', 1, 'FEE', null],
      ['Nimbus NB-13.5', 2, 'GOODS', null],
    ]);
    // Nothing known of a design: the quote as it was read.
    expect(withDesign(read, [], catalogue)).toEqual(read);
  });

  it('takes the one component and the one item of a kind that are left over for the same thing', () => {
    // The quote calls the battery something else, and it is the only battery on both sides.
    expect(said(withDesign([item('13.5 kWh battery storage', 1)], [BATTERY], []))).toEqual([['13.5 kWh battery storage', 2, 'GOODS', null]]);
    // Two of them on the quote: nobody can say which one it is, so the component is a line of its own.
    expect(said(withDesign([item('5 kWh battery'), item('10 kWh battery')], [BATTERY], []))).toEqual([['5 kWh battery', 1, 'GOODS', null], ['10 kWh battery', 1, 'GOODS', null], ['Nimbus NB-13.5', 2, 'GOODS', null]]);
  });

  it('keeps the entry the quote’s own words name, where the catalogue has the thing twice', () => {
    const catalogue = [entry('mine', 'Helio 440W black', 'PANEL'), entry('theirs', 'Helio 440W All Black', 'PANEL', 'sku-panel')];
    expect(said(withDesign([item('Helio 440W black', 24)], [PANELS], catalogue))).toEqual([['Helio 440W black', 24, 'GOODS', 'mine']]);
  });

  it('says of a line whether it is one of the design’s components', () => {
    const catalogue = [entry('p', 'House panel', 'PANEL', 'sku-panel')];
    const of = (text: string, kind: QuoteItem['kind'] = 'GOODS') => isOfDesign(matchQuoteItems([item(text, 1, kind)], catalogue)[0]!, design, catalogue);
    expect([of('House panel'), of('Corona X 10.0'), of('Rail kit'), of('Installation', 'WORK')]).toEqual([true, true, false, false]);
  });
});
