// The models there are, as pure rules: how an official list is read, how a model number is told from
// another, and what an entry is called. The products are invented, in the form the lists have.
import { describe, expect, it } from 'vitest';
import {
  brandOf,
  joinAllInOnes,
  kindsAgree,
  listedAs,
  modelFor,
  modelKeyOf,
  modelsNamedIn,
  panelWattsIn,
  parseDateOnly,
  readCsv,
  readOfficialList,
  sizeWords,
  tidyComponentName,
  withoutStandard,
  type ListedModel,
} from '../src';

const day = (s: string) => parseDateOnly(s)!;
const TODAY = day('2026-12-10');

const PANELS = [
  'Licensee/Certificate Holder,Model Number,CEC Approved Date,Expiry Date,Fire Tested',
  '"Helio Modules Co., Ltd",HX48D-440/LR (IEC 61215-2021),3/03/2026,3/03/2029,Yes',
  // Approved by the older standard as well: the same product.
  '"Helio Modules Co., Ltd",HX48D-440/LR (IEC 61215-2016),3/03/2023,3/03/2027,Yes',
  '"Helio Modules Co., Ltd",HX48D-435/LR,3/03/2020,9/12/2026,Yes',
  '"Helio Modules Co., Ltd",HX48D-430/LR,3/03/2020,10/12/2026,Yes',
  'Helio Modules Co. Ltd,,3/03/2026,3/03/2029,Yes',
].join('\r\n');
const INVERTERS = [
  'Manufacturer,Series,Model Number,AC Power (kW),Approval Date,Expiry date',
  'Corona Power Pty Ltd,Corona Home,CH10-T2 (AS4777-2 2020),10,1/02/2025,1/02/2028',
  'Corona Power Pty Ltd,Corona Home,CH5-T2 (AS4777-2 2020),4.999,1/02/2025,1/02/2028',
  'Corona Power Pty Ltd,Corona Home,CH5-T2+ (AS4777-2 2020),5,1/02/2025,1/02/2028',
  'Stratus Storage GmbH,One,ST-ONE-13,5,1/02/2025,1/02/2027',
  'Corona Power Pty Ltd,Corona Grid,1707000-10 kVA,10,1/02/2025,1/02/2028',
].join('\n');
const BATTERIES = [
  'Manufacturer/Certificate Holder Account,Brand Name,Series,Model Number,Nominal Battery Capacity (kWh),Usable Capacity (kWh),CEC Approved Date,CEC Expiry Date',
  'Stratus Storage GmbH,STRATUS,One,ST-ONE-13,14.2,13.5,1/02/2026,1/06/2027',
  'Stratus Storage GmbH,STRATUS,Stack,ST-STACK-5,5.12,,1/02/2026,31/02/2027',
  'Stratus Storage GmbH,STRATUS,Stack,ST-STACK-10,10.24,10,1/02/2026,1/06/2027',
].join('\n');

const named = (text: string) => readOfficialList(text, TODAY)!.models.map((m) => m.name);

describe('an official list', () => {
  it('is told by its columns, and gives every product whose approval holds once', () => {
    const panels = readOfficialList(PANELS, TODAY)!;
    expect(panels).toMatchObject({ kind: 'PANEL', rows: 5 });
    // The approval of the 430 W panel holds until today, that of the 435 W panel until yesterday.
    expect(panels.models.map((m) => [m.name, m.watts, m.approvedUntil])).toEqual([
      ['Helio Modules HX48D-440/LR', 440, day('2029-03-03')],
      ['Helio Modules HX48D-430/LR', 430, TODAY],
    ]);
    expect(panels.models[0]).toMatchObject({ brand: 'Helio Modules', maker: 'Helio Modules Co., Ltd', model: 'HX48D-440/LR', modelKey: 'hx48d440lr', usableWh: null });
  });

  it('gives an inverter its power and a battery what it holds and what it can give', () => {
    const inverters = readOfficialList(INVERTERS, TODAY)!;
    expect(inverters.kind).toBe('INVERTER');
    expect(inverters.models.map((m) => [m.model, m.watts])).toEqual([
      ['CH10-T2', 10_000],
      ['CH5-T2', 4_999],
      ['CH5-T2+', 5_000],
      ['ST-ONE-13', 5_000],
      ['1707000-10 kVA', 10_000],
    ]);
    // A number that says nothing by itself has the product line before it.
    expect(named(INVERTERS).at(-1)).toBe('Corona Power Corona Grid 1707000-10 kVA');
    const batteries = readOfficialList(BATTERIES, TODAY)!;
    // The day of the second one is none there is: it is not taken.
    expect(batteries.models.map((m) => [m.name, m.nominalWh, m.usableWh, m.series])).toEqual([
      ['Stratus ST-ONE-13', 14_200, 13_500, 'One'],
      ['Stratus ST-STACK-10', 10_240, 10_000, 'Stack'],
    ]);
  });

  it('is none when it is something else', () => {
    expect(readOfficialList('<html><body>Service unavailable</body></html>', TODAY)).toBeNull();
    expect(readOfficialList('Model,Stock\nCH10-T2,4', TODAY)).toBeNull();
    expect(readOfficialList('', TODAY)).toBeNull();
  });

  it('is read with its quotes, and with line breaks inside them', () => {
    expect(readCsv('\uFEFFa,"b ""c"", d"\r\n\r\n"e\nf",g')).toEqual([
      ['a', 'b "c", d'],
      ['e\nf', 'g'],
    ]);
  });
});

