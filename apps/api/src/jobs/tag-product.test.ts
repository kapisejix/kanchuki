import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUpdateManyPhoto = vi.fn();
const mockUpdateProduct = vi.fn();
const mockFindFirstProduct = vi.fn();
const mockCountProduct = vi.fn();
const mockTagProductImageUrls = vi.fn();
const mockAddEmbeddingJob = vi.fn();
const mockFetchImageBuffer = vi.fn();
const mockFindFirstBg = vi.fn();
const mockFindFirstPhoto = vi.fn();
const mockFindManyColorFamily = vi.fn();

// F-010 quota gate (checkQuota/incrementUsage) — no plan_limits/override row
// in these fixtures, so effectiveLimit() resolves null and every call is a
// fail-open no-op, same as the unseeded-table behavior in production today.
const mockFindUniqueOverride = vi.fn().mockResolvedValue(null);
const mockFindUniqueOrThrowRetailer = vi.fn().mockResolvedValue({ plan: 'STARTER' });
const mockFindUniquePlanLimit = vi.fn().mockResolvedValue(null);
const mockUpsertUsageCounter = vi.fn().mockResolvedValue({});

vi.mock('@kanchuki/db', () => ({
  prisma: {
    productPhoto: { updateMany: mockUpdateManyPhoto, findFirst: mockFindFirstPhoto },
    backgroundImage: { findFirst: mockFindFirstBg },
    colorFamily: { findMany: mockFindManyColorFamily },
    product: {
      update: mockUpdateProduct,
      findFirst: mockFindFirstProduct,
      count: mockCountProduct,
    },
    retailer: { findUniqueOrThrow: mockFindUniqueOrThrowRetailer },
    retailerLimitOverride: { findUnique: mockFindUniqueOverride },
    planLimit: { findUnique: mockFindUniquePlanLimit },
    usageCounter: { upsert: mockUpsertUsageCounter },
  },
  Prisma: {},
}));

vi.mock('@kanchuki/ai', () => ({
  tagProductImageUrls: mockTagProductImageUrls,
  // Weighted quota reserve (F-023): return a fixed credit cost so the
  // checkQuota gate is deterministic in tests.
  reserveAiCredits: vi.fn().mockResolvedValue(5),
  // Best-effort cleanup is called with auto_cleanup=true (default) but
  // doesn't need to do anything in unit tests — the tagging assertions
  // are what we're actually testing.
  fetchImageBuffer: mockFetchImageBuffer,
  uploadBuffer: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./index.js', () => ({
  addEmbeddingJob: mockAddEmbeddingJob,
}));

// Real reserve/settle behaviour, with settle() made observable (H6-2).
const mockSettle = vi.hoisted(() => vi.fn());
vi.mock('../lib/ai-usage.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/ai-usage.js')>();
  return {
    ...actual,
    reserveTaggingQuota: async (retailerId: string) => {
      const q = await actual.reserveTaggingQuota(retailerId);
      return {
        ...q,
        settle: async () => {
          mockSettle(retailerId);
          await q.settle();
        },
      };
    },
  };
});

const { handleTagProduct } = await import('./tag-product.js');
const { clearColorFamilyCache } = await import('../lib/color-families.js');

const baseData = {
  product_id: 'prod_1',
  retailer_id: 'retailer_1',
  photo_url: 'https://cdn.example.com/front.jpg',
  r2_key: 'retailer_1/prod_1/front.jpg',
};

const fakeTags = {
  category: 'Kurti',
  subtype: 'Kurti',
  product_type: 'Readymade',
  primary_color: 'Pink',
  secondary_colors: [],
  fabric_estimate: 'Cotton',
  pattern: 'Printed',
  embellishments: [],
  neck_style: 'Round Neck',
  sleeve_type: 'Full Sleeve',
  style: ['Anarkali Suits'],
  fabrics: ['Cotton'],
  price_range_estimate: null,
  design_number_visible: null,
  is_catalog_image: false,
  search_tags: ['pink kurti'],
  confidence_notes: null,
  product_name: 'Pink Printed Kurti',
  short_description: 'A pink printed cotton kurti, great for casual wear.',
};

