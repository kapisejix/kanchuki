// RC-209: seed.ts starts with deleteMany() on retailers, customers, payments,
// audit logs... Run against a shared database it is a full wipe. Only local
// hosts (dev machine or a docker-compose service) are allowed, with no
// override: a staging/prod URL can never be one env var away from a wipe.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'postgres', 'db']);

export function assertSeedTargetIsLocal(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed: NODE_ENV is production.');
  }
  let host: string;
  try {
    host = new URL(env.DATABASE_URL ?? '').hostname;
  } catch {
    throw new Error('Refusing to seed: DATABASE_URL is missing or not a valid URL.');
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to seed: DATABASE_URL host "${host}" is not local (${[...LOCAL_HOSTS].join(', ')}). The seed deletes every retailer, customer and payment.`,
    );
  }
}
