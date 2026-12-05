import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GradientButton } from '../src/components/GradientButton';
import { ApiError, type StaffInviteInfo, staffInviteApi } from '../src/lib/api';
import { showError } from '../src/lib/errors';

/**
 * Tokenized staff invite join screen (docs/tasks/done/staff-invite-tokens.md §6.1).
 *
 * Opened via kanchuki://join?token=<raw> (or the web /join fallback). Shows a
 * masked summary of the invite (shop, role, masked phone — the full number
 * NEVER crosses the wire), then hands off to the normal OTP screen with the
 * token as a route param so the FIRST verify routes this phone to the staff
 * join, never to /onboarding as a junk retailer.
 *
 * Status handling (§3.2):
 *   pending  → "Join {shop} as {role}" → Continue → /auth/otp?invite_token=…
 *   used     → "already joined — log in with your phone" → auth/phone
 *   expired / revoked / 404 → dead end (no onboarding).
 */
type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; info: StaffInviteInfo }
  | { kind: 'used' }
  | { kind: 'error' }
  | { kind: 'dead' };

/** Grace window before a tokenless /join gives up and goes to login. */
const TOKENLESS_REDIRECT_MS = 600;

export default function JoinScreen() {
  const insets = useSafeAreaInsets();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [sending, setSending] = useState(false);
  // Bumped by the Retry button to re-run the fetch after a transient failure.
  const [reload, setReload] = useState(0);

  // Fetch the invite summary when the token appears. On a deep-link cold start
  // the param may not be populated on first render — this refetches when it
  // does, and short-circuits once we've loaded it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload is the Retry trigger, bumped to re-run the fetch
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const load = async () => {
      setState({ kind: 'loading' });
      try {
        const { data } = await staffInviteApi.get(token);
        if (cancelled) return;
        if (data.status === 'pending') setState({ kind: 'ready', info: data });
        else if (data.status === 'used') setState({ kind: 'used' });
        else setState({ kind: 'dead' });
      } catch (err) {
        if (cancelled) return;
        // Only a 404 (unknown/expired/revoked — the server keeps them
        // indistinguishable) is a real dead end. Anything else is a transient
        // failure (no connection, API hiccup): offer Retry instead of telling
        // the member the invite is invalid when it may be perfectly fine.
        const apiErr = err instanceof ApiError ? err : null;
        if (apiErr?.status === 404) {
          setState({ kind: 'dead' });
        } else {
          setState({ kind: 'error' });
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [token, reload]);

  const handleContinue = async () => {
    if (!token || sending) return;
    setSending(true);
    try {
      // Server sends the OTP to the invite's bound phone. The client never
      // learns the number — it only gets a masked confirmation.
      await staffInviteApi.sendOtp(token);
      router.replace({
        pathname: '/auth/otp',
        // invite_token + the masked bound phone for display (the full number
        // never crosses the wire — D3).
        params: {
          invite_token: token,
          masked: state.kind === 'ready' ? state.info.phone_masked : '',
        },
      });
    } catch (err) {
      showError(err, 'Could not send the OTP. Try again.');
    } finally {
      setSending(false);
    }
  };

  const goToLogin = () => router.replace('/auth/phone');

  // Tokenless /join (SDK 58 router falls back here on a logged-out cold
  // start, or a bare kanchuki://join link) has nothing to load — send to
  // login instead of spinning. Delayed, not on first render: on a deep-link
  // cold start the token param can land a beat late, and redirecting at once
  // would drop a real invite. The spinner shows meanwhile; a token arriving
  // cancels the timer.
  // ponytail: fixed grace window, swap for a router-ready signal if 600 ms proves short on slow devices.
  useEffect(() => {
    if (token) return;
    const t = setTimeout(() => router.replace('/auth/phone'), TOKENLESS_REDIRECT_MS);
    return () => clearTimeout(t);
  }, [token]);

  return (
    <ScrollView
      className="flex-1 bg-[#F8F7FC] px-6"
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'space-between',
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 24,
      }}
    >
      <View>
        <Text className="text-3xl text-spaceCadet-900 font-extrabold font-marcellus mt-4">
          Join your store
        </Text>

        {state.kind === 'loading' && (
          <View className="mt-10 items-center">
            <ActivityIndicator size="large" color="#BB3F95" />
          </View>
        )}

        {state.kind === 'ready' && (
          <View className="mt-8">
            <View className="bg-white rounded-2xl p-6 border border-lavender-200">
              <Text className="text-2xl font-semibold text-spaceCadet-900">
                {state.info.member_name}
              </Text>
              <Text className="text-heliotrope-600 text-base mt-1">
                You&apos;ve been added to {state.info.shop_name ?? 'the store'} as{' '}
                {state.info.role === 'manager' ? 'Manager' : 'Team member'}
              </Text>
              <View className="mt-5 bg-lavender-50 rounded-2xl p-4">
                <Text className="text-xs font-semibold text-heliotrope-500">Verification</Text>
                <Text className="text-sm text-spaceCadet-800 mt-2">
                  We&apos;ll send a one-time password (OTP) to {state.info.phone_masked}.
                </Text>
              </View>
            </View>
          </View>
        )}

        {state.kind === 'used' && (
          <View className="mt-8 bg-white rounded-2xl p-6 border border-lavender-200">
            <Text className="text-xl font-semibold text-spaceCadet-900">
              You&apos;ve already joined
            </Text>
            <Text className="text-sm text-heliotrope-600 mt-2 leading-relaxed">
              Just log in with your phone number to open the app.
            </Text>
          </View>
        )}

        {state.kind === 'error' && (
          <View className="mt-8 bg-white rounded-2xl p-6 border border-lavender-200">
            <Text className="text-xl font-semibold text-spaceCadet-900">
              Couldn&apos;t check this invite
            </Text>
            <Text className="text-sm text-heliotrope-600 mt-2 leading-relaxed">
              Check your connection and try again.
            </Text>
          </View>
        )}

        {state.kind === 'dead' && (
          <View className="mt-8 bg-white rounded-2xl p-6 border border-lavender-200">
            <Text className="text-xl font-semibold text-spaceCadet-900">
              This invite link is no longer valid
            </Text>
            <Text className="text-sm text-heliotrope-600 mt-2 leading-relaxed">
              Ask the store owner to send you a new one.
            </Text>
          </View>
        )}
      </View>

      <View className="mt-8 gap-3">
        {state.kind === 'ready' && (
          <GradientButton
            variant="web"
            label={sending ? 'Sending OTP…' : 'Continue'}
            onPress={() => void handleContinue()}
            disabled={sending}
            loading={sending}
          />
        )}
        {(state.kind === 'used' || state.kind === 'dead') && (
          <GradientButton variant="web" label="Log in with phone" onPress={goToLogin} />
        )}
        {state.kind === 'error' && (
          <GradientButton variant="web" label="Retry" onPress={() => setReload((r) => r + 1)} />
        )}
        {state.kind === 'ready' && (
          <Pressable
            onPress={goToLogin}
            className="py-3 items-center border border-lavender-200 rounded-lg px-3 min-h-[36px] justify-center"
          >
            <Text className="text-heliotrope-500 text-sm font-semibold">
              Log in with a different account
            </Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}
