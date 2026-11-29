// F-032 Phase A — AI Studio Shoot job (BullMQ STUDIO_SHOOT queue).
//
// Retailer flow: POST /products/:id/photos/:photoId/studio-shoot {template}
// → 202 {job_id} → mobile polls GET .../studio-shoot/status?job_id= until
// ready/failed. This job does the actual generation:
//
//   1. Verify the photo belongs to the retailer + product (re-checked here —
//      the queue is a trust boundary; the route already checked, but a
//      retailer id in a stale job must not be trusted).
//   2. Run FLUX Kontext on the photo URL with the template prompt (async
//      submit + poll, up to ~2 min).
//   3. Download the signed result (10-min validity), compress ≤80KB, store
//      under a NEW studio R2 key (never overwrites the source photo).
//   4. Create a new ProductPhoto row (is_primary: false, metadata carries
//      studio provenance) so the original stays one tap away and the edited
//      image can be promoted via the existing "Set as main" PATCH.
//   5. Write the job status to Redis (ready: photo_id+url / failed: error)
//      for the polling endpoint.
//
// Run on its OWN queue (QUEUES.STUDIO_SHOOT), not MAINTENANCE — it's a
// retailer-facing hot path with bounded concurrency (STUDIO_SHOOT_CONCURRENCY)
// to respect BFL's 24-active-task cap. Failures throw so BullMQ marks the
// job failed for queue visibility; the status write happens on BOTH paths.
//
// Note: deliberately does NOT import from routes/ — jobs are imported by the
// whole API boot graph, so a job importing a routes helper drags that
// module's deps (e.g. SIZE_OPTIONS from @kanchuki/shared) into every test
// that mocks @kanchuki/shared minimally. The URL fallback below mirrors
// photoUrlToDisplay inline instead.
import { getDownloadPresignedUrl } from '@kanchuki/ai';
import { prisma } from '@kanchuki/db';
import { R2_PATHS, poolsForSlug, resolveStyleTokens } from '@kanchuki/shared';
import { createId } from '@paralleldrive/cuid2';
import { recordBflStudioUsage } from '../lib/ai-usage.js';
import { markJobQuotaSpent, refundJobQuota } from '../lib/quota.js';
import {
  type StudioEngine,
  downloadCompressAndUpload,
  generateStudioImage,
  setStudioJobStatus,
} from '../lib/studio-shoot.js';

/** Same fallback as routes/products/products-helpers.ts photoUrlToDisplay —
 * a stored public URL is used as-is; a relative path falls back to a
 * presigned GET URL when R2_PUBLIC_URL is unset. */
export async function studioSourceUrl(photo: {
  url: string;
  r2_key: string | null;
}): Promise<string | null> {
  if (photo.url.startsWith('http://') || photo.url.startsWith('https://')) return photo.url;
  if (photo.r2_key) {
    try {
      return await getDownloadPresignedUrl(photo.r2_key, 3600);
    } catch {
      return photo.url || null;
    }
  }
  return photo.url || null;
}

export interface StudioShootJobData {
  job_id: string;
  retailer_id: string;
  product_id: string;
  photo_id: string;
  /** studio_styles row: slug + resolved prompt + tab (the constant is gone). */
  slug: string;
  prompt: string;
  tab: 'PRODUCT' | 'MODEL';
  engine?: StudioEngine;
  /** The scene's allowed demographics (carried for provenance; the target
   * demographic is inferred from the product inside generateStudioImage). */
  audience: string[];
  /** studio_styles.id — used to bump usage_count on success. */
  style_id: string;
}

