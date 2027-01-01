import { describe, expect, it } from 'vitest';
import { baseSubject, decodeEntities, emailSnippet, htmlToText, isForward, normalizeEmailAddress, openSecret, parseAddressList, parseMessageIds, pictureMark, pictureWorth, picturesIn, replacePictures, replySubject, sealSecret, stripQuotedReply, textToHtml, withSource, withoutOwnSignOff } from '../src';

describe('addresses', () => {
  it('reads recipient lists the way mail systems write them', () => {
    expect(parseAddressList('Jane Smith <Jane.Smith@Example.com>, bob@example.com; "Lee, Kim" <kim@example.com>')).toEqual([
      { name: 'Jane Smith', address: 'jane.smith@example.com' },
      { name: '', address: 'bob@example.com' },
      { name: 'Lee, Kim', address: 'kim@example.com' },
    ]);
    // Zoho returns them HTML-encoded, and says "Not Provided" for an empty field.
    expect(parseAddressList('&quot;rebecca&quot;&lt;rebecca@zylker.com&gt;')).toEqual([{ name: 'rebecca', address: 'rebecca@zylker.com' }]);
    expect(parseAddressList('Not Provided')).toEqual([]);
    expect(parseAddressList(null)).toEqual([]);
    expect(parseAddressList('a@x.com, A@X.com, nonsense')).toEqual([{ name: '', address: 'a@x.com' }]);
    expect(normalizeEmailAddress('  <Jane@Example.COM> ')).toBe('jane@example.com');
    expect(normalizeEmailAddress('no address here')).toBeNull();
  });

  it('reads message ids out of headers', () => {
    expect(parseMessageIds('<a@x> <b@y>\r\n <a@x>')).toEqual(['a@x', 'b@y']);
    expect(parseMessageIds(undefined)).toEqual([]);
  });
});

describe('subjects', () => {
  it('finds the subject under any number of reply and forward marks', () => {
    expect(baseSubject('RE: Re: FW: Your solar quote')).toBe('Your solar quote');
    expect(baseSubject('回复：Re[2]: 报价')).toBe('报价');
    expect(baseSubject('Regarding the roof')).toBe('Regarding the roof');
    expect(replySubject('Re: RE: Your solar quote')).toBe('Re: Your solar quote');
    expect(replySubject('')).toBe('Re:');
  });

  it('say whether a message is passed on', () => {
    expect(['Fwd: My bill', 'FW: bill', '转发：电费单', 'Fwd[2]: bill'].map(isForward)).toEqual([true, true, true, true]);
    expect(['Re: My bill', 'Forward the bill', 'Re: Fwd: bill', ''].map(isForward)).toEqual([false, false, false, false]);
  });
});

