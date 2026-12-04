// RC-208 — collection bulk-send must only message customers with consent_given.
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../plugins/error-handler.js';
import { collectionRoutes } from './collections.js';

const db = vi.hoisted(() => ({
  collectionFindFirst: vi.fn(),
  retailerFindUnique: vi.fn(),
  customerFindMany: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('@kanchuki/db', () => ({
  prisma: {
    collection: { findFirst: db.collectionFindFirst },
    retailer: { findUnique: db.retailerFindUnique },
    customer: { findMany: db.customerFindMany },
  },
  vaultDelete: vi.fn(),
}));
vi.mock('../lib/features.js', () => ({ hasFeature: vi.fn(async () => true) }));
vi.mock('../lib/fetch-timeout.js', () => ({ fetchWithTimeout: db.fetch }));

const CUSTOMERS = [
  { id: 'c_yes', name: 'Asha', phone: '9876500001', consent_given: true },
  { id: 'c_no', name: 'Walk-in', phone: '9876500002', consent_given: false },
];

async function bulkSend(customer_ids: string[]) {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  app.decorateRequest('retailerId', '');
  app.addHook('preHandler', async (request) => {
    request.retailerId = 'ret_1';
  });
  await app.register(collectionRoutes, { prefix: '/v1/collections' });
  const res = await app.inject({
    method: 'POST',
    url: '/v1/collections/col_1/bulk-send',
    payload: { customer_ids },
  });
  await app.close();
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.collectionFindFirst.mockResolvedValue({ id: 'col_1', slug: 'diwali', title: 'Diwali' });
  db.retailerFindUnique.mockResolvedValue({
    whatsapp_api_phone_number_id: 'pn_1',
    whatsapp_api_access_token: 'tok',
    whatsapp_api_template_name: 'tpl',
    whatsapp_api_template_lang: 'en_US',
    public_slug: 'shop',
  });
  // Behaves like Postgres: honours the where clause the route passes.
  db.customerFindMany.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
    CUSTOMERS.filter(
      (c) => where.consent_given === undefined || c.consent_given === where.consent_given,
    ),
  );
  db.fetch.mockResolvedValue({ ok: true, text: async () => '' });
});

describe('POST /collections/:id/bulk-send consent', () => {
  it('only messages customers who gave consent and reports the skipped ones', async () => {
    const res = await bulkSend(['c_yes', 'c_no']);

    expect(res.statusCode).toBe(200);
    expect(db.customerFindMany.mock.calls[0]?.[0].where).toMatchObject({ consent_given: true });
    expect(db.fetch).toHaveBeenCalledTimes(1);
    expect(String(db.fetch.mock.calls[0]?.[1].body)).toContain('919876500001');
    expect(res.json().data).toMatchObject({ sent: 1, failed_count: 0, skipped: 1 });
  });
});
