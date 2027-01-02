import { describe, expect, it } from 'vitest';
import { client } from '../../../apps/web/src/i18n/zh/client';
import { pages } from '../../../apps/web/src/i18n/zh/pages';
import { NO_COMPANY_DETAILS, NOTICE_FIELDS, whyNoInvoice } from '../src/domain';
import { createTranslator } from '../src/i18n';
import { records } from '../src/i18n/records';
import { forPeople, labelTexts, pageTexts, serviceTexts, untranslatable, type TextInCode } from './texts-in-code';

const everything = { ...records, ...client, ...pages };
const list = (texts: TextInCode[]) => [...new Map(texts.map((x) => [x.text, `${x.where}  ${JSON.stringify(x.text)}`])).values()].sort();

/** Names, addresses, settings and technical words that read the same in Chinese. */
const SAME = /https?:\S*|\/api\/\S*|\b[A-Z]+_[A-Z_]+\b|"\w+"|“[A-Za-z]+”|&lt;token&gt;|\b(Bluven Energy|Connected Apps|already_received|firstName|ID|Bluven|CRM|Pylon|Zoho|Mail|Google|Gemini|Anthropic|CSV|PDF|AI|API|NMI|GST|ex|STC|STCs|kW|kWh|kg|MB|KB|AUD|US|SMS|WhatsApp|URL|HTTPS?|IP|JSON|token|POST|true|false|Authorization|Bearer|English|gemini|anthropic|ASCII|webhook|Webhook|Formbay|GreenDeal|Bridge|Select|Next|Standard|day|PO|NSW|VIC|QLD|ACT|SA|WA|TAS|NT|BLV|Client ID|Secret|Excel|HEIC|JPEG|PNG|WebP|Ctrl|Arial|Georgia|serif|sans-serif|Times New Roman|Verdana|Geneva|Tahoma|Trebuchet MS|Courier New|Sample St|v|x)\b/g;

