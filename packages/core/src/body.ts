/**
 * Reads a request body as text while enforcing a size limit, whether or not Content-Length was
 * sent. Returns null when the body is larger than the limit; the rest is then never read into
 * memory. Web frameworks put no limit on the body of a plain HTTP handler, so every endpoint that
 * takes a body from outside (lead intake, webhooks) reads it through this.
 */
export async function readTextBody(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Reads a multipart form while enforcing a size limit, whether or not Content-Length was sent.
 * A proxy in front of the application may pass a body on in pieces without saying how long it
 * is; such a form is read with a meter, and is as good as one that came with its length.
 * Returns 'too-large' when the body is larger than the limit (the rest is then never read into
 * memory) and 'empty' when there is no body.
 */
export async function readFormBody(request: Request, maxBytes: number): Promise<FormData | 'too-large' | 'empty'> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isFinite(length) || length <= 0) return 'empty';
    if (length > maxBytes) return 'too-large';
    return request.formData();
  }
  if (!request.body) return 'empty';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return 'too-large';
    }
    chunks.push(value);
  }
  if (size === 0) return 'empty';
  // Taken apart by the same code as a form that came with its length: only the reading differs.
  return new Response(Buffer.concat(chunks), { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData();
}

/**
 * Whether an error says that the sender went away while the body of a request was still arriving:
 * the page was closed, the network dropped, or the upload took longer than the web server waits.
 * Node reports the three the same way. It happens every day where photos are sent from a phone,
 * and it is not a fault of the application.
 */
export function bodyWasCutOff(e: unknown): boolean {
  return e instanceof Error && e.message === 'aborted' && (e as { code?: unknown }).code === 'ECONNRESET';
}
