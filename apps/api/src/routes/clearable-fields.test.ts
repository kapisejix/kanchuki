// RC-227 (#36): edit screens clear a field by sending null. The update schemas used to be
// .optional() only, so null was a 422 and the old value could never be removed. Each handler
// passes the parsed body straight to prisma.update (all these columns are nullable).
import { describe, expect, it } from 'vitest';
import { CustomerSchema } from './customers.js';
import { PromotionFieldsSchema } from './growth/growth-promotions.js';
import { UpdateProductSchema } from './products/products-helpers.js';

const cases = [
  {
    name: 'customer PUT',
    schema: CustomerSchema.partial(),
    fields: [
      'email',
      'address_line1',
      'address_line2',
      'city',
      'state',
      'pincode',
      'budget_min',
      'budget_max',
      'notes',
      'usual_size',
    ],
  },
  { name: 'promotion PATCH', schema: PromotionFieldsSchema.partial(), fields: ['min_order_paise'] },
  {
    name: 'product PUT',
    schema: UpdateProductSchema,
    fields: ['sku', 'description', 'subtype', 'primary_color', 'location_notes', 'notes'],
  },
] as const;

describe('clearable fields accept null', () => {
  for (const c of cases) {
    it(`${c.name}: null clears ${c.fields.join(', ')}`, () => {
      const body = Object.fromEntries(c.fields.map((f) => [f, null]));
      const parsed = c.schema.safeParse(body);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
      expect(parsed.data).toMatchObject(body);
    });
  }

  it('customer name and phone still cannot be nulled', () => {
    expect(CustomerSchema.partial().safeParse({ name: null }).success).toBe(false);
    expect(CustomerSchema.partial().safeParse({ phone: null }).success).toBe(false);
  });
});
