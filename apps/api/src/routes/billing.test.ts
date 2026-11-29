import { createHmac } from 'node:crypto';
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../plugins/error-handler.js';
import { billingRoutes } from './billing.js';
import { razorpay } from './billing/billing-helpers.js';

// ─── Mock Prisma ─────────────────────────────────────────────────

const {
  mockRetailerFindUnique,
  mockQuotaAddonPurchaseCreate,
  mockQuotaAddonPurchaseFindFirst,
  mockQuotaAddonPurchaseUpdate,
  mockQuotaAddonPurchaseUpdateMany,
  mockRetailerLimitOverrideFindUnique,
  mockPlanLimitFindUnique,
  mockUsageCounterUpsert,
  mockSubscriptionFindUnique,
  mockSubscriptionUpdate,
  mockRetailerUpdate,
  mockPlatformGstProfileFindUnique,
  mockSubscriptionPaymentFindUnique,
  mockSubscriptionPaymentCreate,
  mockSubscriptionPaymentUpdateMany,
  mockQueryRaw,
  mockSubscriptionFindFirst,
  mockSubscriptionCreate,
  mockPlanPricingFindUnique,
  prismaMock,
} = vi.hoisted(() => {
  const p: Record<string, unknown> = {};
  const m = {
    mockRetailerFindUnique: vi.fn(),
    mockQuotaAddonPurchaseCreate: vi.fn(),
    mockQuotaAddonPurchaseFindFirst: vi.fn(),
    mockQuotaAddonPurchaseUpdate: vi.fn(),
    mockQuotaAddonPurchaseUpdateMany: vi.fn(),
    mockRetailerLimitOverrideFindUnique: vi.fn(),
    mockPlanLimitFindUnique: vi.fn(),
    mockUsageCounterUpsert: vi.fn(),
    mockSubscriptionFindUnique: vi.fn(),
    mockSubscriptionUpdate: vi.fn(),
    mockRetailerUpdate: vi.fn(),
    mockPlatformGstProfileFindUnique: vi.fn(),
    mockSubscriptionPaymentFindUnique: vi.fn(),
    mockSubscriptionPaymentCreate: vi.fn(),
    mockSubscriptionPaymentUpdateMany: vi.fn(),
    mockQueryRaw: vi.fn(),
    mockSubscriptionFindFirst: vi.fn(),
    mockSubscriptionCreate: vi.fn(),
    mockPlanPricingFindUnique: vi.fn(),
    prismaMock: p,
  };
  Object.assign(p, {
    retailer: {
      findUnique: m.mockRetailerFindUnique,
      findUniqueOrThrow: m.mockRetailerFindUnique,
      update: m.mockRetailerUpdate,
    },
    quotaAddonPurchase: {
      create: m.mockQuotaAddonPurchaseCreate,
      findFirst: m.mockQuotaAddonPurchaseFindFirst,
      update: m.mockQuotaAddonPurchaseUpdate,
      updateMany: m.mockQuotaAddonPurchaseUpdateMany,
    },
    retailerLimitOverride: { findUnique: m.mockRetailerLimitOverrideFindUnique },
    planLimit: { findUnique: m.mockPlanLimitFindUnique },
    usageCounter: { upsert: m.mockUsageCounterUpsert },
    subscription: {
      findUnique: m.mockSubscriptionFindUnique,
      update: m.mockSubscriptionUpdate,
      findFirst: m.mockSubscriptionFindFirst,
      create: m.mockSubscriptionCreate,
    },
    planPricing: { findUnique: m.mockPlanPricingFindUnique },
    platformGstProfile: { findUnique: m.mockPlatformGstProfileFindUnique },
    subscriptionPayment: {
      findUnique: m.mockSubscriptionPaymentFindUnique,
      create: m.mockSubscriptionPaymentCreate,
      updateMany: m.mockSubscriptionPaymentUpdateMany,
    },
    auditLog: { create: vi.fn() },
    $queryRaw: m.mockQueryRaw,
    // Array form runs the ops; callback form gets the same mock as `tx`.
    $transaction: vi.fn((ops: unknown) =>
      Array.isArray(ops) ? Promise.all(ops) : (ops as (tx: unknown) => unknown)(p),
    ),
  });
  return m;
});

// ─── Mock @kanchuki/db ───────────────────────────────────────────

vi.mock('@kanchuki/db', () => ({
  vaultDelete: vi.fn(),
  getSecret: vi.fn().mockResolvedValue('rzp_test_key_secret'),
  prisma: prismaMock,
  Prisma: {},
}));

// Webhook event-id dedupe: the real module skips Redis under VITEST (always "new");
// mocked so the replay test can say "already processed".
const { mockClaimEvent, mockReleaseEvent } = vi.hoisted(() => ({
  mockClaimEvent: vi.fn(),
  mockReleaseEvent: vi.fn(),
}));
vi.mock('../lib/razorpay-event-dedupe.js', async (orig) => ({
  ...(await orig<typeof import('../lib/razorpay-event-dedupe.js')>()),
  claimRazorpayEvent: mockClaimEvent,
  releaseRazorpayEvent: mockReleaseEvent,
}));

// GST invoice job is fire-and-forget from the webhook — stub it so the test
// doesn't spin up a real BullMQ queue / Redis connection.
vi.mock('../jobs/generate-gst-invoice.js', () => ({
  addGenerateGstInvoiceJob: vi.fn().mockResolvedValue(undefined),
}));

// ─── Test Helpers ─────────────────────────────────────────────────

const RETAILER_ID = 'retailer_1';
const RETAILER_PHONE = '+919999999999';
const RETAILER_SHOP = 'Test Shop';

