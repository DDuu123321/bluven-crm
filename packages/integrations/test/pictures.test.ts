// Pictures in the text of a letter: a customer who pastes the photo of a bill into an answer has sent it as much as one who attaches it.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getOrderTimeline, htmlToText, pictureMark, resetConfigCache, systemCtx, type Ctx } from '@bluven/core';
import { as, docType, makeUser, pdf, photo, picture, png, resetDb, testDb } from '../../core/test/helpers';
import { makeWorld, orderAt, type World } from '../../core/test/setup-order';
import { FakeMail, SAM_MAIL, numbering, who, type FakeMessage } from './fake-mail';
import { lacksPicture, matchPictures, namedInText, picturesOf, textOfLetter } from '../src/mail/pictures';
import { ZohoMailClient, connectMailbox, disconnectMailbox, fileEmailAttachment, getOrderMail, getRequestMail, openEmailAttachment, openEmailHtml, syncMailbox, type MailAttachmentInfo } from '../src';

const db = testDb();
const JANE = who('jane@example.com', 'Jane Smith');
let w: World;
let ctx: Ctx;
let mail: FakeMail;
const sam = () => as(w.sam, w.clock);

async function connect(user = w.sam, fake = mail) {
  const fetchImpl = (async () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'Bearer' })) as unknown as typeof fetch;
  await connectMailbox(as(user, w.clock), { code: 'code-1' }, { fetchImpl, apiWithToken: () => fake });
}
const run = async (fake = mail) => syncMailbox(ctx, (await db.emailAccount.findFirstOrThrow({ where: { address: fake.account.primaryAddress } })).id, fake);
/** The letters of an order as the salesperson sees them, the newest first. */
const letters = async (orderId: string) => (await getOrderMail(sam(), orderId)).emails;

/** A picture that stands in the text, in the form Zoho hands a letter out. */
const placed = (cid: string, name = 'image.png', more = ''): string => `<img src="/mail/ImageDisplay?na=100&amp;nmsgId=200&amp;f=${encodeURIComponent(name)}&amp;mode=inline&amp;cid=${encodeURIComponent(cid)}&amp;"${more}>`;
const WELCOME = '<p>Hi Jane,</p><p>Welcome to Bluven.</p>';
/** An answer as a mail program in Chinese sends it, with the letter it answers underneath. */
const answering = (own: string, quoted = WELCOME): string =>
  `<div dir="ltr">${own}</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">Sam Sales &lt;sam@bluven.example&gt; 于2027年1月1日周五 20:10写道：<br></div><blockquote class="gmail_quote">${quoted}</blockquote></div>`;
/** Jane writes to Sam. */
const writes = (over: Partial<FakeMessage>): FakeMessage => mail.add({ from: JANE, to: [who(SAM_MAIL)], subject: 'Re: Your solar quote', ...over });

beforeAll(() => {
  process.env.ZOHO_CLIENT_ID = '1000.CLIENT';
  process.env.ZOHO_CLIENT_SECRET = 'client-secret-for-tests';
  process.env.APP_URL = 'https://crm.bluven.example';
  resetConfigCache();
});

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  ctx = systemCtx(db, 'Mail', w.clock.now);
  mail = new FakeMail(() => w.clock.current);
  numbering.last = 0;
});

