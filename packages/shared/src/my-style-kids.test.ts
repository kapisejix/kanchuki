import { describe, expect, it } from 'vitest';
import { isKidsProduct } from './my-style-look.js';

describe('isKidsProduct', () => {
  it.each([
    ['Kids Ethnic Wear', 'Kurta Set'],
    ['Kids', null],
    ['New Born', null],
    ['Ladies', 'Girls Frock'],
    ['Kids Ethnic Wear', 'N/A'],
  ])('%s / %s is kids', (category, subtype) => {
    expect(isKidsProduct({ category, subtype })).toBe(true);
  });
  it.each([
    ['Ladies Suit', 'Anarkali'],
    ['Ladies', 'Frock suit'],
    ['Saree', null],
    ["Men's Kurta Pajama", null],
    [null, null],
  ])('%s / %s is not kids', (category, subtype) => {
    expect(isKidsProduct({ category, subtype })).toBe(false);
  });
});

// RC-233: whole words only — "boyfriend" is not kids, "baby pink" is a colour, not an age.
describe('kids keywords match whole words (RC-233)', () => {
  it.each([
    ['Jeans', 'Boyfriend fit'],
    ['Ladies', 'Baby Pink Anarkali'],
    ['Ladies', 'baby-blue kurti'],
  ])('%s / %s is not kids', (category, subtype) => {
    expect(isKidsProduct({ category, subtype })).toBe(false);
  });
  it.each([
    ['Babies', null],
    ['Children Wear', null],
    ["Kid's Kurta", null],
    ['Baby Frock', null],
    ['Boys Kurta', null],
  ])('%s / %s is kids', (category, subtype) => {
    expect(isKidsProduct({ category, subtype })).toBe(true);
  });
});