async function buildApp() {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  app.decorateRequest('retailerId', '');
  app.addHook('preHandler', async (request) => {
    request.retailerId = RETAILER_ID;
  });
  await app.register(billingRoutes, { prefix: '/v1/billing' });
  await app.ready();
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockQuotaAddonPurchaseUpdateMany.mockResolvedValue({ count: 1 });
  // The add-on callback allocates a GST invoice number inside its txn (gst_invoice_sequences).
  mockQueryRaw.mockResolvedValue([{ last_number: 1 }]);
  mockClaimEvent.mockResolvedValue(true);
  mockReleaseEvent.mockResolvedValue(undefined);
});

// ─── GET /v1/billing/addon-pricing ───────────────────────────────

describe('GET /v1/billing/addon-pricing', () => {
  it('returns addon pricing for all resource types', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/billing/addon-pricing' });

    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data).toHaveProperty('PRODUCT_UPLOAD');
    expect(data).toHaveProperty('AI_TAGGING_CALL');
    expect(data).toHaveProperty('IMAGE_CROP');
    expect(data).toHaveProperty('BG_REMOVAL');
    expect(data).toHaveProperty('API_REQUEST');
    // Each resource has at least one pack
    for (const key of Object.keys(data)) {
      expect(data[key].length).toBeGreaterThanOrEqual(1);
      expect(data[key][0]).toHaveProperty('label');
      expect(data[key][0]).toHaveProperty('pack_size');
      expect(data[key][0]).toHaveProperty('price_paise');
    }
    await app.close();
  });
});

// ─── POST /v1/billing/addon-checkout ─────────────────────────────

describe('POST /v1/billing/addon-checkout', () => {
  // Every legacy pack type is now credit-checked at checkout (bug hunt #5): limited row.
  beforeEach(() => {
    mockRetailerLimitOverrideFindUnique.mockResolvedValue(null);
    mockPlanLimitFindUnique.mockResolvedValue({ limit_per_period: 100, period: 'MONTH' });
  });

  it.each([
    ['unlimited (-1)', { limit_per_period: -1, period: 'MONTH' }],
    ['no limit row', null],
  ])('bug hunt #5: refuses a legacy pack that would credit nothing (%s)', async (_, row) => {
    mockRetailerFindUnique.mockResolvedValue({
      phone: RETAILER_PHONE,
      shop_name: RETAILER_SHOP,
      plan: 'PRO',
    });
    mockPlanLimitFindUnique.mockResolvedValue(row);
    const app = await buildApp();
    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'IMAGE_CROP', pack_index: 0 },
    });
    globalThis.fetch = originalFetch;
    expect(res.statusCode).toBe(422);
    expect(fetchSpy).not.toHaveBeenCalled(); // no Razorpay link
    expect(mockQuotaAddonPurchaseCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it('creates a payment link and pending purchase for a valid pack', async () => {
    mockRetailerFindUnique.mockResolvedValue({
      phone: RETAILER_PHONE,
      shop_name: RETAILER_SHOP,
    });
    mockQuotaAddonPurchaseCreate.mockResolvedValue({
      id: 'purchase_1',
      retailer_id: RETAILER_ID,
      resource_type: 'AI_TAGGING_CALL',
      quantity: 100,
      amount_inr: 14900,
      status: 'PENDING',
    });

    const app = await buildApp();

    // Mock global fetch for Razorpay Payment Link API
    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          id: 'plink_test123',
          short_url: 'https://rzp.io/i/test123',
          status: 'created',
        }),
    });
    globalThis.fetch = fetchMock;

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'AI_TAGGING_CALL', pack_index: 0 },
    });

    globalThis.fetch = originalFetch;

    expect(res.statusCode).toBe(200);
    const body = res.json().data;
    expect(body.checkout_url).toBe('https://rzp.io/i/test123');
    expect(body.resource_type).toBe('AI_TAGGING_CALL');
    expect(body.quantity).toBe(100);
    expect(body.label).toBe('Extra 100 AI tags');
    // RC-214: pack price is ex-GST; Razorpay charges base + 18% (14900 + 2682).
    expect(body.amount_paise).toBe(17582);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body).amount).toBe(17582);

    expect(mockRetailerFindUnique).toHaveBeenCalledWith({
      where: { id: RETAILER_ID },
      select: { phone: true, shop_name: true, plan: true },
    });
    expect(mockQuotaAddonPurchaseCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          retailer_id: RETAILER_ID,
          resource_type: 'AI_TAGGING_CALL',
          quantity: 100,
          amount_inr: 17582,
          status: 'PENDING',
        }),
      }),
    );
    await app.close();
  });

  it('creates a payment link for a second-tier pack', async () => {
    mockRetailerFindUnique.mockResolvedValue({
      phone: RETAILER_PHONE,
      shop_name: RETAILER_SHOP,
    });
    mockQuotaAddonPurchaseCreate.mockResolvedValue({ id: 'purchase_2' });

    const app = await buildApp();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          id: 'plink_test456',
          short_url: 'https://rzp.io/i/test456',
          status: 'created',
        }),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'AI_TAGGING_CALL', pack_index: 1 }, // 500 tags
    });

    globalThis.fetch = originalFetch;

    expect(res.statusCode).toBe(200);
    const checkoutBody = res.json() as { data: { quantity: number; amount_paise: number } };
    expect(checkoutBody.data.quantity).toBe(500);
    expect(checkoutBody.data.amount_paise).toBe(70682); // 59900 + 18% GST;
    await app.close();
  });

  it('rejects an invalid resource_type', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'INVALID_TYPE', pack_index: 0 },
    });

    expect(res.statusCode).toBe(422);
    expect(mockQuotaAddonPurchaseCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects an out-of-range pack_index', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'PRODUCT_UPLOAD', pack_index: 99 },
    });

    expect(res.statusCode).toBe(422);
    expect(mockQuotaAddonPurchaseCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects a negative pack_index', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'PRODUCT_UPLOAD', pack_index: -1 },
    });

    expect(res.statusCode).toBe(422);
    await app.close();
  });

  it('returns 404 when retailer does not exist', async () => {
    mockRetailerFindUnique.mockResolvedValue(null);

    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'PRODUCT_UPLOAD', pack_index: 0 },
    });

    expect(res.statusCode).toBe(404);
    expect(mockQuotaAddonPurchaseCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it('handles Razorpay API failure gracefully', async () => {
    mockRetailerFindUnique.mockResolvedValue({
      phone: RETAILER_PHONE,
      shop_name: RETAILER_SHOP,
    });

    const app = await buildApp();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: () => Promise.resolve('Bad Request - invalid amount'),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'PRODUCT_UPLOAD', pack_index: 0 },
    });

    globalThis.fetch = originalFetch;

    expect(res.statusCode).toBe(502);
    expect(mockQuotaAddonPurchaseCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it('sends the correct payload to Razorpay Payment Links API', async () => {
    mockRetailerFindUnique.mockResolvedValue({
      phone: RETAILER_PHONE,
      shop_name: RETAILER_SHOP,
    });
    mockQuotaAddonPurchaseCreate.mockResolvedValue({ id: 'purchase_3' });

    const app = await buildApp();
    const originalFetch = globalThis.fetch;
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          id: 'plink_test',
          short_url: 'https://rzp.io/i/test',
          status: 'created',
        }),
    });
    globalThis.fetch = mockFetch;

    await app.inject({
      method: 'POST',
      url: '/v1/billing/addon-checkout',
      payload: { resource_type: 'BG_REMOVAL', pack_index: 0 },
    });

    globalThis.fetch = originalFetch;

    // Check Razorpay API was called with correct body
    const callArg = JSON.parse((mockFetch.mock.calls[0]?.[1] as { body: string }).body);
    expect(callArg.amount).toBe(11682); // 9900 + 18% GST;
    expect(callArg.currency).toBe('INR');
    expect(callArg.description).toBe('Extra 100 bg removals');
    expect(callArg.customer.name).toBe('Test Shop');
    expect(callArg.customer.contact).toBe('+919999999999');
    expect(callArg.notes.retailer_id).toBe(RETAILER_ID);
    expect(callArg.notes.resource_type).toBe('BG_REMOVAL');
    expect(callArg.notes.quantity).toBe(100);
    expect(callArg.callback_method).toBe('get');
    expect(callArg.callback_url).toContain('/v1/billing/addon-callback');
    await app.close();
  });
});