beforeEach(() => {
  clearColorFamilyCache();
  mockFindManyColorFamily.mockReset().mockResolvedValue([{ name: 'pink', aliases: ['gulabi'] }]);
  mockUpdateManyPhoto.mockReset().mockResolvedValue({ count: 1 });
  mockUpdateProduct.mockReset().mockResolvedValue({});
  mockFindFirstProduct.mockReset().mockResolvedValue({
    name: null,
    sku: null,
    description: null,
    subtype: null,
  });
  mockCountProduct.mockReset().mockResolvedValue(0);
  mockTagProductImageUrls.mockReset();
  mockAddEmbeddingJob.mockReset().mockResolvedValue(undefined);
  mockFetchImageBuffer.mockReset().mockRejectedValue(new Error('mock: no network'));
  mockFindFirstBg.mockReset().mockResolvedValue(null);
  mockFindFirstPhoto.mockReset().mockResolvedValue(null);
  mockFindUniqueOverride.mockReset().mockResolvedValue(null);
  mockFindUniqueOrThrowRetailer.mockReset().mockResolvedValue({ plan: 'STARTER' });
  mockFindUniquePlanLimit.mockReset().mockResolvedValue(null);
  mockUpsertUsageCounter.mockReset().mockResolvedValue({});
  mockSettle.mockReset();
});