describe('asking Zoho for the pictures in the text of a message', () => {
  const MESSAGE = 'https://mail.zoho.com.au/api/accounts/acc/folders/f1/messages/171';
  /** A client whose requests are answered by `answer`, and the addresses it asked. */
  function asking(answer: (url: string) => Response) {
    const asked: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      asked.push(String(input));
      return answer(String(input));
    }) as typeof fetch;
    return { asked, client: new ZohoMailClient({ mailUrl: 'https://mail.zoho.com.au', fetchImpl, accessToken: async () => 't' }) };
  }
  const read = async (stream: AsyncIterable<unknown>): Promise<string> => {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks).toString();
  };

  it('gets them in the list of files only when they are asked for', async () => {
    const { asked, client } = asking((url) =>
      Response.json({
        status: { code: 200 },
        data: {
          attachments: [{ attachmentSize: '52400', attachmentName: 'bill.pdf', attachmentId: '138' }],
          ...(url.includes('includeInline=true') ? { inline: [{ attachmentSize: 184_320, attachmentName: 'IMG_1.jpg', attachmentId: '139', cid: '<ii_1@mail>' }, { attachmentId: '140' }, { attachmentName: 'no id' }, { attachmentId: '138', attachmentName: 'bill.pdf', cid: 'twice' }] } : {}),
        },
      }),
    );
    expect(await client.listAttachments('acc', 'f1', '171')).toEqual([{ attachmentId: '138', name: 'bill.pdf', size: 52400, contentId: null }]);
    expect(await client.listAttachments('acc', 'f1', '171', { pictures: true })).toEqual([
      { attachmentId: '138', name: 'bill.pdf', size: 52400, contentId: null },
      { attachmentId: '139', name: 'IMG_1.jpg', size: 184_320, contentId: 'ii_1@mail' },
      { attachmentId: '140', name: 'image', size: 0, contentId: '' },
    ]);
    expect(asked).toEqual([`${MESSAGE}/attachmentinfo`, `${MESSAGE}/attachmentinfo?includeInline=true`]);
  });

  it('fetches one by what the text calls it, and by its id when that does not help', async () => {
    const picture = { attachmentId: '139', contentId: 'ii_1+a@mail' };
    const byName = `${MESSAGE}/inline?contentId=ii_1%2Ba%40mail`;
    const byId = `${MESSAGE}/attachments/139`;
    const answers = async (answer: (url: string) => Response, file: Pick<MailAttachmentInfo, 'attachmentId' | 'contentId'> = picture) => {
      const { asked, client } = asking(answer);
      return { got: await client.downloadAttachment('acc', 'f1', '171', file).then(read, (e: unknown) => e), asked };
    };
    expect(await answers(() => new Response('PNG'))).toEqual({ got: 'PNG', asked: [byName] });
    // Refused, and a refusal that Zoho sends as if all were well, and nothing at all.
    for (const no of [() => Response.json({ data: { errorCode: 'URL_RULE_NOT_CONFIGURED' } }, { status: 404 }), () => Response.json({ status: { code: 200 }, data: {} }), () => new Response('')]) {
      expect(await answers((url) => (url === byName ? no() : new Response('PNG')))).toEqual({ got: 'PNG', asked: [byName, byId] });
    }
    // Something that was attached, and a picture the text has no name for, are fetched by their id at once.
    expect((await answers(() => new Response('PDF'), { attachmentId: '138', contentId: null })).asked).toEqual([`${MESSAGE}/attachments/138`]);
    expect((await answers(() => new Response('PNG'), { attachmentId: '139', contentId: '' })).asked).toEqual([byId]);
    // One that is known by its name only has nowhere else to be looked for.
    for (const no of [() => Response.json({}, { status: 404 }), () => Response.json({})]) {
      expect(await answers(no, { attachmentId: '', contentId: 'ii_1+a@mail' })).toEqual({ got: expect.objectContaining({ status: 404, retryable: false }), asked: [byName] });
    }
    // What is about the service and not about the picture is not asked a second time.
    expect(await answers(() => Response.json({ data: { errorCode: 'TOO_MANY', moreInfo: 'too many requests' } }, { status: 429 }))).toEqual({ got: expect.objectContaining({ throttled: true }), asked: [byName] });
  });
});