// ─── GET /v1/billing/addon-callback ──────────────────────────────

describe('GET /v1/billing/addon-callback', () => {
  const VALID_PAYMENT_ID = 'pay_test123';
  const VALID_LINK_ID = 'plink_test123';

  function createValidSignature(linkId: string, paymentId: string): string {
    return createHmac('sha256', 'rzp_test_key_secret')
      .update(`${linkId}||paid|${paymentId}`)
      .digest('hex');
  }

  it('verifies signature and credits usage counter for a limited resource', async () => {
    const signature = createValidSignature(VALID_LINK_ID, VALID_PAYMENT_ID);
    mockQuotaAddonPurchaseFindFirst.mockResolvedValue({
      id: 'purchase_1',
      retailer_id: RETAILER_ID,
      resource_type: 'AI_TAGGING_CALL',
      quantity: 100,
      amount_inr: 14900,
    });
    // No override, so falls back to plan limit
    mockRetailerLimitOverrideFindUnique.mockResolvedValue(null);
    mockRetailerFindUnique.mockResolvedValue({ plan: 'STARTER' });
    mockPlanLimitFindUnique.mockResolvedValue({
      limit_per_period: 575,
      period: 'LIFETIME',
    });
    mockUsageCounterUpsert.mockResolvedValue({ count: -100 });

    const app = await buildApp();
    // Mock fetch for Razorpay payment details call inside the handler
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ amount: 14900, status: 'captured' }),
    });

    const res = await app.inject({
      method: 'GET',
      url: `/v1/billing/addon-callback?razorpay_payment_id=${VALID_PAYMENT_ID}&razorpay_payment_link_id=${VALID_LINK_ID}&razorpay_signature=${signature}&razorpay_payment_link_status=paid`,
    });

    globalThis.fetch = originalFetch;

    // Expect redirect to WEB_URL success page
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain('billing/addon-success?status=success');

    expect(mockQuotaAddonPurchaseFindFirst).toHaveBeenCalledWith({
      where: { razorpay_order_id: VALID_LINK_ID, status: 'PENDING' },
    });
    expect(mockUsageCounterUpsert).toHaveBeenCalledOnce();
    const upsertCall = mockUsageCounterUpsert.mock.calls[0]?.[0] as {
      where: {
        retailer_id_resource_type_period_start: { retailer_id: string; resource_type: string };
      };
      create: { count: number };
      update: { count: { decrement: number } };
    };
    expect(upsertCall.where.retailer_id_resource_type_period_start.retailer_id).toBe(RETAILER_ID);
    expect(upsertCall.where.retailer_id_resource_type_period_start.resource_type).toBe(
      'AI_TAGGING_CALL',
    );
    expect(upsertCall.create.count).toBe(-100);
    expect(upsertCall.update.count.decrement).toBe(100);
    expect(mockQuotaAddonPurchaseUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase_1', status: 'PENDING' },
        data: expect.objectContaining({
          status: 'COMPLETED',
          razorpay_payment_id: VALID_PAYMENT_ID,
        }),
      }),
    );
    await app.close();
  });

  it('marks purchase completed without crediting for unlimited resources', async () => {
    const signature = createValidSignature('plink_unlimited', VALID_PAYMENT_ID);
    mockQuotaAddonPurchaseFindFirst.mockResolvedValue({
      id: 'purchase_2',
      retailer_id: RETAILER_ID,
      resource_type: 'PRODUCT_UPLOAD',
      quantity: 500,
      amount_inr: 39900,
    });
    // No override and no plan limit row = unlimited
    mockRetailerLimitOverrideFindUnique.mockResolvedValue(null);
    mockRetailerFindUnique.mockResolvedValue({ plan: 'PRO' });
    mockPlanLimitFindUnique.mockResolvedValue(null);

    const app = await buildApp();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ amount: 39900, status: 'captured' }),
    });

    const res = await app.inject({
      method: 'GET',
      url: `/v1/billing/addon-callback?razorpay_payment_id=${VALID_PAYMENT_ID}&razorpay_payment_link_id=plink_unlimited&razorpay_signature=${signature}&razorpay_payment_link_status=paid`,
    });

    globalThis.fetch = originalFetch;

    expect(res.statusCode).toBe(302);
    expect(mockUsageCounterUpsert).not.toHaveBeenCalled();
    expect(mockQuotaAddonPurchaseUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase_2', status: 'PENDING' },
        data: expect.objectContaining({ status: 'COMPLETED' }),
      }),
    );
    await app.close();
  });

  it('returns 400 when payment parameters are missing', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/billing/addon-callback',
    });

    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: { code: string } }).error.code).toBe('INVALID_CALLBACK');
    await app.close();
  });

  it('returns 400 when signature is missing', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/billing/addon-callback?razorpay_payment_id=${VALID_PAYMENT_ID}&razorpay_payment_link_id=${VALID_LINK_ID}`,
    });

    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('returns 401 when signature does not match', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/billing/addon-callback?razorpay_payment_id=${VALID_PAYMENT_ID}&razorpay_payment_link_id=${VALID_LINK_ID}&razorpay_signature=invalid_signature`,
    });

    expect(res.statusCode).toBe(401);
    expect((res.json() as { error: { code: string } }).error.code).toBe('INVALID_SIGNATURE');
    expect(mockQuotaAddonPurchaseFindFirst).not.toHaveBeenCalled();
    await app.close();
  });

  it('redirects with status=unknown when no pending purchase exists', async () => {
    const signature = createValidSignature('plink_orphan', VALID_PAYMENT_ID);
    mockQuotaAddonPurchaseFindFirst.mockResolvedValue(null);

    const app = await buildApp();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/billing/addon-callback?razorpay_payment_id=${VALID_PAYMENT_ID}&razorpay_payment_link_id=plink_orphan&razorpay_signature=${signature}&razorpay_payment_link_status=paid`,
    });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain('billing/addon-success?status=unknown');
    expect(mockQuotaAddonPurchaseUpdate).not.toHaveBeenCalled();
    await app.close();
  });

  it('credits via override limit when one exists', async () => {
    const signature = createValidSignature('plink_override', VALID_PAYMENT_ID);
    mockQuotaAddonPurchaseFindFirst.mockResolvedValue({
      id: 'purchase_3',
      retailer_id: RETAILER_ID,
      resource_type: 'TRY_ON',
      quantity: 10,
      amount_inr: 9900,
    });
    // Override exists — should be used instead of plan limit
    mockRetailerLimitOverrideFindUnique.mockResolvedValue({
      limit_per_period: 200,
      period: 'MONTH',
    });
    mockUsageCounterUpsert.mockResolvedValue({ count: -10 });

    const app = await buildApp();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ amount: 9900, status: 'captured' }),
    });

    const res = await app.inject({
      method: 'GET',
      url: `/v1/billing/addon-callback?razorpay_payment_id=${VALID_PAYMENT_ID}&razorpay_payment_link_id=plink_override&razorpay_signature=${signature}&razorpay_payment_link_status=paid`,
    });

    globalThis.fetch = originalFetch;

    expect(res.statusCode).toBe(302);
    expect(mockUsageCounterUpsert).toHaveBeenCalled();
    // Verify we checked override (not plan limit)
    expect(mockRetailerLimitOverrideFindUnique).toHaveBeenCalled();
    await app.close();
  });
});

// ─── POST /v1/billing/webhook (subscription.charged / .activated) ─

describe('POST /v1/billing/webhook', () => {
  const RZP_SUB_ID = 'sub_rzp_1';

  function signedRequest(body: object) {
    const raw = JSON.stringify(body);
    const signature = createHmac('sha256', 'rzp_test_key_secret').update(raw).digest('hex');
    return { raw, signature };
  }

  function chargedEvent(paymentId = 'pay_1') {
    return {
      event: 'subscription.charged',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        subscription: { entity: { id: RZP_SUB_ID, current_start: 0, current_end: 0 } },
        payment: {
          entity: { id: paymentId, order_id: 'order_1', amount: 117882, status: 'captured' },
        },
      },
    };
  }

  function primeHappyPath() {
    mockSubscriptionFindUnique.mockResolvedValue({
      id: 'db_sub_1',
      retailer_id: RETAILER_ID,
      plan: 'STARTER',
      amount_inr: 99900,
    });
    mockRetailerFindUnique.mockResolvedValue({ state: 'Maharashtra' });
    mockPlatformGstProfileFindUnique.mockResolvedValue({ state_code: '27', invoice_prefix: 'KAN' });
    mockSubscriptionUpdate.mockResolvedValue({});
    mockRetailerUpdate.mockResolvedValue({});
    mockQueryRaw.mockResolvedValue([{ last_number: 1 }]);
    mockSubscriptionPaymentCreate.mockResolvedValue({ id: 'pay_row_1' });
  }

  it('subscription.charged: allocates exactly one invoice number and writes the coded place of supply', async () => {
    primeHappyPath();
    mockSubscriptionPaymentFindUnique.mockResolvedValue(null);

    const app = await buildApp();
    const { raw, signature } = signedRequest(chargedEvent());
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
      payload: raw,
    });

    expect(res.statusCode).toBe(200);
    expect(mockQueryRaw).toHaveBeenCalledTimes(1); // one invoice-number allocation
    expect(mockSubscriptionPaymentCreate).toHaveBeenCalledTimes(1);
    const createArg = mockSubscriptionPaymentCreate.mock.calls[0]?.[0] as {
      data: { place_of_supply: string; gst_invoice_number: string; razorpay_payment_id: string };
    };
    expect(createArg.data.place_of_supply).toBe('27-Maharashtra');
    expect(createArg.data.gst_invoice_number).toBe('KAN/26-27/000001');
    await app.close();
  });

  it('duplicate subscription.charged (same payment id): no second row, no burned invoice number', async () => {
    primeHappyPath();
    mockSubscriptionPaymentFindUnique.mockResolvedValue({ id: 'pay_row_1' }); // already recorded

    const app = await buildApp();
    const { raw, signature } = signedRequest(chargedEvent('pay_1'));
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
      payload: raw,
    });

    expect(res.statusCode).toBe(200);
    expect(mockQueryRaw).not.toHaveBeenCalled(); // no allocation on replay
    expect(mockSubscriptionPaymentCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it.each([
    ['not captured', { status: 'failed' }],
    ['authorized only', { status: 'authorized' }],
    ['underpaid (below the plan base price)', { amount: 100 }],
    ['base price only, no GST (a wrong GST invoice if granted)', { amount: 99900 }],
    ['overpaid by one paisa (wrong Razorpay plan amount)', { amount: 117883 }],
    ['non-INR currency', { currency: 'USD' }],
  ])(
    'subscription.charged with a payment that is %s: nothing granted, no invoice',
    async (_n, override) => {
      primeHappyPath();
      mockSubscriptionPaymentFindUnique.mockResolvedValue(null);

      const app = await buildApp();
      const evt = chargedEvent();
      Object.assign(evt.payload.payment.entity, override);
      const { raw, signature } = signedRequest(evt);
      const res = await app.inject({
        method: 'POST',
        url: '/v1/billing/webhook',
        headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
        payload: raw,
      });

      expect(res.statusCode).toBe(200); // acknowledged so Razorpay stops retrying
      expect(mockSubscriptionUpdate).not.toHaveBeenCalled();
      expect(mockRetailerUpdate).not.toHaveBeenCalled();
      expect(mockQueryRaw).not.toHaveBeenCalled();
      expect(mockSubscriptionPaymentCreate).not.toHaveBeenCalled();
      await app.close();
    },
  );

  // Bug hunt #7: Razorpay retries keep the original created_at for up to 24 h.
  it('a 10-minute-old retry is processed (old 300 s window rejected it)', async () => {
    primeHappyPath();
    mockSubscriptionPaymentFindUnique.mockResolvedValue(null);
    const app = await buildApp();
    const { raw, signature } = signedRequest({
      ...chargedEvent(),
      created_at: Math.floor(Date.now() / 1000) - 600,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'x-razorpay-signature': signature,
        'x-razorpay-event-id': 'evt_1',
        'content-type': 'application/json',
      },
      payload: raw,
    });
    expect(res.statusCode).toBe(200);
    expect(mockClaimEvent).toHaveBeenCalledWith('evt_1');
    expect(mockSubscriptionPaymentCreate).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('an event older than 48 h is still refused as STALE_EVENT', async () => {
    const app = await buildApp();
    const { raw, signature } = signedRequest({
      ...chargedEvent(),
      created_at: Math.floor(Date.now() / 1000) - 49 * 3600,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
      payload: raw,
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('STALE_EVENT');
    expect(mockSubscriptionFindUnique).not.toHaveBeenCalled();
    await app.close();
  });

  it('a replay of an already-processed event id is a 200 no-op', async () => {
    mockClaimEvent.mockResolvedValue(false);
    const app = await buildApp();
    const { raw, signature } = signedRequest(chargedEvent());
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'x-razorpay-signature': signature,
        'x-razorpay-event-id': 'evt_1',
        'content-type': 'application/json',
      },
      payload: raw,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().duplicate).toBe(true);
    expect(mockSubscriptionFindUnique).not.toHaveBeenCalled();
    await app.close();
  });

  it('a 5xx releases the event id so the Razorpay retry is processed', async () => {
    primeHappyPath();
    mockSubscriptionUpdate.mockRejectedValue(new Error('db down'));
    const app = await buildApp();
    const { raw, signature } = signedRequest(chargedEvent());
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: {
        'x-razorpay-signature': signature,
        'x-razorpay-event-id': 'evt_9',
        'content-type': 'application/json',
      },
      payload: raw,
    });
    expect(res.statusCode).toBe(500);
    expect(mockReleaseEvent).toHaveBeenCalledWith('evt_9');
    await app.close();
  });

  // Bug hunt #6: tab closed before the redirect -> only the webhook can credit.
  function linkPaidEvent(amount = 14900) {
    return {
      event: 'payment_link.paid',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment_link: { entity: { id: 'plink_wh', status: 'paid' } },
        payment: { entity: { id: 'pay_wh', amount, status: 'captured' } },
      },
    };
  }
  async function sendLinkPaid(body: object) {
    const app = await buildApp();
    const { raw, signature } = signedRequest(body);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
      payload: raw,
    });
    await app.close();
    return res;
  }
  const whPurchase = {
    id: 'purchase_wh',
    retailer_id: RETAILER_ID,
    resource_type: 'AI_TAGGING_CALL',
    quantity: 100,
    amount_inr: 14900,
  };
  function primeLimited() {
    mockQuotaAddonPurchaseFindFirst.mockResolvedValue(whPurchase);
    mockRetailerLimitOverrideFindUnique.mockResolvedValue(null);
    mockRetailerFindUnique.mockResolvedValue({ plan: 'STARTER', state: 'Maharashtra' });
    mockPlanLimitFindUnique.mockResolvedValue({ limit_per_period: 575, period: 'MONTH' });
    mockPlatformGstProfileFindUnique.mockResolvedValue({ state_code: '27', invoice_prefix: 'KAN' });
  }

  it('payment_link.paid credits + invoices a PENDING add-on purchase', async () => {
    primeLimited();
    const res = await sendLinkPaid(linkPaidEvent());
    expect(res.statusCode).toBe(200);
    expect(mockQuotaAddonPurchaseFindFirst).toHaveBeenCalledWith({
      where: { razorpay_order_id: 'plink_wh', status: 'PENDING' },
    });
    expect(mockQuotaAddonPurchaseUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'purchase_wh', status: 'PENDING' },
        data: expect.objectContaining({ status: 'COMPLETED', razorpay_payment_id: 'pay_wh' }),
      }),
    );
    expect(mockUsageCounterUpsert).toHaveBeenCalledOnce();
    expect(mockQuotaAddonPurchaseUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ gst_invoice_number: expect.any(String) }),
      }),
    );
    expect(mockSubscriptionFindUnique).not.toHaveBeenCalled();
  });

  it('payment_link.paid after the callback already completed it: 200, nothing written', async () => {
    mockQuotaAddonPurchaseFindFirst.mockResolvedValue(null);
    const res = await sendLinkPaid(linkPaidEvent());
    expect(res.statusCode).toBe(200);
    expect(mockQuotaAddonPurchaseUpdateMany).not.toHaveBeenCalled();
    expect(mockUsageCounterUpsert).not.toHaveBeenCalled();
  });

  it('payment_link.paid with a wrong amount marks FAILED, credits nothing', async () => {
    mockQuotaAddonPurchaseFindFirst.mockResolvedValue(whPurchase);
    const res = await sendLinkPaid(linkPaidEvent(100));
    expect(res.statusCode).toBe(200);
    expect(mockQuotaAddonPurchaseUpdateMany).toHaveBeenCalledWith({
      where: { id: 'purchase_wh', status: 'PENDING' },
      data: { status: 'FAILED', razorpay_payment_id: 'pay_wh' },
    });
    expect(mockUsageCounterUpsert).not.toHaveBeenCalled();
  });

  it('payment_link.paid whose credit txn fails returns 500 (Razorpay retries)', async () => {
    primeLimited();
    mockUsageCounterUpsert.mockRejectedValue(new Error('db down'));
    const res = await sendLinkPaid(linkPaidEvent());
    expect(res.statusCode).toBe(500);
  });

  it('rejects a webhook with a bad signature before touching the database', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': 'deadbeef', 'content-type': 'application/json' },
      payload: JSON.stringify(chargedEvent()),
    });
    expect(res.statusCode).toBe(401);
    expect(mockSubscriptionFindUnique).not.toHaveBeenCalled();
    expect(mockSubscriptionPaymentCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it('subscription.activated: flips status but never allocates an invoice number', async () => {
    primeHappyPath();
    mockSubscriptionPaymentFindUnique.mockResolvedValue(null);

    const app = await buildApp();
    const activated = {
      event: 'subscription.activated',
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { entity: { id: RZP_SUB_ID, current_start: 0, current_end: 0 } } },
    };
    const { raw, signature } = signedRequest(activated);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
      payload: raw,
    });

    expect(res.statusCode).toBe(200);
    expect(mockQueryRaw).not.toHaveBeenCalled();
    expect(mockSubscriptionPaymentCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionUpdate).toHaveBeenCalled();
    await app.close();
  });

  // ─── RC-033: cancelled and completed must not collapse ─────────────
  // These two events shared one block until 2026-09-24, so a retailer whose
  // term merely RAN ITS FULL COURSE was recorded as a churning one — and T5
  // keys an irreversible referral clawback off that column. Both tests exist
  // because the failure mode is a *pair*: fixing only one direction would move
  // the collapse rather than remove it.

  function lifecycleEvent(event: string) {
    return {
      event,
      created_at: Math.floor(Date.now() / 1000),
      payload: { subscription: { entity: { id: RZP_SUB_ID, current_start: 0, current_end: 0 } } },
    };
  }

  async function postLifecycle(event: string) {
    primeHappyPath();
    const app = await buildApp();
    const { raw, signature } = signedRequest(lifecycleEvent(event));
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
      payload: raw,
    });
    await app.close();
    return res;
  }

  it('subscription.completed: records COMPLETED on both columns, never CANCELLED', async () => {
    const res = await postLifecycle('subscription.completed');

    expect(res.statusCode).toBe(200);
    const subArg = mockSubscriptionUpdate.mock.calls.at(-1)?.[0] as {
      data: Record<string, unknown>;
    };
    expect(subArg.data.status).toBe('COMPLETED');
    // Nothing was cancelled — stamping cancelled_at would make the two states
    // indistinguishable in the one field a reader might reach for.
    expect(subArg.data.cancelled_at).toBeUndefined();

    const retailerArg = mockRetailerUpdate.mock.calls.at(-1)?.[0] as {
      data: Record<string, unknown>;
    };
    // Both columns, or the collapse has only moved: `plan_status` is what every
    // retailer and admin surface actually renders.
    expect(retailerArg.data.plan_status).toBe('COMPLETED');
    expect(retailerArg.data.razorpay_subscription_id).toBeNull();
  });

  it('subscription.cancelled: still records CANCELLED — the fix must not have moved the collapse', async () => {
    const res = await postLifecycle('subscription.cancelled');

    expect(res.statusCode).toBe(200);
    const subArg = mockSubscriptionUpdate.mock.calls.at(-1)?.[0] as {
      data: Record<string, unknown>;
    };
    expect(subArg.data.status).toBe('CANCELLED');
    const retailerArg = mockRetailerUpdate.mock.calls.at(-1)?.[0] as {
      data: Record<string, unknown>;
    };
    expect(retailerArg.data.plan_status).toBe('CANCELLED');
  });

  // ─── refund.processed (§5A.1) ──────────────────────────────────────
  // Nothing in the repo wrote `SubscriptionPayment.status = 'refunded'`
  // before this, so T5/T6's "was this month paid for?" question had only one
  // possible answer forever. The event is the ledger's ONLY correction
  // channel, which is why each guard below is a test and not a comment.

  function refundEvent(opts: { paymentId?: string; amount?: number; withSubscription?: boolean }) {
    const { paymentId = 'pay_1', amount = 117882, withSubscription = false } = opts;
    return {
      event: 'refund.processed',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        // Razorpay need not include the subscription on a refund — and the
        // handler must not depend on it either way (see the "no subscription
        // entity" test).
        ...(withSubscription
          ? { subscription: { entity: { id: RZP_SUB_ID, current_start: 0, current_end: 0 } } }
          : {}),
        refund: { entity: { id: 'rfnd_1', payment_id: paymentId, amount, status: 'processed' } },
      },
    };
  }

  async function postRefund(body: object) {
    const app = await buildApp();
    const { raw, signature } = signedRequest(body);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': signature, 'content-type': 'application/json' },
      payload: raw,
    });
    await app.close();
    return res;
  }

  it('refund.processed: flips the matching payment row to refunded', async () => {
    mockSubscriptionPaymentFindUnique.mockResolvedValue({
      id: 'pay_row_1',
      amount_inr: 117882,
      status: 'success',
    });
    mockSubscriptionPaymentUpdateMany.mockResolvedValue({ count: 1 });

    const res = await postRefund(refundEvent({}));

    expect(res.statusCode).toBe(200);
    const arg = mockSubscriptionPaymentUpdateMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(arg.where).toEqual({ razorpay_payment_id: 'pay_1', status: { not: 'refunded' } });
    expect(arg.data).toEqual({ status: 'refunded' });
  });

  it('refund.processed: replays are a 0-row no-op, not an error', async () => {
    // Razorpay redelivers at-least-once. The guard is the WHERE (the row has
    // no second state to move to), so a redelivery reports count 0 and still
    // answers 200 — a webhook that 500s on a duplicate gets retried forever.
    mockSubscriptionPaymentFindUnique.mockResolvedValue({
      id: 'pay_row_1',
      amount_inr: 117882,
      status: 'refunded',
    });
    mockSubscriptionPaymentUpdateMany.mockResolvedValue({ count: 0 });

    const res = await postRefund(refundEvent({}));

    expect(res.statusCode).toBe(200);
    expect(mockSubscriptionPaymentUpdateMany.mock.calls[0]?.[0]?.where).toMatchObject({
      status: { not: 'refunded' },
    });
  });

  it('refund.processed: applies with NO subscription entity in the payload', async () => {
    // The regression this exists for: refunds were initially going to live in
    // the switch below, whose `if (!rzpSub) return { received: true }` would
    // have dropped every one of them — silently, as a 200. This test would be
    // green in that world too, so it asserts the WRITE happened, not just the
    // status code.
    mockSubscriptionPaymentFindUnique.mockResolvedValue({
      id: 'pay_row_1',
      amount_inr: 117882,
      status: 'success',
    });
    mockSubscriptionPaymentUpdateMany.mockResolvedValue({ count: 1 });

    const res = await postRefund(refundEvent({ withSubscription: false }));

    expect(res.statusCode).toBe(200);
    expect(mockSubscriptionUpdate).not.toHaveBeenCalled();
    expect(mockSubscriptionPaymentUpdateMany).toHaveBeenCalledTimes(1);
  });

  it('refund.processed: a PARTIAL refund is deliberately not applied', async () => {
    // A partial refund must not erase a month the retailer mostly paid for:
    // the row carries one whole-month flag that both T5 and T6 read as "this
    // month was paid for". Owner call, recorded on the board — the tests pin
    // the direction so a later "fix" has to argue with them.
    mockSubscriptionPaymentFindUnique.mockResolvedValue({
      id: 'pay_row_1',
      amount_inr: 117882,
      status: 'success',
    });

    const res = await postRefund(refundEvent({ amount: 50000 }));

    expect(res.statusCode).toBe(200);
    expect(mockSubscriptionPaymentUpdateMany).not.toHaveBeenCalled();
  });

  it('refund.processed: an unknown payment row is a 200 with nothing written', async () => {
    // A refund for a charge this server never recorded (an add-on payment, a
    // missed subscription.charged). Nothing to reverse — but the webhook must
    // not 404/500, because Razorpay would retry it forever.
    mockSubscriptionPaymentFindUnique.mockResolvedValue(null);

    const res = await postRefund(refundEvent({ paymentId: 'pay_never_seen' }));

    expect(res.statusCode).toBe(200);
    expect(mockSubscriptionPaymentUpdateMany).not.toHaveBeenCalled();
  });

  it('refund.processed: still refuses a bad signature', async () => {
    // The HMAC check is unchanged by §5A and applies to this event like any
    // other — a refund moves money-adjacent state, so it is not exempt.
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': 'deadbeef', 'content-type': 'application/json' },
      payload: JSON.stringify(refundEvent({})),
    });
    expect(res.statusCode).toBe(401);
    expect(mockSubscriptionPaymentUpdateMany).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects a bad signature', async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/webhook',
      headers: { 'x-razorpay-signature': 'deadbeef', 'content-type': 'application/json' },
      payload: JSON.stringify(chargedEvent()),
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

// ─── razorpay() external-call guardrail (RC-011) ──────────────────
// Regression for the switch-plan timeout fix: a hung/rate-limited Razorpay
// call must be bounded by AbortSignal.timeout(20s) by default, and a
// caller-provided signal must never be overridden (e.g. the webhook or a
// future caller that needs its own abort semantics).

describe('razorpay() AbortSignal.timeout default', () => {
  it('defaults the fetch signal to AbortSignal.timeout(20_000) when none is passed', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 'sub_test' }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // Spy on the static factory (Node here doesn't expose `.timeout` on the
    // returned signal) so we can pin the exact deadline without waiting 20s.
    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(new AbortController().signal);

    try {
      await razorpay('/subscriptions', { method: 'POST', body: '{}' });

      expect(timeoutSpy).toHaveBeenCalledTimes(1);
      expect(timeoutSpy).toHaveBeenCalledWith(20_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(init.signal).toBeInstanceOf(AbortSignal);
    } finally {
      timeoutSpy.mockRestore();
      globalThis.fetch = originalFetch;
    }
  });

  it('never overrides a caller-provided signal', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 'sub_test' }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(new AbortController().signal);

    try {
      const customSignal = new AbortController().signal;
      await razorpay('/subscriptions', { signal: customSignal });

      // A caller signal short-circuits the default entirely.
      expect(timeoutSpy).not.toHaveBeenCalled();
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(init.signal).toBe(customSignal);
    } finally {
      timeoutSpy.mockRestore();
      globalThis.fetch = originalFetch;
    }
  });
});

// ─── POST /v1/billing/subscription — Razorpay plan amount guard ──

describe('POST /v1/billing/subscription - Razorpay plan amount must equal plan_pricing + GST', () => {
  function primeSubscribe(razorpayPlanAmount: number) {
    mockRetailerFindUnique.mockResolvedValue({ trial_ends_at: null });
    mockSubscriptionFindFirst.mockResolvedValue(null);
    mockPlanPricingFindUnique.mockResolvedValue({ plan: 'STARTER', monthly_paise: 99900 });
    mockSubscriptionCreate.mockResolvedValue({});
    mockRetailerUpdate.mockResolvedValue({});
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes('/plans/')
          ? { item: { amount: razorpayPlanAmount } }
          : { id: 'sub_new', status: 'created' },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  it('refuses (503) before creating a Razorpay subscription when the plan amount is stale', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = primeSubscribe(117882 + 11800); // price edited, Razorpay plan not recreated
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/subscription',
      payload: { plan: 'STARTER' },
    });
    globalThis.fetch = originalFetch;

    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('PLAN_PRICE_MISMATCH');
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/subscriptions'))).toBe(false);
    expect(mockSubscriptionCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it('creates the subscription when the plan amount equals base + 18% GST', async () => {
    const originalFetch = globalThis.fetch;
    const fetchMock = primeSubscribe(117882);
    const app = await buildApp();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/billing/subscription',
      payload: { plan: 'STARTER' },
    });
    globalThis.fetch = originalFetch;

    expect(res.statusCode).toBeLessThan(300);
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/subscriptions'))).toBe(true);
    expect(mockSubscriptionCreate).toHaveBeenCalledTimes(1);
    await app.close();
  });

  // RC-215: a PAST_DUE subscription is still live at Razorpay (charge retries), so a
  // second subscribe must be refused like TRIAL/ACTIVE.
  it('treats PAST_DUE as a live subscription when checking for one in progress', async () => {
    const originalFetch = globalThis.fetch;
    primeSubscribe(117882);
    const app = await buildApp();
    await app.inject({
      method: 'POST',
      url: '/v1/billing/subscription',
      payload: { plan: 'STARTER' },
    });
    globalThis.fetch = originalFetch;

    expect(mockSubscriptionFindFirst.mock.calls[0]?.[0]?.where.status.in).toEqual(
      expect.arrayContaining(['TRIAL', 'ACTIVE', 'PAST_DUE']),
    );
    await app.close();
  });
});
