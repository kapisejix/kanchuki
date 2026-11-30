import { describe, expect, it } from 'vitest';
import {
  INDIAN_MOBILE_REGEX,
  buildEnquiryMessage,
  extractBudgetFromQuery,
  formatPrice,
  formatPriceRange,
  isValidIndianPhone,
  normalizeIndianPhone,
  normalizeSearchQuery,
} from './utils/index.js';

describe('formatPrice', () => {
  it('formats whole rupees with Indian grouping and the /- marker', () => {
    expect(formatPrice(210000)).toBe('₹2,100/-');
    expect(formatPrice(49900)).toBe('₹499/-');
    expect(formatPrice(129900)).toBe('₹1,299/-');
  });

  it('never abbreviates large amounts (full lakh/crore figure)', () => {
    expect(formatPrice(15000000)).toBe('₹1,50,000/-');
    expect(formatPrice(210000000)).toBe('₹21,00,000/-');
  });

  it('shows paise when the amount is not a whole rupee', () => {
    expect(formatPrice(123450)).toBe('₹1,234.50/-');
    expect(formatPrice(5)).toBe('₹0.05/-');
  });

  it('returns an em dash for null/undefined', () => {
    expect(formatPrice(null)).toBe('—');
    expect(formatPrice(undefined)).toBe('—');
  });
});

describe('formatPriceRange', () => {
  it('renders a single price when min and max are equal or max is absent', () => {
    expect(formatPriceRange(210000, 210000)).toBe('₹2,100/-');
    expect(formatPriceRange(210000, null)).toBe('₹2,100/-');
  });

  it('renders a range with one trailing /- on the final amount', () => {
    expect(formatPriceRange(49900, 69900)).toBe('₹499 – ₹699/-');
    expect(formatPriceRange(129900, 159900)).toBe('₹1,299 – ₹1,599/-');
  });

  it('returns "Price on request" when no price is set', () => {
    expect(formatPriceRange(null, null)).toBe('Price on request');
    expect(formatPriceRange(undefined, undefined)).toBe('Price on request');
  });
});

describe('isValidIndianPhone', () => {
  it('accepts valid 10-digit Indian mobile numbers starting 6–9', () => {
    expect(isValidIndianPhone('9876543210')).toBe(true);
    expect(isValidIndianPhone('6123456789')).toBe(true);
    expect(isValidIndianPhone('7000000000')).toBe(true);
    expect(isValidIndianPhone('8999999999')).toBe(true);
  });

  it('accepts +91 / 91 / leading-0 prefixed forms', () => {
    expect(isValidIndianPhone('+919876543210')).toBe(true);
    expect(isValidIndianPhone('919876543210')).toBe(true);
    expect(isValidIndianPhone('0 98765 43210')).toBe(true);
    expect(isValidIndianPhone('+91 98765-43210')).toBe(true);
  });

  it('rejects numbers starting with 0–5 (landlines / invalid mobile prefixes)', () => {
    expect(isValidIndianPhone('0123456789')).toBe(false);
    expect(isValidIndianPhone('1234567890')).toBe(false);
    expect(isValidIndianPhone('5012345678')).toBe(false);
    expect(isValidIndianPhone('+911234567890')).toBe(false);
  });

  it('rejects too short / too long / non-numeric input', () => {
    expect(isValidIndianPhone('987654321')).toBe(false);
    expect(isValidIndianPhone('98765432101')).toBe(false);
    expect(isValidIndianPhone('98765')).toBe(false);
    expect(isValidIndianPhone('')).toBe(false);
    expect(isValidIndianPhone('98765432ab')).toBe(false);
    expect(isValidIndianPhone('abcdefghij')).toBe(false);
  });

  it('rejects anything with non-Indian country codes', () => {
    expect(isValidIndianPhone('+14445551234')).toBe(false);
    expect(isValidIndianPhone('447911123456')).toBe(false);
  });
});

describe('normalizeIndianPhone', () => {
  it('strips country prefixes to the bare 10-digit number', () => {
    expect(normalizeIndianPhone('+919876543210')).toBe('9876543210');
    expect(normalizeIndianPhone('919876543210')).toBe('9876543210');
    expect(normalizeIndianPhone('09876543210')).toBe('9876543210');
  });

  it('passes through a bare 10-digit number unchanged', () => {
    expect(normalizeIndianPhone('9876543210')).toBe('9876543210');
  });
});

describe('INDIAN_MOBILE_REGEX', () => {
  it('matches only 10 digits starting 6–9', () => {
    expect(INDIAN_MOBILE_REGEX.test('9876543210')).toBe(true);
    expect(INDIAN_MOBILE_REGEX.test('1876543210')).toBe(false);
    expect(INDIAN_MOBILE_REGEX.test('987654321')).toBe(false);
  });
});