describe('the Chinese texts', () => {
  it('are there for every text of the pages', () => {
    const missing = pageTexts().filter((x) => forPeople(x.text.replace(SAME, '')) && !(x.text in everything));
    expect(list(missing)).toEqual([]);
  });

  it('are in the part that travels to the browser where a component there needs them', () => {
    const missing = pageTexts().filter((x) => x.inBrowser && forPeople(x.text.replace(SAME, '')) && !(x.text in client));
    expect(list(missing)).toEqual([]);
  });

  it('can be reached: no page has words written into it past the translation', () => {
    expect(list(untranslatable().filter((x) => forPeople(x.text.replace(SAME, ''))))).toEqual([]);
  });

  it('are there for everything the services say and write down', () => {
    const { retell } = createTranslator('zh', records);
    // An entry of the same words with values in the same places, or else a text the translator puts together from several.
    const shape = (text: string) => text.replace(/\{\w+\}/g, '{}');
    const shapes = new Set(Object.keys(records).map(shape));
    const told = (text: string) => ['甲', '7'].some((value) => !forPeople(retell(text.replace(/\{\w+\}/g, value)).replace(SAME, '')));
    const missing = serviceTexts().filter((x) => x.text.split('\n').some((line) => forPeople(line.replace(SAME, '').replace(/\{\w+\}/g, '')) && !shapes.has(shape(line)) && !told(line)));
    expect(list(missing)).toEqual([]);
  });

  it('are there word for word for the labels a page looks up by their key', () => {
    // "Goods to order" is not "Goods" and "{missing} to order": a label is one entry of its own.
    const missing = labelTexts().filter((x) => forPeople(x.text.replace(SAME, '')) && !(x.text in everything));
    expect(list(missing)).toEqual([]);
    const away = labelTexts().filter((x) => x.inBrowser && forPeople(x.text.replace(SAME, '')) && !(x.text in client));
    expect(list(away)).toEqual([]);
  });

  it('keep every value and every link of the English', () => {
    const marks = (text: string) => (text.match(/\{\w+\}|<\/?\w+>/g) ?? []).sort();
    const wrong = Object.entries(everything).filter(([en, zh]) => JSON.stringify(marks(en)) !== JSON.stringify(marks(zh)));
    expect(wrong).toEqual([]);
  });

  it('have notes that are taken off before the English is shown', () => {
    const { t } = createTranslator('en');
    expect(Object.keys(everything).filter((text) => t(text).includes('|'))).toEqual([]);
  });

  it('are found for what is put together about an invoice while the CRM runs', () => {
    const facts = { company: { ...NO_COMPANY_DETAILS, legalName: 'Sunny Example Pty Ltd', abn: '51824753556' }, payableCents: 900_000, rebateApplies: false, billToName: 'Jane Smith', billToAddress: '12 Sample St', description: 'Solar system' };
    const written = [
      ...[{ company: NO_COMPANY_DETAILS }, { payableCents: null }, { rebateApplies: true }, { billToName: '王伟' }].map((odd) => whyNoInvoice({ ...facts, ...odd })!),
      'The payments on record come to $8,900.00, and the invoice is for $9,000.00. Check both, then send the invoice from the order.',
      'Not made yet.',
      'Invoice INV-2026-00001 is made.',
      'Invoice INV-2026-00001 made: $9,000.00',
      'Invoice INV-2026-00001 written again with what has been paid',
      'Invoice INV-2026-00001 voided: The name was misspelt',
      'This order already has the invoice INV-2026-00001. Say why it is replaced.',
      'BLV-2026-00001: invoice INV-2026-00001 made, $9,000.00',
      'BLV-2026-00001: invoice INV-2026-00001 voided (Wrong date)',
      'BLV-2026-00001: queued the invoice INV-2026-00001 for the customer',
      'BLV-2026-00001: the invoice did not go out by itself',
      'BLV-2026-00001: the “Invoice” e-mail to the customer was not sent',
      '“{{invoice_no}}” can only be used in the invoice e-mail.',
      ...Object.values(NOTICE_FIELDS),
    ];
    const { retell } = createTranslator('zh', records);
    expect(written.filter((text) => !/[一-龥]{2}/.test(retell(text).replace('王 伟', '')))).toEqual([]);
    expect(retell(written[4]!)).toBe('登记的付款一共是 $8,900.00，而发票金额是 $9,000.00。请两边都核对一下，再从订单里把发票发出去。');
    // A line that ends like another one, "… sent to the customer", is told by its own words, not by the shorter one's.
    expect(retell('BLV-2026-00001: the invoice could not be sent to the customer')).toBe('BLV-2026-00001：发票没能发给客户');
    expect(retell('BLV-2026-00001: the invoice INV-2026-00002 could not be sent to the customer')).toBe('BLV-2026-00001：发票 INV-2026-00002 没能发给客户');
    expect(retell('BLV-2026-00003: quote v2 sent to the customer')).toBe('BLV-2026-00003：发给客户：报价第 2 版');
    // A corrected number on a purchase order: the equipment keeps its name, even one with a "to" in it.
    expect(retell('Purchase order PO-7: changed 10 × Helio 440 W panel to 15')).toBe('订货单 PO-7：10 × Helio 440 W panel 改为 15 个');
    expect(retell('Changed on PO PO-7: 2 × Roof to inverter cable to 3')).toBe('订货单 PO-7 上改了数量：2 × Roof to inverter cable 改为 3 个');
    // What is told when a deposit is corrected, each line on its own.
    expect(retell('It had said $900.00 on 10 Nov 2026.\nThe balance to collect is $8,050.00 now. The customer was asked for $8,100.00: tell them the right amount.')).toBe('原来记的是 2026年11月10日到账 $900.00。\n待收尾款现在是 $8,050.00。之前向客户要的是 $8,100.00，请把正确的金额告诉客户。');
  });
});
