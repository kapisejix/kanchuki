import { HINDI_TO_ENGLISH } from '../constants/index.js';

// ─── Price Formatting ─────────────────────────────────────────────

/** paise → ₹ display string, always the full amount — never abbreviated
 *  (₹2,100/- not ₹2.1K). Indian grouping with the trailing /- marker used
 *  across Indian retail billing. */
export function formatPrice(paise: number | null | undefined): string {
  if (paise == null) return '—';
  const rupees = paise / 100;
  const isWhole = Number.isInteger(rupees);
  const formatted = rupees.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
  return `₹${formatted}/-`;
}

export function formatPriceRange(
  min: number | null | undefined,
  max: number | null | undefined,
): string {
  if (!min && !max) return 'Price on request';
  // RC-236: one side missing → show the side that is there (never "— – ₹699/-").
  if (!min || !max || min === max) return formatPrice(min || max);
  // Range: one trailing /- on the final amount reads best (₹499 – ₹699/-).
  return `${formatPrice(min).replace(/\/-$/, '')} – ${formatPrice(max)}`;
}

/** paise → "₹1,23,456" — Indian digit grouping, no "/-" marker, no forced
 *  decimals. The compact form for dashboard tiles and list rows; use
 *  formatPrice for billing/invoice display where the "/-" marker belongs. */
export function formatPaiseShort(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN')}`;
}

/** ₹ rupees → paise integer */
export function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}

/** paise → ₹ float */
export function paiseToRupees(paise: number): number {
  return paise / 100;
}

// ─── Search / Query Utils ─────────────────────────────────────────

// RC-235: one alternation, one pass — a sequential replace re-translated its own output
// ("pooja" → "festive pooja" → "festive occasion pooja").
const HINDI_TERM_RE = new RegExp(`\\b(?:${Object.keys(HINDI_TO_ENGLISH).join('|')})\\b`, 'g');

/** Normalize Hindi/transliterated query terms to English equivalents */
export function normalizeSearchQuery(query: string): string {
  return query
    .toLowerCase()
    .trim()
    .replace(HINDI_TERM_RE, (w) => HINDI_TO_ENGLISH[w] ?? w);
}

/** Extract budget filter from natural language query */
export function extractBudgetFromQuery(query: string): {
  min: number | null;
  max: number | null;
} {
  const lower = query.toLowerCase();

  // Match "under ₹2500", "below 2500", "less than 2500"
  // RC-234: currency is "₹" or a whole-word "rs"/"rs." — `[₹rs]?` was one character.
  const underMatch = lower.match(
    /(?:under|below|less than|upto|up to)\s*(?:₹|\brs\.?)?\s*(\d[\d,]*)/i,
  );
  if (underMatch?.[1]) {
    const max = Number.parseInt(underMatch[1].replace(/,/g, ''));
    return { min: null, max: rupeesToPaise(max) };
  }

  // Match "₹1000 to ₹3000", "1000-3000"
  const rangeMatch = lower.match(
    /(₹|\brs\.?)?\s*(\d[\d,]*)\s*(?:to|-)\s*(?:₹|\brs\.?)?\s*(\d[\d,]*)/i,
  );
  if (rangeMatch?.[2] && rangeMatch[3]) {
    const min = Number.parseInt(rangeMatch[2].replace(/,/g, ''));
    const max = Number.parseInt(rangeMatch[3].replace(/,/g, ''));
    // RC-234: a bare "5-6" / "38-40" is an age or size, not a budget. Without a ₹/rs
    // marker, only treat it as money when both ends are ≥ ₹100.
    // ponytail: ₹100 floor is a heuristic; a bare "50-99" budget is lost — needs a ₹/rs marker.
    if (rangeMatch[1] || (min >= 100 && max >= 100)) {
      return { min: rupeesToPaise(min), max: rupeesToPaise(max) };
    }
  }

  return { min: null, max: null };
}

// ─── Slug Generation ─────────────────────────────────────────────

/** Generate URL-safe collection slug from title + random suffix */
export function generateCollectionSlug(title: string): string {
  const titlePart = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join('-');

  const random = Math.random().toString(36).slice(2, 6);
  return `${titlePart}-${random}`;
}

// ─── WhatsApp Utils ───────────────────────────────────────────────

/** Build WhatsApp deep link for enquiry */
export function buildWhatsAppEnquiryLink(retailerPhone: string, message: string): string {
  // RC-067: length-based, not prefix-based — a 10-digit 91xxxxxxxx is a mobile.
  const fullPhone = `91${normalizeIndianPhone(retailerPhone)}`;
  const encoded = encodeURIComponent(message);
  return `https://wa.me/${fullPhone}?text=${encoded}`;
}

/**
 * Build pre-filled WhatsApp enquiry message.
 *
 * Each product can carry an optional `product_url` (a deep link to the product's
 * own shared page) so the retailer can open the product in one tap instead of
 * hunting for it by name. When present it is appended on its own line right
 * under the bullet, so WhatsApp auto-linkifies it. The SKU, when set, follows
 * the price so the retailer can find the piece on the rack.
 *
 * A missing collection title, or one that is just the shop name (My Style
 * enquiries have no collection), drops the quoted title so the store is named once.
 */
export function buildEnquiryMessage(params: {
  shopName: string;
  collectionTitle?: string | null;
  products: Array<{
    name: string | null;
    price_min: number | null;
    sku?: string | null;
    product_url?: string | null;
  }>;
}): string {
  const productList = params.products
    .map((p) => {
      const parts = [
        `• ${p.name ?? 'Product'}`,
        p.price_min ? `- ${formatPrice(p.price_min)}` : null,
        p.sku ? `(SKU: ${p.sku})` : null,
      ];
      const line = parts.filter(Boolean).join(' ');
      return p.product_url ? `${line}\n  ${p.product_url}` : line;
    })
    .join('\n');

  const title = params.collectionTitle?.trim();
  const sameAsShop = !title || title.toLowerCase() === params.shopName.trim().toLowerCase();
  const seen = sameAsShop ? 'your collection' : `your collection "${title}"`;

  return `Namaste! I saw ${seen} from ${params.shopName}.

I'm interested in:
${productList}

Please share availability and details. 🙏`;
}

// ─── Phone Number Utils ───────────────────────────────────────────

/**
 * Valid Indian mobile numbers: exactly 10 digits, first digit 6–9.
 * Accepts optional +91 / 91 / 0 prefixes (stripped before matching).
 */
export const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

export function normalizeIndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('91') && digits.length === 12) return digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) return digits.slice(1);
  return digits;
}

/**
 * Strict validation for a complete Indian mobile number (10 digits starting
 * 6–9). Optional +91 / 91 / leading-0 country prefixes are tolerated and
 * stripped before matching — a bare 10-digit number or any prefixed form
 * both validate to the same mobile. Rejects landlines, short/garbled input,
 * and non-Indian numbers.
 */
export function isValidIndianPhone(phone: string): boolean {
  return INDIAN_MOBILE_REGEX.test(normalizeIndianPhone(phone));
}

export function maskPhone(phone: string): string {
  const normalized = normalizeIndianPhone(phone);
  return `****${normalized.slice(-4)}`;
}

// ─── Date Utils ───────────────────────────────────────────────────

export function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function isExpired(expiresAt: Date | string | null): boolean {
  if (!expiresAt) return false;
  return new Date(expiresAt) < new Date();
}

// ─── String Utils ─────────────────────────────────────────────────

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 3)}...`;
}
