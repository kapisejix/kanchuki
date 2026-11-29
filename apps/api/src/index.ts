// Sentry — must load before anything else so it can instrument http/pg/fastify.
import './instrument.js';
import { createHmac } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { dbHealthCheck, disconnectPrisma } from '@kanchuki/db';
import { createClient } from '@supabase/supabase-js';
import Fastify from 'fastify';
import {
  checkSchemaDrift,
  getSchemaDrift,
  schemaHealth,
  startSchemaDriftRecheck,
} from './lib/schema-drift.js';

import { getRedis, startWorkers, stopWorkers } from './jobs/index.js';
import { registerShutdown } from './lib/graceful-shutdown.js';
import { authPlugin } from './plugins/auth.js';
import { parseJsonAllowEmpty } from './plugins/empty-json-body.js';
import { errorHandler } from './plugins/error-handler.js';
import { adminSettingsRoutes } from './routes/admin-settings.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { billingRoutes } from './routes/billing.js';
import { catalogImportRoutes } from './routes/catalog-import.js';
import { categoryRoutes } from './routes/categories.js';
import { collectionRoutes } from './routes/collections.js';
import { customerRoutes } from './routes/customers.js';
import { growthRoutes } from './routes/growth/index.js';
import { postTemplatesRoutes } from './routes/post-templates.js';
import { productAttributeRoutes } from './routes/product-attributes.js';
import { productRoutes } from './routes/products.js';
import { publicRoutes } from './routes/public.js';
import { publicGrowthRoutes } from './routes/public/public-growth.js';
import { pushDeviceRoutes } from './routes/push-devices.js';
import { retailerRoutes } from './routes/retailers.js';
import { searchRoutes } from './routes/search.js';
import { staffRoutes } from './routes/staff.js';
import { supportSessionRoutes } from './routes/support-sessions.js';
import { teamRoutes } from './routes/team.js';
import { msg91WebhookRoutes } from './routes/webhooks/msg91.js';
import { razorpayxPayoutWebhookRoutes } from './routes/webhooks/razorpayx-payout.js';
import { whatsappCatalogWebhookRoutes } from './routes/webhooks/whatsapp-catalog.js';

// Fail fast at boot instead of 500ing the first request that touches
// encrypted secrets (F-012) — previously masterKey() only threw inside
// request handlers when this was missing.
if (!process.env.ENCRYPTION_MASTER_KEY) {
  console.error(
    '[startup] ENCRYPTION_MASTER_KEY not set — required to decrypt IntegrationSetting rows (F-012). Exiting.',
  );
  process.exit(1);
}

// Collection share links / WhatsApp messages / QR codes are built from
// WEB_URL (routes/collections.ts). A missing or stale value silently ships
// broken /c/{slug} links that 404 in the customer's browser — warn loudly at
// boot so a bad Railway env var is caught at deploy time, not by a retailer's
// first WhatsApp share. Must point at the customer web app (e.g. kanchuki.app),
// NOT the API's own railway.app preview URL.
if (!process.env.WEB_URL) {
  console.warn(
    '[startup] WEB_URL is NOT set — collection share links will be relative (/c/{slug}) and will not open from WhatsApp. Set WEB_URL to the customer web app URL (e.g. https://kanchuki.app) in the API Railway env.',
  );
} else if (process.env.WEB_URL.includes('.up.railway.app')) {
  console.warn(
    `[startup] WEB_URL points at a Railway preview URL (${process.env.WEB_URL}) — preview subdomains change on service recreation and are not the permanent customer URL. Set WEB_URL to the custom domain (e.g. https://kanchuki.app) or collection links will break.`,
  );
}

const server = Fastify({
  logger: process.env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty' } } : true,
  // Trust exactly one hop (Railway's edge; api.kanchuki.app CNAMEs straight to
  // *.up.railway.app, no CDN in front). `true` trusted every hop, so request.ip was the
  // client-controlled leftmost X-Forwarded-For entry: a spoofed header passed the admin
  // IP allowlist and escaped every per-IP rate limit. Add a hop if a CDN is ever put in front.
  trustProxy: process.env.NODE_ENV === 'production' ? 1 : false,
});