export async function handleStudioShoot(data: StudioShootJobData): Promise<void> {
  const { job_id, retailer_id, product_id, photo_id, slug, prompt, tab, engine, style_id } = data;
  const startedAt = new Date();

  // Estimated total time for studio shoot generation (based on BFL/Fal/Gemini docs)
  const ESTIMATED_TOTAL_TIME_MS = 25_000;

  // Set initial status
  await setStudioJobStatus(retailer_id, job_id, {
    status: 'processing',
    progress: 0,
    etaMs: ESTIMATED_TOTAL_TIME_MS,
  }).catch(() => {});

  // The route reserved a STUDIO_SHOOT slot for this job_id at enqueue. It stays spent only once a
  // photo row exists; every other exit (the early `return`s that write a failed status, and the
  // throw below) hands it back in `finally`. Both are needed: BullMQ counts a `return` as
  // completed, so its `failed` hook never sees those (RC-102 follow-up).
  let spent = false;
  try {
    // Re-verify ownership at execution time (queue = trust boundary).
    const photo = await prisma.productPhoto.findFirst({
      where: { id: photo_id, product_id, retailer_id, product: { deleted_at: null } },
    });
    if (!photo) {
      await setStudioJobStatus(retailer_id, job_id, {
        status: 'failed',
        error: 'Product photo not found. It may have been deleted.',
        progress: 0,
        etaMs: 0,
      });
      return;
    }

    const product = await prisma.product.findFirst({
      where: { id: product_id, retailer_id, deleted_at: null },
      select: {
        id: true,
        name: true,
        category: true,
        subtype: true,
        primary_color: true,
        secondary_colors: true,
        fabric_estimate: true,
        pattern: true,
        embellishments: true,
        audience: true,
      },
    });

    const displayUrl = await studioSourceUrl(photo);
    if (!displayUrl) {
      await setStudioJobStatus(retailer_id, job_id, {
        status: 'failed',
        error: 'Could not resolve the source photo URL.',
        progress: 0,
        etaMs: 0,
      });
      return;
    }

    // One pick per `{{Pool}}` token per generation (option matrix §14.3). The
    // DB row holds the prompt text; the pools come from the shared style table.
    const resolved = resolveStyleTokens(prompt, poolsForSlug(slug));

    // 2. Generate (async submit + poll inside generateStudioImage).
    const result = await generateStudioImage(displayUrl, {
      prompt: resolved.prompt,
      tab,
      engine,
      onProgress: (progressInfo) => {
        setStudioJobStatus(retailer_id, job_id, {
          status: 'processing',
          progress: progressInfo.progress,
          etaMs: progressInfo.etaMs,
        }).catch(() => {});
      },
      product: product
        ? {
            name: product.name,
            category: product.category,
            // `subtype` is the most specific garment type the tagger produced —
            // it is the anchor that stops the model reading a salwar as a dhoti.
            subtype: product.subtype,
            primary_color: product.primary_color,
            secondary_colors: product.secondary_colors,
            fabric: product.fabric_estimate,
            pattern: product.pattern,
            embellishments: product.embellishments,
          }
        : undefined,
    });

    // Resolve the payload first: `!payload` is true exactly when neither
    // base64Data nor sampleUrl is present, so the guard's meaning is unchanged
    // while `payload` narrows to `string` for downloadCompressAndUpload below.
    const payload = result.base64Data || result.sampleUrl;
    if (result.status !== 'ready' || !payload) {
      await setStudioJobStatus(retailer_id, job_id, {
        status: 'failed',
        error: result.error ?? 'The studio shoot could not be generated. Please try again.',
        progress: 0,
        etaMs: 0,
      });
      return;
    }

    // 3–4. Download / decode → compress → upload to a NEW key → create a new photo row.
    const filename = `studio-${photo.id}-${createId()}.jpg`;
    const r2Key = R2_PATHS.studioShot(retailer_id, product_id, filename);
    const isBase64 = Boolean(result.base64Data);
    const uploaded = await downloadCompressAndUpload(payload, r2Key, isBase64);

    const newPhoto = await prisma.productPhoto.create({
      data: {
        product_id,
        retailer_id,
        r2_key: uploaded.key,
        url: uploaded.url,
        is_primary: false,
        width: uploaded.width,
        height: uploaded.height,
        metadata: {
          studio: {
            job_id,
            slug,
            engine: engine ?? 'auto',
            tab,
            source_photo_id: photo.id,
            // The pool picks behind this render — reproducible / bench-able.
            picks: resolved.picks,
            generated_at: startedAt.toISOString(),
          },
        },
      },
    });

    // The photo is live from here, so the slot is spent whatever happens next. Marked BEFORE the
    // ready status so a sweep never refunds a job whose result the retailer can already see; a
    // failed mark is logged, not fatal (the result exists).
    spent = true;
    await markJobQuotaSpent(job_id, 'STUDIO_SHOOT').catch((err) => {
      console.error(`[studio-shoot] failed to mark quota spent for job ${job_id}:`, err);
    });

    // 5. Status AFTER the DB row exists — ready means the photo is live.
    await setStudioJobStatus(retailer_id, job_id, {
      status: 'ready',
      photo_id: newPhoto.id,
      url: newPhoto.url,
      progress: 100,
      etaMs: 0,
    });

    // 6. Record BFL credit consumption for the Admin → AI Usage dashboard and
    // bump the style's usage_count for the Admin → Studio Styles manager. The
    // STUDIO_SHOOT plan quota (F-010) was already counted at enqueue.
    recordBflStudioUsage(retailer_id, slug);
    prisma.studioStyle
      .update({ where: { id: style_id }, data: { usage_count: { increment: 1 } } })
      .catch((err) =>
        console.error(`[studio-shoot] usage_count bump failed for ${style_id}:`, err),
      );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[studio-shoot] job ${job_id} failed:`, err);
    await setStudioJobStatus(retailer_id, job_id, {
      status: 'failed',
      error: message || 'The studio shoot failed. Please try again.',
      progress: 0,
      etaMs: 0,
    });
    // Mark the job failed for BullMQ visibility (no auto-retry by default —
    // each generation costs real BFL credits, so don't burn credits on retry).
    throw new Error(message);
  } finally {
    if (!spent) {
      await refundJobQuota(job_id, 'STUDIO_SHOOT').catch((err) => {
        console.error(`[studio-shoot] failed to refund quota for job ${job_id}:`, err);
      });
    }
  }
}
