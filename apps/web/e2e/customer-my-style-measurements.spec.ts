import type { Server } from 'node:http';
import { MY_STYLE_BODY_CONSENT } from '@kanchuki/shared';
import { expect, test } from '@playwright/test';
import { API_STUB_ORIGIN, closeStub, createStubServer, json, listenStub } from './support/api-stub';
import { watchClientErrors } from './support/responsive';

// F-045 spec steps 2-4 + B2 - the /my-style "Your size" card (usual size first, then custom
// measurements in inches) and the suggested size it drives, in real Chrome through the REAL web
// proxy. Stubbed (RC-048): only the API on :3001. The card is seeded from GET /profile
// (#369/#372), not from the feed.

type Body = Record<string, unknown>;
type Measurements = {
  height_cm: number | null;
  bust_cm: number | null;
  waist_cm: number | null;
  hip_cm: number | null;
  usual_size: string | null;
  saved_at: string | null;
};

const state: {
  measurements: Measurements | null;
  saves: Body[];
  withdrawn: number;
  saveStatus: number;
} = { measurements: null, saves: [], withdrawn: 0, saveStatus: 200 };

let apiStub: Server | null = null;

function readJson(req: import('node:http').IncomingMessage): Promise<Body> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')));
  });
}

test.beforeAll(async () => {
  apiStub = createStubServer((req, res) => {
    const path = new URL(req.url ?? '/', API_STUB_ORIGIN).pathname;

    if (path === '/v1/public/passport/me') {
      json(res, 200, {
        account: {
          id: 'customer-1',
          name: 'Ananya',
          phone_masked: '••••••9999',
          usual_size: null,
          city: 'Jaipur',
        },
      });
      return;
    }
    // The shortlist bar reads the account wishlist (Phase 3, shortlist.ts). Empty = nothing saved.
    if (req.method === 'GET' && path === '/v1/public/passport/wishlist') {
      json(res, 200, { items: [] });
      return;
    }

    // What the card is seeded from (savedProfile() in public-my-style.ts).
    if (req.method === 'GET' && path === '/v1/public/my-style/profile') {
      json(res, 200, {
        data: { style_profile: null, measurements: state.measurements, taste: null },
      });
      return;
    }
    if (req.method === 'POST' && path === '/v1/public/my-style/feed') {
      void readJson(req).then(() => {
        const bust = state.measurements?.bust_cm ?? null;
        json(res, 200, {
          data: [
            {
              id: 'p1',
              name: 'Test Kurti',
              price_min: 150000,
              price_max: 150000,
              primary_photo_url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
              distance_km: null,
              retailer: { shop_name: 'Test Store', slug: 'test-store', city: 'Jaipur' },
              // 34 in = 86 cm: the size this product's chart gives for that bust.
              suggested_size: bust === 86 ? { size: 'M' } : null,
            },
          ],
          meta: {
            total: 1,
            page: 1,
            limit: 12,
            sort: 'best',
            location_scope: 'city',
            rationale_source: 'none',
            truncated: false,
            size_matches: bust === 86 ? 1 : null,
            style_profile: null,
            measurements: state.measurements,
            taste: null,
          },
        });
      });
      return;
    }
    if (req.method === 'POST' && path === '/v1/public/my-style/measurements') {
      void readJson(req).then((body) => {
        state.saves.push(body);
        if (state.saveStatus !== 200) {
          json(res, state.saveStatus, { error: { code: 'X', message: 'RAW API SENTENCE' } });
          return;
        }
        // A save only touches the fields it sends (a usual-size save keeps the numbers).
        const prev = state.measurements;
        const num = (k: 'height_cm' | 'bust_cm' | 'waist_cm' | 'hip_cm') =>
          k in body ? ((body[k] as number | null) ?? null) : (prev?.[k] ?? null);
        state.measurements = {
          height_cm: num('height_cm'),
          bust_cm: num('bust_cm'),
          waist_cm: num('waist_cm'),
          hip_cm: num('hip_cm'),
          usual_size:
            'usual_size' in body
              ? ((body.usual_size as string | null) ?? null)
              : (prev?.usual_size ?? null),
          saved_at: new Date().toISOString(),
        };
        json(res, 200, { data: { measurements: state.measurements } });
      });
      return;
    }
    if (req.method === 'POST' && path === '/v1/public/my-style/measurements/withdraw') {
      void readJson(req).then(() => {
        state.withdrawn += 1;
        state.measurements = null;
        json(res, 200, { data: { ok: true } });
      });
      return;
    }
    json(res, 404, { error: { code: 'NOT_FOUND', message: `No stub for ${path}` } });
  });
  await listenStub(apiStub);
});

test.afterAll(async () => {
  await closeStub(apiStub);
});

