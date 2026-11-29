// RC-210 — /auth/refresh must not hand out new tokens for a deleted shop.
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../plugins/error-handler.js';
import { authRoutes } from './auth.js';

const m = vi.hoisted(() => ({
  retailerFindUnique: vi.fn(),
  staffFindFirst: vi.fn(),
  refreshSession: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('@kanchuki/db', () => ({
  prisma: {
    retailer: { findUnique: m.retailerFindUnique },
    staff: { findFirst: m.staffFindFirst },
  },
  Prisma: {},
}));
vi.mock('../index.js', () => ({
  supabase: { auth: { refreshSession: m.refreshSession, admin: { signOut: m.signOut } } },
}));

async function refresh() {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  await app.register(authRoutes, { prefix: '/v1/auth' });
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/refresh',
    payload: { refresh_token: 'r1' },
  });
  await app.close();
  return res;
}

const live = { is_suspended: false, deleted_at: null };
const deleted = { is_suspended: false, deleted_at: new Date() };

beforeEach(() => {
  vi.clearAllMocks();
  m.refreshSession.mockResolvedValue({
    data: {
      session: { user: { id: 'u1' }, access_token: 'a2', refresh_token: 'r2', expires_in: 3600 },
    },
    error: null,
  });
  m.signOut.mockResolvedValue({});
  m.retailerFindUnique.mockResolvedValue(null);
  m.staffFindFirst.mockResolvedValue(null);
});

describe('POST /auth/refresh on a deleted shop (RC-210)', () => {
  it('refuses the owner of a soft-deleted shop and signs the session out', async () => {
    m.retailerFindUnique.mockResolvedValue(deleted);
    const res = await refresh();
    expect(res.statusCode).toBe(403);
    expect(m.signOut).toHaveBeenCalledWith('a2');
  });

  it('refuses staff of a soft-deleted shop', async () => {
    m.staffFindFirst.mockResolvedValue({ retailer: deleted });
    const res = await refresh();
    expect(res.statusCode).toBe(403);
    expect(m.signOut).toHaveBeenCalledWith('a2');
  });

  it('still refreshes a live owner and live staff', async () => {
    m.retailerFindUnique.mockResolvedValue(live);
    expect((await refresh()).statusCode).toBe(200);
    m.retailerFindUnique.mockResolvedValue(null);
    m.staffFindFirst.mockResolvedValue({ retailer: live });
    expect((await refresh()).statusCode).toBe(200);
  });
});
