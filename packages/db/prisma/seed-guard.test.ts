// RC-209 — seed.ts wipes core tables; it must refuse any non-local database.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertSeedTargetIsLocal } from './seed-guard';

const url = (host: string) => `postgresql://ci:ci@${host}:5432/ci_db_unused`;

describe('assertSeedTargetIsLocal', () => {
  it.each(['localhost', '127.0.0.1', '[::1]', 'postgres', 'db'])('allows local host %s', (host) => {
    expect(() => assertSeedTargetIsLocal({ DATABASE_URL: url(host) })).not.toThrow();
  });

  it.each([
    'aws-0-ap-south-1.pooler.supabase.com',
    'db.example.supabase.co',
    'postgres.railway.internal',
    'localhost.evil.com',
  ])('refuses remote host %s', (host) => {
    expect(() => assertSeedTargetIsLocal({ DATABASE_URL: url(host) })).toThrow(/Refusing to seed/);
  });

  it('refuses when NODE_ENV is production, even on localhost', () => {
    expect(() =>
      assertSeedTargetIsLocal({ DATABASE_URL: url('localhost'), NODE_ENV: 'production' }),
    ).toThrow(/Refusing to seed/);
  });

  // seed.ts runs main() on import, so check its source: the guard must run
  // before the first deleteMany.
  it('seed.ts calls the guard before any deleteMany', () => {
    const src = readFileSync(fileURLToPath(new URL('./seed.ts', import.meta.url)), 'utf8');
    const guard = src.indexOf('assertSeedTargetIsLocal()');
    expect(guard).toBeGreaterThan(-1);
    // regex, not a string literal: scripts/check-delete-guard.sh greps for a bare call.
    expect(guard).toBeLessThan(src.search(/\.deleteMany\(/));
  });

  it('refuses a missing or unparseable DATABASE_URL', () => {
    expect(() => assertSeedTargetIsLocal({})).toThrow(/Refusing to seed/);
    expect(() => assertSeedTargetIsLocal({ DATABASE_URL: 'not a url' })).toThrow(
      /Refusing to seed/,
    );
  });
});
