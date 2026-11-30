// RC-238: the add-on callback redirects with status=success | failed | error | unknown.
// `failed` is definitive (Razorpay failed it, or the amount was wrong): nothing was credited,
// so the page must not say "may already be credited".
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

let status: string | null = null;
vi.mock('next/navigation', () => ({
  useSearchParams: () => ({ get: () => status }),
}));

import AddonSuccessPage from '../page';

describe('addon-success page', () => {
  it('status=failed says the purchase failed and nothing was credited', () => {
    status = 'failed';
    render(<AddonSuccessPage />);
    expect(screen.getByRole('heading', { name: 'Purchase Failed' })).toBeTruthy();
    expect(screen.getByText(/nothing was credited/i)).toBeTruthy();
    expect(screen.queryByText(/may already be credited/i)).toBeNull();
  });

  it('status=error keeps the "not sure" copy', () => {
    status = 'error';
    render(<AddonSuccessPage />);
    expect(screen.getByRole('heading', { name: "We're Not Sure" })).toBeTruthy();
    expect(screen.getByText(/may already be credited/i)).toBeTruthy();
  });

  it('status=success shows the credited copy', () => {
    status = 'success';
    render(<AddonSuccessPage />);
    expect(screen.getByRole('heading', { name: 'Addon Purchased!' })).toBeTruthy();
  });
});
