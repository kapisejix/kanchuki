// F-032 Phase A — AI Studio Shoots (PhotoRoom-style).
//
// Retailer-facing endpoints for generating a subject-consistent studio
// background on a product photo via FLUX Kontext. TEMPLATE-ONLY (no
// free-text prompts): the retailer picks one of the 4 presets in
// STUDIO_TEMPLATES (@kanchuki/shared) and the API does the rest.
//
// Flow: POST → 202 {job_id} → mobile polls GET status?job_id= until
// 'ready' (returns the new photo) or 'failed' (returns the error). The
// generation runs on the STUDIO_SHOOT BullMQ queue (10–60s), never holding
// this HTTP request open.
//
// Plan gate: Growth/Pro only (spec §24.7 — studio shoots are included in
// those plans' AI cost budget). STARTER → 402 FEATURE_UNAVAILABLE.
// Quota: STUDIO_SHOOT is a metered QuotaResourceType (F-010) — the slot is
// reserved atomically at enqueue (reserveJobQuota, keyed by job_id) and the job
// hands it back unless it produced a photo (jobs/studio-shoot.ts). Admin sets
// the per-plan cap at /admin/plan-limits.
import { prisma } from '@kanchuki/db';
import { productProfile, studioStyleBlock } from '@kanchuki/shared';
import { createId } from '@paralleldrive/cuid2';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { addStudioShootJob } from '../../jobs/index.js';
import { checkQuota, getQuotaStatus, refundJobQuota, reserveJobQuota } from '../../lib/quota.js';
import {
  type StudioEngine,
  getStudioJobStatus,
  isStudioShootConfigured,
} from '../../lib/studio-shoot.js';
import { isDelegate } from '../../plugins/auth.js';
import {
  AppError,
  forbidden,
  notFound,
  serviceUnavailable,
  validationError,
} from '../../plugins/error-handler.js';

const StudioShootBodySchema = z.object({
  template: z.string().min(1),
});