describe('which file stands in the place of a picture', () => {
  const html = (...tags: string[]) => tags.join('<p>and</p>');
  const names = (text: string, files: { name: string; contentId: string | null }[]) => matchPictures(picturesOf({ subject: '', html: text }), files).map((f) => f?.name ?? null);

  it('is told by what the text calls it, then by its name, then by the order', () => {
    const one = { name: 'image.png', contentId: 'ii_1' };
    const two = { name: 'image.png', contentId: 'ii_12' };
    // Both have the same name, and one is called by a part of what the other is called.
    expect(matchPictures(picturesOf({ subject: '', html: html(placed('ii_12'), placed('ii_1')) }), [one, two])).toEqual([two, one]);
    // The forms it can have: as it was sent, written in capitals, in an address of its own, with percent signs, the same picture twice.
    expect(names(html('<img src="cid:ABC@mail">', '<img src="https://mail.zoho.com.au/mail/ImageDisplay?cid=x%40mail&f=b.png">', '<img data-cid="third" src="/mail/image">', '<img src="cid:abc@mail">'), [{ name: 'a', contentId: 'abc@mail' }, { name: 'b', contentId: 'x@mail' }, { name: 'c', contentId: 'third' }])).toEqual(['a', 'b', 'c', 'a']);
    // By the name of the file, and never by a part of it. A file that was attached can stand in the text as well.
    expect(names(html(placed('?', '11.jpg'), placed('?', '1.jpg'), placed('?', 'roof 2.jpg')), [{ name: '1.jpg', contentId: '' }, { name: 'roof 2.jpg', contentId: null }, { name: '11.jpg', contentId: '' }])).toEqual(['11.jpg', '1.jpg', 'roof 2.jpg']);
    // Nothing tells them apart: then in their order, when there are as many as places.
    const unnamed = [{ name: 'x.png', contentId: '' }, { name: 'y.png', contentId: '' }];
    expect(names(html(placed('?', ''), placed('?', '')), unnamed)).toEqual(['x.png', 'y.png']);
    expect(names(html(placed('?', ''), placed('?', ''), placed('?', '')), unnamed)).toEqual([null, null, null]);
  });

  it('is none for a picture from the web, and for one that is written into the letter', () => {
    const web = '<img src="https://pictures.example/image.png?cid=5">';
    const pictures = picturesOf({ subject: '', html: html('<img src="https://tracker.example/image.png">', '<img src="data:image/png;base64,AAAA">', placed('ii_1')) });
    expect(pictures.map((p) => [p.came, p.own])).toEqual([[false, false], [false, false], [true, true]]);
    expect(matchPictures(pictures, [{ name: 'image.png', contentId: 'ii_1' }]).map((f) => !!f)).toEqual([false, false, true]);
    // An address that says "cid=" is taken for one of the mail service. If it is not, there is no file for it.
    expect(picturesOf({ subject: '', html: web })[0]!.came).toBe(true);
  });

  it('is asked for by what the text calls it when the mailbox does not list it', () => {
    const pictures = picturesOf({ subject: '', html: answering(`${placed('ii_1', 'bill 1.jpg')}<img src="cid:two%40mail">${placed('ii_3')}<img src="/mail/ImageDisplay?f=x.png">${placed('ii_1', 'bill 1.jpg')}`, placed('logo')) });
    const listed = [{ name: 'image.png', contentId: 'ii_3' }];
    // Not the one that is listed, not the one without a name, and not the one in what is quoted.
    expect(namedInText(pictures, listed)).toEqual([{ name: 'bill 1.jpg', contentId: 'ii_1' }, { name: 'image', contentId: 'two@mail' }]);
    expect(lacksPicture(pictures, matchPictures(pictures, [...listed, ...namedInText(pictures, listed)]))).toBe(true);
    expect(namedInText(picturesOf({ subject: '', html: '<img src="https://tracker.example/p.gif">' }), [])).toEqual([]);
  });

  it('belongs to whoever passes a letter on, also when it stands in what they pass on', () => {
    const letter = answering('', `${WELCOME}${placed('ii_1', 'bill.jpg')}`);
    expect(picturesOf({ subject: 'Re: bill', html: answering('<p>Here</p>', placed('ii_1')) }).map((p) => p.own)).toEqual([false]);
    expect(picturesOf({ subject: 'Fwd: bill', html: answering('<p>Here</p>', placed('ii_1')) }).map((p) => p.own)).toEqual([true]);
    expect(textOfLetter({ subject: 'Fwd: bill', html: letter }, [{ name: 'bill.jpg', contentId: 'ii_1' }])).toContain('Welcome to Bluven.\n[image: bill.jpg]');
  });
});