describe('buildEnquiryMessage', () => {
  const base = {
    shopName: 'Radha Clothing Store',
    collectionTitle: 'All Products',
  };

  it('keeps the classic bullet format when no product_url is given', () => {
    const message = buildEnquiryMessage({
      ...base,
      products: [{ name: 'Pink Embroidered Kurti', price_min: 110000 }],
    });
    expect(message).toContain('• Pink Embroidered Kurti - ₹1,100/-');
    expect(message).not.toContain('http');
  });

  it('appends the product URL under the matching bullet when provided', () => {
    const message = buildEnquiryMessage({
      ...base,
      products: [
        {
          name: 'Pink Embroidered Kurti',
          price_min: 110000,
          product_url: 'https://kanchuki.app/radha-store/festive/product/abc123',
        },
      ],
    });
    expect(message).toBe(`Namaste! I saw your collection "All Products" from Radha Clothing Store.

I'm interested in:
• Pink Embroidered Kurti - ₹1,100/-
  https://kanchuki.app/radha-store/festive/product/abc123

Please share availability and details. 🙏`);
  });

  it('renders one URL line per product, each under its own bullet', () => {
    const message = buildEnquiryMessage({
      ...base,
      products: [
        { name: 'Kurti A', price_min: 100000, product_url: 'https://k.app/a' },
        { name: 'Kurti B', price_min: null, product_url: 'https://k.app/b' },
      ],
    });
    expect(message).toContain('• Kurti A - ₹1,000/-\n  https://k.app/a');
    expect(message).toContain('• Kurti B\n  https://k.app/b');
  });

  it('puts the SKU after the price and the link under the line', () => {
    const message = buildEnquiryMessage({
      ...base,
      products: [
        {
          name: 'Off-White Kurti',
          price_min: 80000,
          sku: 'KUR-101',
          product_url: 'https://k.app/p',
        },
      ],
    });
    expect(message).toContain('• Off-White Kurti - ₹800/- (SKU: KUR-101)\n  https://k.app/p');
  });

  it('names the store once when the title is missing or equals the shop name', () => {
    for (const collectionTitle of [null, '', ' radha clothing store ']) {
      const message = buildEnquiryMessage({
        shopName: 'Radha Clothing Store',
        collectionTitle,
        products: [{ name: 'Kurti', price_min: 80000 }],
      });
      expect(message.startsWith('Namaste! I saw your collection from Radha Clothing Store.')).toBe(
        true,
      );
      expect(message.match(/Radha Clothing Store/gi)).toHaveLength(1);
    }
  });
});

// RC-236: one side missing → show the side that is there, never "—".
describe('formatPriceRange with only a max (RC-236)', () => {
  it('shows the max alone', () => {
    expect(formatPriceRange(null, 69900)).toBe('₹699/-');
    expect(formatPriceRange(undefined, 69900)).toBe('₹699/-');
    expect(formatPriceRange(0, 69900)).toBe('₹699/-');
  });
});

// RC-234: budget parsing.
describe('extractBudgetFromQuery (RC-234)', () => {
  it('ignores small number ranges that are ages or sizes', () => {
    expect(extractBudgetFromQuery('kurta for 5-6 year girl')).toEqual({ min: null, max: null });
    expect(extractBudgetFromQuery('size 38-40 shirt')).toEqual({ min: null, max: null });
  });
  it('reads "under rs 2500" / "below rs. 1,500"', () => {
    expect(extractBudgetFromQuery('saree under rs 2500')).toEqual({ min: null, max: 250000 });
    expect(extractBudgetFromQuery('kurti below rs. 1,500')).toEqual({ min: null, max: 150000 });
    expect(extractBudgetFromQuery('under ₹999')).toEqual({ min: null, max: 99900 });
  });
  it('keeps real price ranges', () => {
    expect(extractBudgetFromQuery('lehenga 1000-3000')).toEqual({ min: 100000, max: 300000 });
    expect(extractBudgetFromQuery('₹1000 to ₹3000')).toEqual({ min: 100000, max: 300000 });
    expect(extractBudgetFromQuery('rs 500 to rs 900')).toEqual({ min: 50000, max: 90000 });
  });
});

// RC-235: each word is translated once; English output is never rewritten again.
describe('normalizeSearchQuery single pass (RC-235)', () => {
  it('does not re-translate its own output', () => {
    expect(normalizeSearchQuery('pooja')).toBe('festive pooja');
    expect(normalizeSearchQuery('office')).toBe('office wear');
    expect(normalizeSearchQuery('salwar suit')).toBe('ladies suit ladies suit');
    expect(normalizeSearchQuery('lal sadi')).toBe('red saree');
  });
});
