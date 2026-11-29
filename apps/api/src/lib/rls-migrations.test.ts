// RC-231 — every table must have ROW LEVEL SECURITY enabled by the migrations
// themselves, not only on the live database.
//
// Bug-hunt #21: 38 tables had RLS switched on by hand in the live Supabase
// project but never in a migration (099 and 119 left it out on purpose, before
// 136 gave the backend roles a policy on each). A database rebuilt from the
// migrations — a branch, staging, disaster recovery — would have shipped those
// tables wide open to the anon key, referral_payout_accounts' bank details
// included. Migration 173 closes the gap; this test stops it reopening.
//
// The rule is per table: the newest migration that ENABLEs RLS on it must come
// no earlier than the newest one that CREATEs it. "Enabled somewhere in history"
// is not enough — try_on_jobs was enabled in 003/010, dropped in 082 and
// recreated without RLS in 119, and a plain grep counts it as covered.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const MIGRATIONS_DIR = join(REPO_ROOT, 'packages/db/prisma/migrations');
const SCHEMA = join(REPO_ROOT, 'packages/db/prisma/schema.prisma');

const ID = String.raw`(?:"?public"?\.)?"?([A-Za-z_][A-Za-z0-9_]*)"?`;
const CREATE_RE = new RegExp(String.raw`CREATE TABLE\s+(?:IF NOT EXISTS\s+)?${ID}`, 'gi');
const DROP_RE = new RegExp(String.raw`DROP TABLE\s+(?:IF EXISTS\s+)?${ID}`, 'gi');
const ENABLE_RE = new RegExp(
  String.raw`ALTER TABLE\s+(?:IF EXISTS\s+)?${ID}\s+ENABLE ROW LEVEL SECURITY`,
  'gi',
);
/** `FOREACH t IN ARRAY ARRAY['a','b']` or a `tables constant text[] := ARRAY[...]`. */
const ARRAY_RE = /ARRAY\s*\[([^\]]*)\]/gi;
/** The loop form: `EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t)`. */
const LOOP_ENABLE_RE = /format\(\s*'ALTER TABLE %I ENABLE ROW LEVEL SECURITY'/i;

type Index = Map<string, number>;

function scanMigrations() {
  const created: Index = new Map();
  const dropped: Index = new Map();
  const enabled: Index = new Map();
  const dirs = readdirSync(MIGRATIONS_DIR)
    .filter((d) => d !== 'migration_lock.toml')
    .sort();
  dirs.forEach((dir, i) => {
    const sql = readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8').replace(
      /--[^\n]*/g,
      '',
    );
    for (const m of sql.matchAll(CREATE_RE)) if (m[1]) created.set(m[1], i);
    for (const m of sql.matchAll(DROP_RE)) if (m[1]) dropped.set(m[1], i);
    for (const m of sql.matchAll(ENABLE_RE)) if (m[1]) enabled.set(m[1], i);
    if (LOOP_ENABLE_RE.test(sql)) {
      for (const arr of sql.matchAll(ARRAY_RE)) {
        for (const m of (arr[1] ?? '').matchAll(/'([A-Za-z_][A-Za-z0-9_]*)'/g)) {
          if (m[1]) enabled.set(m[1], i);
        }
      }
    }
  });
  return { created, dropped, enabled, dirs };
}

const { created, dropped, enabled, dirs } = scanMigrations();

/** Model → table (@@map, else the model name), from the schema. */
const SCHEMA_TABLES: string[] = [
  ...readFileSync(SCHEMA, 'utf8').matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm),
].map((m) => m[2]?.match(/@@map\("([^"]+)"\)/)?.[1] ?? m[1] ?? '');

/** Tables that exist after the last migration: created and not dropped since. */
const LIVE_TABLES: string[] = [...created.keys()]
  .filter((t) => (dropped.get(t) ?? -1) < (created.get(t) ?? -1))
  .sort();

describe('RC-231 — every table has RLS enabled in the migrations', () => {
  it('derives the sets it guards (cannot pass vacuously)', () => {
    expect(dirs.length).toBeGreaterThanOrEqual(170);
    expect(SCHEMA_TABLES.length).toBeGreaterThanOrEqual(90);
    expect(LIVE_TABLES.length).toBeGreaterThanOrEqual(90);
    expect(enabled.size).toBeGreaterThanOrEqual(80);
    // the loop form is read: 129 enables these through FOREACH/EXECUTE format
    expect(enabled.has('scheduled_posts')).toBe(true);
  });

  it('every schema model has a CREATE TABLE in the migrations', () => {
    expect(SCHEMA_TABLES.filter((t) => !LIVE_TABLES.includes(t))).toEqual([]);
  });

  it('sees a drop-and-recreate as losing RLS (try_on_jobs, 082 → 119)', () => {
    const idx = (prefix: string) => dirs.findIndex((d) => d.startsWith(prefix));
    expect(dropped.get('try_on_jobs')).toBe(idx('082_'));
    expect(created.get('try_on_jobs')).toBe(idx('119_'));
  });

  it('enables RLS on every table at or after its last CREATE TABLE', () => {
    const missing = LIVE_TABLES.filter(
      (t) => (enabled.get(t) ?? -1) < (created.get(t) ?? Number.POSITIVE_INFINITY),
    );
    expect(
      missing,
      'These tables are created by a migration but no later migration enables ROW LEVEL SECURITY on them. A database rebuilt from migrations would expose them to the anon key. Add `ALTER TABLE "<t>" ENABLE ROW LEVEL SECURITY` (plus the backend_roles_full_access policy, see 136) in the same migration that creates the table.',
    ).toEqual([]);
  });
});
