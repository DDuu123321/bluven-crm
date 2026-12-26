import { describe, expect, it } from 'vitest';
import { messageFromEditor, signatureFromEditor, signatureFromService } from '../src/mail/html';

const FRAME = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">';
const P = '<p style="margin:0 0 12px">';

describe('a formatted message, made safe to send', () => {
  it('keeps the formatting the editor offers, laid out for mail programs', () => {
    const { html, text } = messageFromEditor(
      '<p>Hi <strong>Jane</strong>,</p><p></p><p><em>Thanks</em> and <u>see</u> <a target="_blank" rel="noopener noreferrer nofollow" href="https://bluven.com.au">our site</a>.</p>' +
        '<ul><li><p>One</p></li><li><p>Two</p><ul><li><p>Nested</p></li></ul></li></ul><ol><li><p>First</p></li><li><p>Second</p></li></ol>' +
        '<p><span style="color: rgb(220, 38, 38); font-family: &quot;Times New Roman&quot;, Times, serif; font-size: 18px">Big red</span></p>',
    );
    expect(html).toBe(
      `${FRAME}${P}Hi <strong>Jane</strong>,</p>${P}<br></p>${P}<em>Thanks</em> and <u>see</u> <a href="https://bluven.com.au">our site</a>.</p>` +
        '<ul style="margin:0 0 12px;padding-left:24px"><li style="margin:0 0 4px"><p style="margin:0">One</p></li><li style="margin:0 0 4px"><p style="margin:0">Two</p>' +
        '<ul style="margin:4px 0 0;padding-left:24px"><li style="margin:0 0 4px"><p style="margin:0">Nested</p></li></ul></li></ul>' +
        '<ol style="margin:0 0 12px;padding-left:24px"><li style="margin:0 0 4px"><p style="margin:0">First</p></li><li style="margin:0 0 4px"><p style="margin:0">Second</p></li></ol>' +
        `${P}<span style="color:#dc2626;font-family:'Times New Roman', Times, serif;font-size:18px">Big red</span></p></div>`,
    );
    expect(text).toBe('Hi Jane,\n\nThanks and see our site (https://bluven.com.au).\n\n• One\n• Two\n   • Nested\n\n1. First\n2. Second\n\nBig red');
  });

  it('takes out anything that could run, track or mislead, and keeps the words', () => {
    const { html, text } = messageFromEditor(
      '<p onclick="steal()">Hello<script>alert(1)</script><img src="https://tracker.example/p.gif" onerror="x()"> ' +
        '<a href="javascript:alert(1)">click</a> <a href="data:text/html,x">data</a> <a href=" JaVaScRiPt:alert(1)">spaced</a></p>' +
        '<style>p{display:none}</style><iframe src="https://evil.example"></iframe><form action="https://evil.example"><input value="x"></form>' +
        '<p><span style="background:url(https://tracker.example/x);position:fixed;color:expression(alert(1));font-size:200px;font-family:x;}body{color:red">styled</span></p>' +
        '<p class="ProseMirror" data-x="1" style="display:none">shown</p><h1>Heading</h1><table><tr><td>cell</td></tr></table>',
    );
    expect(html).not.toMatch(/script|onclick|onerror|img|javascript|data:|style>|iframe|form|input|url\(|position|expression|class=|data-x|display|<h1|<table/i);
    expect(html).toContain(`${P}Hello click data spaced</p>`);
    // Of that style, only the typeface survives: a name, which can do no harm.
    expect(html).toContain(`${P}<span style="font-family:x">styled</span></p>`);
    expect(html).toContain(`${P}shown</p>Headingcell`);
    expect(text).toBe('Hello click data spaced\n\nstyled\n\nshown\n\nHeadingcell');
  });

  it('writes text as text, whatever it looks like', () => {
    const { html, text } = messageFromEditor('<p>&lt;b&gt;not bold&lt;/b&gt; &amp; "quoted" \'x\'</p>');
    expect(html).toBe(`${FRAME}${P}&lt;b&gt;not bold&lt;/b&gt; &amp; "quoted" 'x'</p></div>`);
    expect(text).toBe('<b>not bold</b> & "quoted" \'x\'');
  });

  it('accepts only plain values for colour, typeface and size', () => {
    const style = (s: string) => messageFromEditor(`<p><span style="${s}">t</span></p>`).html;
    expect(style('color:#ABC')).toContain('<span style="color:#abc">');
    expect(style('color: navy')).toContain('<span style="color:navy">');
    expect(style('color: rgb(8, 73, 141)')).toContain('<span style="color:#08498d">');
    expect(style('color: rgb(256, 0, 0)')).not.toContain('<span');
    expect(style('color:#12345')).not.toContain('<span');
    expect(style('font-size:11pt')).toContain('<span style="font-size:11pt">');
    expect(style('font-size:5px')).not.toContain('<span');
    expect(style('font-size:73px')).not.toContain('<span');
    expect(style('font-size:1em')).not.toContain('<span');
    expect(style('font-family:Georgia;font-family:Verdana')).toContain('<span style="font-family:Verdana">');
    expect(style('font-family:Georgia\\,serif')).not.toContain('<span');
    expect(style('color:red !important')).toContain('<span style="color:red">');
  });

  it('allows links to web pages and mail addresses only', () => {
    expect(messageFromEditor('<p><a href="mailto:jane@example.com">Jane</a></p>').html).toContain('<a href="mailto:jane@example.com">Jane</a>');
    expect(messageFromEditor('<p><a href="https://example.com/?a=1&amp;b=&quot;2&quot;">x</a></p>').html).toContain('<a href="https://example.com/?a=1&amp;b=&quot;2&quot;">x</a>');
    expect(messageFromEditor('<p><a href="ftp://example.com">x</a></p>').html).toBe(`${FRAME}${P}x</p></div>`);
    expect(messageFromEditor('<p><a href="/relative">x</a></p>').html).toBe(`${FRAME}${P}x</p></div>`);
    expect(messageFromEditor('<p><a href="https://example.com"></a>after</p>').html).toBe(`${FRAME}${P}after</p></div>`);
  });

  it('drops the blank lines left over at the start and the end, and keeps those in between', () => {
    const { html, text } = messageFromEditor('<p></p><p></p><p>One</p><p></p><p>Two</p><p></p><p><br></p>');
    expect(html).toBe(`${FRAME}${P}One</p>${P}<br></p>${P}Two</p></div>`);
    expect(text).toBe('One\n\nTwo');
    expect(messageFromEditor('<p></p><p><br></p>').text).toBe('');
    expect(messageFromEditor('').text).toBe('');
  });

  it('copes with deep nesting and broken markup', () => {
    const deep = `${'<span>'.repeat(5000)}deep${'</span>'.repeat(5000)}`;
    expect(messageFromEditor(deep).text).toBe('deep');
    expect(messageFromEditor('<p>open <strong>bold <em>both').html).toBe(`${FRAME}${P}open <strong>bold <em>both</em></strong></p></div>`);
    expect(messageFromEditor('<li>stray item</li><ul>no items</ul>').html).toBe(`${FRAME}stray itemno items</div>`);
  });
});

describe('a signature', () => {
  it('keeps its lines close together, with the formatting of a message and nothing more', () => {
    const { html, text } = signatureFromEditor('<p><strong>Sam Sales</strong></p><p>Solar consultant</p><p></p><p><a href="https://bluven.example" onclick="x()">bluven.example</a><img src="https://bluven.example/logo.png"></p><script>alert(1)</script>');
    expect(html).toBe(`${P}<strong>Sam Sales</strong><br>Solar consultant<br><br><a href="https://bluven.example">bluven.example</a></p>`);
    expect(text).toBe('Sam Sales\n\nSolar consultant\n\nbluven.example');
    // Cleaning what was cleaned changes nothing, so it can go back into the editor and out again.
    expect(signatureFromEditor(html).html).toBe(html);
    // Under a message it is one more paragraph.
    expect(messageFromEditor(`<p>Hello</p>${html}`).html).toBe(`${FRAME}${P}Hello</p>${html}</div>`);
    // A list stays a list, and the lines around it stay lines.
    expect(signatureFromEditor('<p>Sam</p><ul><li><p>Solar</p></li></ul><p>Bluven</p><p>Sydney</p>').html).toBe(`${P}Sam</p><ul style="margin:0 0 12px;padding-left:24px"><li style="margin:0 0 4px"><p style="margin:0">Solar</p></li></ul>${P}Bluven<br>Sydney</p>`);
  });

  it('is nothing when nothing was written', () => {
    expect(signatureFromEditor('')).toEqual({ html: '', text: '' });
    expect(signatureFromEditor('<p></p><p><br></p>')).toEqual({ html: '', text: '' });
    expect(signatureFromEditor('<p><img src="https://bluven.example/logo.png"></p>')).toEqual({ html: '', text: '' });
  });

  it('is taken from a mail service line by line, without its pictures and its table', () => {
    // Lines as blocks, each ended by a line break of its own, a picture and an empty line between them.
    expect(signatureFromService('<div><b>Sam Sales</b><br /></div>\n<div>Solar consultant</div><div><img src="/zm/ImageSignature?fileName=logo.png"></div><div><br></div><div>M: 0400 000 000 | <a href="https://bluven.example">bluven.example</a></div>').html).toBe(
      `${P}<strong>Sam Sales</strong><br>Solar consultant<br><br>M: 0400 000 000 | <a href="https://bluven.example">bluven.example</a></p>`,
    );
    expect(signatureFromService('<table><tr><td><img src="logo.png"></td><td><span style="color:#08498d;font-size:16px">Sam Sales</span><br>Solar consultant</td></tr><tr><td colspan="2">1300 000 000</td></tr></table>').html).toBe(
      `${P}<span style="color:#08498d;font-size:16px">Sam Sales</span><br>Solar consultant<br>1300 000 000</p>`,
    );
    // Plain text, where an address in angle brackets is text and not markup.
    expect(signatureFromService('Regards,\r\nSam Sales <sam@bluven.example>\n  Bluven  ')).toEqual({ html: `${P}Regards,<br>Sam Sales &lt;sam@bluven.example&gt;<br>Bluven</p>`, text: 'Regards,\nSam Sales <sam@bluven.example>\nBluven' });
    // What could run is gone, as in everything that is sent.
    expect(signatureFromService('<div onclick="x()">Sam<script>alert(1)</script></div><a href="javascript:alert(1)">Bluven</a>').html).toBe(`${P}Sam<br>Bluven</p>`);
    expect(signatureFromService('<div><img src="logo.png"></div>')).toEqual({ html: '', text: '' });
  });
});
