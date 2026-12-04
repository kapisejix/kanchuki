import type { Server } from 'node:http';
import { deflateSync } from 'node:zlib';
import { MY_STYLE_CONSENT } from '@kanchuki/shared';
import { expect, test } from '@playwright/test';
import { API_STUB_ORIGIN, closeStub, createStubServer, json, listenStub } from './support/api-stub';
import { watchClientErrors } from './support/responsive';

// F-045 PR-7 - /my-style selfie flow, end to end through the REAL web proxy.
//
// Real: a production `next start` build, real Chrome, the real /api/my-style proxy
// (so the photo's bytes really cross it), real image decode + re-encode in the
// browser. Stubbed (RC-048): the API on :3001, the only thing that cannot run here.
//
// The stub records what reached it, so the multipart round trip is asserted on the
// bytes (PR-7 T12: the old text-body proxy corrupted exactly this).

type Analyze = { query: string; contentType: string; body: Buffer };

type StubState = {
  signedIn: boolean;
  /** What the analyze POST answers. */
  analyzeStatus: number;
  /** Polls answered "processing" before "ready". */
  processingPolls: number;
  profile: null | { undertone: string; depth: string; frame: string };
  analyzed: Analyze[];
  /** Feed request bodies that reached the API, parsed. */
  feeds: Record<string, unknown>[];
  polls: number;
  cleared: number;
};

const state: StubState = {
  signedIn: true,
  analyzeStatus: 202,
  processingPolls: 1,
  profile: null,
  analyzed: [],
  feeds: [],
  polls: 0,
  cleared: 0,
};

let apiStub: Server | null = null;

// A PNG the browser must decode and send back as a JPEG (the API refuses anything else).
// It must also pass the on-device quality gate (#366, photo-quality.ts checkPixels), or the
// sheet stops at the check and never uploads: 256 px (= analysisEdge, so no resample), grey
// 8 px checkerboard of 70/180 → mean luma 125 (45-225), sharp edges (blur variance far above
// 25), equal channels (no colour cast). No face, but headless Chrome has no FaceDetector, so
// the face checks are skipped (the server read covers faces).
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function checkerboardPng(size = 256, cell = 8): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const rows = Buffer.alloc(size * (size + 1)); // each row: filter byte 0 + pixels
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      rows[y * (size + 1) + 1 + x] = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 180 : 70;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
const PHOTO_PNG = checkerboardPng();