// Tolerate an empty `application/json` body (parse as {}) instead of Fastify
// v5's default 400 FST_ERR_CTP_EMPTY_JSON_BODY — see plugins/empty-json-body.ts.
// Webhook route plugins register their own encapsulated raw-body parser, which
// still overrides this within their subtree.
server.addContentTypeParser('application/json', { parseAs: 'string' }, parseJsonAllowEmpty);

// ─── Global Supabase Client (for auth verification) ──────────────

export const supabase = createClient(
  process.env.SUPABASE_URL ?? '',
  process.env.SUPABASE_SERVICE_KEY ?? '',
  { auth: { autoRefreshToken: false, persistSession: false } },
);

// ─── Register Plugins ─────────────────────────────────────────────

await server.register(helmet, {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'https:', 'data:'],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
  },
  // API is called cross-origin by design (web app on a different domain,
  // CORS below authorizes it) — helmet's default same-origin CORP silently
  // blocks the browser from reading every response even when CORS allows it.
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

await server.register(cors, {
  origin:
    process.env.NODE_ENV === 'production'
      ? [process.env.WEB_URL ?? '', /^https:\/\/([a-z0-9-]+\.)*kanchuki\.app$/]
      : true,
  credentials: true,
  // Let the browser read download headers on cross-origin file responses
  // (e.g. the admin commission CSV export reads content-disposition for the
  // suggested filename — not on the default CORS-safelisted set).
  exposedHeaders: ['content-disposition'],
});

// ─── Cookie Plugin (for admin CSRF protection) ────────────────────
// COOKIE_SECRET must be a fixed value in production: the Date.now()-based
// fallback below regenerates on every process start, silently invalidating
// every admin CSRF cookie (and logged-in session) on each restart/deploy.
if (!process.env.COOKIE_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error(
    'COOKIE_SECRET must be set in production (admin CSRF cookies would rotate on every restart otherwise)',
  );
}
await server.register(cookie, {
  secret:
    process.env.COOKIE_SECRET ??
    createHmac('sha256', 'kanchuki-cookie').update(Date.now().toString()).digest('hex'),
});

// ─── Rate Limiting (global + per-route) ───────────────────────────
// Backend: BullMQ's Redis connection (startWorkers called at startup,
// so getRedis() returns the same ioredis instance used by job queues).
await server.register(rateLimit, {
  global: true,
  max: 200,
  timeWindow: '1 minute',
  redis: getRedis(),
  // Key by IP only — never trust a client-supplied header here. Rate
  // limiting runs before auth, so there's no verified retailer identity to
  // key on yet; a client-supplied x-retailer-id would let anyone bypass
  // every limiter (including admin login's) by rotating it per request.
  keyGenerator: (request) => request.ip,
});

// ─── Auth Plugin ──────────────────────────────────────────────────

await server.register(authPlugin);

// ─── Error Handler ────────────────────────────────────────────────

server.setErrorHandler(errorHandler);

// ─── Routes ──────────────────────────────────────────────────────

