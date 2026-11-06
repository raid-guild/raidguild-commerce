import { db, migrate } from '../src/lib/db';
migrate();
console.log('SQLite schema migrated');
db().end();