describe('handleTagProduct', () => {
  it('tags the primary photo only', async () => {
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await handleTagProduct(baseData);

    // The job now passes attribution opts (onProviderUsed) as the second arg.
    expect(mockTagProductImageUrls).toHaveBeenCalledWith(
      [baseData.photo_url],
      expect.objectContaining({ onProviderUsed: expect.any(Function) }),
    );
  });

  it('writes tags to product and marks primary photo tagged, then queues embedding', async () => {
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await handleTagProduct(baseData);

    expect(mockUpdateProduct).toHaveBeenCalledWith({
      where: { id: 'prod_1' },
      data: expect.objectContaining({
        ai_tagged: true,
        ai_tag_error: null,
        category: 'Kurti',
        primary_color: 'Pink',
      }),
    });

    expect(mockUpdateManyPhoto).toHaveBeenNthCalledWith(2, {
      where: { product_id: 'prod_1', is_primary: true },
      data: expect.objectContaining({ ai_tagged: true }),
    });

    expect(mockAddEmbeddingJob).toHaveBeenCalledWith({
      product_id: 'prod_1',
      retailer_id: 'retailer_1',
    });
  });

  it('includes design_number metadata only when visible on tag', async () => {
    mockTagProductImageUrls.mockResolvedValue({
      ...fakeTags,
      design_number_visible: 'DN-2201',
    });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct).toHaveBeenCalledWith({
      where: { id: 'prod_1' },
      data: expect.objectContaining({
        metadata: { design_number: 'DN-2201', is_catalog_image: false },
      }),
    });
  });

  // RC-229: a re-tag merges design_number into metadata — never wipes translations/dummy flags.
  it('merges design_number into existing metadata instead of replacing it', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: null,
      sku: null,
      description: null,
      subtype: null,
      metadata: { translations: { hi: { name: 'गुलाबी कुर्ती' } }, dummy: true },
    });
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, design_number_visible: 'DN-2201' });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data.metadata).toEqual({
      translations: { hi: { name: 'गुलाबी कुर्ती' } },
      dummy: true,
      design_number: 'DN-2201',
      is_catalog_image: false,
    });
  });

  // RC-230: a product trashed/purged after enqueue costs no quota, no AI call, no write, no retry.
  it('skips a trashed or missing product before reserving quota or calling the tagger', async () => {
    mockFindFirstProduct.mockResolvedValue(null);
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await expect(handleTagProduct(baseData)).resolves.toBeUndefined();

    expect(mockFindFirstProduct).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'prod_1', retailer_id: 'retailer_1', deleted_at: null },
      }),
    );
    expect(mockFindUniqueOrThrowRetailer).not.toHaveBeenCalled(); // quota reserve never ran
    expect(mockSettle).not.toHaveBeenCalled();
    expect(mockTagProductImageUrls).not.toHaveBeenCalled();
    expect(mockUpdateProduct).not.toHaveBeenCalled();
    expect(mockUpdateManyPhoto).not.toHaveBeenCalled();
    expect(mockAddEmbeddingJob).not.toHaveBeenCalled();
  });

  it('RC-218: keeps existing metadata keys when writing design_number', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: null,
      sku: null,
      description: null,
      subtype: null,
      metadata: { dummy: true, design_number: 'OLD' },
    });
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, design_number_visible: 'DN-2201' });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct).toHaveBeenCalledWith({
      where: { id: 'prod_1' },
      data: expect.objectContaining({
        metadata: { dummy: true, design_number: 'DN-2201', is_catalog_image: false },
      }),
    });
  });

  it('fills name/sku/description/subtype when currently unset', async () => {
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await handleTagProduct(baseData);

    expect(mockUpdateProduct).toHaveBeenCalledWith({
      where: { id: 'prod_1' },
      data: expect.objectContaining({
        name: 'Pink Printed Kurti',
        description: 'A pink printed cotton kurti, great for casual wear.',
        subtype: 'Kurti',
        sku: 'KP0001',
        styles: ['Anarkali Suits'],
        fabrics: ['Cotton'],
      }),
    });
  });

  it('never overwrites a retailer-edited name/sku/description/subtype on re-tag', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: 'Retailer Custom Name',
      sku: 'CUSTOM-1',
      description: 'Retailer written description',
      subtype: 'Custom Subtype',
    });
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await handleTagProduct(baseData);

    const call = mockUpdateProduct.mock.calls[0]?.[0];
    expect(call.data).not.toHaveProperty('name');
    expect(call.data).not.toHaveProperty('sku');
    expect(call.data).not.toHaveProperty('description');
    expect(call.data).not.toHaveProperty('subtype');
    // count() shouldn't even be queried — sku was already set.
    expect(mockCountProduct).not.toHaveBeenCalled();
  });

  it('fills occasions from the tags while the product has none', async () => {
    mockFindFirstProduct.mockResolvedValue({ name: null, sku: null, occasions: [] });
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, occasions: ['Wedding', 'Festive'] });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data.occasions).toEqual(['Wedding', 'Festive']);
  });

  it('fills audience + age band while the product has none', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: null,
      sku: null,
      audience: null,
      kids_age_group: null,
    });
    mockTagProductImageUrls.mockResolvedValue({
      ...fakeTags,
      audience: 'GIRLS',
      kids_age_group: 'AGE_3_5',
    });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data).toMatchObject({
      audience: 'GIRLS',
      kids_age_group: 'AGE_3_5',
    });
  });

  it('never overwrites a retailer-set audience on re-tag', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: null,
      sku: null,
      audience: 'MEN',
      kids_age_group: null,
    });
    mockTagProductImageUrls.mockResolvedValue({
      ...fakeTags,
      audience: 'GIRLS',
      kids_age_group: 'AGE_3_5',
    });

    await handleTagProduct(baseData);

    const data = mockUpdateProduct.mock.calls[0]?.[0].data;
    expect(data).not.toHaveProperty('audience');
    expect(data).not.toHaveProperty('kids_age_group');
  });

  it('fills only the age band when the retailer set a kids audience but no age', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: null,
      sku: null,
      audience: 'BOYS',
      kids_age_group: null,
    });
    mockTagProductImageUrls.mockResolvedValue({
      ...fakeTags,
      audience: 'GIRLS',
      kids_age_group: 'AGE_6_8',
    });

    await handleTagProduct(baseData);

    const data = mockUpdateProduct.mock.calls[0]?.[0].data;
    expect(data).not.toHaveProperty('audience');
    expect(data.kids_age_group).toBe('AGE_6_8');
  });

  it('writes no audience when the tagger abstains', async () => {
    mockFindFirstProduct.mockResolvedValue({ name: null, sku: null, audience: null });
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, audience: null });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data).not.toHaveProperty('audience');
  });

  it('keeps no age band when the tagged audience is an adult one', async () => {
    mockFindFirstProduct.mockResolvedValue({ name: null, sku: null, audience: null });
    mockTagProductImageUrls.mockResolvedValue({
      ...fakeTags,
      audience: 'WOMEN',
      kids_age_group: 'AGE_3_5',
    });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data).toMatchObject({
      audience: 'WOMEN',
      kids_age_group: null,
    });
  });

  it('never overwrites existing occasions on re-tag', async () => {
    mockFindFirstProduct.mockResolvedValue({ name: null, sku: null, occasions: ['Casual'] });
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, occasions: ['Wedding'] });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data).not.toHaveProperty('occasions');
  });

  it('leaves occasions alone when the tagger returns none', async () => {
    mockFindFirstProduct.mockResolvedValue({ name: null, sku: null, occasions: [] });
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, occasions: [] });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data).not.toHaveProperty('occasions');
  });

  it('never overwrites retailer-picked styles/fabrics on re-tag', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: null,
      sku: null,
      description: null,
      subtype: null,
      styles: ['Indo Western'],
      fabrics: ['Silk'],
    });
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await handleTagProduct(baseData);

    const call = mockUpdateProduct.mock.calls[0]?.[0];
    expect(call.data).not.toHaveProperty('styles');
    expect(call.data).not.toHaveProperty('fabrics');
    // name/sku/description/subtype are still filled (all null in the fixture)
    expect(call.data).toHaveProperty('name');
    expect(call.data).toHaveProperty('subtype');
  });

  it('never overwrites retailer-picked styles on re-tag even when AI returns more', async () => {
    mockFindFirstProduct.mockResolvedValue({
      name: null,
      sku: null,
      description: null,
      subtype: null,
      styles: ['Indo Western'],
    });
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await handleTagProduct(baseData);

    const call = mockUpdateProduct.mock.calls[0]?.[0];
    // styles were retailer-picked → untouched; fabrics still fill (empty)
    expect(call.data).not.toHaveProperty('styles');
    expect(call.data).toHaveProperty('fabrics');
  });

  it('F-045: writes color_family derived from primary_color', async () => {
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, primary_color: 'Gulabi' });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data.color_family).toBe('pink');
  });

  it('F-045: unmapped colour writes color_family null (a re-tag never keeps the old family)', async () => {
    mockTagProductImageUrls.mockResolvedValue({ ...fakeTags, primary_color: 'Chartreuse' });

    await handleTagProduct(baseData);

    expect(mockUpdateProduct.mock.calls[0]?.[0].data.color_family).toBeNull();
  });

  it('F-045: a family lookup failure never fails tagging — color_family left untouched, tags still saved', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockFindManyColorFamily.mockRejectedValue(new Error('db down'));
    mockTagProductImageUrls.mockResolvedValue(fakeTags);

    await expect(handleTagProduct(baseData)).resolves.toBeUndefined();

    const data = mockUpdateProduct.mock.calls[0]?.[0].data;
    expect(data).not.toHaveProperty('color_family'); // not wiped to null
    expect(data).toMatchObject({ ai_tagged: true, primary_color: 'Pink' });
    expect(mockAddEmbeddingJob).toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled(); // loud, not silent (RC-059)
    errSpy.mockRestore();
  });

  it('marks product failed and rethrows when tagging fails', async () => {
    mockTagProductImageUrls.mockRejectedValue(new Error('Claude timed out'));

    await expect(handleTagProduct(baseData)).rejects.toThrow('Claude timed out');

    expect(mockUpdateProduct).toHaveBeenCalledWith({
      where: { id: 'prod_1' },
      data: { ai_tagged: false, ai_tag_error: 'Claude timed out' },
    });
    expect(mockAddEmbeddingJob).not.toHaveBeenCalled();
  });

  // H6-2: the credits reserved before the provider call are settled exactly once on every exit.
  it('settles the quota reserve once after a successful tag', async () => {
    mockTagProductImageUrls.mockResolvedValue(fakeTags);
    await handleTagProduct(baseData);
    expect(mockSettle).toHaveBeenCalledOnce();
    expect(mockSettle).toHaveBeenCalledWith('retailer_1');
  });

  it('settles the quota reserve once when tagging throws (BullMQ retries and re-reserves)', async () => {
    mockTagProductImageUrls.mockRejectedValue(new Error('Claude timed out'));
    await expect(handleTagProduct(baseData)).rejects.toThrow('Claude timed out');
    expect(mockSettle).toHaveBeenCalledOnce();
  });
});