describe('a battery with an inverter in it', () => {
  const batteries = readOfficialList(BATTERIES, TODAY)!.models;
  const inverters = readOfficialList(INVERTERS, TODAY)!.models;

  it('is one product, and learns from the other list what its inverter gives', () => {
    const joined = joinAllInOnes(batteries, inverters);
    expect(joined.inverters.map((m) => m.model)).not.toContain('ST-ONE-13');
    // It can be installed for as long as both approvals hold.
    expect(joined.batteries[0]).toMatchObject({ name: 'Stratus ST-ONE-13', watts: 5_000, approvedUntil: day('2027-02-01') });
    expect(joined.batteries[1]).toMatchObject({ watts: null });
  });

  it('is not guessed where two makers have a battery of that number', () => {
    const twice = [batteries[0]!, { ...batteries[0]!, brand: 'Cirrus' }];
    expect(joinAllInOnes(twice, inverters).batteries.map((b) => b.watts)).toEqual([null, null]);
    expect(joinAllInOnes(twice, [{ ...inverters[3]!, brand: 'Cirrus' }]).batteries.map((b) => b.watts)).toEqual([null, 5_000]);
  });
});

describe('a model number', () => {
  it('is compared without its standard and its signs, but a plus is another model', () => {
    expect(withoutStandard('HX48D-440/LR (IEC 61215-2021)')).toBe('HX48D-440/LR');
    expect(withoutStandard('CH10-T2 (AS4777-2 2020) (2016 / 2021)')).toBe('CH10-T2');
    // Brackets that belong to the number stay.
    expect(withoutStandard('HX54N(BLH)-HC-435')).toBe('HX54N(BLH)-HC-435');
    expect(modelKeyOf('ch 10 - T2')).toBe(modelKeyOf('CH10-T2 (AS4777-2 2020)'));
    expect(modelKeyOf('CH5-T2+')).not.toBe(modelKeyOf('CH5-T2'));
    expect(modelKeyOf(' - ')).toBe('');
  });

  it('is found in a wording only where it is whole', () => {
    expect(modelsNamedIn('1 x Corona CH10-T2 hybrid inverter')).toContain('ch10t2');
    expect(modelsNamedIn('Corona CH10-T2-L')).not.toContain('ch10t2');
    expect(modelsNamedIn('Battery-Box Premium 5.1 and rails')).toContain('batteryboxpremium51');
    // "B5 II" is a model of its own.
    expect(modelsNamedIn('Stratus B5 II')).not.toContain('b5');
    expect(modelsNamedIn('Stratus B5 II')).toContain('b5ii');
    expect(modelsNamedIn('Installation of rails')).toEqual([]);
  });

  it('states the power of a panel', () => {
    const cases: [string, number | null][] = [
      ['HX48D-440/LR', 440],
      ['HX-210R-B108DS500', 500],
      ['HXP48NDG3440BF', 440],
      ['HX 455W Black', 455],
      ['HX54N(435)', 435],
      ['HX-BLACK', null],
      // 61215 belongs to the standard.
      ['HX-BLACK (IEC 61215-2021)', null],
    ];
    for (const [model, watts] of cases) expect([model, panelWattsIn(model)]).toEqual([model, watts]);
  });
});

