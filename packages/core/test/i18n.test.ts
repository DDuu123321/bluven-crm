import { describe, expect, it } from 'vitest';
import { chineseDate, createTranslator, parseLanguage } from '../src/i18n';

const zh = createTranslator('zh', {
  'Sign in': '登录',
  '{n} files': '{n} 个文件',
  To: '到',
  'To|letter': '收件人',
  New: '新线索',
  Design: '设计方案',
  Lost: '丢单',
  Tile: '瓦',
  Saved: '已保存',
  'Stage changed from {STAGE_LABEL} to {STAGE_LABEL2}': '阶段从{STAGE_LABEL}改为{STAGE_LABEL2}',
  'Pushed to Ops': '已推送运营',
  'With operations': '运营处理中',
  '{units} from stock carry no freight.': '从库存出的 {units} 不计运费。',
  'Email to {name}: {subject}': '发给 {name} 的邮件：{subject}',
  'Uploaded {label}: {file}': '上传{label}：{file}',
  'Electricity bill': '电费账单',
  '{order}: job opened': '{order}：开工',
  'Installation date: {date}': '安装日期：{date}',
  'Choose a file.': '请选择文件。',
  'Keep it for another year, or delete it.': '再保留一年，或者删除。',
  '{label} ago': '{label}前',
  '{n} days': '{n} 天',
  'Nothing in the list.': '清单是空的。',
  'Deposit of {amount} received': '收到定金 {amount}',
  'Quote v{version}': '报价第 {version} 版',
  '{quote} recorded': '登记了{quote}',
  '{periodFrom} to {periodTo}': '{periodFrom} 到 {periodTo}',
  'Listed: {next}': '列入：{next}',
  '{fromStock} from stock': '{fromStock} 件从库存出',
  'Work on site': '现场的活',
  '{kwh} kWh battery': '{kwh} kWh 电池',
  Delivery: '到货',
  'Applied for': '已申请',
  'Lead received via {name}': '通过 {name} 收到线索',
  'Manual entry': '手动录入',
});
const en = createTranslator('en');

describe('the interface in two languages', () => {
  it('shows a text in the language of the reader, with its values', () => {
    expect(zh.t('Sign in')).toBe('登录');
    expect(zh.t('{n} files', { n: 3 })).toBe('3 个文件');
    expect(en.t('{n} files', { n: 3 })).toBe('3 files');
    // Without an entry the English is shown rather than nothing.
    expect(zh.t('Not translated: {n}', { n: 2 })).toBe('Not translated: 2');
  });

  it('tells apart one English word with two meanings, without showing how', () => {
    expect([zh.t('To'), zh.t('To|letter')]).toEqual(['到', '收件人']);
    expect([en.t('To'), en.t('To|letter')]).toEqual(['To', 'To']);
    expect(zh.t('From|letter')).toBe('From');
  });

  it('knows its languages, and nothing else', () => {
    expect([parseLanguage('zh'), parseLanguage('en'), parseLanguage('fr'), parseLanguage(null), parseLanguage(undefined)]).toEqual(['zh', 'en', null, null, null]);
  });

  it('writes dates the Chinese way', () => {
    expect(chineseDate('9 Nov 2026')).toBe('2026年11月9日');
    expect(chineseDate('9 Nov 2026, 2:05 pm')).toBe('2026年11月9日 下午2:05');
    expect(chineseDate('30 June 2026, 9:00 am')).toBe('2026年6月30日 上午9:00');
    expect(chineseDate('Nov 2026')).toBeNull();
    expect(chineseDate('9 Tile 2026')).toBeNull();
  });
});

