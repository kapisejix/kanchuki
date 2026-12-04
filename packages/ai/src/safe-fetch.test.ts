import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockLookup = vi.fn();
vi.mock('node:dns/promises', () => ({ lookup: mockLookup, default: { lookup: mockLookup } }));

const { ssrfSafeFetch, readCappedBuffer } = await import('./safe-fetch.js');

function jsonResponse(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), init);
}

beforeEach(() => {
  mockLookup.mockReset();
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ssrfSafeFetch', () => {
  it('blocks a private IP literal without hitting DNS', async () => {
    await expect(ssrfSafeFetch('http://127.0.0.1/x')).rejects.toThrow(/Blocked unsafe address/);
    expect(mockLookup).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('blocks the cloud metadata address', async () => {
    await expect(ssrfSafeFetch('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      /Blocked unsafe address/,
    );
  });

  it('blocks a hostname that resolves to a private IP', async () => {
    mockLookup.mockResolvedValue([{ address: '10.0.0.5', family: 4 }]);
    await expect(ssrfSafeFetch('http://internal.example.com/x')).rejects.toThrow(
      /Blocked unsafe address/,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('blocks non-http(s) protocols', async () => {
    await expect(ssrfSafeFetch('file:///etc/passwd')).rejects.toThrow(/unsupported protocol/);
  });

  it('allows a public host and returns the response', async () => {
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ ok: true }));
    const res = await ssrfSafeFetch('http://cdn.example.com/photo.jpg');
    expect(res.status).toBe(200);
  });

  it('re-checks the host on every redirect hop and blocks an internal redirect target', async () => {
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    vi.mocked(fetch).mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }),
    );
    await expect(ssrfSafeFetch('http://cdn.example.com/photo.jpg')).rejects.toThrow(
      /Blocked unsafe address/,
    );
  });

  it('gives up after too many redirects', async () => {
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    vi.mocked(fetch).mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'http://cdn.example.com/next' } }),
    );
    await expect(ssrfSafeFetch('http://cdn.example.com/photo.jpg')).rejects.toThrow(
      /Too many redirects/,
    );
  });

  it('rejects a declared Content-Length over the byte cap', async () => {
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    vi.mocked(fetch).mockResolvedValue(
      new Response(null, { status: 200, headers: { 'content-length': String(26 * 1024 * 1024) } }),
    );
    await expect(ssrfSafeFetch('http://cdn.example.com/huge.jpg')).rejects.toThrow(
      /Response too large/,
    );
  });
});

describe('readCappedBuffer', () => {
  it('reads a normal body fully', async () => {
    const res = jsonResponse({ hello: 'world' });
    const buf = await readCappedBuffer(res);
    expect(JSON.parse(buf.toString())).toEqual({ hello: 'world' });
  });

  it('throws once a streamed body exceeds the byte cap, even with no Content-Length', async () => {
    const bigChunk = new Uint8Array(26 * 1024 * 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bigChunk);
        controller.close();
      },
    });
    const res = new Response(stream);
    await expect(readCappedBuffer(res)).rejects.toThrow(/exceeded/);
  });
});

// H5-4 / RC-149 — ranges the blocklist missed: CGNAT, benchmark, NAT64 (maps onto any IPv4,
// incl. cloud metadata), deprecated site-local. The neighbours just outside must stay allowed.
describe('ssrfSafeFetch — reserved ranges (H5-4)', () => {
  it.each(['100.64.0.1', '100.127.255.254', '198.18.0.1', '198.19.255.255'])(
    'blocks the IPv4 literal %s',
    async (ip) => {
      await expect(ssrfSafeFetch(`http://${ip}/x`)).rejects.toThrow(/Blocked unsafe address/);
    },
  );

  it.each(['64:ff9b::a9fe:a9fe', 'fec0::1', 'febf::1'])(
    'blocks a host that resolves to %s',
    async (address) => {
      mockLookup.mockResolvedValue([{ address, family: 6 }]);
      await expect(ssrfSafeFetch('http://v6.example.com/x')).rejects.toThrow(
        /Blocked unsafe address/,
      );
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['100.63.255.255', '100.128.0.1', '198.17.255.255', '198.20.0.1', '93.184.216.34'])(
    'still allows the public neighbour %s',
    async (ip) => {
      vi.mocked(fetch).mockResolvedValue(jsonResponse({ ok: true }));
      const res = await ssrfSafeFetch(`http://${ip}/x`);
      expect(res.status).toBe(200);
    },
  );
});

// RC-219 — the abort timer used to be cleared once headers arrived, so a server
// that sent headers and then dripped the body hung readCappedBuffer forever.
describe('ssrfSafeFetch deadline covers the body read (RC-219)', () => {
  // Body that never ends on its own but errors when the fetch signal aborts,
  // the way undici's body stream does.
  function dripResponse(signal: AbortSignal | null | undefined): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        signal?.addEventListener('abort', () => controller.error(signal.reason));
      },
    });
    return new Response(body, { status: 200 });
  }

  it('aborts a slow-drip body once the deadline passes', async () => {
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    vi.mocked(fetch).mockImplementation(async (_url, init) => dripResponse(init?.signal));
    const res = await ssrfSafeFetch('http://cdn.example.com/drip.jpg', undefined, undefined, 50);
    await expect(readCappedBuffer(res)).rejects.toThrow();
  });

  it('defaults to a 60 s deadline and lets a caller signal win', async () => {
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ ok: true }));
    const spy = vi.spyOn(AbortSignal, 'timeout');
    await ssrfSafeFetch('http://cdn.example.com/a.jpg');
    expect(spy).toHaveBeenCalledWith(60_000);
    spy.mockClear();
    const own = new AbortController().signal;
    await ssrfSafeFetch('http://cdn.example.com/b.jpg', { signal: own });
    expect(spy).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls[1]?.[1]?.signal).toBe(own);
    spy.mockRestore();
  });
});
