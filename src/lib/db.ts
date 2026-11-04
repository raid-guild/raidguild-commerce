import { Pool, type PoolClient } from 'pg';
let pool: Pool | undefined;
export function db(): Pool {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  return pool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
}
export async function tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try { await client.query('BEGIN'); const value = await fn(client); await client.query('COMMIT'); return value; }
  catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
}
export type Sql = Pick<PoolClient, 'query'>;