describe('a photo pasted into an answer', () => {
  it('is kept like a file that is attached, and is what the answer says', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    const bill = await photo(1);
    writes({ html: answering(placed('ii_1', 'bill.png', ' alt="bill.png" width="414"')), attachments: [{ id: 'p1', name: 'bill.png', body: bill, cid: 'ii_1' }] });
    expect(await run()).toEqual({ stored: 1, passedOver: 0, attachments: 1, leads: 0 });
    expect([mail.made('pictures:'), mail.made('attachments:'), mail.made('download:')]).toEqual([['pictures:m1'], [], ['download:p1']]);

    const [email] = await letters(orderId);
    expect(email).toMatchObject({ ownText: '[image: bill.png]', pictures: null, attachments: [{ fileName: 'bill.png', mimeType: 'image/png', sizeBytes: bill.length, available: true, hasPreview: true, skippedReason: null }] });
    expect(email!.bodyText).toContain('Welcome to Bluven.');
    expect(await db.emailAttachment.findFirstOrThrow()).toMatchObject({ contentId: 'ii_1', storageKey: expect.stringContaining('mail/') });
    // The story of the order and the notice say so as well, and not what we had written to them.
    const entry = (await getOrderTimeline(sam(), orderId)).find((e) => e.type === 'EMAIL_IN');
    expect(entry!.body).toBe('[image: bill.png]');
    expect((await db.notification.findMany({ where: { userId: w.sam.id, type: 'mail.received' } })).map((n) => n.body)).toEqual(['Re: Your solar quote\n[image: bill.png]']);

    // It is used like any other file: opened, looked at small without a record of it, and filed.
    const attachmentId = email!.attachments[0]!.id;
    await expect(openEmailAttachment(sam(), { attachmentId, purpose: 'preview' })).resolves.toMatchObject({ mimeType: 'image/png' });
    expect(await db.auditLog.count({ where: { action: 'mail.attachment_download' } })).toBe(0);
    await openEmailAttachment(sam(), { attachmentId, purpose: 'download' });
    expect(await db.auditLog.count({ where: { action: 'mail.attachment_download' } })).toBe(1);
    await expect(openEmailAttachment(as(w.alex, w.clock), { attachmentId, purpose: 'preview' })).rejects.toMatchObject({ code: 'not_found' });
    const { documentId } = await fileEmailAttachment(sam(), { attachmentId, typeId: (await docType('electricity_bill')).id });
    expect(await db.document.findUniqueOrThrow({ where: { id: documentId } })).toMatchObject({ orderId, fileName: 'bill.png', mimeType: 'image/png', sizeBytes: bill.length, source: 'EMAIL' });
  });

  it('is told from icons, from the pictures in what is quoted, and from a logo that came before', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    const [bill, logo, ours] = [await photo(1), await picture(200, 60, 2), await picture(200, 60, 3)];
    const signed = (own: string) => answering(`${own}<p>Kind regards, Jane</p>${placed('logo', 'logo.png', ' width="150" height="45"')}${placed('icon', 'phone.gif', ' width="24" height="24"')}`, `${WELCOME}${placed('ours', 'bluven.png')}`);
    const around = [
      { id: 'logo', name: 'logo.png', body: logo, cid: 'logo' },
      { id: 'icon', name: 'phone.gif', body: await png(1), cid: 'icon' },
      { id: 'ours', name: 'bluven.png', body: ours, cid: 'ours' },
    ];
    writes({ html: signed(`<p>My bill:</p>${placed('ii_1')}`), attachments: [{ id: 'p1', name: 'image.png', body: bill, cid: 'ii_1' }, ...around] });
    await run();
    // What may be a logo may as well be a cutting from a bill, so it is kept the first time.
    const [first] = await letters(orderId);
    expect(first!.attachments.map((a) => a.fileName)).toEqual(['image.png', 'logo.png']);
    expect(first!.ownText).toBe('My bill:\n[image: image.png]\nKind regards, Jane\n[image: logo.png]');
    // An icon is told by the size it is shown at, and one of ours by where it stands: neither is fetched.
    expect(mail.made('download:')).toEqual(['download:p1', 'download:logo']);

    w.clock.advanceMinutes(10);
    mail.calls = [];
    writes({ html: signed(`<p>And once more, in case it was lost:</p>${placed('ii_1')}`), attachments: [{ id: 'p2', name: 'image.png', body: bill, cid: 'ii_1' }, ...around] });
    await run();
    const [second] = await letters(orderId);
    // A photo sent again is shown again. The logo is not.
    expect(second!.attachments.map((a) => a.fileName)).toEqual(['image.png']);
    expect(second!.ownText).toBe('And once more, in case it was lost:\n[image: image.png]\nKind regards, Jane');
  });

  it('is looked at, whatever size the mailbox says it has', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    const bill = await photo(1);
    writes({ html: answering(`${placed('ii_1', 'bill.png')}<p>Jane</p>${placed('icon', 'phone.gif')}`), attachments: [{ id: 'p1', name: 'bill.png', body: bill, size: 264, cid: 'ii_1' }, { id: 'icon', name: 'phone.gif', body: await png(1), cid: 'icon' }] });
    await run();
    expect(mail.made('download:')).toEqual(['download:p1', 'download:icon']);
    expect((await letters(orderId))[0]!.attachments.map((a) => [a.fileName, a.sizeBytes])).toEqual([['bill.png', bill.length]]);
  });

  it('is kept once when it stands in a letter twice, or is attached as well', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    const bill = await photo(1);
    writes({ html: answering(`${placed('ii_1', 'a.png')}${placed('ii_2', 'b.png')}`), attachments: [{ id: 'p0', name: 'bill.png', body: bill }, { id: 'p1', name: 'a.png', body: bill, cid: 'ii_1' }, { id: 'p2', name: 'b.png', body: bill, cid: 'ii_2' }] });
    await run();
    expect((await letters(orderId))[0]!.attachments.map((a) => a.fileName)).toEqual(['bill.png']);
  });

  it('is found between the lines of what is quoted, when they have not sent it before', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    const between = { html: answering('<p>See my answers below.</p>', `<p>Could you send a photo of the meter box?</p>${placed('ii_1', 'meter.png')}`), attachments: [{ id: 'p1', name: 'meter.png', body: await photo(1), cid: 'ii_1' }] };
    writes(between);
    await run();
    expect((await letters(orderId))[0]!.attachments.map((a) => a.fileName)).toEqual(['meter.png']);
    // From then on it comes along with every answer, and is not fetched again.
    mail.calls = [];
    writes(between);
    w.clock.advanceMinutes(2);
    await run();
    expect(mail.made('download:')).toEqual([]);
    expect((await letters(orderId)).map((e) => e.attachments.length)).toEqual([0, 1]);
  });

  it('is kept under its type when it comes without an extension, and another kind of file like one that is attached', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    // Some programs put a PDF into the text.
    writes({ html: answering(`${placed('ii_1', 'image')}<p>and the contract</p>`), attachments: [{ id: 'p1', name: 'image', body: await photo(1), cid: 'ii_1' }, { id: 'p2', name: 'contract.pdf', body: pdf('signed'), size: 5_000, cid: 'ii_2' }] });
    await run();
    const [email] = await letters(orderId);
    expect(email!.attachments.map((a) => [a.fileName, a.mimeType, a.hasPreview])).toEqual([['image.png', 'image/png', true], ['contract.pdf', 'application/pdf', false]]);
    expect(email!.ownText).toBe('[image: image.png]\nand the contract');
    expect((await db.emailAttachment.findMany({ orderBy: { fileName: 'asc' } })).map((a) => a.contentId)).toEqual([null, 'ii_1']);
  });

  it('costs no request when a letter has none', async () => {
    await orderAt(w, 'OPENED');
    await connect();
    writes({ html: '<p>Yes please.</p><img src="https://tracker.example/p.gif" width="1" height="1">' });
    writes({ subject: 'Bill', html: '<p>Attached.</p>', attachments: [{ id: 'a1', name: 'bill.pdf', body: pdf('bill') }] });
    await run();
    expect([mail.made('pictures:'), mail.made('attachments:')]).toEqual([[], ['attachments:m2']]);
    expect(await db.emailMessage.count({ where: { OR: [{ picturesDueAt: { not: null } }, { picturesTries: { gt: 0 } }] } })).toBe(0);
  });

  it('stands in its place when the letter is shown with its formatting', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    writes({ html: answering(`<p>My bill</p>${placed('ii_1', 'bill.png', ' width="414" alt="my bill"')}`, `${WELCOME}${placed('ours', 'bluven.png')}`), attachments: [{ id: 'p1', name: 'bill.png', body: await photo(1), cid: 'ii_1' }, { id: 'ours', name: 'bluven.png', body: await picture(200, 60, 3), cid: 'ours' }] });
    await run();
    const [email] = await letters(orderId);
    const { html } = await openEmailHtml(sam(), email!.id);
    expect(html).toMatch(/<p>My bill<\/p><img src="data:image\/webp;base64,[A-Za-z0-9+/=]+" {1,2}width="414" alt="my bill">/);
    // One the CRM does not hold stays as it came. The page that shows the letter loads nothing from anywhere.
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain(placed('ours', 'bluven.png'));
  });
});