describe('message bodies', () => {
  it('turns an HTML message into readable text and nothing else', () => {
    const html = `<html><head><title>x</title><style>p{color:red}</style></head><body>
      <!-- preview --><div style="display:none">&#8203;</div>
      <p>Hi&nbsp;Sam,</p><p>Please see the <a href="https://example.com/q?a=1&amp;b=2">quote</a><br>and call me.</p>
      <ul><li>Solar</li><li>Battery &amp; inverter</li></ul>
      <script>alert(1)</script><img src="https://tracker.example/p.gif">
      <table><tr><td>Total</td><td>$9,000</td></tr></table></body></html>`;
    expect(htmlToText(html)).toBe('Hi Sam,\n\nPlease see the quote (https://example.com/q?a=1&b=2)\nand call me.\n\n• Solar\n• Battery & inverter\n\nTotal $9,000');
    // Markup that is cut off, or pretends to be something else, does not leak through.
    expect(htmlToText('<p>ok</p><script>steal()')).toBe('ok');
    expect(htmlToText('a &lt;b&gt; &amp; c &#x1F600; &#0; &bogus;')).toBe('a <b> & c 😀 &bogus;');
    expect(htmlToText('<a href="javascript:alert(1)">click</a>')).toBe('click');
    expect(htmlToText('<a href="https://example.com">https://example.com</a>')).toBe('https://example.com');
  });

  it('decodes entities without producing control characters', () => {
    expect(decodeEntities('&amp;amp; &#65; &#x41; &#1; &#55357;')).toBe('&amp; A A  ');
  });

  it('writes plain text as simple, safe HTML', () => {
    const html = textToHtml('Hi <Jane>,\n\nSee https://example.com/a?b=1&c=2.\nThanks & regards');
    expect(html).toContain('Hi &lt;Jane&gt;,');
    expect(html).toContain('<a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a>.');
    expect(html).toContain('Thanks &amp; regards');
    expect(html).not.toContain('<Jane>');
    expect(htmlToText(html)).toBe('Hi <Jane>,\n\nSee https://example.com/a?b=1&c=2.\nThanks & regards');
  });

  it('keeps what the sender wrote and drops the conversation quoted underneath', () => {
    expect(stripQuotedReply('Yes please, Tuesday works.\n\nOn Mon, 9 Nov 2026 at 10:02, Sam Sales <sam@bluven.com.au> wrote:\n> Would Tuesday suit?\n> Sam')).toBe('Yes please, Tuesday works.');
    expect(stripQuotedReply('Sounds good.\n\nFrom: Sam Sales\nSent: Monday, 9 November 2026\nTo: Jane\nSubject: Quote\n\nHello')).toBe('Sounds good.');
    expect(stripQuotedReply('Thanks\n\n-----Original Message-----\nold text')).toBe('Thanks');
    // Nothing recognisable, or nothing above the quote: the text is left alone.
    expect(stripQuotedReply('From: the roof you can see the sea.\nLovely.')).toBe('From: the roof you can see the sea.\nLovely.');
    expect(stripQuotedReply('> quoted only\n> more')).toBe('> quoted only\n> more');
    expect(emailSnippet('  one\n two   three ', 9)).toBe('one two…');
  });

  it('knows how mail programs in Chinese and Zoho’s own begin the quoted conversation', () => {
    const quoted = 'Hi Jane,\nwelcome.';
    for (const line of [
      'Sam Sales <sam@bluven.example> 于2027年1月1日周五 20:10写道：',
      '<sam@bluven.example>于2027年1月1日 周五20:10写道：',
      'Sam Sales <sam@bluven.example> 於 2027年1月1日 週五 20:10 寫道：',
      '在 2027年1月1日，下午8:10，Sam Sales <sam@bluven.example> 写道：',
      '------------------ 原始邮件 ------------------',
      '---- 回复的原邮件 ----',
      '---- On Fri, 01 Jan 2027 20:10:03 +1000 Sam Sales <sam@bluven.example> wrote ---',
      '发件人: Sam Sales\n发送时间: 2027年1月1日 20:10\n收件人: Jane\n主题: Your solar quote',
    ]) {
      expect(stripQuotedReply(`请看附图\n\n${line}\n\n${quoted}`), line).toBe('请看附图');
    }
    // A sentence with the same words is no such line.
    for (const words of ['他在信里写道：\n好的', '发件人: 我自己\n好的']) expect(stripQuotedReply(words)).toBe(words);
  });
});

/** A picture that came with a message, as Zoho puts it into the text. Invented, like everything here. */
const placed = (cid: string, name: string, more = ''): string => `<img src="/mail/ImageDisplay?na=100&amp;nmsgId=200&amp;f=${name}&amp;mode=inline&amp;cid=${cid}&amp;"${more}>`;

