import { fetchImageBuffer, tagProductImageUrls, uploadBuffer } from '@kanchuki/ai';
import { type Prisma, prisma } from '@kanchuki/db';
import { classifyColorTone, isKidsAudience, normalizeAudience } from '@kanchuki/shared';
import { reserveTaggingQuota } from '../lib/ai-usage.js';
import { pickContrastBackground } from '../lib/backgrounds.js';
import { resolveColorFamily } from '../lib/color-families.js';
import { resolveAttributeNames } from '../lib/default-attributes.js';
import { resolveCategoryId } from '../lib/default-categories.js';
import { bumpPhotoUrlVersion, preserveOriginalPhoto } from '../lib/photo-cleanup.js';
import { withUniqueSku } from '../lib/sku.js';
import { AppError } from '../plugins/error-handler.js';
import { maybeEnqueueProductSync } from './catalog-sync.js';
import { addEmbeddingJob } from './index.js';
import type { TaggingJobData } from './index.js';

export async function handleTagProduct(data: TaggingJobData): Promise<void> {
  const { product_id, retailer_id, photo_url } = data;
  let quota: Awaited<ReturnType<typeof reserveTaggingQuota>> | undefined;

  // RC-230: look the product up FIRST, scoped to its retailer and not trashed. A product
  // trashed or purged after enqueue must cost no quota, no vision call and no write — and a
  // purged one must not throw (P2025) into a BullMQ retry that pays for the AI each attempt.
  // `current` also feeds the never-clobber rules below: only fill name/sku/description/
  // subtype/styles/fabrics when still unset, never a retailer's manual edit on a re-tag.
  const current = await prisma.product.findFirst({
    where: { id: product_id, retailer_id, deleted_at: null },
    select: {
      name: true,
      sku: true,
      description: true,
      subtype: true,
      audience: true,
      kids_age_group: true,
      category_id: true,
      styles: true,
      fabrics: true,
      occasions: true,
      search_tags: true,
      metadata: true,
    },
  });
  if (!current) return;

  try {
    // F-010 / H6-2: weighted quota gate — atomically reserves the most expensive currently-
    // healthy provider's credits so the retailer can always afford whichever provider actually
    // serves, and so a burst cannot all pass one check. `finally` settles to the real spend
    // (everything back if no provider served; a BullMQ retry reserves again).
    // Falls through as a no-op until plan_limits has a row for AI_TAGGING_CALL.
    quota = await reserveTaggingQuota(retailer_id);

    // Mark photo as tagging in progress
    await prisma.productPhoto.updateMany({
      where: { product_id, retailer_id },
      data: { ai_tagged: false },
    });

    // Tag from the original, untouched photo FIRST. Background removal below
    // overwrites this same r2_key/photo_url with a bg-stripped version, and
    // general-purpose bg removal can over-strip a busy/patterned garment shot
    // down to a near-blank cutout — feeding that into Claude Vision produced
    // null category/color instead of a bad-but-present garment photo.
    // onProviderUsed: sums the real spend for settle() + per-call attribution log.
    const tags = await tagProductImageUrls([photo_url], {
      onProviderUsed: quota.onProviderUsed,
    });

    // F-024: auto-assign the merchandising category. Same never-clobber rule
    // as the name fields — only set category_id when the retailer hasn't
    // already picked one. resolveCategoryId matches the AI's free-text
    // category (+ subtype as a secondary needle) against the retailer's own
    // ProductCategory list (seeded defaults + custom rows) with
    // singular/plural-tolerant matching, so "Kurti" lands on the retailer's
    // "Kurtis" group and the storefront "Shop By Categories" grid fills
    // itself. No match → null, manual assignment as today.
    const matchedCategoryId =
      current?.category_id == null
        ? await resolveCategoryId(retailer_id, tags.category, tags.subtype)
        : current.category_id;

    // F-027: soft-match AI-detected Style/Fabric names against the
    // retailer's own ProductAttribute rows so the stored values are the
    // pickable canonical names (the mobile chips + storefront facets light
    // up). Same never-clobber rule as the name fields.
    const matchedStyles =
      current?.styles == null || current.styles.length === 0
        ? await resolveAttributeNames(retailer_id, 'STYLE', tags.style)
        : current.styles;
    const matchedFabrics =
      current?.fabrics == null || current.fabrics.length === 0
        ? await resolveAttributeNames(retailer_id, 'FABRIC', tags.fabrics)
        : current.fabrics;

    // F-045: primary_color is overwritten by every (re)tag, so color_family is too —
    // never left pointing at the previous colour. Null if unmapped; on lookup failure
    // (undefined) the column is left alone. resolveColorFamily never throws.
    const colorFamily = await resolveColorFamily(tags.primary_color);

    // Audience / age band: AI fills only what is still NULL (a retailer's pick survives a
    // re-tag). The age is offered only while the effective audience is a kids value;
    // normalizeAudience clears it if the tagged audience turns out to be an adult one.
    const aiAudience = current?.audience == null ? (tags.audience ?? undefined) : undefined;
    const effectiveAudience = aiAudience ?? current?.audience ?? null;
    const aiAge =
      current?.kids_age_group == null && isKidsAudience(effectiveAudience)
        ? (tags.kids_age_group ?? undefined)
        : undefined;
    const audiencePatch = normalizeAudience(aiAudience, aiAge, current?.audience ?? null);

    const mergedSearchTags = Array.from(
      new Set([
        'New Arrivals',
        ...(current?.search_tags ?? []),
        ...(tags.search_tags ?? []),
        ...(tags.category ? [tags.category] : []),
        ...(tags.subtype ? [tags.subtype] : []),
      ]),
    ).filter(Boolean);

    const writeProductTags = (sku?: string) =>
      prisma.product.update({
        where: { id: product_id },
        data: {
          ai_tagged: true,
          ai_tag_error: null,
          category: tags.category,
          category_id: matchedCategoryId,
          product_type: tags.product_type,
          primary_color: tags.primary_color,
          ...(colorFamily !== undefined ? { color_family: colorFamily } : {}),
          secondary_colors: tags.secondary_colors,
          fabric_estimate: tags.fabric_estimate,
          // Same never-clobber rule as the name fields — a retailer's manual
          // Style/Fabric picks (single-product edit or bulk review screen)
          // survive re-tags; AI fills them only when still empty, matched to
          // the retailer's own attribute list.
          ...(matchedStyles === current?.styles ? {} : { styles: matchedStyles }),
          ...(matchedFabrics === current?.fabrics ? {} : { fabrics: matchedFabrics }),
          // Ranking-only occasions (already enum-validated by the tagger). Same
          // never-clobber rule: written only while the array is still empty.
          ...((current?.occasions?.length ?? 0) === 0 && tags.occasions?.length
            ? { occasions: tags.occasions }
            : {}),
          pattern: tags.pattern,
          embellishments: tags.embellishments,
          neck_style: tags.neck_style,
          sleeve_type: tags.sleeve_type,
          search_tags: mergedSearchTags,
          ...audiencePatch,
          ...(current?.subtype == null ? { subtype: tags.subtype } : {}),
          ...(current?.name == null ? { name: tags.product_name } : {}),
          ...(current?.description == null ? { description: tags.short_description } : {}),
          ...(sku ? { sku } : {}),
          ...(tags.design_number_visible
            ? {
                // RC-229: merge, never replace — metadata also holds translations + dummy flags.
                metadata: {
                  ...((current.metadata as Prisma.JsonObject | null) ?? {}),
                  design_number: tags.design_number_visible,
                  is_catalog_image: tags.is_catalog_image,
                },
              }
            : {}),
        },
      });

    if (current?.sku == null) {
      await withUniqueSku(retailer_id, tags.subtype ?? tags.category, writeProductTags);
    } else {
      await writeProductTags();
    }

    await prisma.productPhoto.updateMany({
      where: { product_id, is_primary: true },
      data: {
        ai_tagged: true,
        ai_raw_response: tags as unknown as Prisma.InputJsonValue,
      },
    });

    // Queue embedding generation now that we have tags
    // If this fails, the error propagates to the outer catch which sets
    // ai_tagged: false + ai_tag_error, giving the user visible feedback
    // in the product detail screen. BullMQ retries with exponential backoff.
    await addEmbeddingJob({ product_id, retailer_id });

    // Phase II: WhatsApp catalog — the product is now fully formed (name,
    // price, category, tags), so push it to the retailer's Meta catalog.
    // Fire-and-forget + fail-open: the hook no-ops unless the retailer has
    // catalog sync enabled; a catalog hiccup must never fail tagging.
    maybeEnqueueProductSync(retailer_id, product_id).catch((err) => {
      console.error(`Failed to enqueue catalog sync after tagging product ${product_id}:`, err);
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // ponytail: this write can itself fail on a transient DB error (e.g. pooler
    // hiccup) — don't let that mask the real failure reason from BullMQ/logs.
    try {
      await prisma.product.update({
        where: { id: product_id },
        data: { ai_tagged: false, ai_tag_error: message.slice(0, 500) },
      });
    } catch (persistErr) {
      console.error(`Failed to persist ai_tag_error for product ${product_id}:`, persistErr);
    }
    // A lapsed plan will not fix itself on retry; the saved message tells the retailer why.
    if (err instanceof AppError && err.code === 'AI_PLAN_ENDED') return;
    throw err; // re-throw so BullMQ records the failure and retries
  } finally {
    await quota?.settle();
  }
}
