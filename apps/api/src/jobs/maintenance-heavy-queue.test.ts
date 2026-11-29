// RC-224: every maintenance cron shared one concurrency-1 queue, so a long backup/compress run
// held the 5-min schedule-publish-tick, GST invoices and reel-finish behind it. Heavy batch jobs
// now run on their own queue. Source pin: jobs/index.ts starts real BullMQ workers (needs Redis).
import { readFileSync } from 'node:fs';
import { QUEUES } from '@kanchuki/shared';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
const rewatermark = readFileSync(
  new URL('./rewatermark-showcase-designs.ts', import.meta.url),
  'utf8',
);

const HEAVY = [
  'backup-database',
  'compress-r2-images',
  'measure-r2-storage',
  'catalog-daily-full-sync',
  'embedding-backfill',
  'color-family-backfill',
  'backfill-missing-ai-fields',
  'purge-soft-deleted',
  'rewatermark-showcase-designs',
  'generate-ken-burns-video',
];

const producer = (code: string, name: string) => {
  const fn = code.slice(code.indexOf(`export async function ${name}`));
  return fn.slice(0, fn.indexOf('\n}'));
};

describe('maintenance heavy queue (RC-224)', () => {
  it('has its own queue name', () => {
    expect(QUEUES.MAINTENANCE_HEAVY).toBe('kanchuki-maintenance-heavy');
  });

  it('lists exactly the heavy batch jobs', () => {
    const list = src.slice(src.indexOf('HEAVY_MAINTENANCE_JOBS = new Set(['));
    const names = [...list.slice(0, list.indexOf(']')).matchAll(/'([a-z0-9-]+)'/g)].map(
      (m) => m[1],
    );
    expect(names.sort()).toEqual([...HEAVY].sort());
  });

  it('runs a worker on each queue with the same processor', () => {
    expect(src).toMatch(/new Worker\(QUEUES\.MAINTENANCE, runMaintenanceJob,/);
    expect(src).toMatch(/new Worker\(QUEUES\.MAINTENANCE_HEAVY, runMaintenanceJob,/);
  });

  it('routes crons by name and prunes moved names off the light queue', () => {
    expect(src).toContain('(heavy ? getMaintenanceHeavyQueue() : getMaintenanceQueue()).add(name');
    expect(src).toMatch(/pruneStaleRepeatables\(getMaintenanceHeavyQueue\(\), heavyCrons\)/);
    expect(src).toMatch(
      /pruneStaleRepeatables\(\s*getMaintenanceQueue\(\),[\s\S]{0,160}HEAVY_MAINTENANCE_JOBS/,
    );
  });

  it('heavy producers enqueue on the heavy queue', () => {
    for (const fn of ['addCompressR2ImagesJob', 'addMeasureR2StorageJob', 'addKenBurnsVideoJob']) {
      expect(producer(src, fn)).toContain('getMaintenanceHeavyQueue()');
    }
    expect(producer(rewatermark, 'addRewatermarkShowcaseDesignsJob')).toContain(
      'getMaintenanceHeavyQueue()',
    );
  });
});
