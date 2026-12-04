import type { ProductAudienceValue } from '../product-audience.js';

// ─── Plan Limits ──────────────────────────────────────────────────

export const PLAN_LIMITS = {
  STARTER: {
    max_products: 500,
    max_customers: Number.POSITIVE_INFINITY,
    max_collection_links_per_month: 50,
    whatsapp_api: false,
  },
  GROWTH: {
    max_products: 2000,
    max_customers: Number.POSITIVE_INFINITY,
    max_collection_links_per_month: Number.POSITIVE_INFINITY,
    whatsapp_api: false,
  },
  PRO: {
    max_products: Number.POSITIVE_INFINITY,
    max_customers: Number.POSITIVE_INFINITY,
    max_collection_links_per_month: Number.POSITIVE_INFINITY,
    whatsapp_api: true,
  },
} as const;

// ─── "Unlimited" sentinel ─────────────────────────────────────────
// One name for "this plan has no limit" the moment it crosses a boundary.
//
// `PLAN_LIMITS` above writes `Number.POSITIVE_INFINITY` because it is never
// persisted and never serialised — it only feeds in-process comparisons.
// Anything that *is* persisted or sent over the wire has to be a real number:
// a PostgreSQL integer column cannot hold `Infinity`, and `JSON.stringify`
// silently turns it into `null`. So the API fallbacks, the DB-backed plan
// limits, the admin retailer page and the mobile analytics screen each wrote a
// bare `999999` literal instead — a magic number in five files, two of which
// *compare* against it (`max >= 999999 ? '∞'`) and would drift apart from the
// values the other three write. This is the single name for it.
//
// "Unlimited" here means "no plan reaches this", not "infinity": never treat
// it as a real capacity, never do arithmetic with it, and never store it where
// a user could be shown it as a limit.
export const UNLIMITED = 999999;

/** `PLAN_LIMITS` value → something a DB int column / JSON can hold. */
export const orUnlimited = (value: number): number => (Number.isFinite(value) ? value : UNLIMITED);

/**
 * Free tier (RC-177, owner decision 2026-11-18): once a trial or paid term has
 * lapsed, the shop stays live but may hold at most this many live products until
 * it pays. Read by the API capacity check and shown by the apps.
 */
export const FREE_TIER_MAX_PRODUCTS = 50;

// ─── "Is this plan still live?" ───────────────────────────────────
// RC-033: a CANCELLED term and a COMPLETED one are different events — churn
// versus a term that ran its course — but every caller that asks "is this plan
// still live?" wants the same answer for both, and four surfaces were each
// writing their own `=== 'CANCELLED'` literal. That is how a newly added status
// ends up handled correctly by three callers and wrongly by the fourth (the
// RC-034 shape: one rule with several copies).
//
// PAST_DUE is deliberately NOT ended: dunning is recoverable, and T5's own
// qualification gate refuses to claw back on it for exactly that reason.
export function isPlanEnded(status: string | null | undefined): boolean {
  return status === 'CANCELLED' || status === 'COMPLETED';
}

// Plan prices are NOT here: the plan_pricing table (Admin → Plan Pricing) is the
// only source. Migration 074 seeds every plan and the app role cannot DELETE,
// so a row is always present; a missing one is a loud error, never a stale
// number charged or shown.

// ─── Admin-settable quota resources (F-010) ───────────────────────
//
// The values an admin may set a per-plan limit for. Two copies of this list used
// to exist — a `z.enum([...])` in the API's PUT /admin/plan-limits and a
// `RESOURCE_TYPES` array plus a hand-written union in
// `apps/web/src/app/admin/plan-limits/page.tsx` — and they were the reason a
// new resource could be added to the schema and be *unsettable* everywhere:
// migration 119 seeded `TRY_ON_GENERATION` rows for all three plans, but the
// value was in neither list, so the grid rendered no row for it and the PUT
// rejected it. One list, imported by both, is the fix rather than a third guard
// watching the first two (the RC-034/RC-041 shape: one rule, several copies,
// only some of them enforced).
//
// NOT derived from the `QuotaResourceType` Prisma enum on purpose: that enum
// also carries `@deprecated` values (TRY_ON, removed in migration 082) which
// must stay dead, and the two lists answer different questions — "what can be
// stored" versus "what may an admin name". A test reads `schema.prisma` and
// asserts every entry here is a real enum value, so a typo cannot ship a value
// the column will reject at write time.
//
// Adding a value here is what makes a new resource settable in BOTH apps; the
// server still fails open on a missing row (see `effectiveLimit`), so a value
// that is listable but unseeded shows as blank rather than as a limit of zero.
export const PLAN_LIMIT_RESOURCE_TYPES = [
  'PRODUCT_UPLOAD',
  'AI_TAGGING_CALL',
  'IMAGE_CROP',
  'BG_REMOVAL',
  'API_REQUEST',
  'STUDIO_SHOOT',
  // F-040 — metered CatVTON generations (retailer-side monthly cap).
  'TRY_ON_GENERATION',
  // F-043 — scheduler: posts published per month, and max active plans per platform.
  'SCHEDULED_POST',
  'ACTIVE_SCHEDULE_PLAN',
  // T5 — AI custom-prompt social designs per month (METERED: no row = 0).
  'AI_CUSTOM_TEMPLATE',
  // F-034 — AI promo video clips per month (METERED: no row = 0).
  'AI_VIDEO',
] as const;

