import Database from 'better-sqlite3';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {RAIDGUILD_FEATURE_IDS,storePreset} from './store-presets';

export type Row = Record<string, any>;
export type QueryResult = { rows: Row[]; rowCount: number };
export type Sql = { query(statement: string, params?: unknown[]): QueryResult };
const jsonColumns = new Set(['body', 'lines', 'payload', 'response', 'detail', 'scopes', 'snapshot', 'evidence', 'product_snapshot', 'variant_map', 'review_checklist']);
let connection: Database.Database | undefined;

function location(): string {
  const configured = process.env.SQLITE_PATH || './data/commerce.sqlite';
  const path = resolve(configured);
  if (process.env.NODE_ENV === 'production' && !isAbsolute(configured)) throw new Error('Production SQLITE_PATH must be absolute');
  if (process.env.RAILWAY_ENVIRONMENT_ID) {
    const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
    if (!mount || !isAbsolute(mount) || !path.startsWith(resolve(mount) + sep)) throw new Error('SQLITE_PATH must be inside the Railway volume');
  }
  return path;
}

function open(): Database.Database {
  if (connection) return connection;
  const path = location();
  mkdirSync(dirname(path), { recursive: true });
  const database = new Database(path, { timeout: 5000 });
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');
  database.pragma('busy_timeout = 5000');
  database.pragma('synchronous = FULL');
  connection = database;
  return database;
}

function decode(row: Row): Row {
  for (const [key, value] of Object.entries(row)) if (jsonColumns.has(key) && typeof value === 'string') row[key] = JSON.parse(value);
  return row;
}

export function db(): Sql & { end(): void; raw(): Database.Database } {
  return {
    query(statement, params = []) {
      const prepared = open().prepare(statement);
      const values = params.map(value => value === undefined ? null : typeof value === 'boolean' ? Number(value) : Array.isArray(value) || (value && typeof value === 'object') ? JSON.stringify(value) : value);
      const bindings = Object.fromEntries(values.map((value, index) => [String(index + 1), value]));
      if (prepared.reader) { const rows = prepared.all(bindings).map(row => decode(row as Row)); return { rows, rowCount: rows.length }; }
      const result = prepared.run(bindings);
      return { rows: [], rowCount: result.changes };
    },
    end() { connection?.close(); connection = undefined; },
    raw() { return open(); },
  };
}

export function tx<T>(fn: (sql: Sql) => T): T {
  const database = open();
  return database.transaction(() => {
    const value = fn(db());
    if (value && typeof (value as any).then === 'function') throw new Error('Async SQLite transaction callback is forbidden');
    return value;
  }).immediate();
}

export function migrate(): void {
  const database = open();
  database.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP));');
  const sql = readFileSync(fileURLToPath(new URL('../../sql/001_sqlite.sql', import.meta.url)), 'utf8');
  database.transaction(() => {
    const applied = database.prepare('SELECT 1 FROM schema_migrations WHERE version = 1').get();
    if (!applied) { database.exec(sql); database.prepare('INSERT INTO schema_migrations(version) VALUES(1)').run(); }
    const second = database.prepare('SELECT 1 FROM schema_migrations WHERE version = 2').get();
    if (!second) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/002_pricing.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(2)').run();
    }
    const third = database.prepare('SELECT 1 FROM schema_migrations WHERE version = 3').get();
    if (!third) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/003_checkout_ledger.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(3)').run();
    }
    const fourth = database.prepare('SELECT 1 FROM schema_migrations WHERE version = 4').get();
    if (!fourth) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/004_physical_test_checkout.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(4)').run();
    }
    const fifth = database.prepare('SELECT 1 FROM schema_migrations WHERE version = 5').get();
    if (!fifth) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/005_settlement_fee_basis.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(5)').run();
    }
    const sixth = database.prepare('SELECT 1 FROM schema_migrations WHERE version = 6').get();
    if (!sixth) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/006_creator_workflow.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(6)').run();
    }
    const seventh = database.prepare('SELECT 1 FROM schema_migrations WHERE version = 7').get();
    if (!seventh) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/007_physical_discount.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(7)').run();
    }
    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 8').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/008_collectibles.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(8)').run();
    }

    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 9').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/009_collectible_immutability.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(9)').run();
    }

    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 10').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/010_storefront_features.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO storefront_feature_state(id,initialized,revision) VALUES(1,1,1)').run();
      if(storePreset().id==='raidguild')for(const [index,productId] of (process.env.CATALOG_PROVIDER==='shopify'?RAIDGUILD_FEATURE_IDS:['demo_hoodie','demo_field-guide','demo_pint-glass']).entries())database.prepare('INSERT INTO storefront_feature_slots(position,product_id) VALUES(?,?)').run(index+1,productId);
      database.prepare('INSERT INTO schema_migrations(version) VALUES(10)').run();
    }

    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 11').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/011_dune_access.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(11)').run();
    }
    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 12').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/012_member_contributions.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(12)').run();
    }
    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 13').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/013_live_physical_checkout.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(13)').run();
    }
    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 14').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/014_live_member_contributions.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(14)').run();
    }
    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 15').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/015_member_contribution_capture_evidence.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(15)').run();
    }
    if (!database.prepare('SELECT 1 FROM schema_migrations WHERE version = 16').get()) {
      database.exec(readFileSync(fileURLToPath(new URL('../../sql/016_cookiejar_supporter.sql', import.meta.url)), 'utf8'));
      database.prepare('INSERT INTO schema_migrations(version) VALUES(16)').run();
    }

  }).immediate();
}

export function healthySchema(): boolean {
  return Boolean(open().prepare('SELECT 1 FROM schema_migrations WHERE version = 16').get());
}
