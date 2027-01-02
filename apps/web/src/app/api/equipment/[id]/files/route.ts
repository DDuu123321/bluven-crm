import { FileTooLargeError, addEquipmentFile, cleanupStaged, getConfig, stageUpload, type StagedFile } from '@bluven/core';
import { authenticate, bodyStream, errorResponse, json } from '@/lib/http';

/** Files a paper of the maker's with a catalogue entry. The file is the raw request body, as for an order's documents. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const { id } = await params;
  const url = new URL(request.url);
  let staged: StagedFile | null = null;
  try {
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (declared > getConfig().maxUploadBytes) throw new FileTooLargeError(getConfig().maxUploadBytes);
    staged = await stageUpload(bodyStream(request), url.searchParams.get('name') ?? 'file');
    const file = await addEquipmentFile(auth.ctx, { equipmentId: id, kind: url.searchParams.get('kind') ?? '', file: staged });
    return json({ ok: true, data: { id: file.id } });
  } catch (e) {
    return errorResponse(e);
  } finally {
    if (staged) await cleanupStaged(staged);
  }
}
