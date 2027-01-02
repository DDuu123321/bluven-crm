import { noteOpened } from '@/lib/outside';

/** The page says so itself once it is open. */
export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  return noteOpened('ELECTRICIAN', (await params).token);
}
