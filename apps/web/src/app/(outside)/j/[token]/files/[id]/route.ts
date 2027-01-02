import { sendFile } from '@/lib/outside';

/** One of the files that this page lists. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; id: string }> }): Promise<Response> {
  const { token, id } = await params;
  return sendFile('ELECTRICIAN', request, token, id);
}