export type PlanLimitResource = (typeof PLAN_LIMIT_RESOURCE_TYPES)[number];

// ─── Indian Ethnic Wear Categories ───────────────────────────────

export const PRODUCT_CATEGORIES = [
  'Ladies Suit',
  'Kurti',
  'Saree',
  'Lehenga',
  'Gown',
  'Dupatta',
  'Blouse',
  "Men's Kurta Pajama",
  'Sherwani',
  'Kids Ethnic Wear',
  'Readymade Suit',
  'Other',
] as const;

export const PRODUCT_TYPES = ['Unstitched', 'Semi-Stitched', 'Readymade'] as const;

export const PATTERN_TYPES = [
  'Plain',
  'Printed',
  'Embroidered',
  'Block Print',
  'Bandhani',
  'Chikankari',
  'Phulkari',
  'Woven',
  'Checked',
  'Striped',
] as const;

export const EMBELLISHMENT_TYPES = [
  'Zari Work',
  'Zardozi',
  'Gota Patti',
  'Mirror Work',
  'Sequin',
  'Stone Work',
  'Resham Embroidery',
  'Thread Work',
  'None',
] as const;

// Roadmap N — Indian Size & Fit: standard labels S–XXXL plus plus-size
// ranges properly labeled (XS + 4XL–8XL). Products store their own size
// arrays, so adding options is backward-compatible.
export const SIZE_OPTIONS = [
  'XS',
  'S',
  'M',
  'L',
  'XL',
  'XXL',
  'XXXL',
  '4XL',
  '5XL',
  '6XL',
  '7XL',
  '8XL',
] as const;

// Per-size stock: the API (lib/product-stock.ts) and the mobile StockEditor share these (RC-128).
export const FREE_SIZE = 'FREE';
export const MAX_STOCK_QUANTITY = 99_999;

// Pixel cap for untrusted images (H5-3, RC-141). The API upload gate reads dimensions from the
// header, and packages/ai passes it as sharp's `limitInputPixels`. ~8K×5K, above any phone camera.
export const MAX_IMAGE_PIXELS = 40_000_000;

// ─── Color Swatch Resolution ──────────────────────────────────────
// Common Indian-fashion color names aren't valid CSS/RN color keywords
// (e.g. "Bottle Green", "Rani Pink", "Mustard") — used directly as a
// backgroundColor they render black/transparent. Shared between web
// (which adds a browser color-parser probe on top) and mobile (which has
// no DOM to probe, so this map is its only source of truth).
export const FASHION_COLOR_ALIASES: Record<string, string> = {
  mustard: '#c9a227',
  'bottle green': '#0a4d3c',
  'rani pink': '#e0218a',
  'navy blue': '#1a2b4c',
  wine: '#722f37',
  burgundy: '#800020',
  peach: '#ffcba4',
  emerald: '#50c878',
  mint: '#98ff98',
  mauve: '#e0b0ff',
  copper: '#b87333',
  cream: '#fffdd0',
  'off-white': '#faf6f0',
  'off white': '#faf6f0',
  red: '#dc2626',
  blue: '#2563eb',
  green: '#16a34a',
  yellow: '#eab308',
  orange: '#ea580c',
  purple: '#9333ea',
  pink: '#ec4899',
  brown: '#78350f',
  black: '#1c1917',
  white: '#f5f5f4',
  grey: '#78716c',
  gray: '#78716c',
  maroon: '#7f1d1d',
  navy: '#1e3a5f',
  teal: '#0d9488',
  olive: '#65760a',
  gold: '#d4af37',
  silver: '#c0c0c0',
  beige: '#e8dcc8',
  tan: '#d2b48c',
  coral: '#ff7f50',
  turquoise: '#40e0d0',
  indigo: '#4338ca',
  violet: '#7c3aed',
  magenta: '#c026d3',
  cyan: '#06b6d4',
  lavender: '#c4b5fd',
  khaki: '#bdb76b',
  ivory: '#fffff0',
  crimson: '#dc143c',
  salmon: '#fa8072',
  rust: '#b7410e',
  charcoal: '#36454f',
  chocolate: '#7b3f00',
  lilac: '#c8a2c8',
};

/** Resolve a retailer-entered or AI-detected color name to a hex swatch,
 * falling back to neutral grey for anything unmapped rather than rendering
 * invisible/black. AI color detection returns free text ("Dark Navy Blue",
 * "Dusty Rose Pink") that rarely exact-matches an alias key — so after an
 * exact match, fall back to the longest alias key contained in the name. */