test.beforeEach(async ({ context }) => {
  Object.assign(state, { measurements: null, saves: [], withdrawn: 0, saveStatus: 200 });
  await context.clearCookies();
});

const BUST = 'Bust / chest (inches)';

test('consent comes first, declining shows no form, accepting shows the size picker and fields and no weight', async ({
  page,
}) => {
  await page.goto('/my-style');
  await expect(page.getByText(MY_STYLE_BODY_CONSENT.title)).toBeVisible();
  await expect(page.getByLabel('Waist (inches)')).toHaveCount(0);
  await expect(page.getByRole('radio')).toHaveCount(0);

  await page.getByRole('button', { name: MY_STYLE_BODY_CONSENT.declineLabel }).click();
  await expect(page.getByRole('heading', { name: 'Your size' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add my size' })).toBeVisible();
  await expect(page.getByLabel('Waist (inches)')).toHaveCount(0);
  expect(state.saves).toHaveLength(0);

  await page.getByRole('button', { name: 'Add my size' }).click();
  await page.getByRole('button', { name: MY_STYLE_BODY_CONSENT.acceptLabel }).click();
  await expect(page.getByRole('radio', { name: 'M', exact: true })).toHaveCount(1);
  for (const l of [BUST, 'Waist (inches)', 'Hip (inches)', 'Height feet', 'Height inches']) {
    await expect(page.getByLabel(l)).toBeVisible();
  }
  await expect(page.getByLabel(/weight/i)).toHaveCount(0);
  expect(state.saves).toHaveLength(0);
});

test('validation blocks an out-of-range number and nothing reaches the API', async ({ page }) => {
  await page.goto('/my-style');
  await page.getByRole('button', { name: MY_STYLE_BODY_CONSENT.acceptLabel }).click();
  await page.getByLabel(BUST).fill('99');
  await page.getByRole('button', { name: 'Save measurements' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText(/Bust \/ chest should be between/);
  expect(state.saves).toHaveLength(0);

  await page.getByLabel(BUST).fill('');
  await page.getByRole('button', { name: 'Save measurements' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('Enter at least one measurement');
  expect(state.saves).toHaveLength(0);
});

test('the usual size saves with the consent version and reads back picked', async ({ page }) => {
  await page.goto('/my-style');
  await page.getByRole('button', { name: MY_STYLE_BODY_CONSENT.acceptLabel }).click();
  // The radios are visually hidden (sr-only); the shopper taps the label.
  await page.locator('label', { hasText: /^L$/ }).click();
  await page.getByRole('button', { name: 'Save my size' }).click();

  await expect.poll(() => state.saves.length).toBe(1);
  expect(state.saves[0]).toEqual({
    usual_size: 'L',
    consent_version: MY_STYLE_BODY_CONSENT.version,
  });
  // Re-seeded from GET /profile: picked, and the consent step is not shown again.
  await expect(page.getByRole('radio', { name: 'L', exact: true })).toBeChecked();
  await expect(page.getByText(MY_STYLE_BODY_CONSENT.title)).toHaveCount(0);
});

test('save sends the consent version, the product shows "Your size: M", remove clears it', async ({
  page,
}) => {
  const client = watchClientErrors(page);
  await page.goto('/my-style');
  await expect(page.getByText('Test Kurti')).toBeVisible();
  await expect(page.getByText(/Your size:/)).toHaveCount(0);

  await page.getByRole('button', { name: MY_STYLE_BODY_CONSENT.acceptLabel }).click();
  await page.getByLabel(BUST).fill('34');
  await page.getByRole('button', { name: 'Save measurements' }).click();

  await expect(page.getByText('Your size: M')).toBeVisible();
  expect(state.saves).toHaveLength(1);
  expect(state.saves[0]).toEqual({ bust_cm: 86, consent_version: MY_STYLE_BODY_CONSENT.version });
  // Read back from the saved profile, in inches.
  await expect(page.getByLabel(BUST)).toHaveValue('34');

  await page.getByRole('button', { name: 'Remove my measurements' }).click();
  await expect(page.getByText(/Your size:/)).toHaveCount(0);
  expect(state.withdrawn).toBe(1);
  client.expectClean('the My Style measurements flow');
});

test('a failed save says so plainly and never shows the API sentence', async ({ page }) => {
  state.saveStatus = 500;
  await page.goto('/my-style');
  await page.getByRole('button', { name: MY_STYLE_BODY_CONSENT.acceptLabel }).click();
  await page.getByLabel(BUST).fill('34');
  await page.getByRole('button', { name: 'Save measurements' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText(
    'We could not save your measurements',
  );
  expect(await page.getByText('RAW API SENTENCE').count()).toBe(0);
  await expect(page.getByText('Saved.')).toHaveCount(0);
});
