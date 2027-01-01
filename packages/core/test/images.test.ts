import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { getStorage, imageForShowing, imageSize, withExtension } from '../src';
import { pdf, photo, resetDb, stream } from './helpers';

beforeEach(async () => {
  await resetDb();
});

/** Puts a file where the CRM keeps them. */
async function keep(key: string, content: Buffer): Promise<string> {
  const temp = await getStorage().writeTemp(stream(content), 10_000_000);
  await getStorage().commit(temp.tempPath, key);
  return key;
}

describe('a stored picture', () => {
  it('is measured, when it is of a kind the pages show', async () => {
    const path = join(getStorage().root, 'measured');
    writeFileSync(path, await photo(1));
    expect(await imageSize(path, 'image/png')).toEqual({ width: 300, height: 300 });
    // A kind the pages do not show, and something that only says it is a picture.
    expect(await imageSize(path, 'image/heic')).toBeNull();
    writeFileSync(path, pdf('not a picture'));
    expect(await imageSize(path, 'image/png')).toBeNull();
  });

  it('is made smaller for a page, and turned the way it was taken', async () => {
    // A telephone writes down which way is up instead of turning the picture.
    const taken = await sharp({ create: { width: 800, height: 400, channels: 3, background: { r: 200, g: 120, b: 40 } } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const shown = await imageForShowing(await keep('mail/c/m/taken.jpg', taken), 'image/jpeg', 200);
    expect(await sharp(shown!).metadata()).toMatchObject({ format: 'webp', width: 100, height: 200 });
    // A small one stays as large as it is.
    expect(await sharp((await imageForShowing('mail/c/m/taken.jpg', 'image/jpeg', 5_000))!).metadata()).toMatchObject({ width: 400, height: 800 });
    expect(await imageForShowing(await keep('mail/c/m/bill.pdf', pdf('bill')), 'application/pdf', 200)).toBeNull();
    expect(await imageForShowing('mail/c/m/bill.pdf', 'image/png', 200)).toBeNull();
    expect(await imageForShowing('mail/c/m/gone.png', 'image/png', 200)).toBeNull();
  });
});

describe('the name of a file', () => {
  it('gets the extension of its type when it has none', () => {
    expect([withExtension('image', 'image/png'), withExtension('IMG_1', 'image/jpeg'), withExtension('bill', 'application/pdf')]).toEqual(['image.png', 'IMG_1.jpg', 'bill.pdf']);
    expect([withExtension('photo.JPG', 'image/png'), withExtension('notes', 'application/octet-stream')]).toEqual(['photo.JPG', 'notes']);
  });
});
