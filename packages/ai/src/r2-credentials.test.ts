// RC-223 — an R2 key rotated in the vault must reach the S3 client. Without an `expiration`
// the AWS SDK memoizes the first credentials forever, so the old key signed until redeploy.
import { describe, expect, it, vi } from 'vitest';

const { secret } = vi.hoisted(() => ({ secret: { accessKey: 'AKOLD' } }));
vi.mock('@kanchuki/db', () => ({
  getSecret: async (name: string) => (name === 'R2_ACCESS_KEY_ID' ? secret.accessKey : 'x'),
}));

const { getUploadPresignedUrl } = await import('./r2.js');

const accessKeyOf = async () =>
  new URL(
    await getUploadPresignedUrl('uploads/pending/a.jpg', 'image/jpeg', 300, 1024),
  ).searchParams
    .get('X-Amz-Credential')
    ?.split('/')[0];

describe('R2 credentials', () => {
  it('picks up a rotated access key on the next request', async () => {
    expect(await accessKeyOf()).toBe('AKOLD');
    secret.accessKey = 'AKNEW';
    expect(await accessKeyOf()).toBe('AKNEW');
  });
});
