import { describe, expect, it } from 'vitest';
import { addressIsWhole, addressStanding, completedFrom, readAddress, siteAddressOf, stateCode, type SiteAddress } from '../src/domain';

const parts = (line1: string, suburb: string, state: string, postcode: string, line2 = ''): SiteAddress => ({ line1, line2, suburb, state, postcode });

describe('an address on one line', () => {
  it.each([
    ['12 SAMPLE WAY WATTLE VALE WA 6199', parts('12 Sample Way', 'Wattle Vale', 'WA', '6199')],
    ['12 Sample Way, Wattle Vale WA 6199', parts('12 Sample Way', 'Wattle Vale', 'WA', '6199')],
    ['3/12 Smith Street, Fitzroy, VIC 3065', parts('3/12 Smith Street', 'Fitzroy', 'VIC', '3065')],
    ['UNIT 3, 12 SMITH ST FITZROY VIC 3065', parts('Unit 3, 12 Smith St', 'Fitzroy', 'VIC', '3065')],
    ['UNIT 3 12 SMITH ST FITZROY VIC 3065', parts('Unit 3 12 Smith St', 'Fitzroy', 'VIC', '3065')],
    ['12 ST GEORGES TCE PERTH WA 6000', parts('12 St Georges Tce', 'Perth', 'WA', '6000')],
    ['5 THE AVENUE MOUNT PLEASANT WA 6153', parts('5 The Avenue', 'Mount Pleasant', 'WA', '6153')],
    ['7 KINGS COURT ROAD CARLTON NSW 2218', parts('7 Kings Court Road', 'Carlton', 'NSW', '2218')],
    ['40 ACLAND ST ST KILDA VIC 3182', parts('40 Acland St', 'St Kilda', 'VIC', '3182')],
    ['100 PACIFIC HWY NORTH SYDNEY NSW 2060', parts('100 Pacific Hwy', 'North Sydney', 'NSW', '2060')],
    ["12A O'CONNOR RD MCDOWALL QLD 4053", parts("12A O'Connor Rd", 'McDowall', 'QLD', '4053')],
    ['12 Sample St, Parramatta, New South Wales, 2150, Australia', parts('12 Sample St', 'Parramatta', 'NSW', '2150')],
    ['12 Sample St, Parramatta 2150 NSW', parts('12 Sample St', 'Parramatta', 'NSW', '2150')],
    ['12 SAMPLE ST PARRAMATTA 2150', parts('12 Sample St', 'Parramatta', '', '2150')],
    // Where the street ends cannot be told: nothing is guessed.
    ['3 BROADWAY NEDLANDS WA 6009', parts('3 Broadway Nedlands', '', 'WA', '6009')],
  ])('%s', (text, expected) => {
    expect(readAddress(text)).toEqual(expected);
  });

  it.each(['', 'PO Box', 'Wattle Vale WA 6199', '12 Sample Way', 'see the attached'])('is not one: “%s”', (text) => {
    expect(readAddress(text)).toBeNull();
  });
});

describe('an address the design tool has', () => {
  it('is read from its parts, with the state in its short form', () => {
    expect(siteAddressOf({ line1: ' 12 Sample  St ', line2: 'Unit 3', suburb: 'Parramatta', state: 'New South Wales', postcode: '2150' })).toEqual(parts('12 Sample St', 'Parramatta', 'NSW', '2150', 'Unit 3'));
    expect(siteAddressOf({ line1: '12 Sample St', suburb: 'Parramatta', state: 'Atlantis', postcode: '21500' })).toEqual(parts('12 Sample St', 'Parramatta', '', ''));
    expect(siteAddressOf({ suburb: 'Parramatta' })).toBeNull();
    expect(siteAddressOf(null)).toBeNull();
    expect(stateCode('western australia')).toBe('WA');
    expect(stateCode('Wales')).toBe('');
  });
});

describe('how it stands to what the property has', () => {
  const found = parts('12 Sample Way', 'Wattle Vale', 'WA', '6199');
  it.each([
    [parts('', '', 'WA', '6199'), 'FILLS'],
    [parts('', '', '', ''), 'FILLS'],
    [parts('', 'Wattle Vale', 'WA', '6199'), 'FILLS'],
    [parts('12 Sample Way', '', 'WA', ''), 'FILLS'],
    [parts('12 sample wy', 'WATTLE VALE', 'WA', '6199'), 'DIFFERS'],
    [parts('12 Sample Way', 'Wattle Vale', 'WA', '6199'), 'SAME'],
    [parts('14 Sample Way', 'Wattle Vale', 'WA', '6199'), 'DIFFERS'],
    [parts('', '', 'NSW', '2150'), 'DIFFERS'],
  ] as const)('%o: %s', (has, standing) => {
    expect(addressStanding(found, has)).toBe(standing);
  });

  it('takes from the property what it does not say itself', () => {
    const whole = completedFrom(parts('12 Sample Way', 'Wattle Vale', '', ''), parts('', '', 'WA', '6199'));
    expect(whole).toEqual(found);
    expect(addressIsWhole(whole)).toBe(true);
    expect(addressIsWhole(parts('3 Broadway Nedlands', '', 'WA', '6009'))).toBe(false);
  });
});