describe('the entry a wording means', () => {
  const entries = [
    { id: 'plain', modelKey: 'ch10t2', brand: 'Corona Power' },
    { id: 'long', modelKey: 'ch10t2l', brand: 'Corona Power' },
    { id: 'short', modelKey: 'kh10', brand: 'Cirrus' },
    { id: 'ours', modelKey: 'st13abc', brand: 'Stratus' },
    { id: 'listed', modelKey: 'st13abc', brand: 'Cirrus', library: true },
  ];
  const id = (text: string) => modelFor(text, entries)?.id ?? null;

  it('is the one whose whole number stands there, the longest of several', () => {
    expect(id('Corona CH10-T2 inverter')).toBe('plain');
    expect(id('Corona CH10-T2 L')).toBe('long');
    // Two different models in one wording are none.
    expect(id('CH10-T2 or ST-13-ABC')).toBeNull();
  });

  it('needs the maker beside a number that short', () => {
    expect(id('KH10')).toBeNull();
    expect(id('Cirrus KH10')).toBe('short');
  });

  it('is the one the company uses where two makers have the number', () => {
    expect(id('Battery ST-13-ABC')).toBe('ours');
  });
});

describe('a product the company has', () => {
  const listed = [
    { modelKey: 'hx48d440lr', brand: 'Helio Modules' },
    { modelKey: 'ch5', brand: 'Corona Power' },
    { modelKey: 'ch5', brand: 'Cirrus' },
  ];
  const as = (entry: { name?: string; brand?: string; model?: string }) => listedAs({ name: '', brand: '', model: '', ...entry }, listed);

  it('is known on the list by its number on record, or by the one in its name', () => {
    expect(as({ model: 'HX48D-440/LR' })).toBe(listed[0]);
    expect(as({ name: 'Solar Panel Helio HX48D-440/LR (IEC 61215-2021) (440W)' })).toBe(listed[0]);
    // The number on record decides, whatever the name says.
    expect(as({ name: 'HX48D-440/LR', model: 'CH5', brand: 'Corona Power' })).toBe(listed[1]);
  });

  it('has to be of the same maker where the number is short', () => {
    expect(as({ model: 'CH5', brand: 'Cirrus Pty Ltd' })).toBe(listed[2]);
    expect(as({ model: 'CH5', brand: 'Nimbus' })).toBeNull();
    expect(as({ model: 'CH5' })).toBeNull();
    // A long number is that of one product alone, whoever is written down as its maker.
    expect(as({ model: 'HX48D-440/LR', brand: 'Importer Pty Ltd' })).toBe(listed[0]);
  });
});

describe('the brand of a maker', () => {
  it('is the name it is known by, or its name without the kind of company', () => {
    expect(brandOf('Ginlong Technologies Co., Ltd')).toBe('Solis');
    expect(brandOf('ALPHA ESS Co., Ltd.')).toBe('Alpha ESS');
    expect(brandOf('Corona Power (Australia) Pty Ltd')).toBe('Corona Power');
    expect(brandOf('QINGDAO CORONA CO LTD')).toBe('Qingdao Corona');
    // Short words may be initials.
    expect(brandOf('ABC GmbH')).toBe('ABC');
  });
});

describe('what an entry says of itself', () => {
  it('is its size in one or two figures', () => {
    const size = (over: Partial<Pick<ListedModel, 'category' | 'watts' | 'usableWh' | 'nominalWh'>>) => sizeWords({ category: 'PANEL', watts: null, usableWh: null, nominalWh: null, ...over });
    expect(size({ watts: 440 })).toBe('440 W');
    expect(size({ category: 'INVERTER', watts: 10_000 })).toBe('10 kW');
    expect(size({ category: 'BATTERY', usableWh: 13_500, nominalWh: 14_200, watts: 5_000 })).toBe('13.5 kWh · 5 kW');
    expect(size({ category: 'BATTERY', nominalWh: 14_200 })).toBe('14.2 kWh');
    expect([size({}), size({ category: 'BATTERY' })]).toEqual([null, null]);
  });

  it('is the name without what Pylon puts around it', () => {
    expect(tidyComponentName('Solar Panel Helio HX48D-440/LR (IEC 61215-2021) (440W)')).toBe('Helio HX48D-440/LR');
    expect(tidyComponentName('Inverter Corona CH10-T2 (AS4777-2 2020)')).toBe('Corona CH10-T2');
    expect(tidyComponentName('Battery Storage Stratus ST-13 (13.99kWh / 13.99kWh usable)')).toBe('Stratus ST-13');
    // Nothing would be left of these.
    expect(tidyComponentName('Battery cable')).toBe('Battery cable');
    expect(tidyComponentName('  Rail   4.2 m ')).toBe('Rail 4.2 m');
  });

  it('agrees with the kind on the list', () => {
    expect(kindsAgree('PANEL', 'PANEL')).toBe(true);
    expect(kindsAgree('OTHER', 'BATTERY')).toBe(true);
    // The inverter in a battery is looked for among the batteries as well.
    expect(kindsAgree('INVERTER', 'BATTERY')).toBe(true);
    expect(kindsAgree('BATTERY', 'INVERTER')).toBe(false);
  });
});
