import { sendPaper } from '@/lib/outside';

/** One of the makers' papers that this page lists. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; id: string }> }): Promise<Response> {
  const { token, id } = await params;
  return sendPaper('ELECTRICIAN', request, token, id);
}