describe('when the mailbox does not hand out a picture', () => {
  const pasted = async (over: Partial<FakeMessage['attachments'][number]> = {}) =>
    writes({ html: answering(placed('ii_1', 'bill.png')), attachments: [{ id: 'a1', name: 'letter.pdf', body: pdf('letter') }, { id: 'p1', name: 'bill.png', body: await photo(1), cid: 'ii_1', ...over }] });

  it('stores the letter without waiting, and fetches the picture when it can be had', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    mail.pictures = 'flaky';
    await pasted();
    expect(await run()).toMatchObject({ stored: 1, attachments: 1 });
    expect((await letters(orderId))[0]).toMatchObject({ ownText: '[image]', pictures: 'later', attachments: [{ fileName: 'letter.pdf' }] });
    const told = await db.notification.count();

    // Not at once; after five minutes, in vain; after another half an hour it works.
    w.clock.advanceMinutes(3);
    mail.calls = [];
    await run();
    expect(mail.made('pictures:')).toEqual([]);
    w.clock.advanceMinutes(3);
    await run();
    expect(mail.made('pictures:')).toHaveLength(1);
    mail.pictures = 'listed';
    w.clock.advanceMinutes(20);
    expect((await run()).attachments).toBe(0);
    w.clock.advanceMinutes(11);
    expect((await run()).attachments).toBe(1);
    // What was attached is there once, and nobody is told a second time.
    expect((await letters(orderId))[0]).toMatchObject({ ownText: '[image: bill.png]', pictures: null, attachments: [{ fileName: 'letter.pdf' }, { fileName: 'bill.png', hasPreview: true }] });
    expect(await db.notification.count()).toBe(told);
    mail.calls = [];
    w.clock.advanceMinutes(300);
    await run();
    expect(mail.made('pictures:')).toEqual([]);
  });

  it('gives up after three more tries, and says so', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    mail.pictures = 'flaky';
    await pasted();
    await run();
    for (const minutes of [6, 31, 181]) {
      expect((await letters(orderId))[0]!.pictures).toBe('later');
      w.clock.advanceMinutes(minutes);
      await run();
    }
    expect((await letters(orderId))[0]!.pictures).toBe('missing');
    mail.calls = [];
    w.clock.advanceMinutes(600);
    await run();
    expect(mail.made('pictures:')).toEqual([]);
  });

  it('does not promise a picture once the mailbox is no longer connected', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    mail.pictures = 'flaky';
    await pasted();
    await run();
    await disconnectMailbox(sam(), {}, { fetchImpl: (async () => Response.json({})) as unknown as typeof fetch });
    expect((await letters(orderId))[0]!.pictures).toBe('missing');
  });

  it('asks for it by what the text calls it when it is not listed, or the list is refused', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    await pasted({ unlisted: true });
    await run();
    expect(mail.made('download:')).toEqual(['download:a1', 'download:cid:ii_1']);
    mail.pictures = 'bad';
    mail.calls = [];
    writes({ html: answering(placed('ii_2', 'second.png')), attachments: [{ id: 'p2', name: 'second.png', body: await photo(2), cid: 'ii_2' }] });
    w.clock.advanceMinutes(2);
    await run();
    expect(mail.made('download:')).toEqual(['download:cid:ii_2']);
    expect((await letters(orderId)).map((e) => [e.pictures, e.ownText, e.attachments.map((a) => a.fileName)])).toEqual([
      [null, '[image: second.png]', ['second.png']],
      [null, '[image: bill.png]', ['letter.pdf', 'bill.png']],
    ]);
  });

  it('says that there is a picture when it is neither listed nor handed out', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    await pasted({ unlisted: true, body: 'refused' });
    await run();
    expect((await letters(orderId))[0]).toMatchObject({ pictures: 'missing', ownText: '[image]', attachments: [{ fileName: 'letter.pdf' }] });
    // Nothing is left to try.
    mail.calls = [];
    w.clock.advanceMinutes(600);
    await run();
    expect([mail.made('pictures:'), mail.made('download:')]).toEqual([[], []]);
  });

  it('tries again to fetch one that would not download, and then knows whether it is worth keeping', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    const message = writes({ html: answering(`${placed('ii_1', 'image')}${placed('ii_2', 'dot.png')}`), attachments: [{ id: 'p1', name: 'image', body: 'unreachable', cid: 'ii_1' }, { id: 'p2', name: 'dot.png', body: 'unreachable', size: 0, cid: 'ii_2' }] });
    await run();
    expect((await letters(orderId))[0]).toMatchObject({ ownText: '[image: image] [image: dot.png]', pictures: null, attachments: [{ fileName: 'image', available: false, hasPreview: false, skippedReason: expect.stringContaining('try again') }, { fileName: 'dot.png', available: false }] });
    message.attachments[0]!.body = await photo(1);
    message.attachments[1]!.body = await png(1);
    w.clock.advanceMinutes(6);
    mail.calls = [];
    expect((await run()).attachments).toBe(1);
    expect(mail.made('download:')).toEqual(['download:p1', 'download:p2']);
    expect((await letters(orderId))[0]).toMatchObject({ ownText: '[image: image.png]', attachments: [{ fileName: 'image.png', available: true, hasPreview: true, skippedReason: null }] });
  });
});