describe('pictures in the text of a message', () => {
  const WELCOME = `<p>Hi Jane,</p><p>Welcome to Bluven.</p>${placed('logo-1', 'logo.png')}`;
  /** What the sender wrote, and the message it answers, as different programs send them. */
  const ANSWERS: Record<string, (own: string) => string> = {
    'Gmail in Chinese': (own) => `<div dir="ltr">${own}</div><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">Sam Sales &lt;<a href="mailto:sam@bluven.example">sam@bluven.example</a>&gt; 于2027年1月1日周五 20:10写道：<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204)">${WELCOME}</blockquote></div>`,
    'Gmail in English': (own) => `<div dir="ltr">${own}</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Fri, 1 Jan 2027 at 20:10, Sam Sales &lt;sam@bluven.example&gt; wrote:<br></div><blockquote class="gmail_quote">${WELCOME}</blockquote></div>`,
    'Apple Mail': (own) => `<html><body>${own}<br><blockquote type="cite"><div>On 1 Jan 2027, at 8:10 pm, Sam Sales &lt;sam@bluven.example&gt; wrote:</div><br>${WELCOME}</blockquote></body></html>`,
    Outlook: (own) => `<div>${own}</div><hr><div id="divRplyFwdMsg"><b>From:</b> Sam Sales<br><b>Sent:</b> Friday, 1 January 2027<br></div><div>${WELCOME}</div>`,
    'a program whose markup says nothing': (own) => `<div>${own}</div><div>-----Original Message-----</div><div>${WELCOME}</div>`,
  };

  it('are the sender’s own, or belong to the conversation quoted underneath', () => {
    for (const [program, letter] of Object.entries(ANSWERS)) {
      const alone = letter(placed('ii_1', 'bill.jpg', ' alt="bill.jpg" width="414" height="552"'));
      expect(picturesIn(alone).map((p) => p.own), program).toEqual([true, false]);
      // With words above, and a second picture below them.
      expect(picturesIn(letter(`<p>My last two bills.</p>${placed('ii_1', 'a.jpg')}<p>and</p>${placed('ii_2', 'b.jpg')}`)).map((p) => p.own), program).toEqual([true, true, false]);
      // Only words: the picture is the one we sent.
      expect(picturesIn(letter('<p>Thanks!</p>')).map((p) => p.own), program).toEqual([false]);
      // Nothing stands above the quote. They wrote below it or in it, so every picture may be theirs.
      expect(picturesIn(letter('')).map((p) => p.own), program).toEqual([true]);
    }
    // No answer at all, and a quotation that is the sender's own text, set in.
    expect(picturesIn(`<p>My bill:</p><blockquote style="margin:0 0 0 40px;border:none">${placed('ii_1', 'bill.jpg')}</blockquote>`).map((p) => p.own)).toEqual([true]);
    expect(picturesIn('<p>No picture at all</p>')).toEqual([]);
  });

  it('say where they are, and how large they are shown', () => {
    const html = `<img src='cid:one@mail' width=120 height="48px"><IMG alt="a > b" src="https://pictures.example/b.png?x=1&amp;y=2" style="max-width:90px; width: 300px;height:200.5px"><img data-src="no" src=cid:three><img alt="none">`;
    expect(picturesIn(html).map(({ src, shownSide }) => [src, shownSide])).toEqual([
      ['cid:one@mail', 48],
      ['https://pictures.example/b.png?x=1&y=2', 200.5],
      ['cid:three', null],
      ['', null],
    ]);
    // A width in percent says nothing in pixels. A picture in a comment or a style is not shown.
    expect(picturesIn('<!-- <img src="a"> --><style>/* <img src="b"> */</style><img src="c" width="100%">').map(({ src, shownSide }) => [src, shownSide])).toEqual([['c', null]]);
  });

  it('leave a mark in the readable text when there is something to say, and nothing otherwise', () => {
    const html = `<p>My bill:</p>${placed('ii_1', 'bill.jpg')}<p>Is that enough?</p><a href="https://pictures.example/roof">${placed('ii_2', 'roof.jpg')}</a>`;
    expect(htmlToText(html)).toBe('My bill:\n\nIs that enough?');
    expect(htmlToText(html, (_picture, index) => pictureMark(['bill.jpg', 'roof.jpg'][index]!))).toBe('My bill:\n[image: bill.jpg]\nIs that enough?\n[image: roof.jpg] (https://pictures.example/roof)');
    expect(htmlToText(html, (_picture, index) => (index ? '' : '[image: <b>&amp;]'))).toContain('[image: <b>&amp;]');
    expect([pictureMark('bill [1].jpg'), pictureMark(' a\n b.png '), pictureMark('')]).toEqual(['[image: bill (1).jpg]', '[image: a b.png]', '[image]']);
    // So an answer that is only a picture has a text of its own, and not the message it answers.
    expect(stripQuotedReply(htmlToText(ANSWERS['Gmail in Chinese']!(placed('ii_1', 'bill.jpg')), (_picture, index) => (index ? '' : pictureMark('bill.jpg'))))).toBe('[image: bill.jpg]');
  });

  it('can be exchanged for others, with everything else about them as it was', () => {
    const html = `<p title="<img src=x>">A</p><img width="10" src="/zm/ImageDisplay?a=1" alt="a > b" srcset="x 2x"><p>B</p><img src='cid:two'/>`;
    const tags: string[] = [];
    const out = replacePictures(html, ({ tag }, index) => {
      tags.push(tag);
      return index === tags.length - 1 && tag.includes('cid:') ? withSource(tag, 'data:image/webp;base64,AA"A') : null;
    });
    expect(tags).toHaveLength(3);
    expect(out).toBe(`<p title="<img src=x>">A</p><img width="10" src="/zm/ImageDisplay?a=1" alt="a > b" srcset="x 2x"><p>B</p><img src="data:image/webp;base64,AA&quot;A" />`);
    expect(withSource(tags[1]!, 'data:,')).toBe('<img src="data:," width="10"  alt="a > b" >');
  });

  it('are worth keeping when they can be a photograph, and not when they are an icon', () => {
    const facts = { bytes: 300_000, width: 1200, height: 1600, shownSide: 414 };
    expect(pictureWorth(facts)).toBe('keep');
    expect(pictureWorth({ ...facts, width: null, height: null, shownSide: null })).toBe('keep');
    // A line, an icon, a picture that counts who looks.
    expect(pictureWorth({ ...facts, bytes: 900 })).toBe('leave');
    expect(pictureWorth({ ...facts, height: 40 })).toBe('leave');
    // What may be a logo, or a cutting from a bill: small in bytes, small in pixels, or shown small.
    expect([pictureWorth({ ...facts, bytes: 30_000 }), pictureWorth({ ...facts, width: 240 }), pictureWorth({ ...facts, shownSide: 90 })]).toEqual(['once', 'once', 'once']);
  });

  it('are found in time in proportion to the length of the message, whatever it is missing', () => {
    const many = (piece: string): string => piece.repeat(Math.floor(400_000 / piece.length));
    const shapes = [many('<img '), many('<img src="'), many('<img src=a width:'), many('<img src="a.png" style="width: 1">'), `<img ${many('src  ')}>`, `<img ${many(';width:1')}>`, many('<div type= '), `<div ${many('type =')}>${placed('a', 'b')}`, many('<blockquote><img src=a>'), many('<img src=a> wrote'), `<img src=a>${many('于2027年 ')}`];
    for (const html of shapes) {
      const started = performance.now();
      picturesIn(html);
      replacePictures(html, ({ tag }) => withSource(tag, 'data:,'));
      expect(performance.now() - started, html.slice(0, 24)).toBeLessThan(1500);
    }
    for (const text of [many('于2027年 '), many(`${'于2027年 '.repeat(20)}\n`), `-- On x wrote${many(' ')}x`, many('-- On x wrote '), many('在 \n'), many('From: a\n')]) {
      const started = performance.now();
      stripQuotedReply(text);
      expect(performance.now() - started, text.slice(0, 24)).toBeLessThan(1500);
    }
  });
});

