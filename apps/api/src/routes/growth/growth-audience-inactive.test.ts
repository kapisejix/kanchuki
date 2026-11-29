// RC-212 — "inactive N days" must actually filter; it used to be a no-op.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@kanchuki/db', () => ({ prisma: { customer: { findMany } } }));

import { resolveAudienceCustomerIds } from './growth-campaigns/growth-campaigns-helpers.js';
import { buildAudienceWhere } from './growth-helpers.js';

const NOW = new Date('2026-11-29T00:00:00Z');
const CUTOFF = new Date('2026-09-30T00:00:00Z'); // NOW − 60 days
const inactiveOr = {
  OR: [{ last_visit_at: { lt: CUTOFF } }, { last_visit_at: null, created_at: { lt: CUTOFF } }],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  findMany.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('inactive_days audience filter', () => {
  it('buildAudienceWhere: last visit, or (no visit recorded) date added, before the cutoff', () => {
    expect(buildAudienceWhere({ inactive_days: 60 }, 'r1')).toMatchObject(inactiveOr);
  });

  it('buildAudienceWhere: no inactive_days → no activity clause', () => {
    expect(buildAudienceWhere({ all: true }, 'r1')).not.toHaveProperty('OR');
  });

  it('resolveAudienceCustomerIds sends the clause to the DB and returns what it finds', async () => {
    findMany.mockResolvedValue([{ id: 'old_1' }]);
    const ids = await resolveAudienceCustomerIds('r1', { all: true, inactive_days: 60 });
    expect(findMany.mock.calls[0]?.[0].where).toMatchObject({ consent_given: true, ...inactiveOr });
    expect(ids).toEqual(['old_1']);
  });
});
