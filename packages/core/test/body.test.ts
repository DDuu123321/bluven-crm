import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { describe, expect, it } from 'vitest';
import { bodyWasCutOff, readFormBody, readTextBody } from '../src';

const MB = 1024 * 1024;

function streamed(chunks: () => Uint8Array | null): { request: Request; pulled: () => number } {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks();
      if (next === null) controller.close();
      else {
        pulled++;
        controller.enqueue(next);
      }
    },
  });
  return { request: new Request('http://crm.test/hook', { method: 'POST', body, duplex: 'half' } as RequestInit), pulled: () => pulled };
}

describe('reading a body from outside', () => {
  it('returns the text of a body within the limit', async () => {
    const request = new Request('http://crm.test/hook', { method: 'POST', body: JSON.stringify({ hello: 'wörld' }) });
    expect(await readTextBody(request, MB)).toBe('{"hello":"wörld"}');
    expect(await readTextBody(new Request('http://crm.test/hook', { method: 'POST' }), MB)).toBe('');
  });

  it('refuses a declared length over the limit without reading anything', async () => {
    const { request, pulled } = streamed(() => new Uint8Array(1024));
    request.headers.set('content-length', String(5 * MB));
    expect(await readTextBody(request, MB)).toBeNull();
    expect(pulled()).toBeLessThanOrEqual(1);
  });

  it('stops reading an undeclared, endless body at the limit instead of collecting it', async () => {
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    const { request, pulled } = streamed(() => chunk); // never ends
    expect(await readTextBody(request, MB)).toBeNull();
    // About 16 chunks make up the megabyte; a few more may have been read ahead. Not hundreds.
    expect(pulled()).toBeLessThan(40);
  });

  it('accepts a streamed body that stays within the limit', async () => {
    let left = 3;
    const { request } = streamed(() => (left-- > 0 ? new TextEncoder().encode('abc') : null));
    expect(await readTextBody(request, MB)).toBe('abcabcabc');
  });
});

describe('reading a form with attachments', () => {
  const BOUNDARY = 'crm-test-boundary';
  const TYPE = `multipart/form-data; boundary=${BOUNDARY}`;
  /** A form with one field and one file, as the bytes a browser would send. */
  function formBytes(fileSize: number): Uint8Array {
    const head = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="title"\r\n\r\nOption A\r\n--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="quote.pdf"\r\nContent-Type: application/pdf\r\n\r\n`;
    return Buffer.concat([Buffer.from(head), Buffer.alloc(fileSize, 0x51), Buffer.from(`\r\n--${BOUNDARY}--\r\n`)]);
  }
  /** The same bytes sent in pieces with no Content-Length, the way a proxy may pass a body on. */
  function inPieces(bytes: Uint8Array, piece = 16 * 1024): { request: Request; pulled: () => number } {
    let at = 0;
    const sent = streamed(() => (at < bytes.byteLength ? bytes.subarray(at, (at += piece)) : null));
    sent.request.headers.set('content-type', TYPE);
    return sent;
  }
  const whole = (bytes: Uint8Array, length = bytes.byteLength) => new Request('http://crm.test/form', { method: 'POST', body: bytes, headers: { 'content-type': TYPE, 'content-length': String(length) } });

  it('reads a form that says how long it is', async () => {
    const form = await readFormBody(whole(formBytes(3_000)), MB);
    expect(form).toBeInstanceOf(FormData);
    expect((form as FormData).get('title')).toBe('Option A');
    expect(((form as FormData).get('file') as File).size).toBe(3_000);
  });

  it('reads the same form when it comes in pieces without its length', async () => {
    const { request } = inPieces(formBytes(300_000));
    expect(request.headers.get('content-length')).toBeNull();
    const form = await readFormBody(request, MB);
    expect(form).toBeInstanceOf(FormData);
    expect((form as FormData).get('title')).toBe('Option A');
    const file = (form as FormData).get('file') as File;
    expect([file.name, file.type, file.size]).toEqual(['quote.pdf', 'application/pdf', 300_000]);
    expect(new Uint8Array(await file.arrayBuffer()).every((byte) => byte === 0x51)).toBe(true);
  });

  it('refuses a declared length over the limit without reading anything, and a form with nothing in it', async () => {
    const { request, pulled } = streamed(() => new Uint8Array(1024));
    request.headers.set('content-type', TYPE);
    request.headers.set('content-length', String(5 * MB));
    expect(await readFormBody(request, MB)).toBe('too-large');
    expect(pulled()).toBeLessThanOrEqual(1);
    expect(await readFormBody(new Request('http://crm.test/form', { method: 'POST', headers: { 'content-type': TYPE, 'content-length': '0' } }), MB)).toBe('empty');
    expect(await readFormBody(new Request('http://crm.test/form', { method: 'POST', headers: { 'content-type': TYPE } }), MB)).toBe('empty');
    let done = false;
    const nothing = streamed(() => (done ? null : ((done = true), new Uint8Array(0))));
    nothing.request.headers.set('content-type', TYPE);
    expect(await readFormBody(nothing.request, MB)).toBe('empty');
  });

  it('stops reading a form without a length at the limit instead of collecting it', async () => {
    const over = inPieces(formBytes(3 * MB), 64 * 1024);
    expect(await readFormBody(over.request, MB)).toBe('too-large');
    // About 16 pieces make up the megabyte; a few more may have been read ahead. Not all 48.
    expect(over.pulled()).toBeLessThan(40);
    // A form of exactly the limit is read; with one byte more than the limit allows it is not.
    const exact = formBytes(1_000);
    expect(await readFormBody(inPieces(exact).request, exact.byteLength)).toBeInstanceOf(FormData);
    expect(await readFormBody(inPieces(exact).request, exact.byteLength - 1)).toBe('too-large');
  });
});

describe('a request whose sender goes away half way', () => {
  it('is recognised by the error Node gives for it, and nothing else is', () => {
    expect(bodyWasCutOff(Object.assign(new Error('aborted'), { code: 'ECONNRESET' }))).toBe(true);
    // A connection of our own that was reset, to the database or to another service, is a fault to look at.
    expect(bodyWasCutOff(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))).toBe(false);
    expect(bodyWasCutOff(new Error('aborted'))).toBe(false);
    expect(bodyWasCutOff({ message: 'aborted', code: 'ECONNRESET' })).toBe(false);
    expect(bodyWasCutOff(null)).toBe(false);
  });

  it('is what reading the body fails with when the connection closes before the end', async () => {
    let firstPiece!: () => void;
    const arrived = new Promise<void>((resolve) => (firstPiece = resolve));
    let settle!: (outcome: unknown) => void;
    const outcome = new Promise<unknown>((resolve) => (settle = resolve));
    const server = http.createServer((req) => {
      // The way a route handler gets a body: as a web stream, read as a Node stream again.
      const body = Readable.fromWeb(Readable.toWeb(req));
      const sink = new Writable({
        write(_chunk, _encoding, done) {
          firstPiece();
          done();
        },
      });
      pipeline(body, sink).then(() => settle('read to the end'), settle);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const request = http.request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, method: 'PUT', headers: { 'content-length': 1000 } });
      request.on('error', () => undefined);
      request.write(Buffer.alloc(100));
      await arrived;
      request.destroy();
      expect(bodyWasCutOff(await outcome)).toBe(true);
    } finally {
      server.close();
    }
  });
});
