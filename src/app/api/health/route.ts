import { db, healthySchema } from '@/lib/db';
import { appMode, catalogProvider } from '@/lib/config';
export const runtime = 'nodejs';
export async function GET() {
  try {
    appMode(); catalogProvider();
    if (!healthySchema()) throw new Error('Schema migration is missing');
    db().query('SELECT 1');
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
