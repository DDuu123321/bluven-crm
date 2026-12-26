import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetConfigCache } from '@bluven/core';
import { as, resetDb, testDb } from '../../core/test/helpers';
import { makeWorld, type World } from '../../core/test/setup-order';
import { FakeMail } from './fake-mail';
import { MAX_SIGNATURE_CHARS, ZohoMailClient, connectMailbox, getOwnSignature, setOwnSignature, signatureOf, takeSignatureFromMailbox } from '../src';

const db = testDb();
let w: World;
let mail: FakeMail;
const sam = () => as(w.sam, w.clock);
const P = '<p style="margin:0 0 12px">';

async function connect() {
  const fetchImpl = (async () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'Bearer' })) as unknown as typeof fetch;
  await connectMailbox(sam(), { code: 'code-1' }, { fetchImpl, apiWithToken: () => mail });
}
const take = () => takeSignatureFromMailbox(sam(), { apiFor: () => mail });

beforeAll(() => {
  process.env.ZOHO_CLIENT_ID = 'client-id';
  process.env.ZOHO_CLIENT_SECRET = 'client-secret';
  process.env.APP_URL = 'https://crm.example.test';
  resetConfigCache();
});

beforeEach(async () => {
  await resetDb();
  w = await makeWorld();
  mail = new FakeMail(() => w.clock.current);
});

describe('a person’s signature', () => {
  it('is theirs to set, kept cleaned, and taken away by leaving it empty', async () => {
    expect(await getOwnSignature(sam())).toBe('');
    const { signature } = await setOwnSignature(sam(), { html: '<p><strong>Sam Sales</strong></p><p>Solar consultant<script>alert(1)</script></p><p><a href="https://bluven.example">bluven.example</a></p>' });
    expect(signature).toBe(`${P}<strong>Sam Sales</strong><br>Solar consultant<br><a href="https://bluven.example">bluven.example</a></p>`);
    expect(await getOwnSignature(sam())).toBe(signature);
    // Nobody else's changed, and nobody else's is read.
    expect(await getOwnSignature(as(w.alex, w.clock))).toBe('');
    expect(await signatureOf(db, w.sam.id)).toBe(signature);

    await expect(setOwnSignature(sam(), { html: `<p>${'x'.repeat(MAX_SIGNATURE_CHARS + 1)}</p>` })).rejects.toMatchObject({ fieldErrors: { signature: 'Use at most 2,000 characters.' } });
    await expect(setOwnSignature(sam(), { html: 'x'.repeat(500_001) })).rejects.toMatchObject({ fieldErrors: { signature: expect.any(String) } });
    expect(await getOwnSignature(sam())).toBe(signature);

    expect(await setOwnSignature(sam(), { html: '<p></p>' })).toEqual({ signature: '' });
    expect((await db.user.findUniqueOrThrow({ where: { id: w.sam.id } })).emailSignature).toBeNull();
  });

  it('can be taken over from the mailbox: the first one that holds text, without its pictures', async () => {
    await expect(take()).rejects.toThrow('No mailbox is connected.');
    await connect();
    await expect(take()).rejects.toThrow('There is no signature in Zoho Mail. Write it here.');

    mail.signatures = [
      { id: '1', name: 'Logo', content: '<div><img src="/zm/ImageSignature?fileName=logo.png"></div>', position: 0 },
      { id: '2', name: 'Work', content: '<div><b>Sam Sales</b><br></div><div>Solar consultant</div><div><img src="/zm/ImageSignature?fileName=logo.png"></div>', position: 1 },
      { id: '3', name: 'Short', content: 'Sam', position: 2 },
    ];
    expect(await take()).toEqual({ signature: `${P}<strong>Sam Sales</strong><br>Solar consultant</p>`, name: 'Work', others: 1 });
    expect(await getOwnSignature(sam())).toBe(`${P}<strong>Sam Sales</strong><br>Solar consultant</p>`);

    mail.signatures = [mail.signatures[0]!];
    await expect(take()).rejects.toThrow('The signature in Zoho Mail holds no text, only pictures. Write it here.');
    // What was there stays when nothing could be taken.
    expect(await getOwnSignature(sam())).toContain('Solar consultant');
  });

  it('leaves the mailbox as it is when the mail service will not hand the signature out', async () => {
    await connect();
    await setOwnSignature(sam(), { html: '<p>Sam</p>' });
    mail.authFailed = true;
    await expect(take()).rejects.toThrow('Zoho Mail did not allow the CRM to read the signature. Write it here.');
    mail.authFailed = false;
    mail.down = true;
    await expect(take()).rejects.toThrow('Zoho Mail did not hand out the signature. Try again in a moment, or write it here.');
    const account = await db.emailAccount.findUniqueOrThrow({ where: { userId: w.sam.id } });
    expect(account.needsReconnect).toBe(false);
    expect(await getOwnSignature(sam())).toBe(`${P}Sam</p>`);

    await db.emailAccount.update({ where: { id: account.id }, data: { needsReconnect: true } });
    mail.down = false;
    await expect(take()).rejects.toThrow('Your mailbox has to be connected again first.');
  });

  it('is read from Zoho in the order the person keeps them there', async () => {
    const asked: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      asked.push(new URL(String(input)).pathname);
      return Response.json({
        status: { code: 200, description: 'success' },
        data: [
          { id: '2442552000000167007', name: 'Second', signatureType: 'USER_SIGNATURE', position: 1, content: 'Regards, Sam.' },
          { id: 2442552000000167001, name: 'First', signatureType: 'USER_SIGNATURE', position: 0, content: '<div>Sam Sales<br /></div>' },
          { id: '3', name: 'Empty', position: 2, content: '  ' },
          { id: '4', name: 'No content', position: 3 },
        ],
      });
    }) as typeof fetch;
    const client = new ZohoMailClient({ mailUrl: 'https://mail.zoho.com.au/', fetchImpl, accessToken: async () => 't' });
    expect((await client.listSignatures()).map((s) => [s.name, s.content, s.position])).toEqual([
      ['First', '<div>Sam Sales<br /></div>', 0],
      ['Second', 'Regards, Sam.', 1],
    ]);
    expect(asked).toEqual(['/api/accounts/signature']);
  });
});