describe('markup that is not well formed', () => {
  it('comes out the way a mail program would show it', () => {
    // Closed comments and styles go; what follows them stays.
    expect(htmlToText('<p>One</p><!-- note --><style>p { color: red }</style><p>Two</p>')).toBe('One\n\nTwo');
    // The comments Outlook reads, and the short forms of a comment.
    expect(htmlToText('<!--[if mso]><p>Outlook only</p><![endif]--><!--[if !mso]><!--><p>Shown</p><!--<![endif]-->')).toBe('Shown');
    expect(htmlToText('<p>A</p><!--><p>B</p><!---><p>C</p><!-- x --!><p>D</p>')).toBe('A\n\nB\n\nC\n\nD');
    // What is never closed hides the rest, as it does in a mail program.
    expect(htmlToText('<p>Shown</p><style>p { color: red } <p>never shown</p>')).toBe('Shown');
    expect(htmlToText('<p>Shown</p><SCRIPT>var a = "<p>never shown</p>"')).toBe('Shown');
    expect(htmlToText('<p>Before</p><!-- not closed <p>After</p>')).toBe('Before');
    // Each belongs to what opened first.
    expect(htmlToText('<style><!-- p { margin: 0 } </style><p>Hello</p>')).toBe('Hello');
    expect(htmlToText('<!-- <style> --><p>Hello</p><!-- </style> -->')).toBe('Hello');
    // A drawing or a title without an end loses its tag only.
    expect(htmlToText('<svg><p>Still here</p>')).toBe('Still here');
    // Links: the target is added when the text does not say it, a link that is never closed is plain text.
    expect(htmlToText('<a href="https://example.com/quote">Your quote</a> and <a href="https://example.com/x">https://example.com/x</a>')).toBe('Your quote (https://example.com/quote) and https://example.com/x');
    expect(htmlToText('<A HREF=\'https://example.com/a\'>First</A> then <a href="https://example.com/b">never closed')).toBe('First (https://example.com/a) then never closed');
    expect(htmlToText('<a name="top">Top</a> <a href="mailto:x@example.com">Write</a>')).toBe('Top Write');
    expect(htmlToText('<a title="More >" href="https://example.com/more">More</a> <a href="https://example.com/?a>b">Odd</a>')).toBe('More (https://example.com/more) Odd (https://example.com/?a>b)');
    // A "<" that opens nothing is text.
    expect(htmlToText('<p>3 < 5</p> and 2 < 4 < 8')).toBe('3 < 5\nand 2 < 4 < 8');
    // Letters whose small form is longer than the capital do not shift where things are cut.
    expect(htmlToText('<p>İbrahim İİİ</p><style>p{}</style><p>Merhaba <a href="https://example.com/a">İ link</a></p><!-- x --><p>Son</p>')).toBe('İbrahim İİİ\n\nMerhaba İ link (https://example.com/a)\n\nSon');
  });

  it('takes time in proportion to its length, whatever it is missing', () => {
    const size = 600_000;
    const many = (piece: string): string => piece.repeat(Math.floor(size / piece.length));
    const shapes = [
      many('<!-- never closed '),
      many('<!-- closed -->'),
      many('<!-- closed --!>'),
      many('<style>p{}'),
      many('<svg><path d="M0 0">'),
      many('<title>'),
      many('</style '),
      many('<a href="https://example.com/x">no end '),
      many('<a href="https://example.com/x'),
      `${many('<a ')}>`,
      `${many('<a x="')}>`,
      `<a href="https://example.com/x">${many('<')}</a>`,
      many('<a href="https://example.com/x">x</a>'),
      many('a < b '),
      many('<'),
      `${many('<p <li <div ')}>`,
      many('<p <li <div '),
      many('&amp &lt &nbsp '),
      `&${many('a')}`,
      many(' \n'),
    ];
    for (const html of shapes) {
      const started = performance.now();
      htmlToText(html);
      // The worst of these took minutes before. They need a few milliseconds now; a second allows for a slow machine.
      expect(performance.now() - started, html.slice(0, 24)).toBeLessThan(1000);
    }
    // Only the first million characters are looked at.
    expect(htmlToText('x'.repeat(1_200_000))).toHaveLength(1_000_000);
  });
});