export const productsStudioRoutes: FastifyPluginAsync = async (server) => {
  // ─── GET /products/studio-styles ────────────────────────────────
  // The retailer-facing catalog: PUBLISHED styles this plan may use.
  // Prompt + engine are deliberately omitted (server-side only).
  //
  // `?product_id=` narrows the list to the styles that product may use (option
  // matrix §4–§6, same rule POST enforces) and reports `meta.model_available` so
  // the app can hide the Models tab with a reason instead of offering a 422.
  // Without it the list is unchanged (older app builds).
  server.get('/studio-styles', async (request) => {
    const q = z.object({ product_id: z.string().min(1).optional() }).safeParse(request.query);
    if (!q.success) throw validationError('Invalid product_id', 'product_id');

    const retailer = await prisma.retailer.findUniqueOrThrow({
      where: { id: request.retailerId },
      select: { plan: true },
    });
    const rows = await prisma.studioStyle.findMany({
      // F-034: VIDEO styles share the table; they belong to the promo-video picker only.
      where: { status: 'PUBLISHED', kind: 'IMAGE', plans: { has: retailer.plan } },
      orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }],
      select: {
        slug: true,
        label: true,
        description: true,
        tab: true,
        audience: true,
        thumbnail_url: true,
      },
    });
    if (!q.data.product_id) {
      return { data: rows, meta: { model_available: true, model_unavailable_reason: null } };
    }

    const product = await prisma.product.findFirst({
      where: { id: q.data.product_id, retailer_id: request.retailerId },
      select: {
        name: true,
        category: true,
        subtype: true,
        product_type: true,
        is_unstitched: true,
        audience: true,
      },
    });
    if (!product) throw notFound('Product');
    const profile = productProfile(product);
    return {
      data: rows.filter((r) => studioStyleBlock(r.slug, profile, r.tab) === null),
      meta: {
        model_available: profile.modelAllowed,
        // Any model slug gives the same product-level reason; null when allowed.
        model_unavailable_reason: studioStyleBlock('MI-01', profile, 'MODEL'),
      },
    };
  });

  // ─── POST /products/:id/photos/:photoId/studio-shoot ─────────────
  // Enqueue a studio-shoot generation job. Returns 202 immediately; the
  // mobile app polls GET .../studio-shoot/status?job_id= for the result.
  server.post(
    '/:id/photos/:photoId/studio-shoot',
    { config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } },
    async (request, reply) => {
      const { id, photoId } = request.params as { id: string; photoId: string };

      // H2-3: a delegated session must not spend the retailer's STUDIO_SHOOT quota.
      if (isDelegate(request)) throw forbidden('Only the shop team can run AI edits');

      // All plans get AI Studio Shoots — the STUDIO_SHOOT quota (admin-set
      // per-plan image cap at /admin/plan-limits) is the only limiter.
      if (!(await isStudioShootConfigured())) {
        throw serviceUnavailable(
          'AI Studio Shoots are not configured yet. Please configure an API key in Admin → Integrations.',
        );
      }

      // Fail-fast read so an over-quota retailer still gets the 402 before any validation work.
      // The real gate is the atomic reserveJobQuota just before the enqueue below (RC-102).
      await checkQuota(request.retailerId, 'STUDIO_SHOOT');

      const body = StudioShootBodySchema.safeParse(request.body ?? {});
      if (!body.success) {
        throw validationError(body.error.issues[0]?.message ?? 'Invalid studio style', 'template');
      }

      // Resolve the style from the DB catalog (studio_styles). Only PUBLISHED
      // rows are usable; the retailer's plan must be in the row's `plans` array.
      const style = await prisma.studioStyle.findFirst({
        where: { slug: body.data.template, status: 'PUBLISHED', kind: 'IMAGE' },
      });
      if (!style) throw validationError('Unknown or unavailable studio style.', 'template');

      const retailer = await prisma.retailer.findUniqueOrThrow({
        where: { id: request.retailerId },
        select: { plan: true },
      });
      if (!style.plans.includes(retailer.plan)) {
        throw new AppError(
          'FEATURE_UNAVAILABLE',
          'This studio style is not included in your plan.',
          403,
        );
      }

      // Photo must belong to this retailer's product.
      const isVariant = photoId.startsWith('variant-');
      const realPhotoId = isVariant ? photoId.replace('variant-', '') : photoId;

      let photo = await prisma.productPhoto.findFirst({
        where: { id: realPhotoId, product_id: id, retailer_id: request.retailerId },
        select: { id: true, width: true, height: true, size_bytes: true },
      });

      if (!photo && isVariant) {
        const variant = await prisma.productVariant.findFirst({
          where: { id: realPhotoId, product_id: id, retailer_id: request.retailerId },
        });
        if (variant?.photo_url && variant.r2_key) {
          let variantPhoto = await prisma.productPhoto.findFirst({
            where: { product_id: id, r2_key: variant.r2_key },
            select: { id: true, width: true, height: true, size_bytes: true },
          });
          if (!variantPhoto) {
            variantPhoto = await prisma.productPhoto.create({
              data: {
                product_id: id,
                retailer_id: request.retailerId,
                url: variant.photo_url,
                r2_key: variant.r2_key,
                is_primary: false,
              },
              select: { id: true, width: true, height: true, size_bytes: true },
            });
          }
          photo = variantPhoto;
        }
      }
      if (!photo) throw notFound('Product photo');

      // BFL/Fal accepts ≤20MP (megapixels) and ≤20MB.
      const MAX_MP = 20_000_000; // 20 megapixels
      const MAX_BYTES = 20 * 1024 * 1024; // 20 MB
      if (photo.width && photo.height) {
        const megapixels = photo.width * photo.height;
        if (megapixels > MAX_MP) {
          throw validationError(
            `Image is too large (${(megapixels / 1_000_000).toFixed(1)}MP). Maximum is 20MP. Please use a smaller image.`,
            'photo',
          );
        }
      }
      if (photo.size_bytes && photo.size_bytes > MAX_BYTES) {
        throw validationError(
          `Image file is too large (${(photo.size_bytes / 1024 / 1024).toFixed(1)}MB). Maximum is 20MB. Please compress the image first.`,
          'photo',
        );
      }

      // Hard gating (option matrix §4–§6): the same rule the app uses to filter the
      // picker, enforced here so a stale client cannot reach e.g. a kids + model shoot.
      const product = await prisma.product.findFirst({
        where: { id, retailer_id: request.retailerId },
        select: {
          name: true,
          category: true,
          subtype: true,
          product_type: true,
          is_unstitched: true,
          audience: true,
        },
      });
      if (!product) throw notFound('Product');
      const blocked = studioStyleBlock(style.slug, productProfile(product), style.tab);
      if (blocked) throw validationError(blocked, 'template');

      const jobId = createId();
      // The slot is taken here and handed back by the job on any non-result outcome
      // (jobs/studio-shoot.ts); if the enqueue itself fails no job will ever run, so give it back now.
      await reserveJobQuota(request.retailerId, 'STUDIO_SHOOT', jobId);
      try {
        await addStudioShootJob({
          job_id: jobId,
          retailer_id: request.retailerId,
          product_id: id,
          photo_id: photo.id,
          slug: style.slug,
          prompt: style.prompt,
          tab: style.tab,
          engine: (style.engine as StudioEngine | null) ?? undefined,
          audience: style.audience,
          style_id: style.id,
        });
      } catch (err) {
        await refundJobQuota(jobId, 'STUDIO_SHOOT').catch((refundErr) => {
          request.log.error(
            { err: refundErr, job_id: jobId },
            'Failed to refund studio-shoot quota',
          );
        });
        throw err;
      }

      return reply.status(202).send({ data: { job_id: jobId, status: 'processing' } });
    },
  );

  // ─── GET /products/:id/photos/:photoId/studio-shoot/status ────────
  // Poll endpoint: returns 'processing' until the job finishes, then
  // 'ready' with the new photo, or 'failed' with a safe error message.
  server.get('/:id/photos/:photoId/studio-shoot/status', async (request) => {
    const { id, photoId } = request.params as { id: string; photoId: string };
    const q = z.object({ job_id: z.string().min(1) }).safeParse(request.query);
    if (!q.success) throw validationError('job_id is required', 'job_id');
    const jobId = q.data.job_id;

    // Photo must belong to this retailer. The status itself is keyed by
    // retailer (getStudioJobStatus), so another retailer's job_id reads nothing.
    // Color-variant previews arrive as `variant-<id>` (same handle POST
    // accepts) and have no ProductPhoto row under that id — check the variant
    // instead or the poll 404s and the shoot looks failed.
    if (photoId.startsWith('variant-')) {
      const variant = await prisma.productVariant.findFirst({
        where: {
          id: photoId.replace('variant-', ''),
          product_id: id,
          retailer_id: request.retailerId,
        },
        select: { id: true },
      });
      if (!variant) throw notFound('Product photo');
    } else {
      const photo = await prisma.productPhoto.findFirst({
        where: { id: photoId, product_id: id, retailer_id: request.retailerId },
        select: { id: true },
      });
      if (!photo) throw notFound('Product photo');
    }

    const status = await getStudioJobStatus(request.retailerId, jobId);
    if (status) return { data: status };

    // Redis status absent (expired / Redis blip after completion) — fall
    // back to the persisted studio photo row so a completed job never reads
    // as stuck.
    const completed = await prisma.productPhoto.findFirst({
      where: {
        product_id: id,
        retailer_id: request.retailerId,
        metadata: { path: ['studio', 'job_id'], equals: jobId },
      },
      select: { id: true, url: true },
    });
    if (completed) {
      return { data: { status: 'ready', photo_id: completed.id, url: completed.url } };
    }

    // Nothing yet — still processing (or the job failed and the Redis TTL
    // expired; the retailer retries and the next status read decides).
    return { data: { status: 'processing' } };
  });

  // ─── GET /products/:id/photos/:photoId/studio-shoot/quota ────────
  // Return current retailer quota status (used, limit, remaining, plan)
  server.get('/:id/photos/:photoId/studio-shoot/quota', async (request) => {
    const retailer = await prisma.retailer.findUniqueOrThrow({
      where: { id: request.retailerId },
      select: { plan: true },
    });

    const quota = await getQuotaStatus(request.retailerId, 'STUDIO_SHOOT');
    return {
      data: {
        plan: retailer.plan,
        ...quota,
      },
    };
  });
};
