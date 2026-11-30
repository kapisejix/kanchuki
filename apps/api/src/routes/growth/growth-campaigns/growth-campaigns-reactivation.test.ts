import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../../plugins/error-handler.js';

// /reactivation-suggestions is on the manager allowlist on the strength of
// "ids + counts only". Pin that: a phone in this response is a PII leak.
const findMany = vi.hoisted(() => vi.fn());
vi.mock('@kanchuki/db', () => ({ prisma: { customer: { findMany } } }));
vi.mock('./growth-campaigns-helpers.js', () => ({ requireGrowth: vi.fn() }));

const { growthCampaignReactivationRoutes } = await import('./growth-campaigns-reactivation.js');

describe('POST /v1/growth/reactivation-suggestions', () => {
  it('returns ids and counts only — no phone numbers', async () => {
    findMany.mockResolvedValue([
      { id: 'c1', name: 'Asha', phone: '9876543210', total_spent: 500_000, last_visit_at: null },
      { id: 'c2', name: 'Ravi', phone: '9123456789', total_spent: 100, last_visit_at: null },
    ]);
    const app = Fastify();
    app.setErrorHandler(errorHandler);
    app.decorateRequest('retailerId', '');
    app.addHook('onRequest', async (req) => {
      (req as unknown as Record<string, unknown>).retailerId = 'r1';
    });
    await app.register(growthCampaignReactivationRoutes, { prefix: '/v1/growth' });

    const res = await app.inject({ method: 'POST', url: '/v1/growth/reactivation-suggestions' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/9876543210|9123456789|phone/);
    expect(res.json().data.total_inactive).toBe(2);
  });

  // RC-212: the inactivity window used to be computed and thrown away.
  it('asks the DB only for customers inactive past the window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); // real timers: Fastify needs them
    vi.setSystemTime(new Date('2026-11-29T00:00:00Z'));
    findMany.mockReset().mockResolvedValue([]);
    const app = Fastify();
    app.decorateRequest('retailerId', '');
    await app.register(growthCampaignReactivationRoutes, { prefix: '/v1/growth' });
    await app.inject({
      method: 'POST',
      url: '/v1/growth/reactivation-suggestions',
      payload: { inactive_days: 30 },
    });
    vi.useRealTimers();

    const cutoff = new Date('2026-10-30T00:00:00Z');
    expect(findMany.mock.calls[0]?.[0].where).toMatchObject({
      consent_given: true,
      OR: [{ last_visit_at: { lt: cutoff } }, { last_visit_at: null, created_at: { lt: cutoff } }],
    });
  });
});
