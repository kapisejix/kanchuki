// RC-210 / RC-211 — a staff or catalog-delegate token must stop working once
// the shop is deleted/suspended or the agent is deactivated.
import { createHmac } from 'node:crypto';
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  process.env.SUPABASE_JWT_SECRET = 'test-supabase-secret';
  process.env.TEAM_JWT_SECRET = 'test-team-secret-at-least-32-chars-long';
  return {
    retailerFindUnique: vi.fn(),
    staffFindFirst: vi.fn(),
    ticketFindUnique: vi.fn(),
  };
});

vi.mock('@kanchuki/db', () => ({
  prisma: {
    retailer: { findUnique: db.retailerFindUnique },
    staff: { findFirst: db.staffFindFirst },
    supportTicket: { findUnique: db.ticketFindUnique },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  },
}));

import { authPlugin } from './auth.js';
import { signCatalogUploadToken } from './team-auth.js';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function supabaseJwt(sub: string): string {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 600 })}`;
  const sig = createHmac('sha256', 'test-supabase-secret').update(head).digest('base64url');
  return `${head}.${sig}`;
}

async function get(url: string, token: string) {
  const app = Fastify();
  await app.register(authPlugin);
  app.get(url, async () => ({ ok: true }));
  const res = await app.inject({
    method: 'GET',
    url,
    headers: { authorization: `Bearer ${token}` },
  });
  await app.close();
  return res;
}

beforeEach(() => vi.clearAllMocks());

describe('staff session on a deleted shop (RC-210)', () => {
  // Honours the where clause like Postgres would.
  function staffRow(retailerDeleted: boolean) {
    const row = {
      id: 'stf_1',
      role: 'manager',
      retailer_id: 'ret_1',
      retailer: { is_suspended: false, deleted_at: retailerDeleted ? new Date() : null },
    };
    db.staffFindFirst.mockImplementation(async ({ where }: { where: Record<string, any> }) =>
      where.retailer?.deleted_at === null && row.retailer.deleted_at ? null : row,
    );
  }

  it('refuses a manager whose shop was soft-deleted', async () => {
    db.retailerFindUnique.mockResolvedValue(null);
    staffRow(true);
    const res = await get('/v1/customers', supabaseJwt('auth_staff'));
    expect(res.statusCode).toBe(403);
  });

  it('still lets a manager of a live shop in', async () => {
    db.retailerFindUnique.mockResolvedValue(null);
    staffRow(false);
    const res = await get('/v1/customers', supabaseJwt('auth_staff'));
    expect(res.statusCode).toBe(200);
  });
});

describe('catalog-delegate session liveness (RC-211)', () => {
  const claims = { retailer_id: 'ret_1', ticket_id: 'tkt_1', team_member_id: 'tm_1' };
  const ticket = (over: Record<string, unknown> = {}) => ({
    ticket_type: 'CATALOG_UPLOAD',
    status: 'ASSIGNED',
    retailer_id: 'ret_1',
    assigned_to_id: 'tm_1',
    assigned_to: { is_active: true },
    retailer: { is_suspended: false, deleted_at: null },
    ...over,
  });

  it('accepts a live ticket, active agent and live shop', async () => {
    db.ticketFindUnique.mockResolvedValue(ticket());
    const res = await get('/v1/products', await signCatalogUploadToken(claims));
    expect(res.statusCode).toBe(200);
  });

  it.each([
    ['agent deactivated', { assigned_to: { is_active: false } }],
    ['shop suspended', { retailer: { is_suspended: true, deleted_at: null } }],
    ['shop deleted', { retailer: { is_suspended: false, deleted_at: new Date() } }],
  ])('ends the session when %s', async (_label, over) => {
    db.ticketFindUnique.mockResolvedValue(ticket(over));
    const res = await get('/v1/products', await signCatalogUploadToken(claims));
    expect(res.statusCode).toBe(401);
  });
});