export function resolveFashionColor(name: string): string {
  const key = name.trim().toLowerCase();
  const exact = FASHION_COLOR_ALIASES[key];
  if (exact) return exact;
  let best: { alias: string; hex: string } | null = null;
  for (const [alias, hex] of Object.entries(FASHION_COLOR_ALIASES)) {
    if (key.includes(alias) && (!best || alias.length > best.alias.length)) best = { alias, hex };
  }
  return best?.hex ?? '#d1d5db';
}

/** WCAG-style relative luminance of a hex color (0 = black, 1 = white) —
 * linearized sRGB channels. Drives the auto-contrast background picker:
 * a dark garment gets a light backdrop and vice versa. */
export function hexRelativeLuminance(hex: string): number {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return 0.5;
  const n = Number.parseInt(match[1] ?? '000000', 16);
  const channels = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

/** Classify an AI-detected fashion color name into a tone for the
 * auto-contrast background picker.
 *   - 'dark'  (luminance < 0.35) → wants a LIGHT backdrop
 *   - 'light' (luminance > 0.6)  → wants a DARK backdrop
 *   - null    (unmapped name or a mid-tone) → keep the default background
 *             instead of guessing, e.g. white.
 * Unmapped names are detected via the alias table directly (NOT the grey
 * fallback of resolveFashionColor) so an unknown color can't confidently
 * pick a background. */
export function classifyColorTone(name: string | null | undefined): 'dark' | 'light' | null {
  if (!name) return null;
  const key = name.trim().toLowerCase();
  const hex = FASHION_COLOR_ALIASES[key];
  if (!hex) return null;
  const luminance = hexRelativeLuminance(hex);
  if (luminance < 0.35) return 'dark';
  if (luminance > 0.6) return 'light';
  return null;
}

// ─── Hindi → English Search Mapping ──────────────────────────────

export const HINDI_TO_ENGLISH: Record<string, string> = {
  suit: 'ladies suit',
  salwar: 'ladies suit',
  kurti: 'kurti',
  kurta: 'kurta',
  sadi: 'saree',
  saadi: 'saree',
  lehnga: 'lehenga',
  shadi: 'wedding',
  vyah: 'wedding',
  shaadi: 'wedding',
  pooja: 'festive pooja',
  neela: 'blue',
  neeli: 'blue',
  lal: 'red',
  lali: 'red',
  pila: 'yellow',
  peela: 'yellow',
  hara: 'green',
  hari: 'green',
  kala: 'black',
  kali: 'black',
  safed: 'white',
  sufi: 'cotton',
  kapas: 'cotton',
  reshmi: 'silk',
  silky: 'silk',
  festive: 'festive occasion',
  dulhan: 'wedding bridal',
  office: 'office wear',
  casual: 'casual daily wear',
  party: 'party wear',
};

// ─── Roadmap M — Supported Locales ────────────────────────────────
// Canonical list of locales the platform supports for AI descriptions,
// campaign/WhatsApp message translation, and (post-launch) UI language.
// Shared between web (customer PWA), mobile (retailer app), and API
// (validation + content generation).
export const SUPPORTED_LOCALES = [
  { key: 'en-IN', label: 'English', native: 'English', script: 'latin' },
  { key: 'hi-IN', label: 'Hindi', native: 'हिन्दी', script: 'devanagari' },
  { key: 'hi-Latn-IN', label: 'Hinglish', native: 'Hinglish', script: 'latin' },
  { key: 'ta-IN', label: 'Tamil', native: 'தமிழ்', script: 'tamil' },
  { key: 'te-IN', label: 'Telugu', native: 'తెలుగు', script: 'telugu' },
  { key: 'mr-IN', label: 'Marathi', native: 'मराठी', script: 'devanagari' },
  { key: 'gu-IN', label: 'Gujarati', native: 'ગુજરાતી', script: 'gujarati' },
  { key: 'bn-IN', label: 'Bengali', native: 'বাংলা', script: 'bengali' },
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number]['key'];

/** Default locale fallback chain: selected → retailer default → Hindi → English. */
export const LOCALE_FALLBACK_CHAIN: readonly SupportedLocale[] = ['hi-IN', 'en-IN'] as const;

// ─── R2 Storage Paths ─────────────────────────────────────────────

export const R2_PATHS = {
  productPhoto: (retailerId: string, productId: string, filename: string) =>
    `retailers/${retailerId}/products/${productId}/${filename}`,
  // `tryonInput` / `tryonResult` were deleted 2026-09-26 (F-040 T3). The
  // former was the "upload the wearer's photo, then delete it" path that T6
  // forbids outright — the photo never reaches storage, so a helper for its R2
  // key is an invitation to write it. The latter was superseded by the
  // try-on client's own `tryon-results/<jobId>/result.jpg`. Both had no
  // callers outside the duplicated literal in the mobile test mock.
  measurementPhoto: (customerId: string, measurementId: string, side: 'front' | 'back') =>
    `measurements/${customerId}/${measurementId}/${side}.jpg`,
  retailerLogo: (retailerId: string, filename: string) =>
    `retailers/${retailerId}/logo/${filename}`,
  retailerKyc: (
    retailerId: string,
    docType: 'gst' | 'aadhar_front' | 'aadhar_back',
    filename: string,
  ) => `retailers/${retailerId}/kyc/${docType}/${filename}`,
  productVideo: (retailerId: string, productId: string, filename: string) =>
    `retailers/${retailerId}/products/${productId}/videos/${filename}`,
  spinFrame: (retailerId: string, productId: string, frameIndex: number) =>
    `retailers/${retailerId}/products/${productId}/spin/frame-${frameIndex}.jpg`,
  backgroundImage: (filename: string) => `admin/background-images/${filename}`,
  studioStyleThumb: (filename: string) => `admin/studio-styles/${filename}`,
  // Post-template admin preview thumbnails (admin-post-templates.ts).
  postTemplateThumb: (filename: string) => `admin/post-templates/${filename}`,
  // Design-template background art + picker thumbnails (admin-design-templates.ts).
  designTemplateAsset: (filename: string) => `admin/design-templates/${filename}`,
  categoryImage: (retailerId: string, filename: string) =>
    `retailers/${retailerId}/categories/${filename}`,
  retailerBanner: (retailerId: string, filename: string) =>
    `retailers/${retailerId}/banner/${filename}`,
  // Suits Designs (docs/tasks/done/suits-designs.md §4): raw client upload vs the
  // server-watermarked final. `owner` is the retailer id, or 'global' for
  // admin-published designs (no retailer).
  showcaseDesignRaw: (owner: string, filename: string) =>
    `showcase-designs/${owner}/raw/${filename}`,
  showcaseDesign: (owner: string, filename: string) => `showcase-designs/${owner}/${filename}`,
  // Admin-configured platform watermark logo for Suits Designs — set via
  // /admin/settings/theme (watermark block), stored on the
  // SETTING_showcase_watermark KV blob (suits-designs.md §4).
  showcaseWatermarkLogo: (filename: string) => `showcase-watermark/logo/${filename}`,
  photoCleanupTest: (filename: string) => `admin/photo-cleanup-tests/${filename}`,
  // F-032 Phase A: AI studio-shoot results. New KEY per generation (never
  // overwrites the source photo) — the result is a new ProductPhoto row the
  // retailer can promote to primary, keeping the original one tap away.
  studioShot: (retailerId: string, productId: string, filename: string) =>
    `retailers/${retailerId}/products/${productId}/studio/${filename}`,
  lookbookOutput: (retailerId: string, lookbookId: string, filename: string) =>
    `retailers/${retailerId}/lookbooks/${lookbookId}/${filename}`,
  // `token` is a random UUID, not the (sequential, slash-bearing) invoice
  // number — the object key must not be guessable from the invoice series.
  // The real key is stored on subscription_payments.invoice_r2_key and served
  // only via a short-lived presigned URL.
  gstInvoice: (retailerId: string, token: string) =>
    `invoices/subscription/${retailerId}/${token}.pdf`,
} as const;

/**
 * R2 keys the bulk compressor (daily cron + scripts/compress-r2-images.ts) must never
 * re-encode down to its 80 KB budget: AI body photos and KYC documents need full detail,
 * backups/catalog PDFs aren't display images, staged uploads aren't verified yet, posters
 * (retailers/<id>/designs/) are rendered at a 450 KB budget, and `*-original.<ext>` is the
 * retailer's raw photo kept beside a cleaned one (apps/api/src/lib/photo-cleanup.ts).
 */
export const COMPRESS_EXCLUDE_SUBSTRINGS = [
  'measurements/',
  '/kyc/',
  'backups/',
  'catalog-pdf',
  'uploads/pending/',
  '/designs/',
];
export function isCompressExcluded(key: string): boolean {
  return COMPRESS_EXCLUDE_SUBSTRINGS.some((s) => key.includes(s)) || /-original\.[^./]+$/.test(key);
}

// ─── F-032 AI Studio Shoots — template presets (2026-08-13) ───────
// PhotoRoom-style TEMPLATE-ONLY generation (no free-text prompts): the
// retailer picks a preset, the API sends a fixed prompt to FLUX Kontext.
// Shared with the mobile app so the picker labels can't drift from the
// prompts the API uses. The prompts instruct subject preservation — keep
// the product's pixels identical and generate only the scene (the "own the
// subject, not the scene" lesson; see docs/PRO-REQUIREMENTS.md §24).

// AI Studio Shoot bills the retailer 8 credits per generated image. The
// STUDIO_SHOOT quota counter (F-010) still counts images (1 per shoot);
// this is the credits-per-image multiplier the UI shows the retailer.
export const STUDIO_CREDITS_PER_IMAGE = 8;

// The `studio_styles.engine` dial — one value per row, null = default cascade.
// Declared once here because four surfaces validate or render this list (the
// admin style CRUD route, the admin shoot bench, and both admin web pages),
// and a value present in only some of them is either un-storable or
// unselectable.
//
// Single-shot engines take the product photo and edit the scene in one call:
// `bfl_kontext` (default) edits the scene in place; `gemini_image` /
// `gemini_image_pro` are Gemini native image (Nano Banana 2 / Pro, Interactions
// API) and DO receive the photo. The `vton_*` pair is the two-step pipeline —
// garment-conditioned try-on first (FASHN v1.5), then a scene swap, rendered by
// Kontext or Gemini respectively. Only the two-step pair keeps the actual
// product AND produces a real scene.
//
// `flux_pro` / `flux_schnell` (FLUX text-to-image) were removed: no photo input
// in the scene step, so they invented the garment. FLUX 1.1 Pro is still called
// inside the `vton_*` pipeline, but only for the person-only reference frame.
// Migration `106_studio_styles_drop_text_to_image_engines` resets stored rows.
//
// `imagen_3` / `imagen_3_fast` were renamed to `gemini_image` /
// `gemini_image_pro`: they named `imagen-3.0-generate-002` on `:predict`, a
// text-to-image diffusion endpoint that was never handed the product photo and
// so could not do this job at all. Migration
// `105_studio_styles_engine_rename` normalizes any row still holding the old
// strings.
//
// The seven `flux2_pro` … `grok_imagine` values are Fal image-edit endpoints added
// for the admin model bench (docs/ai-studio/AI Cost Comparison.html). Each takes the
// product photo like the Gemini engines do; endpoint ids and request bodies live
// in apps/api/src/lib/fal-client.ts (FAL_EDIT_ENGINES), which a test keeps in
// step with this list.
export const STUDIO_ENGINES = [
  'gemini_image',
  'gemini_image_pro',
  'bfl_kontext',
  'vton_kontext',
  'vton_gemini',
  'flux2_pro',
  'gpt_image_2_low',
  'gpt_image_2_medium',
  'gpt_image_2_high',
  'qwen_edit',
  'nano_banana',
  'grok_imagine',
] as const;
export type StudioEngine = (typeof STUDIO_ENGINES)[number];

// ─── Bench cost estimate (admin test page only) ──────────────────────
// Provider list prices in USD per finished image, researched 2026-09-19 — see
// docs/ai-studio/AI Cost Comparison.html for the source and evidence grade of each.
// `usd: null` = price not verified (or several calls) → the bench shows "?" and
// never a made-up number. ESTIMATES: prices move, so re-check before setting
// plan limits. Hardcoded because the bench is admin-only; a retailer-facing
// credit charge must come from the DB (plan_pricing), not from this table.
export const STUDIO_CREDIT_USD = 0.005; // 8 credits/image ≈ Kontext's $0.04
export const BENCH_USD_TO_INR = 96; // owner planning rate, 2026-09-19

export interface StudioEngineInfo {
  label: string;
  /** Endpoint / model id actually called. */
  version: string;
  provider: 'Fal' | 'Google' | 'Fal + Google';
  /** Provider calls behind one finished image. */
  calls: number;
  usd: number | null;
}
export const STUDIO_ENGINE_INFO: Record<StudioEngine, StudioEngineInfo> = {
  bfl_kontext: {
    label: 'FLUX.1 Kontext Pro (default)',
    version: 'fal-ai/flux-pro/kontext',
    provider: 'Fal',
    calls: 1,
    usd: 0.04,
  },
  gemini_image: {
    label: 'Nano Banana 2 (Gemini Flash Image, 1K)',
    version: 'gemini-3.1-flash-image',
    provider: 'Google',
    calls: 1,
    usd: 0.067,
  },
  gemini_image_pro: {
    label: 'Nano Banana Pro (Gemini Pro Image)',
    version: 'gemini-3-pro-image',
    provider: 'Google',
    calls: 1,
    usd: 0.134,
  },
  vton_kontext: {
    label: 'Two-step: FASHN try-on → Kontext scene',
    version: 'flux-pro/v1.1 + fashn/tryon/v1.5 + flux-pro/kontext',
    provider: 'Fal',
    calls: 3,
    usd: null,
  },
  vton_gemini: {
    label: 'Two-step: FASHN try-on → Gemini scene',
    version: 'flux-pro/v1.1 + fashn/tryon/v1.5 + gemini-3.1-flash-image',
    provider: 'Fal + Google',
    calls: 3,
    usd: null,
  },
  flux2_pro: {
    label: 'FLUX.2 [pro] edit',
    version: 'fal-ai/flux-2-pro/edit',
    provider: 'Fal',
    calls: 1,
    usd: 0.03,
  },
  gpt_image_2_low: {
    label: 'GPT Image 2 edit — low',
    version: 'openai/gpt-image-2/edit (quality=low)',
    provider: 'Fal',
    calls: 1,
    usd: 0.015,
  },
  gpt_image_2_medium: {
    label: 'GPT Image 2 edit — medium',
    version: 'openai/gpt-image-2/edit (quality=medium)',
    provider: 'Fal',
    calls: 1,
    usd: 0.061,
  },
  gpt_image_2_high: {
    label: 'GPT Image 2 edit — high',
    version: 'openai/gpt-image-2/edit (quality=high)',
    provider: 'Fal',
    calls: 1,
    usd: 0.219,
  },
  qwen_edit: {
    label: 'Qwen Image Edit 2511 (≈1 MP)',
    version: 'fal-ai/qwen-image-edit-2511',
    provider: 'Fal',
    calls: 1,
    usd: 0.02,
  },
  nano_banana: {
    label: 'Nano Banana v1 edit',
    version: 'fal-ai/nano-banana/edit',
    provider: 'Fal',
    calls: 1,
    usd: 0.0398,
  },
  grok_imagine: {
    label: 'Grok Imagine Image 2.0 edit',
    version: 'xai/grok-imagine-image/v2.0/edit',
    provider: 'Fal',
    calls: 1,
    usd: 0.04,
  },
};

/** USD → ₹ and credits for one image, or null when the price is unknown. */
export function studioEngineCost(
  engine: StudioEngine,
  usdToInr: number = BENCH_USD_TO_INR,
): { usd: number; inr: number; credits: number } | null {
  const usd = STUDIO_ENGINE_INFO[engine].usd;
  if (usd === null) return null;
  return {
    usd,
    inr: Math.round(usd * usdToInr * 100) / 100,
    credits: Math.ceil(usd / STUDIO_CREDIT_USD - 1e-9),
  };
}

// ─── Product demographic (derived from the AI-tagged category) ───────
// AI Studio Shoot no longer asks "which model?" — the product's category
// string tells us who wears it, and the scene picker is filtered to the
// scenes that suit that demographic. This is a heuristic keyword match
// (no schema field); ambiguous input falls back to 'womens' (today's
// default). The admin bench lets the tester override it manually.
export const PRODUCT_DEMOGRAPHICS = [
  'womens',
  'mens',
  'teen_girl',
  'teen_boy',
  'kids_girl',
  'kids_boy',
] as const;
export type Demographic = (typeof PRODUCT_DEMOGRAPHICS)[number];

const AUDIENCE_DEMOGRAPHIC: Record<ProductAudienceValue, Demographic> = {
  WOMEN: 'womens',
  MEN: 'mens',
  BOYS: 'kids_boy',
  GIRLS: 'kids_girl',
  KIDS_UNISEX: 'kids_boy',
};

export function demographicForCategory(
  category?: string | null,
  name?: string | null,
  audience?: ProductAudienceValue | null,
): Demographic {
  // A retailer-set audience beats the keyword guess below.
  if (audience) return AUDIENCE_DEMOGRAPHIC[audience];
  const s = `${category ?? ''} ${name ?? ''}`.toLowerCase();
  // RC-233: "baby pink" / "baby blue" is a colour, not an age.
  const kid =
    /\b(kid|kids|kid'?s|child|children|toddler|infant|bab(?:y(?![ -](?:pink|blue)\b)|ies))\b/.test(
      s,
    );
  const teen = /\b(teen|teens|teenage|teenager|junior)\b/.test(s);
  const girl = /\b(girl|girls|girl'?s)\b/.test(s);
  const boy = /\b(boy|boys|boy'?s)\b/.test(s);
  const mens =
    /\b(men'?s|mens|gents?|male|sherwani|nehru jacket|bandhgala|pathani|menswear|waistcoat)\b/.test(
      s,
    ) ||
    /\bkurta paja?ma\b/.test(s) ||
    /\bkurta pyjama\b/.test(s) ||
    /\bdhoti kurta\b/.test(s);
  const womensHint =
    /\b(women'?s|woman|ladies|lady|saree|sari|lehenga|choli|kurti|anarkali|sharara|salwar|blouse|gown)\b/.test(
      s,
    );

  if (teen && girl) return 'teen_girl';
  if (teen && boy) return 'teen_boy';
  if (kid && girl) return 'kids_girl';
  if (kid && boy) return 'kids_boy';
  if (kid) return 'kids_boy'; // generic kidswear → boy bucket; tester can switch to girl in the bench
  if (mens && !womensHint) return 'mens';
  return 'womens';
}
// ─── Integration Settings (F-012) ──────────────────────────────────
// Canonical catalog of third-party credentials the super admin can manage
// in DB (Integrations section) instead of only via .env. Bootstrap secrets
// that resolve this table (DATABASE_URL, ENCRYPTION_MASTER_KEY,
// SUPABASE_JWT_SECRET, TEAM_JWT_SECRET) are deliberately excluded — see
// docs/SECURITY.md.

export const INTEGRATION_KEYS = [
  {
    key_name: 'FAL_API_KEY',
    category: 'AI',
    label: 'Fal.ai API Key (FLUX Pro reference / Kontext, FASHN v1.5 try-on)',
  },
  {
    key_name: 'BFL_API_KEY',
    category: 'AI',
    label: 'Black Forest Labs Key (FLUX Kontext Pro)',
  },
  {
    key_name: 'ANTHROPIC_API_KEY',
    category: 'AI',
    label: 'Claude API Key (AI tagging + color detection)',
  },
  {
    key_name: 'OPENAI_API_KEY',
    category: 'AI',
    label: 'OpenAI API Key (embeddings + AI tagging failover)',
  },
  {
    key_name: 'GEMINI_API_KEY',
    category: 'AI',
    label: 'Google Gemini API Key (AI tagging, AI Studio Shoots & Gemini image generation)',
  },
  // Generic OpenAI-protocol providers — same key mechanism, used via the
  // Admin → AI Providers registry (provider_type OPENAI_COMPAT + base_url).
  // OpenRouter gives access to 100s of models (Claude, GPT, Gemini, Llama,
  // DeepSeek, ...) behind one key + one credit balance.
  {
    key_name: 'OPENROUTER_API_KEY',
    category: 'AI',
    label: 'OpenRouter API Key (any model, one key)',
  },
  {
    key_name: 'DEEPSEEK_API_KEY',
    category: 'AI',
    label: 'DeepSeek API Key',
  },
  {
    key_name: 'MISTRAL_API_KEY',
    category: 'AI',
    label: 'Mistral API Key',
  },
  {
    key_name: 'GROQ_API_KEY',
    category: 'AI',
    label: 'Groq API Key',
  },
  {
    key_name: 'TOGETHER_API_KEY',
    category: 'AI',
    label: 'Together AI API Key',
  },
  {
    key_name: 'NVIDIA_API_KEY',
    category: 'AI',
    label: 'NVIDIA NIM API Key (free Llama 3.2 Vision fallbacks)',
  },
  { key_name: 'VTONE_API_URL', category: 'AI', label: 'Fashion V-Tone Endpoint URL' },
  { key_name: 'VTONE_SHARED_SECRET', category: 'AI', label: 'Fashion V-Tone Shared Secret' },
  // CatVTON on RunPod serverless (F-040). RUNPOD_API_KEY authenticates the
  // /v2/<endpoint_id>/run + /health calls; CATVTON_API_URL is the endpoint
  // base URL (https://api.runpod.ai/v2/<endpoint_id>). Both resolve via
  // getSecret() — DB vault first, .env fallback — same pattern as V-Tone.
  { key_name: 'RUNPOD_API_KEY', category: 'AI', label: 'RunPod API Key (CatVTON try-on worker)' },
  { key_name: 'CATVTON_API_URL', category: 'AI', label: 'CatVTON RunPod Endpoint URL' },
  {
    key_name: 'PHOTO_CLEANUP_SERVICE_URL',
    category: 'AI',
    label: 'Photo-Cleanup Sidecar Endpoint URL (torch/SAM2 service)',
  },
  {
    key_name: 'CLEANUP_SHARED_SECRET',
    category: 'AI',
    label: 'Photo-Cleanup Sidecar Shared Secret',
  },
  { key_name: 'RAZORPAY_KEY_ID', category: 'PAYMENT', label: 'Razorpay Key ID' },
  { key_name: 'RAZORPAY_KEY_SECRET', category: 'PAYMENT', label: 'Razorpay Key Secret' },
  { key_name: 'RAZORPAY_WEBHOOK_SECRET', category: 'PAYMENT', label: 'Razorpay Webhook Secret' },
  // Subscription plan ids from Razorpay (Subscriptions → Plans → plan_XXX).
  // Not secret, but resolved via getSecret() so they sit with the other
  // Razorpay config instead of only as API env vars.
  {
    key_name: 'RAZORPAY_PLAN_STARTER_MONTHLY',
    category: 'PAYMENT',
    label: 'Razorpay Plan ID — Starter (monthly)',
  },
  {
    key_name: 'RAZORPAY_PLAN_GROWTH_MONTHLY',
    category: 'PAYMENT',
    label: 'Razorpay Plan ID — Growth (monthly)',
  },
  {
    key_name: 'RAZORPAY_PLAN_PRO_MONTHLY',
    category: 'PAYMENT',
    label: 'Razorpay Plan ID — Pro (monthly)',
  },
  { key_name: 'R2_ACCESS_KEY_ID', category: 'STORAGE', label: 'Cloudflare R2 Access Key ID' },
  {
    key_name: 'R2_SECRET_ACCESS_KEY',
    category: 'STORAGE',
    label: 'Cloudflare R2 Secret Access Key',
  },
  { key_name: 'R2_BUCKET_NAME', category: 'STORAGE', label: 'Cloudflare R2 Bucket Name' },
  { key_name: 'META_APP_SECRET', category: 'WHATSAPP', label: 'Meta App Secret (WhatsApp API)' },
  { key_name: 'META_VERIFY_TOKEN', category: 'WHATSAPP', label: 'Meta Webhook Verify Token' },
] as const;

export type IntegrationKeyName = (typeof INTEGRATION_KEYS)[number]['key_name'];

// ─── Addon Pricing (F-010 self-serve overage) ──────────────────────
// Each pack gives the retailer additional units of a metered resource.
// Pricing in paise (₹).

export const ADDON_PRICING: Record<
  string,
  { label: string; unit_label: string; pack_size: number; price_paise: number }[]
> = {
  PRODUCT_UPLOAD: [
    { label: 'Extra 100 products', unit_label: 'products', pack_size: 100, price_paise: 9900 },
    { label: 'Extra 500 products', unit_label: 'products', pack_size: 500, price_paise: 39900 },
  ],
  AI_TAGGING_CALL: [
    { label: 'Extra 100 AI tags', unit_label: 'tags', pack_size: 100, price_paise: 14900 },
    { label: 'Extra 500 AI tags', unit_label: 'tags', pack_size: 500, price_paise: 59900 },
  ],
  IMAGE_CROP: [
    { label: 'Extra 100 crops', unit_label: 'crops', pack_size: 100, price_paise: 9900 },
  ],
  BG_REMOVAL: [
    { label: 'Extra 100 bg removals', unit_label: 'removals', pack_size: 100, price_paise: 9900 },
  ],
  API_REQUEST: [
    { label: 'Extra 1,000 API calls', unit_label: 'calls', pack_size: 1000, price_paise: 9900 },
  ],
} as const;

// ─── BullMQ Queue Names ───────────────────────────────────────────

export const QUEUES = {
  AI_TAGGING: 'kanchuki-ai-tagging',
  EMBEDDINGS: 'kanchuki-embeddings',
  // F-032 Phase A: AI studio-shoot generation (FLUX Kontext API). Own queue
  // (not MAINTENANCE) — it's a retailer-facing, potentially concurrent hot
  // path, and BFL caps active tasks (24 for kontext-pro / 6 for kontext-max),
  // so a dedicated Worker with bounded concurrency protects that limit.
  STUDIO_SHOOT: 'kanchuki-studio-shoot',
  // Phase II: WhatsApp native catalog sync. Retailer-facing sync jobs.
  CATALOG_SYNC: 'kanchuki-catalog-sync',
  // F-040: CatVTON try-on generation on the RunPod worker. Own queue
  // for the same reason as STUDIO_SHOOT — a retailer/customer-facing hot path
  // with an externally-metered GPU call, so it gets bounded concurrency
  // instead of sharing the maintenance queue. The job payload deliberately
  // carries NO image bytes; the wearer's photo is handed over in-process and
  // never persisted (see apps/api/src/lib/tryon-photo-store.ts).
  TRY_ON: 'kanchuki-try-on',
  // F-045 My Style: one Claude Vision read per selfie. Own queue so a burst of
  // shoppers cannot starve tagging; the photo is handed over in-process (never in the
  // payload) exactly like TRY_ON.
  MY_STYLE_ANALYZE: 'kanchuki-my-style-analyze',
  // F-046: Expo push to the retailer team. Own queue so a push is never stuck behind
  // the concurrency-1 MAINTENANCE lane (backups, compression) — a late "new enquiry"
  // ping defeats its purpose.
  PUSH: 'kanchuki-push',
  // F-034 L6: AI promo video. Own queue so a 2-3 min paid Fal clip never holds a
  // Studio Shoot worker slot.
  PROMO_VIDEO: 'kanchuki-promo-video',
  // Cron-only, low-volume jobs share one queue — one Worker dispatches by job.name
  // instead of 4 separate Workers each holding their own duplicated Redis connection.
  MAINTENANCE: 'kanchuki-maintenance',
  // RC-224: long batch jobs (backup, R2 compress/measure, backfills, ffmpeg) on their own
  // concurrency-1 lane, so they never hold the 5-min publish tick or GST invoices behind them.
  MAINTENANCE_HEAVY: 'kanchuki-maintenance-heavy',
} as const;

// ─── Collection Slug Config ───────────────────────────────────────

export const COLLECTION_SLUG_LENGTH = 8;
export const COLLECTION_DEFAULT_EXPIRY_DAYS = 30;

// ─── Public Collection Price Buckets (paise) ─────────────────────
// Shared by the public API filter query and the web FilterBar so labels
// and boundaries can't drift between client display and server filtering.

export const PUBLIC_PRICE_BUCKETS = [
  { label: 'Under ₹1000', max: 100_000 },
  { label: '₹1000–2500', min: 100_000, max: 250_000 },
  { label: '₹2500–5000', min: 250_000, max: 500_000 },
  { label: 'Above ₹5000', min: 500_000 },
] as const satisfies { label: string; min?: number; max?: number }[];

// ─── Indian States ────────────────────────────────────────────────

export const INDIAN_STATES = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Delhi',
  'Jammu & Kashmir',
  'Ladakh',
] as const;

// F-043 Task 4 — scheduler image templates. Ids only (pure, importable from
// anywhere); the renderers live in packages/ai/src/schedule-templates.ts.
/** Output shapes for an AI-made design (T5). ORIGINAL keeps the aspect the model returned. */
export const AI_DESIGN_FORMATS = ['ORIGINAL', 'SQUARE', 'PORTRAIT', 'STORY', 'LANDSCAPE'] as const;
/** Free overlays drawn after the AI image; festival_frame needs a DB lookup so it is left out. */
export const AI_DESIGN_OVERLAYS = ['white_price', 'new_arrival', 'logo_corner'] as const;

export const SCHEDULE_SLIDE_TEMPLATES = [
  'white_price',
  'new_arrival',
  'festival_frame',
  'logo_corner',
] as const;
export const SCHEDULE_COVER_STYLES = ['collage_cover'] as const;

export * from './admin-access.js';
export * from './app-identity.js';
