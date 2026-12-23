import { describe, expect, it } from 'vitest';
import { client } from '../../../apps/web/src/i18n/zh/client';
import { pages } from '../../../apps/web/src/i18n/zh/pages';
import { createTranslator } from '../src/i18n';
import { records } from '../src/i18n/records';
import { forPeople, pageTexts, serviceTexts, untranslatable, type TextInCode } from './texts-in-code';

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

  it('keep every value and every link of the English', () => {
    const marks = (text: string) => (text.match(/\{\w+\}|<\/?\w+>/g) ?? []).sort();
    const wrong = Object.entries(everything).filter(([en, zh]) => JSON.stringify(marks(en)) !== JSON.stringify(marks(zh)));
    expect(wrong).toEqual([]);
  });
});