function readBody(req: import('node:http').IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

test.beforeAll(async () => {
  apiStub = createStubServer((req, res) => {
    const url = new URL(req.url ?? '/', API_STUB_ORIGIN);
    const path = url.pathname;

    if (path === '/v1/public/passport/me') {
      if (!state.signedIn) {
        json(res, 401, { error: { code: 'UNAUTHORIZED', message: 'No session' } });
        return;
      }
      json(res, 200, {
        account: {
          id: 'customer-1',
          name: 'Ananya',
          phone_masked: '••••••9999',
          usual_size: 'M',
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

    if (req.method === 'POST' && path === '/v1/public/my-style/feed') {
      void readBody(req).then((raw) => {
        state.feeds.push(JSON.parse(raw.toString('utf8') || '{}'));
        json(res, 200, {
          data: [],
          meta: {
            total: 0,
            page: 1,
            limit: 12,
            sort: 'best',
            location_scope: 'city',
            rationale_source: 'none',
            truncated: false,
            style_profile: state.profile
              ? { ...state.profile, palette: { good: ['maroon', 'teal'], avoid: ['yellow'] } }
              : null,
          },
        });
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/public/my-style/analyze') {
      void readBody(req).then((body) => {
        state.analyzed.push({
          query: url.search,
          contentType: String(req.headers['content-type'] ?? ''),
          body,
        });
        if (state.analyzeStatus !== 202) {
          json(res, state.analyzeStatus, { error: { code: 'X', message: 'RAW API SENTENCE' } });
          return;
        }
        json(res, 202, { data: { job_id: 'mystyle_e2e', status: 'processing' } });
      });
      return;
    }

    if (req.method === 'GET' && path === '/v1/public/my-style/analyze/mystyle_e2e') {
      state.polls += 1;
      if (state.polls <= state.processingPolls) {
        json(res, 200, { data: { status: 'processing' } });
        return;
      }
      // Find similar: a garment descriptor, and nothing is written to the account.
      if (state.analyzed.at(-1)?.query.includes('mode=garment')) {
        json(res, 200, {
          data: {
            status: 'ready',
            garment: {
              category: 'Kurti',
              color_family: 'yellow',
              pattern: 'Printed',
              embellishments: ['Zari Work'],
            },
          },
        });
        return;
      }
      state.profile = { undertone: 'warm', depth: 'medium', frame: 'tall' };
      // The real ready poll carries the read's confidence; without it the sheet assumes 'low'
      // and asks the drape test (D4) first.
      json(res, 200, { data: { status: 'ready', profile: state.profile, confidence: 'high' } });
      return;
    }

    // The palette card and the sheet's result read the saved profile here (#365, research R3),
    // not from the feed. Same shape as the API's savedProfile().
    if (req.method === 'GET' && path === '/v1/public/my-style/profile') {
      json(res, 200, {
        data: {
          style_profile: state.profile
            ? {
                ...state.profile,
                saved_at: null,
                source: 'photo',
                palette: { good: ['maroon', 'teal'], avoid: ['yellow'] },
              }
            : null,
          measurements: null,
          taste: null,
        },
      });
      return;
    }

    if (req.method === 'POST' && path === '/v1/public/my-style/profile/clear') {
      void readBody(req).then(() => {
        state.cleared += 1;
        state.profile = null;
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
  Object.assign(state, {
    signedIn: true,
    analyzeStatus: 202,
    processingPolls: 1,
    profile: null,
    analyzed: [],
    feeds: [],
    polls: 0,
    cleared: 0,
  });
  await context.clearCookies();
});

const openSheet = async (page: import('@playwright/test').Page) => {
  await page.goto('/my-style');
  // #365 renamed the hub button (was "Selfie / full body").
  await page.getByRole('button', { name: 'My colours' }).click();
  await expect(page.getByText(MY_STYLE_CONSENT.title)).toBeVisible();
};

test('a signed-out visitor is sent to login and brought back to /my-style', async ({ page }) => {
  state.signedIn = false;
  await page.goto('/my-style');
  await page.waitForURL(
    (u) => u.pathname === '/login' && u.searchParams.get('return_to') === '/my-style',
  );
});

test('the camera input does not exist until the consent is accepted', async ({ page }) => {
  // #366: where the browser has a live camera (getUserMedia) the sheet opens it in-page instead
  // of a file input. Take that away so the file-input fallback, and its `capture`, is what shows.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined });
  });
  await openSheet(page);
  expect(await page.locator('input[type="file"]').count()).toBe(0);

  await page.getByRole('button', { name: MY_STYLE_CONSENT.acceptLabel }).click();
  // Camera + gallery pickers; the camera one keeps the front-facing capture.
  expect(await page.locator('input[type="file"]').count()).toBe(2);
  expect(await page.getByTestId('my-style-selfie-input').getAttribute('capture')).toBe('user');
  expect(await page.getByTestId('my-style-gallery-input').getAttribute('capture')).toBeNull();
});

test('happy path: the photo crosses the proxy as a JPEG, the palette appears', async ({ page }) => {
  const client = watchClientErrors(page);
  await openSheet(page);
  await page.getByRole('button', { name: MY_STYLE_CONSENT.acceptLabel }).click();
  // Chrome has a live camera here, so the in-page camera is offered and the gallery picker is
  // the file path (same prepareUpload pipeline as the camera's shot).
  await expect(page.getByRole('button', { name: 'Open camera' })).toBeVisible();

  await page
    .getByTestId('my-style-gallery-input')
    .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PHOTO_PNG });

  // #366 result screen (was "Your palette is ready" / "See my picks").
  await expect(page.getByText('Your colours are ready')).toBeVisible({ timeout: 30_000 });

  // Exactly one upload, with the consent version in the query and a multipart body
  // whose photo part is a JPEG (FF D8 FF) - the browser re-encoded the PNG.
  expect(state.analyzed).toHaveLength(1);
  const [sent] = state.analyzed;
  if (!sent) throw new Error('no analyze request was recorded');
  expect(sent.query).toBe(`?consent_version=${MY_STYLE_CONSENT.version}`);
  expect(sent.contentType).toMatch(/^multipart\/form-data; boundary=/);
  expect(sent.body.includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
  expect(sent.body.includes(Buffer.from('name="photo"'))).toBe(true);

  await page.getByRole('dialog').getByRole('button', { name: 'Shop my colours' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Your palette', { exact: true })).toBeVisible();
  await expect(page.getByText('maroon')).toBeVisible();
  await expect(page.getByText('yellow')).toBeVisible();
  // Never a skin-colour label on the card.
  await expect(page.getByText(/undertone|complexion|skin/i)).toHaveCount(0);
  client.expectClean('the My Style selfie flow');
});

test('over the monthly limit: plain copy, no polling, never the API sentence', async ({ page }) => {
  state.analyzeStatus = 402;
  await openSheet(page);
  await page.getByRole('button', { name: MY_STYLE_CONSENT.acceptLabel }).click();
  await page
    .getByTestId('my-style-gallery-input')
    .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PHOTO_PNG });

  await expect(page.getByText(/used this month's limit/i)).toBeVisible();
  expect(await page.getByText('RAW API SENTENCE').count()).toBe(0);
  expect(state.polls).toBe(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('Clear my data reaches the API and the palette card goes away', async ({ page }) => {
  state.profile = { undertone: 'warm', depth: 'medium', frame: 'tall' };
  await page.goto('/my-style');
  await expect(page.getByText('Your palette', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Clear my data' }).click();

  await expect(page.getByText('Your palette', { exact: true })).toHaveCount(0);
  expect(state.cleared).toBe(1);
});

test('the kids form has no file input', async ({ page }) => {
  await page.goto('/my-style');
  await page.getByRole('button', { name: 'For my child' }).click();
  expect(await page.locator('input[type="file"]').count()).toBe(0);
});

test('find similar: the garment photo goes up as mode=garment, the descriptor rides with the feed, Clear drops it', async ({
  page,
}) => {
  const client = watchClientErrors(page);
  await page.goto('/my-style');
  await page.getByRole('button', { name: 'Find similar' }).click();
  await expect(page.getByText(MY_STYLE_CONSENT.title)).toBeVisible();
  expect(await page.locator('input[type="file"]').count()).toBe(0);
  await page.getByRole('button', { name: MY_STYLE_CONSENT.acceptLabel }).click();

  // A garment is picked from the gallery: no `capture`, so no forced front camera.
  const input = page.locator('input[type="file"]');
  expect(await input.getAttribute('capture')).toBeNull();
  await input.setInputFiles({ name: 'kurti.png', mimeType: 'image/png', buffer: PHOTO_PNG });

  await expect(page.getByText('Showing pieces like this')).toBeVisible({ timeout: 30_000 });
  expect(state.analyzed).toHaveLength(1);
  const [garment] = state.analyzed;
  if (!garment) throw new Error('no analyze request was recorded');
  expect(garment.query).toBe(`?consent_version=${MY_STYLE_CONSENT.version}&mode=garment`);
  expect(garment.body.includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);

  await page.getByRole('button', { name: 'See matches' }).click();
  await expect(page.getByText('yellow Kurti, Printed, Zari Work')).toBeVisible();
  await expect
    .poll(() => state.feeds.at(-1)?.similar)
    .toEqual({
      category: 'Kurti',
      color_family: 'yellow',
      pattern: 'Printed',
      embellishments: ['Zari Work'],
    });
  // Nothing about the garment becomes a palette on the account.
  await expect(page.getByText('Your palette', { exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByText(/Looking for/)).toHaveCount(0);
  await expect.poll(() => state.feeds.at(-1)?.similar).toBeUndefined();
  client.expectClean('the My Style find-similar flow');
});
