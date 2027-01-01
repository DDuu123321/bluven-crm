import { imageForShowing } from '@bluven/core';
import { openEmailAttachment } from '@bluven/integrations';
import { authenticate, errorResponse } from '@/lib/http';

/** The longest side of a preview, in pixels: twice what the pages show, for sharp screens. */
const PREVIEW = 640;

/** A small version of a picture somebody e-mailed. Same access rules as the picture itself; not logged. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  try {
    const file = await openEmailAttachment(auth.ctx, { attachmentId: id, purpose: 'preview' });
    const picture = await imageForShowing(file.storageKey, file.mimeType, PREVIEW);
    if (!picture) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(picture), {
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(picture.length),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
