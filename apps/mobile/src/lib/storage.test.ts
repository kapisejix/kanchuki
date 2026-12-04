import * as SecureStore from 'expo-secure-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
}));

const getItemAsync = vi.mocked(SecureStore.getItemAsync);

// storage.ts keeps a module-level cache, so each test loads a fresh copy.
async function load() {
  vi.resetModules();
  return import('./storage');
}

beforeEach(() => {
  vi.useFakeTimers();
  getItemAsync.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('storage.getItem (RC-204)', () => {
  it('does not cache the timeout fallback — next read hits SecureStore again', async () => {
    const { getItem } = await load();
    getItemAsync.mockReturnValueOnce(new Promise(() => {})); // hung Keystore read
    const first = getItem('auth_token');
    await vi.advanceTimersByTimeAsync(3000);
    expect(await first).toBeNull();

    getItemAsync.mockResolvedValueOnce('tok-1');
    expect(await getItem('auth_token')).toBe('tok-1');
    expect(getItemAsync).toHaveBeenCalledTimes(2);
  });

  it('caches a real read', async () => {
    const { getItem } = await load();
    getItemAsync.mockResolvedValueOnce('tok-1');
    expect(await getItem('auth_token')).toBe('tok-1');
    expect(await getItem('auth_token')).toBe('tok-1');
    expect(getItemAsync).toHaveBeenCalledTimes(1);
  });

  it('a setItem during an in-flight read is not overwritten by the stale read', async () => {
    const { getItem, setItem } = await load();
    let resolveRead: (v: string | null) => void = () => {};
    getItemAsync.mockReturnValueOnce(
      new Promise((r) => {
        resolveRead = r;
      }),
    );
    const pending = getItem('auth_token');
    await setItem('auth_token', 'new-tok');
    resolveRead('old-tok');

    expect(await pending).toBe('new-tok');
    expect(await getItem('auth_token')).toBe('new-tok');
  });
});