describe('a letter that was read before the CRM looked for pictures', () => {
  /** Puts a letter back to how it was stored at that time, and has it looked at again, as the update does. */
  async function asBefore(id: string) {
    const email = await db.emailMessage.findUniqueOrThrow({ where: { id } });
    await db.emailAttachment.deleteMany({ where: { messageId: id, contentId: { not: null } } });
    await db.emailMessage.update({ where: { id }, data: { bodyText: htmlToText(email.bodyHtml!), picturesDueAt: email.createdAt, picturesTries: 0 } });
  }

  it('gets its pictures in the next round, and nobody is told again', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    writes({ html: answering(placed('ii_1', 'bill.png')), attachments: [{ id: 'p1', name: 'bill.png', body: await photo(1), cid: 'ii_1' }] });
    await run();
    await asBefore((await letters(orderId))[0]!.id);
    const told = await db.notification.count();
    // Until then it reads as it did: nothing but what it quotes.
    expect((await letters(orderId))[0]).toMatchObject({ pictures: 'later', attachments: [], ownText: expect.stringContaining('Welcome to Bluven.') });

    w.clock.advanceMinutes(1);
    expect((await run()).attachments).toBe(1);
    const [email] = await letters(orderId);
    expect(email).toMatchObject({ ownText: '[image: bill.png]', pictures: null, attachments: [{ fileName: 'bill.png', hasPreview: true }] });
    expect(email!.bodyText).toContain('Welcome to Bluven.');
    expect(await db.notification.count()).toBe(told);
    // What is stored of the text stays as it was. The pages read the letter itself.
    expect((await db.emailMessage.findFirstOrThrow({ where: { direction: 'IN' } })).bodyText).not.toContain(pictureMark('bill.png'));
  });

  it('is settled without a request when its pictures are on the web, and has each picture once when two read it at the same time', async () => {
    const { orderId } = await orderAt(w, 'OPENED');
    await connect();
    writes({ subject: 'One', html: '<p>Hello</p><img src="https://tracker.example/p.gif">' });
    await run();
    await asBefore((await letters(orderId))[0]!.id);
    mail.calls = [];
    w.clock.advanceMinutes(1);
    await run();
    expect(mail.made('pictures:')).toEqual([]);
    expect((await letters(orderId))[0]).toMatchObject({ pictures: null, attachments: [] });

    writes({ subject: 'Two', html: answering(placed('ii_1', 'bill.png')), attachments: [{ id: 'p1', name: 'bill.png', body: await photo(1), cid: 'ii_1' }] });
    await run();
    await asBefore((await letters(orderId))[0]!.id);
    w.clock.advanceMinutes(1);
    await Promise.all([run(), run()]);
    expect((await letters(orderId))[0]!.attachments).toHaveLength(1);
  });
});

