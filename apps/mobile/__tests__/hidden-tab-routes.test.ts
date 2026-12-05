import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// expo-router 58: a focused href:null tab is redirected back to the initial
// tab (useVisibleTabsWithRedirect), so a screen reached by router.push must
// NOT be a hidden tab. Dashboard → Categories bounced to Home on device.
const app = join(__dirname, '../app');
const read = (p: string) => readFileSync(join(app, p), 'utf8');

describe('screens reached by push are root-stack routes, not hidden tabs', () => {
  it('category + customers live outside (tabs)', () => {
    expect(existsSync(join(app, 'category/index.tsx'))).toBe(true);
    expect(existsSync(join(app, 'customers.tsx'))).toBe(true);
    expect(existsSync(join(app, '(tabs)/category.tsx'))).toBe(false);
    expect(existsSync(join(app, '(tabs)/customers.tsx'))).toBe(false);
  });

  it('dashboard and settings push /category', () => {
    expect(read('(tabs)/index.tsx')).toContain("router.push('/category')");
    expect(read('settings/index.tsx')).toContain("router.push('/category')");
  });

  it('root stack declares both under the authed guard', () => {
    const layout = read('_layout.tsx');
    expect(layout).toContain('<Stack.Screen name="category/index" />');
    expect(layout).toContain('name="customers"');
  });
});
