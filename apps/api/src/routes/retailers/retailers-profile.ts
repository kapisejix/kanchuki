import { publicUrl } from '@kanchuki/ai';
import { type Prisma, prisma } from '@kanchuki/db';
import { generateCollectionSlug } from '@kanchuki/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getEnabledFeatures } from '../../lib/features.js';
import { isInIndia } from '../../lib/geo.js';
import { sendOtpViaMsg91, verifyStoredOtp } from '../../lib/msg91-otp.js';
import {
  type ReferralCaptureReport,
  type ReferralCaptureResult,
  applyReferralCapture,
} from '../../lib/referral-conversions.js';
import { IMAGE_KINDS, STAGING_PREFIX, verifyUpload } from '../../lib/upload-guard.js';
import { notFound, validationError } from '../../plugins/error-handler.js';
import { toRetailerDto } from './retailers-dto.js';

const WhatsAppNumberSchema = z
  .string()
  .regex(/^[6-9]\d{9}$/, 'Must be a valid 10-digit Indian mobile number');

const UpdateRetailerSchema = z.object({
  shop_name: z.string().min(1).max(200).optional(),
  owner_name: z.string().max(200).nullable().optional(),
  city: z.string().max(100).optional(),
  state: z.string().max(100).nullable().optional(),
  address_line1: z.string().max(200).nullable().optional(),
  address_line2: z.string().max(200).nullable().optional(),
  pincode: z.string().max(10).nullable().optional(),
  logo_url: z.string().max(500).nullable().optional(),
  logo_r2_key: z.string().max(500).nullable().optional(),
  banner_url: z.string().max(500).nullable().optional(),
  banner_r2_key: z.string().max(500).nullable().optional(),
  gstin: z
    .union([
      z
        .string()
        .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Invalid GSTIN format'),
      z.literal(''),
    ])
    .nullable()
    .optional(),
  categories: z.array(z.string().max(50)).max(10).optional(),
  // Who the store sells for (onboarding Women/Men/Kids chips, migration 174). Any combination.
  segments: z
    .array(z.enum(['LADIES', 'MEN', 'KIDS']))
    .max(3)
    .optional(),
  // F-009: separate WhatsApp business number (falls back to phone if unset)
  whatsapp_number: z
    .union([WhatsAppNumberSchema, z.literal('')])
    .nullable()
    .optional(),
  // Required whenever whatsapp_number is being set to a NEW value — verified
  // against POST /me/whatsapp-number/otp before the change is applied.
  whatsapp_otp: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  // F-018: optional, skippable — a salesperson's referral code entered at self-serve signup
  referral_code: z.string().max(20).nullable().optional(),
  // Roadmap M — preferred locale for the retailer app UI (ISO 639-1 + region, e.g. 'en-IN', 'hi-IN')
  preferred_locale: z.string().max(10).nullable().optional(),
  // Map coordinates — saved from Google Maps location picker during onboarding
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

export const retailersProfileRoutes: FastifyPluginAsync = async (server) => {
  // ─── GET /retailers/me ──────────────────────────────────────────
  server.get('/me', async (request) => {
    const retailer = await prisma.retailer.findUnique({
      where: { id: request.retailerId, deleted_at: null },
    });
    if (!retailer) throw notFound('Retailer');

    const [productCount, customerCount, features] = await Promise.all([
      prisma.product.count({
        where: { retailer_id: request.retailerId, deleted_at: null },
      }),
      prisma.customer.count({
        where: { retailer_id: request.retailerId, deleted_at: null },
      }),
      // F-013 plan capabilities. The app gates entry points on this list (e.g.
      // the virtual try-on screen shows only when VIRTUAL_TRY_ON_V2 is in it),
      // but that is a convenience only — every gated route re-checks
      // server-side with hasFeature(), because a client can be anything.
      getEnabledFeatures(request.retailerId),
    ]);

    // Tokens, KYC pointers and the auth id never ride along on the generic profile fetch (H2-5) —
    // see GET /me/whatsapp-api for the "is it configured" check.
    return {
      data: {
        ...toRetailerDto(retailer),
        whatsapp_api_configured: !!retailer.whatsapp_api_access_token,
        features,
        usage: { product_count: productCount, customer_count: customerCount },
      },
    };
  });

  // ─── POST /retailers/me/whatsapp-number/otp ──────────────────────
  // Sends an OTP to a NEW WhatsApp number before PUT /me will accept it as
  // whatsapp_number — the retailer's own login phone never changes without
  // OTP, and this number gets the same rule even though it's a separate field.
  server.post('/me/whatsapp-number/otp', async (request) => {
    const body = z.object({ whatsapp_number: WhatsAppNumberSchema }).safeParse(request.body);
    if (!body.success) {
      throw validationError(body.error.issues[0]?.message ?? 'Validation failed');
    }
    const masked = await sendOtpViaMsg91(body.data.whatsapp_number, 'stepup');
    return { data: { sent_to: masked } };
  });

  // ─── PUT /retailers/me ──────────────────────────────────────────
  server.put('/me', async (request) => {
    const body = UpdateRetailerSchema.safeParse(request.body);
    if (!body.success) {
      throw validationError(body.error.issues[0]?.message ?? 'Validation failed');
    }

    const { referral_code, whatsapp_otp, ...profileFields } = body.data;

    // Shop pin: both or neither, and inside India. null + null clears the pin. The schema
    // accepted these fields before but nothing wrote them, so every saved pin was dropped.
    const { latitude: pinLat, longitude: pinLng } = profileFields;
    if ((pinLat === undefined) !== (pinLng === undefined)) {
      throw validationError('latitude and longitude must be sent together');
    }
    if ((pinLat === null) !== (pinLng === null)) {
      throw validationError('latitude and longitude must both be set or both be cleared');
    }
    if (typeof pinLat === 'number' && typeof pinLng === 'number' && !isInIndia(pinLat, pinLng)) {
      throw validationError('That location is outside India. Please pin your shop again.');
    }

    // One current-row fetch serves both the F-018 referral resolution and the
    // public_slug auto-regeneration below.
    const current = await prisma.retailer.findUnique({
      where: { id: request.retailerId },
      select: {
        onboarded_by_id: true,
        shop_name: true,
        public_slug: true,
        whatsapp_number: true,
        logo_r2_key: true,
        banner_r2_key: true,
        latitude: true,
        longitude: true,
      },
    });
    if (!current) throw notFound('Retailer');
    // The app re-sends the stored pin on every profile save. Only a real change may touch the
    // pin or its source — otherwise saving an unrelated field would relabel a geocoded guess
    // as RETAILER_PIN.
    const pinChanged =
      pinLat !== undefined &&
      pinLng !== undefined &&
      (pinLat !== (current.latitude ?? null) || pinLng !== (current.longitude ?? null));

    // WhatsApp number changes are a phone-number change like any other — never
    // apply one without OTP verification of the NEW number, even though this
    // isn't the retailer's login phone.
    const newWhatsappNumber = profileFields.whatsapp_number || null;
    const whatsappNumberChanging =
      profileFields.whatsapp_number !== undefined && newWhatsappNumber !== current.whatsapp_number;
    if (whatsappNumberChanging && newWhatsappNumber) {
      if (!whatsapp_otp) {
        throw validationError('OTP verification is required to change the WhatsApp number.');
      }
      const result = await verifyStoredOtp(newWhatsappNumber, whatsapp_otp, 'stepup');
      if (result !== 'verified') {
        throw validationError(
          result === 'locked'
            ? 'Too many wrong attempts. Request a new OTP.'
            : 'Invalid or expired OTP. Request a new one.',
        );
      }
    }

    // F-018: resolve a self-serve referral code to onboarded_by_id. Silently
    // ignored if invalid/blank, and never overwrites existing attribution
    // (e.g. a retailer an agent already onboarded in person).
    let onboardedById: string | undefined;
    if (referral_code && !current.onboarded_by_id) {
      const agent = await prisma.teamMember.findUnique({
        where: { referral_code },
        select: { id: true, is_active: true },
      });
      if (agent?.is_active) onboardedById = agent.id;
    }

    // Store URL follows the shop name (user decision 2026-08-08): when the
    // retailer renames their shop, regenerate the QR slug from the NEW name
    // so the store link always carries the store's own name. Only runs when
    // a slug already exists (a QR was generated) AND the name actually
    // changed — a rename with no QR yet creates nothing, and an unchanged
    // name never churns the stable URL. Tradeoff accepted: old links/printed
    // QRs stop resolving after a rename (the slug is derived from the name,
    // not a hand-picked brand URL).
    let regeneratedSlug: string | undefined;
    if (body.data.shop_name && current.public_slug && body.data.shop_name !== current.shop_name) {
      // Bounded collision retry — the 4-char random suffix makes real
      // collisions rare, but soft-deleted retailers keep their slug, so a
      // pathological name must never spin forever. Falls back to a
      // timestamp suffix (outside the 4-char space) after 8 attempts.
      const base = body.data.shop_name;
      let slug: string;
      for (let attempt = 0; ; attempt++) {
        slug = generateCollectionSlug(base);
        if (attempt >= 8) {
          slug = `${slug}-${Date.now().toString(36)}`;
          break;
        }
        if (!(await prisma.retailer.findUnique({ where: { public_slug: slug } }))) break;
      }
      regeneratedSlug = slug;
    }

    // Logo/banner: when a key arrives it must be this retailer's own real image
    // and the url is rebuilt from it; a bare url may only point at our own CDN
    // (or be cleared) — never an arbitrary external/javascript: URL.
    const ownCdn = publicUrl('');
    // A staged url is deleted on confirm, so it is never a storable image url.
    const stagedCdn = publicUrl(STAGING_PREFIX);
    const checkImage = async (
      key: string | null | undefined,
      urlVal: string | null | undefined,
      field: 'logo_url' | 'banner_url',
      stored: string | null,
    ) => {
      // Edit Profile re-sends the stored values on every save; only a NEW key is an upload.
      // The URL is still rebuilt from the key, so a client cannot pair a trusted key with its own url.
      if (key && key === stored) {
        profileFields[field] = publicUrl(key);
        return;
      }
      if (key) {
        const v = await verifyUpload({
          retailerId: request.retailerId,
          r2Key: key,
          allowed: IMAGE_KINDS,
          maxBytes: 10_000_000,
        });
        profileFields[field] = v.url;
        profileFields[field === 'logo_url' ? 'logo_r2_key' : 'banner_r2_key'] = v.r2Key;
      } else if (urlVal && (!urlVal.startsWith(ownCdn) || urlVal.startsWith(stagedCdn))) {
        throw validationError('Image URL must be an uploaded image', field);
      }
    };
    await checkImage(
      profileFields.logo_r2_key,
      profileFields.logo_url,
      'logo_url',
      current.logo_r2_key,
    );
    await checkImage(
      profileFields.banner_r2_key,
      profileFields.banner_url,
      'banner_url',
      current.banner_r2_key,
    );

    const updateData: Prisma.RetailerUncheckedUpdateInput = {
      ...(profileFields.shop_name !== undefined ? { shop_name: profileFields.shop_name } : {}),
      ...(profileFields.owner_name !== undefined ? { owner_name: profileFields.owner_name } : {}),
      ...(profileFields.city !== undefined ? { city: profileFields.city } : {}),
      ...(profileFields.state !== undefined ? { state: profileFields.state } : {}),
      ...(profileFields.address_line1 !== undefined
        ? { address_line1: profileFields.address_line1 }
        : {}),
      ...(profileFields.address_line2 !== undefined
        ? { address_line2: profileFields.address_line2 }
        : {}),
      ...(profileFields.pincode !== undefined ? { pincode: profileFields.pincode } : {}),
      // A pin the retailer sets always replaces a geocoded guess; clearing it clears the source.
      ...(pinChanged
        ? {
            latitude: pinLat,
            longitude: pinLng,
            location_source: pinLat === null ? null : 'RETAILER_PIN',
          }
        : {}),
      ...(profileFields.logo_url !== undefined ? { logo_url: profileFields.logo_url } : {}),
      ...(profileFields.logo_r2_key !== undefined
        ? { logo_r2_key: profileFields.logo_r2_key }
        : {}),
      ...(profileFields.banner_url !== undefined ? { banner_url: profileFields.banner_url } : {}),
      ...(profileFields.banner_r2_key !== undefined
        ? { banner_r2_key: profileFields.banner_r2_key }
        : {}),
      ...(profileFields.gstin !== undefined ? { gstin: profileFields.gstin || null } : {}),
      ...(profileFields.whatsapp_number !== undefined
        ? { whatsapp_number: profileFields.whatsapp_number || null }
        : {}),
      ...(profileFields.categories !== undefined ? { categories: profileFields.categories } : {}),
      ...(profileFields.segments !== undefined
        ? { segments: [...new Set(profileFields.segments)] }
        : {}),
      ...(profileFields.preferred_locale !== undefined
        ? { preferred_locale: profileFields.preferred_locale }
        : {}),
      ...(onboardedById ? { onboarded_by_id: onboardedById } : {}),
      ...(regeneratedSlug ? { public_slug: regeneratedSlug } : {}),
    };

    const updated = await prisma.retailer.update({
      where: { id: request.retailerId },
      data: updateData,
    });

    await prisma.auditLog.create({
      data: {
        actor_type: 'retailer',
        actor_id: request.retailerId,
        action: 'update',
        resource_type: 'Retailer',
        resource_id: request.retailerId,
        metadata: {
          updated_fields: Object.keys(body.data),
          ...(regeneratedSlug ? { public_slug_regenerated: true, slug: regeneratedSlug } : {}),
        },
        ip_address: request.ip,
      },
    });

    // ── Affiliate referral capture (T4) ───────────────────────────
    // The SAME self-serve field also carries a retailer→retailer affiliate code
    // (KAN-XXXXXX). `classifyReferralCode` decides by SHAPE which ledger a code
    // belongs to, never by lookup order — so a staff code still resolves to
    // `onboarded_by_id` above and an affiliate code lands here. This is also why
    // the program needs no client change: the field already travels.
    //
    // Deliberately AFTER the update: the shop's attribution is settled by then,
    // so "one attribution, staff wins" holds even if both kinds of code arrive
    // in one payload, and a failed profile write cannot leave a payout behind.
    //
    // A referral problem never fails the profile save. `applyReferralCapture`
    // throws on a database error on purpose (a captured-then-lost referral is a
    // referrer who is never paid), so this is where that becomes non-fatal: the
    // code is one optional field of a general save, and a 500 here would block a
    // shop from finishing onboarding over a code it can remove. Logged AND
    // reported as a status, so it is neither fatal nor silent.
    let referral:
      | ReferralCaptureResult
      | { status: Extract<ReferralCaptureReport, 'CAPTURE_FAILED'> }
      | null = null;
    if (referral_code) {
      try {
        referral = await applyReferralCapture({
          referredRetailerId: request.retailerId,
          code: referral_code,
        });
      } catch (error) {
        // Most likely cause in practice: migration 109 not yet applied, so
        // `referral_codes` does not exist. Deployment order should prevent that,
        // but an optional field must not be able to break onboarding.
        request.log.error({ err: error }, 'referral capture failed');
        referral = { status: 'CAPTURE_FAILED' };
      }
    }

    // A FREE_MONTH bonus moves `trial_ends_at` in a separate transaction, so the
    // row has to be re-read when one was applied — otherwise this response would
    // carry the pre-bonus trial date and the bonus would look like it failed.
    // `'reward' in referral` rather than `referral?.reward`: the CAPTURE_FAILED
    // member of the union has no `reward` field, and reading through that is a
    // type error precisely because the failure branch genuinely has no reward.
    const appliedBonus =
      referral !== null && 'reward' in referral && referral.reward?.kind === 'FREE_MONTH';
    const data = appliedBonus
      ? ((await prisma.retailer.findUnique({ where: { id: request.retailerId } })) ?? updated)
      : updated;

    return { data: toRetailerDto(data), referral };
  });
};
