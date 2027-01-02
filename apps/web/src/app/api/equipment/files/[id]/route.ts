import { INLINE_SAFE_TYPES, openEquipmentFile } from '@bluven/core';
import { authenticate, errorResponse } from '@/lib/http';
import { serveFile } from '@/lib/serve-file';

/** Sends a paper of the maker's that was filed with a catalogue entry. Add ?download=1 to force a download. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const download = new URL(request.url).searchParams.get('download') === '1';
  try {
    const file = await openEquipmentFile(auth.ctx, id);
    const safe = INLINE_SAFE_TYPES.has(file.mimeType);
    return await serveFile(request, { storageKey: file.storageKey, fileName: file.fileName, contentType: safe || download ? file.mimeType : 'application/octet-stream', inline: safe && !download });
  } catch (e) {
    return errorResponse(e);
  }
}