describe('sealed secrets', () => {
  it('opens only with the same key material and purpose, and only if untouched', () => {
    const sealed = sealSecret('1000.refresh-token', 'client-secret', 'mail-token');
    expect(sealed).not.toContain('refresh');
    expect(sealSecret('1000.refresh-token', 'client-secret', 'mail-token')).not.toBe(sealed); // a fresh nonce every time
    expect(openSecret(sealed, 'client-secret', 'mail-token')).toBe('1000.refresh-token');
    expect(openSecret(sealed, 'another-secret', 'mail-token')).toBeNull();
    expect(openSecret(sealed, 'client-secret', 'other-purpose')).toBeNull();
    const parts = sealed.split('.');
    parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith('AA') ? 'BB' : 'AA');
    expect(openSecret(parts.join('.'), 'client-secret', 'mail-token')).toBeNull();
    expect(openSecret('garbage', 'client-secret', 'mail-token')).toBeNull();
    expect(() => sealSecret('x', '', 'mail-token')).toThrow();
  });
});

describe('a text that ends with the writer’s name', () => {
  it('loses the name and the company at its end when a signature follows, and nothing else', () => {
    expect(withoutOwnSignOff('Hi Jane,\n\nThanks.\n\nRegards,\nSam\nBluven', 'Sam Sales')).toBe('Hi Jane,\n\nThanks.\n\nRegards,');
    expect(withoutOwnSignOff('Hi Jane,\r\n\r\nThanks.\r\n\r\nKind regards,\r\nSam Sales\r\n\r\n', 'Sam Sales')).toBe('Hi Jane,\n\nThanks.\n\nKind regards,');
    expect(withoutOwnSignOff('Hi Jane,\n\nI will come by on [day].\n\nsam', ' Sam  Sales ')).toBe('Hi Jane,\n\nI will come by on [day].');
    // The company alone at the end may be the end of a sentence.
    expect(withoutOwnSignOff('Thanks for choosing\nBluven', 'Sam Sales')).toBe('Thanks for choosing\nBluven');
    // The name inside a line is part of what is said.
    expect(withoutOwnSignOff('Ask for Sam\n\nCall me any time, Sam', 'Sam Sales')).toBe('Ask for Sam\n\nCall me any time, Sam');
    expect(withoutOwnSignOff('See you then.', 'Sam Sales')).toBe('See you then.');
    // Never the whole text.
    expect(withoutOwnSignOff('Sam', 'Sam Sales')).toBe('Sam');
    expect(withoutOwnSignOff('Sam\nBluven', 'Sam Sales')).toBe('Sam\nBluven');
    expect(withoutOwnSignOff('', 'Sam Sales')).toBe('');
  });
});