describe('what the CRM wrote down in English', () => {
  it('is told again in Chinese, with the stages, labels and dates in it', () => {
    expect(zh.retell('Stage changed from New to Design')).toBe('阶段从新线索改为设计方案');
    expect(zh.retell('Uploaded Electricity bill: bill.pdf')).toBe('上传电费账单：bill.pdf');
    expect(zh.retell('Installation date: 9 Nov 2026')).toBe('安装日期：2026年11月9日');
    expect(zh.retell('3 days ago')).toBe('3 天前');
    expect(zh.retell('Stage changed from Pushed to Ops to With operations')).toBe('阶段从已推送运营改为运营处理中');
    expect(en.retell('Stage changed from New to Design')).toBe('Stage changed from New to Design');
  });

  it('leaves names, subjects and file names as they were written, also when they read like a word of the interface', () => {
    expect(zh.retell('Email to Lost Boys Pty Ltd: Design')).toBe('发给 Lost Boys Pty Ltd 的邮件：Design');
    expect(zh.retell('Uploaded Electricity bill: Design')).toBe('上传电费账单：Design');
  });

  it('is told line by line and sentence by sentence when it is put together from several', () => {
    expect(zh.retell('Choose a file. Nothing in the list.')).toBe('请选择文件。清单是空的。');
    expect(zh.retell('BLV-2026-00001: job opened\nInstallation date: 9 Nov 2026')).toBe('BLV-2026-00001：开工\n安装日期：2026年11月9日');
    expect(zh.retell('Tile, New')).toBe('瓦、新线索');
  });

  it('finds the sentence the audit log goes on with in small letters after the number of the order', () => {
    expect(zh.retell('BLV-2026-00001: deposit of $900.00 received')).toBe('BLV-2026-00001：收到定金 $900.00');
  });

  it('puts together a label and what follows it, and a label with a remark', () => {
    expect(zh.retell('Delivery: Applied for (AUS-1)')).toBe('到货：已申请（AUS-1）');
  });

  it('translates what is said about goods, and never what they are called', () => {
    expect(zh.retell('Listed: 16 × Helio 440 W panel, 4 from stock')).toBe('列入：16 × Helio 440 W panel，4 件从库存出');
    expect(zh.retell('Listed: 1 × Stratus 13.5 kWh battery (work on site)')).toBe('列入：1 × Stratus 13.5 kWh battery（现场的活）');
    expect(zh.retell('Listed: 2 × Mono panel (Tile) from Tile')).toBe('列入：2 × Mono panel (Tile)（从 Tile 出）');
    // A sentence that begins with goods is still a sentence.
    expect(zh.retell('2 × Mono panel from stock carry no freight.')).toBe('从库存出的 2 × Mono panel 不计运费。');
  });

  it('does not take a sentence for a shorter one that happens to be in it', () => {
    expect(zh.retell('Quote v2')).toBe('报价第 2 版');
    expect(zh.retell('Quote v2 thrown away')).toBe('Quote v2 thrown away');
    expect(zh.retell('Back to work')).toBe('Back to work');
    expect(zh.retell('1 Aug 2026 to 31 Oct 2026')).toBe('2026年8月1日到 2026年10月31日');
  });

  it('names what the CRM itself has named, such as a channel', () => {
    expect(zh.retell('Lead received via Manual entry')).toBe('通过手动录入收到线索');
    expect(zh.retell('Lead received via Tile')).toBe('通过 Tile 收到线索');
  });

  it('stays as it is when nobody but a person can have written it', () => {
    const words = 'Jane would like to go ahead, but asks about the inverter first.';
    expect(zh.retell(words)).toBe(words);
    expect(zh.retell('')).toBe('');
    expect(zh.retell('客户说周三再打')).toBe('客户说周三再打');
  });

  it('says what stands for a picture in a letter, and leaves the words of the letter alone', () => {
    expect(zh.letter('My bill:\n\n[image: bill.jpg]\n\nNew')).toBe('My bill:\n\n[图片：bill.jpg]\n\nNew');
    expect(zh.letter('[image] and [image: a.png]')).toBe('[图片] and [图片：a.png]');
    // Shortened in the middle of a name.
    expect(zh.letter('See [image: IMG_20…')).toBe('See [图片：IMG_20…');
    expect(zh.letter('An [image] of the [roof], “image: x”')).toBe('An [图片] of the [roof], “image: x”');
    // What the CRM says of a letter quotes from it.
    expect(zh.retell('Uploaded Electricity bill: [image: bill.jpg]')).toBe('上传电费账单：[图片：bill.jpg]');
    expect(zh.retell('[image: bill.jpg]')).toBe('[图片：bill.jpg]');
    expect([en.letter('[image: bill.jpg]'), en.retell('[image: bill.jpg]')]).toEqual(['[image: bill.jpg]', '[image: bill.jpg]']);
  });

  it('is found quickly, however long it is', () => {
    const long = `${'BLV-2026-00001: job and more, '.repeat(2_000)}end`;
    const start = performance.now();
    zh.retell(long);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
