// RC-079 — the OpenAI embeddings client must not inherit the SDK's 10 min timeout.
import { describe, expect, it, vi } from 'vitest';

const { clientOptions, secret } = vi.hoisted(() => ({
  clientOptions: [] as Record<string, unknown>[],
  secret: { value: 'sk-test' },
}));

vi.mock('openai', () => ({
  default: class {
    embeddings = { create: async () => ({ data: [{ embedding: [0.1] }] }) };
    constructor(opts: Record<string, unknown>) {
      clientOptions.push(opts);
    }
  },
}));
vi.mock('@kanchuki/db', () => ({ getSecret: async () => secret.value }));

const { generateEmbedding } = await import('./embedder.js');

describe('embedder OpenAI client', () => {
  it('is built with a 60 s timeout and 1 retry', async () => {
    await generateEmbedding('pink suit');
    expect(clientOptions[0]).toMatchObject({ timeout: 60_000, maxRetries: 1 });
  });

  it('rebuilds the client when OPENAI_API_KEY is rotated (RC-223)', async () => {
    await generateEmbedding('pink suit');
    secret.value = 'sk-rotated';
    await generateEmbedding('pink suit');
    expect(clientOptions.at(-1)).toMatchObject({ apiKey: 'sk-rotated' });
  });
});
