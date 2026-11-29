import { useLocalSearchParams } from 'expo-router';
import React from 'react';
import { Pressable, Text, TextInput } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Module mocks ──────────────────────────────────────────────────
// OtpScreen with the API client, MSG91 widget, storage and router swapped out.
// The screen's verify / resend / error-routing logic stays REAL.
const api = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  verifyMsg91: vi.fn(),
  sendOtp: vi.fn(),
  inviteSendOtp: vi.fn(),
  setToken: vi.fn(async () => {}),
}));
const msg91 = vi.hoisted(() => ({ configured: false, verify: vi.fn(), retry: vi.fn() }));
const showError = vi.hoisted(() => vi.fn());

vi.mock('expo-router', () => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn(), navigate: vi.fn() },
  useLocalSearchParams: vi.fn(() => ({})),
}));

vi.mock('../../src/lib/api', () => ({
  authApi: { verifyOtp: api.verifyOtp, verifyMsg91: api.verifyMsg91, sendOtp: api.sendOtp },
  staffInviteApi: { sendOtp: api.inviteSendOtp },
  setToken: api.setToken,
  // Mirrors src/lib/api/client.ts (code, message, status).
  ApiError: class extends Error {
    status: number;
    constructor(_code: string, message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

vi.mock('../../src/lib/msg91-otp', () => ({
  isMsg91OtpConfigured: () => msg91.configured,
  verifyMsg91Otp: msg91.verify,
  retryMsg91Otp: msg91.retry,
  extractMsg91AccessToken: (r: { token?: string } | undefined) => r?.token ?? null,
}));

vi.mock('../../src/lib/storage', () => ({
  getItem: vi.fn(async () => null),
  setItem: vi.fn(async () => {}),
  deleteItem: vi.fn(async () => {}),
}));

vi.mock('../../src/lib/errors', () => ({ showError, logError: vi.fn() }));

vi.mock('../../src/components/GradientButton', () => ({
  GradientButton: ({ label, onPress }: { label: string; onPress: () => void }) =>
    React.createElement(Pressable, { onPress }, React.createElement(Text, null, label)),
}));

vi.mock('../../src/components/KeyboardScreen', () => ({
  KeyboardScreen: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));

const { ApiError } = await import('../../src/lib/api');

type Tree = {
  root: {
    findByType: (t: unknown) => { props: Record<string, (...a: unknown[]) => unknown> };
    findAllByType: (t: unknown) => {
      props: { children?: unknown };
      parent?: { props?: { onPress?: () => void } };
    }[];
  };
  unmount: () => void;
};

let tree: Tree | null = null;

async function render(params: Record<string, string>) {
  vi.mocked(useLocalSearchParams).mockReturnValue(params);
  const OtpScreen = (await import('../../app/auth/otp')).default;
  await act(async () => {
    tree = renderer.create(React.createElement(OtpScreen)) as unknown as Tree;
  });
  await flush();
  return tree!;
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function typeCode(t: Tree, code: string) {
  await act(async () => {
    t.root.findByType(TextInput).props.onChangeText(code);
  });
  await flush();
}

async function press(t: Tree, label: string) {
  const node = t.root.findAllByType(Text).find((n) => n.props.children === label);
  expect(node, `button "${label}"`).toBeTruthy();
  await act(async () => {
    node!.parent?.props?.onPress?.();
  });
  await flush();
}

const retailerResult = {
  data: {
    access_token: 'tok',
    refresh_token: 'rt',
    is_staff: false,
    is_new: false,
    retailer: { id: 'ret_1', shop_name: 'Shop', onboarding_completed: true },
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  msg91.configured = false;
  api.setToken.mockImplementation(async () => {});
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = null;
  vi.useRealTimers();
});

describe('OtpScreen', () => {
  it('RC-205: Resend in the staff-invite flow (no phone param) re-sends via the invite route', async () => {
    api.inviteSendOtp.mockResolvedValue({ data: {} });
    const t = await render({ invite_token: 'inv_tok', masked: '•••••• 3210' });
    await flush(30_000);

    await press(t, 'Resend OTP');

    expect(api.inviteSendOtp).toHaveBeenCalledWith('inv_tok');
    expect(api.sendOtp).not.toHaveBeenCalled();
  });

  it('RC-206: a backend 409 after the widget verified the code is shown as-is, no legacy verify', async () => {
    msg91.configured = true;
    // Invisible auto-verify (no code) fails → OTP input shown; with a code the widget succeeds.
    msg91.verify.mockImplementation(async (_reqId: string, code?: string) => {
      if (!code) throw new Error('not invisible');
      return { token: 'acc_tok' };
    });
    api.verifyMsg91.mockRejectedValue(
      new ApiError('PHONE_RELEASING', 'This number is being released, try later', 409),
    );
    const t = await render({ phone: '9876543210', reqId: 'req_1' });

    await typeCode(t, '123456');

    expect(api.verifyMsg91).toHaveBeenCalledWith('9876543210', 'acc_tok', undefined);
    expect(api.verifyOtp).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledTimes(1);
    expect(showError.mock.calls[0]?.[1]).toBe('This number is being released, try later');
  });

  it('RC-207: a storage failure while saving the session shows an error and Verify works again', async () => {
    api.verifyOtp.mockResolvedValue(retailerResult);
    api.setToken.mockRejectedValue(new Error('keystore write failed'));
    const t = await render({ phone: '9876543210', bypass: 'true' });

    await typeCode(t, '123456');
    expect(showError).toHaveBeenCalledTimes(1);

    await press(t, 'Verify & Continue →');
    expect(api.verifyOtp).toHaveBeenCalledTimes(2);
  });
});
