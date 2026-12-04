// H5-5 / RC-150 — the Ken Burns url fallback fetched photo.url with a bare fetch() and read the
// whole body. Source pin: the job runs the shared SSRF-safe fetch with the capped reader instead.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('./generate-ken-burns-video.ts', import.meta.url), 'utf8');

describe('generate-ken-burns-video url fallback', () => {
  it('has no bare fetch() or unbounded arrayBuffer()', () => {
    expect(src).not.toMatch(/(?<![\w.])fetch\(/);
    expect(src).not.toMatch(/\.arrayBuffer\(\)/);
  });
  it('uses ssrfSafeFetch + readCappedBuffer', () => {
    expect(src).toMatch(/ssrfSafeFetch\(photo\.url\)/);
    expect(src).toMatch(/readCappedBuffer\(/);
  });
});

// RC-217: photo lookup scoped to the job's retailer and to a live (not trashed) product.
describe('generate-ken-burns-video ownership', () => {
  it('scopes photos by retailer_id and product.deleted_at', () => {
    expect(src).toMatch(
      /productPhoto\.findMany\(\{\s*where: \{ product_id, retailer_id, product: \{ deleted_at: null \} \}/,
    );
  });
});
