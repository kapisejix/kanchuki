import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cachedFetch, clearRequestCache } from './request-cache';

/**
 * Deterministic tests for the cache TTL jitter (0–50% of the base TTL, applied
 * per entry at write time). Fake timers control Date.now(), a Math.random spy
 * pins the jitter to a known value, and global fetch is stubbed so no network
 * is involved. cachedFetch is pure fetch logic — no RN imports, so none of
 * setup.ts's component mocks are needed.
 */

let fetchCalls: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  fetchCalls = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
  vi.stubGlobal('fetch', fetchCalls);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearRequestCache();
});

describe('cachedFetch GET caching', () => {
  it('serves a cached GET without a second network call', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // jitter 0 → expires at exactly the base TTL
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 1000 });
    expect(fetchCalls).toHaveBeenCalledTimes(1);

    // t=999ms — inside the 1000ms window
    await vi.advanceTimersByTimeAsync(999);
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 1000 });
    expect(fetchCalls).toHaveBeenCalledTimes(1);
  });

  it('refetches once the jittered expiry passes', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // jitter 0 → expiry at exactly 1000ms
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 1000 });

    await vi.advanceTimersByTimeAsync(1001);
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 1000 });
    expect(fetchCalls).toHaveBeenCalledTimes(2);
  });

  it('jitter spreads expiries — entry survives past the base TTL when jitter > 0', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999); // jitter ≈ 50% of TTL → expiry ≈ 1500ms
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 1000 });

    // Base TTL passed but the jittered expiry hasn't — still served from cache.
    await vi.advanceTimersByTimeAsync(1001);
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 1000 });
    expect(fetchCalls).toHaveBeenCalledTimes(1);
  });

  it('getCacheTtlMs: 0 still disables caching (jitter never applies)', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 0 });
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 0 });
    expect(fetchCalls).toHaveBeenCalledTimes(2);
  });

  it('clearRequestCache drops entries so the next call refetches', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 60_000 });

    clearRequestCache();
    await cachedFetch('https://api.test/data', { getCacheTtlMs: 60_000 });
    expect(fetchCalls).toHaveBeenCalledTimes(2);
  });
});

// RC-239: a GET still in flight when the cache is cleared (logout) must not write its
// response back — the key has no auth, so the next account would see it for the TTL.
describe('in-flight GET vs cache clear (RC-239)', () => {
  function deferredFetch() {
    let resolve!: (r: Response) => void;
    fetchCalls.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    );
    return (body: string) => resolve(new Response(body, { status: 200 }));
  }

  it('a GET that finishes after clearRequestCache() is not cached', async () => {
    const finish = deferredFetch();
    const pending = cachedFetch('https://api.test/me');
    clearRequestCache(); // logout while the GET is on the wire
    finish('{"user":"old account"}');
    await pending;

    await cachedFetch('https://api.test/me');
    expect(fetchCalls).toHaveBeenCalledTimes(2); // refetched, not served the old account's data
  });

  it('a GET that finishes after a mutation is not cached', async () => {
    const finish = deferredFetch();
    const pending = cachedFetch('https://api.test/products');
    await cachedFetch('https://api.test/products', { method: 'POST', body: '{}' });
    finish('{"products":[]}'); // pre-mutation snapshot
    await pending;

    await cachedFetch('https://api.test/products');
    expect(fetchCalls).toHaveBeenCalledTimes(3);
  });

  it('a GET started after the clear can still be deduped and cached', async () => {
    const finish = deferredFetch();
    const first = cachedFetch('https://api.test/me');
    clearRequestCache();
    const second = cachedFetch('https://api.test/me'); // new request, own entry
    finish('{"user":"old"}');
    await first;
    await second;
    expect(fetchCalls).toHaveBeenCalledTimes(2);
    await cachedFetch('https://api.test/me');
    expect(fetchCalls).toHaveBeenCalledTimes(2); // second's response was cached
  });
});