describe('mail to after-sales', () => {
  it('keeps the photo somebody sends who is on no record, and tells their logo by their address', async () => {
    const sue = await makeUser(['SUPPORT'], 'Sue Support');
    const support = new FakeMail(() => w.clock.current);
    support.account = { accountId: 'acc_support', primaryAddress: 'support@bluven.example', addresses: ['support@bluven.example'], displayName: '' };
    await connect(sue, support);
    const logo = await picture(200, 60, 2);
    const from = (address: string, subject: string, seed: number, body: Buffer) => support.add({ from: who(address, 'Tina Taylor'), to: [who('support@bluven.example')], subject, html: `<p>It shows an error:</p>${placed('ii_1', 'error.png')}${placed('logo', 'logo.png')}`, attachments: [{ id: `p${seed}`, name: 'error.png', body, cid: 'ii_1' }, { id: `l${seed}`, name: 'logo.png', body: logo, cid: 'logo' }] });
    from('tina@elsewhere.example', 'The inverter', 1, await photo(1));
    await run(support);
    w.clock.advanceMinutes(5);
    from('tina@elsewhere.example', 'Still the inverter', 2, await photo(2));
    from('tom@other.example', 'My inverter', 3, await photo(3));
    await run(support);
    const files = async (subject: string) => (await db.emailMessage.findFirstOrThrow({ where: { subject }, include: { attachments: { orderBy: { fileName: 'asc' } } } })).attachments.map((a) => a.fileName);
    expect([await files('The inverter'), await files('Still the inverter'), await files('My inverter')]).toEqual([['error.png', 'logo.png'], ['error.png'], ['error.png', 'logo.png']]);
    const request = await db.serviceRequest.findFirstOrThrow({ where: { subject: 'The inverter' } });
    expect((await getRequestMail(as(sue, w.clock), request.id)).at(-1)).toMatchObject({ ownText: 'It shows an error:\n[image: error.png] [image: logo.png]', attachments: [{ hasPreview: true }, { hasPreview: true }] });
  });
});
