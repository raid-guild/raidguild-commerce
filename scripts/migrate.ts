import { readFile } from 'node:fs/promises';
import { db } from '../src/lib/db';
const sql = await readFile(new URL('../sql/001_init.sql', import.meta.url), 'utf8');
await db().query(sql);
console.log('Database migrated');
await db().end();