await server.register(authRoutes, { prefix: '/v1/auth' });
await server.register(publicRoutes, { prefix: '/v1/public' });
await server.register(retailerRoutes, { prefix: '/v1/retailers' });
await server.register(productRoutes, { prefix: '/v1/products' });
await server.register(postTemplatesRoutes, { prefix: '/v1/post-templates' });
await server.register(categoryRoutes, { prefix: '/v1/categories' });
await server.register(productAttributeRoutes, { prefix: '/v1/product-attributes' });
await server.register(customerRoutes, { prefix: '/v1/customers' });
await server.register(collectionRoutes, { prefix: '/v1/collections' });
await server.register(pushDeviceRoutes, { prefix: '/v1/push-devices' });
await server.register(searchRoutes, { prefix: '/v1/search' });
await server.register(billingRoutes, { prefix: '/v1/billing' });
await server.register(adminRoutes, { prefix: '/v1/admin' });
await server.register(adminSettingsRoutes, { prefix: '/v1/admin' });
await server.register(growthRoutes, { prefix: '/v1/growth' });
await server.register(publicGrowthRoutes, { prefix: '/v1/public' });
await server.register(catalogImportRoutes, { prefix: '/v1' });
await server.register(staffRoutes, { prefix: '/v1/staff' });
await server.register(supportSessionRoutes, { prefix: '/v1/support-sessions' });
await server.register(teamRoutes, { prefix: '/v1/team' });
await server.register(msg91WebhookRoutes, { prefix: '/v1' });
// Phase II: WhatsApp catalog webhook (Meta → Kanchuki, HMAC-verified)
await server.register(whatsappCatalogWebhookRoutes, { prefix: '/v1' });
// T7: RazorpayX payouts webhook (RazorpayX → Kanchuki, HMAC-verified with its
// own secret — see routes/webhooks/razorpayx-payout.ts)
await server.register(razorpayxPayoutWebhookRoutes, { prefix: '/v1' });

// ─── Health Check ─────────────────────────────────────────────────
// Deep health: verifies DB + Redis connectivity. Returns 503 if any
// critical dependency is down — Railway / load-balancer uses this for
// routing (unhealthy instances get pulled from the pool).
server.get('/health', async (_request, reply) => {
  const [db, redis] = await Promise.allSettled([
    dbHealthCheck(),
    (async () => {
      const start = Date.now();
      try {
        await getRedis().ping();
        return { ok: true as const, latencyMs: Date.now() - start };
      } catch (err) {
        // H8-4: anonymous route — driver text carries hosts/ports; log it, don't return it.
        server.log.warn({ err }, 'health check: redis unreachable');
        return { ok: false as const, latencyMs: Date.now() - start, error: 'unreachable' };
      }
    })(),
  ]);

  const dbResult =
    db.status === 'fulfilled' ? db.value : { ok: false, latencyMs: 0, error: 'promise rejected' };
  const redisResult =
    redis.status === 'fulfilled'
      ? redis.value
      : { ok: false, latencyMs: 0, error: 'promise rejected' };

  // RC-160: a model column the DB lacks. Names stay in logs/Sentry; the body only says "drift".
  // Fails the probe only when SCHEMA_DRIFT_BLOCKS_HEALTH=1 (owner opt-in, default report-only).
  const schema = schemaHealth(getSchemaDrift(), process.env.SCHEMA_DRIFT_BLOCKS_HEALTH === '1');

  const healthy = dbResult.ok && redisResult.ok && !schema.failsHealth;
  reply.code(healthy ? 200 : 503);

  return {
    status: healthy ? 'ok' : 'degraded',
    ts: Date.now(),
    db: dbResult,
    redis: redisResult,
    schema: schema.status,
  };
});

// ─── Start ────────────────────────────────────────────────────────

async function start(): Promise<void> {
  const port = Number.parseInt(process.env.PORT ?? '3001');
  try {
    // Start BullMQ workers (non-blocking — if Redis is down, workers fail
    // gracefully and jobs via addTaggingJob/etc. will be caught and logged).
    startWorkers().catch((err) => {
      server.log.warn({ err }, 'BullMQ workers failed to start — background jobs disabled');
    });
    // RC-160: look for missing model columns BEFORE the first /health probe so a deploy that
    // expects an unapplied migration is visible to it. Capped at 3 s; never throws.
    await Promise.race([checkSchemaDrift(), new Promise((r) => setTimeout(r, 3000))]);
    await server.listen({ port, host: '0.0.0.0' });
    // RC-220: stop taking requests + jobs, let in-flight ones finish, then release pools and exit.
    registerShutdown([
      [() => server.close(), () => stopWorkers()],
      [() => getRedis().quit(), () => disconnectPrisma()],
    ]);
    startSchemaDriftRecheck();
    server.log.info(`API running on port ${port}`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

await start();
