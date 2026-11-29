/**
 * Request cache + deduplication for API calls.
 *
 * - **Deduplication**: If two callers request the same URL + method + body
 *   simultaneously, only one actual fetch fires. The second caller gets the
 *   same promise.
 * - **GET cache**: Successful GET responses are cached in memory for a
 *   configurable TTL (default 30s) so screens that mount after a recent
 *   fetch skip the network entirely.
 * - **Timeout**: Every request gets an AbortController-backed timeout
 *   (default 10s — generous for 3G).
 * - **No offline queue** yet — that's Phase 1 work.
 */

const inflight = new Map<string, Promise<unknown>>();
const cache = new Map<string, { data: unknown; expiresAt: number }>();

// RC-239: bumped on every clear (logout, mutation). A GET that started before a clear must not
// write its response back afterwards — the key carries no auth, so after a logout the next
// account would be served the previous account's data for the TTL.
let generation = 0;
function invalidateAll(): void {
  generation++;
  cache.clear();
}

/** Default TTL for cached GET responses (30s).  Set to 0 to disable. */
const DEFAULT_GET_TTL_MS = 30_000;

/**
 * TTL jitter (0–50% of the base TTL) applied per entry at write time.
 * Entries cached at the same instant expire at slightly different times,
 * spreading refetch load instead of thundering-herding the API at one shared
 * expiry boundary. In-flight dedup already collapses concurrent same-key
 * requests; jitter kills the herd across different keys that happen to be
 * cached at the same moment (e.g. a screen batch-mounting many list queries
 * right after a cold start or logout).
 */
const CACHE_TTL_JITTER_FRACTION = 0.5;

/** Default timeout per request (10s — fits 3G budget). */
const DEFAULT_TIMEOUT_MS = 10_000;

function cacheKey(url: string, method: string, body?: BodyInit | null): string {
  return `${method}:${url}:${body ?? ''}`;
}

// Error thrown by cachedJsonRequest — api.ts catches it by checking .code/.status
// (avoiding a circular import between the two modules).
class RequestError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    /** Optional structured payload forwarded from the server error envelope
     * (e.g. per-target results on an all-failed social publish, T-7.2). */
    public readonly results?: unknown[] | null,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

/**
 * Thin wrapper around `fetch` that adds:
 * - timeout (AbortController)
 * - GET response caching (in-memory, configurable TTL)
 * - in-flight request deduplication (one fetch per unique URL+method+body)
 *
 * Does **not** change the return shape — callers still get `Response`.
 */
export async function cachedFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number; getCacheTtlMs?: number } = {},
): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const body = init.body;
  const timeoutMs = init.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const getTtl = init.getCacheTtlMs ?? DEFAULT_GET_TTL_MS;
  const key = cacheKey(url, method, body as string | null);

  // ── GET cache hit ───────────────────────────────────────────────
  if (method === 'GET' && getTtl > 0) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return new Response(JSON.stringify(hit.data), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
  }

  // ── Deduplication — return in-flight promise if same key ────────
  if (inflight.has(key)) {
    const resp = (await inflight.get(key)) as Response;
    return resp.clone();
  }

  // ── Build the actual fetch with timeout ─────────────────────────
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedIn = generation;

  const fetchPromise = (async () => {
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });

      // Cache successful GET responses
      if (method === 'GET' && getTtl > 0 && response.ok) {
        const cloned = response.clone();
        try {
          const data = await cloned.json();
          // RC-239: checked after the body read too — a clear can land while it streams.
          if (startedIn !== generation) return response;
          // TTL jitter: each entry expires at base TTL + 0–50% random offset.
          cache.set(key, {
            data,
            expiresAt:
              Date.now() + getTtl + Math.floor(Math.random() * getTtl * CACHE_TTL_JITTER_FRACTION),
          });
        } catch {
          /* non-JSON response — don't cache */
        }
      }

      // Mutations invalidate the whole GET cache — otherwise a refetch
      // triggered right after a POST/PUT/PATCH/DELETE can still be served
      // stale data from this cache even though react-query thinks it refetched.
      if (method !== 'GET' && response.ok) {
        invalidateAll();
      }

      return response;
    } finally {
      clearTimeout(timer);
    }
  })();

  inflight.set(key, fetchPromise);
  // Only drop our own entry — after clearRequestCache() a newer request may own this key.
  // Registered before the caller awaits, so it runs first; .catch keeps a rejection handled here.
  fetchPromise
    .finally(() => {
      if (inflight.get(key) === fetchPromise) inflight.delete(key);
    })
    .catch(() => {});
  return fetchPromise;
}

/** Syntactic sugar: wrapped JSON request that returns `T` directly. */
export async function cachedJsonRequest<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number; getCacheTtlMs?: number } = {},
): Promise<T> {
  const response = await cachedFetch(url, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string; results?: unknown[] | null };
    };
    throw new RequestError(
      body.error?.code ?? 'UNKNOWN',
      body.error?.message ?? `Request failed (${response.status})`,
      response.status,
      body.error?.results ?? null,
    );
  }

  // 204 No Content (DELETE, etc.) — return undefined instead of parsing empty body
  if (response.status === 204) return undefined as T;

  // Safely parse JSON body — some endpoints might return 200 with empty body
  try {
    return (await response.json()) as T;
  } catch {
    // Empty or malformed response body — return undefined for void endpoints,
    // throw for everything else so callers get a meaningful error
    throw new RequestError(
      'PARSE_ERROR',
      `Invalid JSON response from ${url} (status ${response.status})`,
      response.status,
    );
  }
}

/** Clear the entire request cache (useful after logout or mutation). */
export function clearRequestCache(): void {
  invalidateAll();
  inflight.clear();
}
