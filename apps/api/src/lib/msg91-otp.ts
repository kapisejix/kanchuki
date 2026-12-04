// MSG91 OTP engine — real OTP configuration for Kanchuki (2026-08-12).
//
// Two verification channels, both confirmed server-side:
//
//   1. MSG91 OTP widget (mobile app) — the @msg91comm/sendotp-react-native SDK
//      sends + verifies the OTP client-side and returns an access token (a
//      JWT). Our backend confirms it with MSG91's widget Verify Access Token
//      API (POST /api/v5/widget/verifyAccessToken) before issuing a session —
//      trusting the client's "verified" claim alone would be an auth bypass.
//
//   2. Classic v5 OTP API (web billing login + payment-account step-up) — the
//      API generates the OTP itself, stores it in Redis (10 min TTL, 5
//      attempts, one-time use), and sends it via POST /api/v5/otp (the same
//      endpoint the Supabase send-sms-hook Edge Function uses). Verification
//      reads the Redis entry.
//
// Failure semantics — FAIL CLOSED on both halves:
//   - SEND: if the Redis guard/store fails (Redis down), the send is refused —
//     an SMS that can never be verified would strand the user with a phantom
//     "OTP sent". MSG91 rejections are mapped to safe messages, never leaked.
//   - VERIFY: 'absent' (never sent / expired / Redis down) lets callers fall
//     back to the legacy Supabase-issued OTP path — BUT callers only do that
//     when MSG91 is NOT configured (see auth.ts); in production 'absent' is a
//     plain 401, never a second verification oracle.
//
// Env: MSG91_AUTHKEY + MSG91_TEMPLATE_ID on the API service (same values the
// Supabase send-sms-hook uses — copy them into the API Railway env).
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { normalizeIndianPhone } from '@kanchuki/shared';
import { Redis } from 'ioredis';
import { AppError } from '../plugins/error-handler.js';

const MSG91_BASE = 'https://control.msg91.com/api/v5';

// Node's global fetch has NO default timeout — a hanging MSG91 call would block
// the OTP route until the mobile client's own 30s abort fires (surfaced as
// "The OTP server took too long to respond"). Bound every outbound MSG91 call.
const MSG91_FETCH_TIMEOUT_MS = 8_000;

// 10-minute OTP lifetime, max 5 attempts — consumed atomically via GETDEL.
const OTP_TTL_SEC = 600;
const OTP_MAX_ATTEMPTS = 5;
// Per-phone resend cooldown (SMS-cost guard; the global per-IP rate limiter
// keys on IP only). Acquired atomically with SET NX so concurrent sends can't
// double-fire. MSG91 also has dashboard-level caps.
const SEND_COOLDOWN_SEC = 60;

export type OtpPurpose = 'login' | 'stepup';

const CODE_KEY = (purpose: OtpPurpose, phone: string) => `otp:code:${purpose}:${phone}`;
const COOLDOWN_KEY = (phone: string) => `otp:cooldown:${phone}`;

export function isMsg91OtpConfigured(): boolean {
  return Boolean(process.env.MSG91_AUTHKEY && process.env.MSG91_TEMPLATE_ID);
}

// ─── Redis (short-fail, test-bypassable) ────────────────────────────
// Own client instead of getRedis(): BullMQ's maxRetriesPerRequest: null makes
// ioredis retry commands forever on a down connection, which would hang the
// OTP hot path. Same pattern as lib/public-cache.ts.

export interface OtpRedis {
  get(key: string): Promise<string | null>;
  /** Atomic read-and-delete (Redis ≥6.2) — makes one-time OTP consumption race-free. */
  getdel(key: string): Promise<string | null>;
  /** With condition 'NX', resolves 'OK' only when the key did NOT exist. */
  set(key: string, value: string, mode: 'EX', ttl: number, condition?: 'NX'): Promise<'OK' | null>;
  del(key: string): Promise<number>;
}

let otpRedis: Redis | null = null;

function getOtpRedis(): Redis {
  otpRedis ??= new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    // 10s for Upstash's serverless idle-sleep cold start.
    connectTimeout: 10_000,
  });
  return otpRedis;
}

/**
 * Wait for the connection handshake before sending a command. With
 * `enableOfflineQueue: false`, ioredis rejects a command sent before the
 * 'ready' event with "Stream isn't writeable" — the 2026-08-13 production
 * OTP incident: the FIRST send of the day always failed at this exact spot,
 * regardless of connectTimeout (the handshake was still in flight). This
 * await turns that race into a wait, bounded by connectTimeout + the retry.
 */
export function awaitRedisReady(redis: Redis): Promise<void> {
  if (redis.status === 'ready') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onReady = () => {
      redis.off('error', onError);
      resolve();
    };
    const onError = (err: Error) => {
      redis.off('ready', onReady);
      reject(err);
    };
    redis.once('ready', onReady);
    redis.once('error', onError);
  });
}

// Vitest does NOT override an inherited NODE_ENV (repo .env sets
// development), so the canonical `process.env.VITEST === 'true'` flag is the
// reliable bypass — route tests then take the legacy Supabase path and stay
// deterministic without a Redis instance. Same convention as public-cache.ts.
function redisAvailable(): boolean {
  return process.env.VITEST !== 'true';
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// ─── Per-phone session lock (RC-225) ───────────────────────────────

const SESSION_LOCK_KEY = (phone: string) => `otp:session-lock:${phone}`;
const SESSION_LOCK_TTL_SEC = 10; // a mint is ~1-2 Supabase round trips; TTL frees a crashed holder
const SESSION_LOCK_WAIT_MS = 5_000;
const SESSION_LOCK_POLL_MS = 100;

/**
 * Serializes session minting per phone across replicas. ensureSupabaseSession sets a fresh
 * random password then signs in with it, so two concurrent verifies for one phone (auto-verify
 * + Verify tap) overwrote each other's password and one 500'd. Fails open: Redis down, or the
 * lock still held after 5 s, runs `fn` anyway — login availability beats the rare race.
 */
export async function withPhoneSessionLock<T>(phone: string, fn: () => Promise<T>): Promise<T> {
  if (!redisAvailable()) return fn();
  const redis = getOtpRedis();
  const key = SESSION_LOCK_KEY(phone);
  const token = randomBytes(8).toString('hex');
  let held = false;
  try {
    await awaitRedisReady(redis);
    const deadline = Date.now() + SESSION_LOCK_WAIT_MS;
    while (!held && Date.now() < deadline) {
      held = (await redis.set(key, token, 'EX', SESSION_LOCK_TTL_SEC, 'NX')) === 'OK';
      if (!held) await new Promise((r) => setTimeout(r, SESSION_LOCK_POLL_MS));
    }
    if (!held) console.warn(`[auth] session lock wait timed out for ${phone}; continuing`);
  } catch (err) {
    console.warn('[auth] session lock unavailable; continuing without it:', err);
  }
  try {
    return await fn();
  } finally {
    // ponytail: get+del is not atomic; a holder past its 10 s TTL could free the next
    // holder's lock. Lua compare-and-delete if that ever matters.
    if (held) {
      await redis
        .get(key)
        .then((v) => (v === token ? redis.del(key) : 0))
        .catch(() => undefined);
    }
  }
}

// ─── Send ───────────────────────────────────────────────────────────

/**
 * Generate + store + send a 6-digit OTP via MSG91's classic v5 OTP API.
 * Returns the masked phone. Throws AppError on rate limit (429) or send
 * failure (400/500) — the caller never reports a send that didn't happen.
 *
 * `purpose` namespaces the Redis slot so a login OTP and a payment step-up
 * OTP for the same phone never overwrite each other.
 */
export async function sendOtpViaMsg91(
  phone: string,
  purpose: OtpPurpose = 'login',
): Promise<string> {
  const authkey = process.env.MSG91_AUTHKEY;
  const templateId = process.env.MSG91_TEMPLATE_ID;
  if (!authkey || !templateId) {
    throw new AppError('OTP_SEND_FAILED', 'MSG91 is not configured on the server', 500);
  }

  const redis = redisAvailable() ? getOtpRedis() : null;
  const otp = randomInt(100_000, 1_000_000).toString();

  if (redis) {
    try {
      await awaitRedisReady(redis);
      // Atomic per-phone cooldown — SET NX so two parallel sends can't both
      // pass the check and double-fire an SMS.
      const guard = await redis.set(COOLDOWN_KEY(phone), '1', 'EX', SEND_COOLDOWN_SEC, 'NX');
      if (guard !== 'OK') {
        throw new AppError('RATE_LIMITED', 'Too many OTP requests. Try again in a minute.', 429);
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      // Redis down — the code can't be stored, so it can never be verified.
      // Refuse the send instead of stranding the user with an unverifiable SMS.
      throw new AppError(
        'OTP_SEND_FAILED',
        'Could not start a secure OTP session. Try again.',
        500,
      );
    }

    try {
      await redis.set(
        CODE_KEY(purpose, phone),
        JSON.stringify({ otp, attempts: 0 }),
        'EX',
        OTP_TTL_SEC,
      );
    } catch {
      // Store failed — release the cooldown guard so a retry isn't blocked by
      // a send that never happened.
      await redis.del(COOLDOWN_KEY(phone)).catch(() => undefined);
      throw new AppError(
        'OTP_SEND_FAILED',
        'Could not start a secure OTP session. Try again.',
        500,
      );
    }
  }

  // v5 SendOTP contract (docs.msg91.com/otp/sendotp): POST with the params in
  // the QUERY STRING — authkey is NOT a header and the params are NOT a JSON
  // body. MSG91 answers failures with HTTP 200 + {"type":"error",...} in the
  // body, so the status alone can never be trusted.
  const params = new URLSearchParams({
    authkey,
    template_id: templateId,
    mobile: `91${phone}`,
    otp,
  });
  try {
    const res = await fetch(`${MSG91_BASE}/otp?${params.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(MSG91_FETCH_TIMEOUT_MS),
    });
    let ok = res.ok;
    if (ok) {
      try {
        const body = (await res.json()) as { type?: string };
        ok = body?.type === 'success';
      } catch {
        ok = false; // unparseable body = not a success
      }
    }
    if (!ok) {
      // Don't leak MSG91 internals — map to a safe message.
      throw new AppError(
        'OTP_SEND_FAILED',
        'Failed to send OTP. Check phone number and try again.',
        400,
      );
    }
  } catch (err) {
    if (redis) await redis.del(COOLDOWN_KEY(phone)).catch(() => undefined);
    if (err instanceof AppError) throw err;
    throw new AppError(
      'OTP_SEND_FAILED',
      'Failed to send OTP. Check your connection and try again.',
      400,
    );
  }

  return `****${phone.slice(-4)}`;
}

// ─── Verify (server-issued OTP) ─────────────────────────────────────

export type StoredOtpResult = 'verified' | 'invalid' | 'locked' | 'absent';

/**
 * Check an OTP against the Redis entry written by sendOtpViaMsg91.
 *   'verified' → consumed atomically via GETDEL (one-time use, replay-safe)
 *   'invalid'  → wrong code, attempts remaining
 *   'locked'   → 5 wrong attempts, entry deleted
 *   'absent'   → no entry (never sent / expired / Redis down) — the caller
 *                decides whether to fall back to the legacy Supabase path
 */
export async function verifyStoredOtp(
  phone: string,
  otp: string,
  purpose: OtpPurpose = 'login',
): Promise<StoredOtpResult> {
  if (!redisAvailable()) return 'absent';
  const redis = getOtpRedis();
  try {
    await awaitRedisReady(redis);
    // GETDEL is atomic — a concurrent second verify reads nothing and reports
    // 'absent', so a used code can never verify twice (matters for the
    // payment step-up path, not just login).
    const raw = await redis.getdel(CODE_KEY(purpose, phone));
    if (!raw) return 'absent';

    const entry = JSON.parse(raw) as { otp: string; attempts: number };
    if (entry.attempts >= OTP_MAX_ATTEMPTS) return 'locked'; // entry already gone
    if (safeEqual(entry.otp, otp)) return 'verified'; // entry already gone

    const attempts = entry.attempts + 1;
    if (attempts >= OTP_MAX_ATTEMPTS) return 'locked'; // exhausted — leave deleted
    // Re-create the entry with the remaining attempt budget.
    await redis.set(
      CODE_KEY(purpose, phone),
      JSON.stringify({ otp: entry.otp, attempts }),
      'EX',
      OTP_TTL_SEC,
    );
    return 'invalid';
  } catch {
    return 'absent';
  }
}

// ─── Verify (widget access token) ───────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Redacted JSON shape for logs: keys kept, values masked, never a token. */
function describeShape(value: unknown, depth = 0): string {
  if (depth > 3) return '…';
  if (Array.isArray(value)) return `[${value.length}]`;
  if (isRecord(value)) {
    const parts = Object.entries(value).map(([k, v]) => `${k}:${describeShape(v, depth + 1)}`);
    return `{${parts.join(',')}}`;
  }
  if (typeof value === 'string') {
    if (/^\+?\d{6,15}$/.test(value)) return `"…${value.slice(-4)}"`;
    return value.length > 40 ? `str(${value.length})` : JSON.stringify(value);
  }
  return String(value);
}

function firstNonEmpty(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

/**
 * Confirm a MSG91 widget access token server-side. The SDK's verifyOTP
 * returns a JWT access token; a tampered client could otherwise claim any
 * verified phone. MSG91's server-side check is the widget's Verify Access
 * Token API.
 *
 * CONFIRMED CONTRACT (2026-08-12, MSG91 dashboard curl): POST the authkey AND
 * the widget JWT in the JSON BODY, under the field name `access-token` —
 * NOT as an authkey header / `token` field (the earlier assumption from
 * docs search was wrong and would 401 every widget login).
 *
 * The RESPONSE shape is not formally documented — accept the success signals
 * and identifier locations seen across MSG91 docs/versions, and always
 * require a verified identifier for the claimed phone. Fail closed: any
 * rejection maps to 401, never open.
 *
 * Throws INVALID_OTP (401) when the token is rejected OR when it was minted
 * for a different number than the one the client claims.
 */
export async function verifyMsg91WidgetToken(token: string, expectedPhone: string): Promise<void> {
  const authkey = process.env.MSG91_AUTHKEY;
  if (!authkey) {
    throw new AppError('OTP_VERIFY_FAILED', 'MSG91 is not configured on the server', 500);
  }

  let json: Record<string, unknown> | null = null;
  let httpStatus = 0;
  try {
    const res = await fetch(`${MSG91_BASE}/widget/verifyAccessToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authkey, 'access-token': token }),
      signal: AbortSignal.timeout(MSG91_FETCH_TIMEOUT_MS),
    });
    httpStatus = res.status;
    json = (await res.json()) as Record<string, unknown>;
  } catch (err) {
    // A vendor timeout is not a bad code — surface it as 503, not INVALID_OTP
    // (which the mobile client reports as "Incorrect OTP" and clears the input).
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new AppError('OTP_VERIFY_FAILED', 'Verification timed out. Try again.', 503);
    }
    // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
    console.log(
      `[auth] msg91 verifyAccessToken failed http=${httpStatus} err=${err instanceof Error ? err.message : String(err)}`,
    );
    throw new AppError('INVALID_OTP', 'Could not verify the OTP. Try again.', 401);
  }

  const typeOk = json?.type === 'success' || json?.success === true || json?.status === 'success';
  if (!typeOk) {
    // MSG91's rejection reason only — never the token or authkey.
    // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
    console.log(
      `[auth] msg91 verifyAccessToken rejected http=${httpStatus} type=${String(json?.type)} code=${String(json?.code)} message=${String(json?.message)}`,
    );
    throw new AppError('INVALID_OTP', 'Invalid or expired OTP. Try again.', 401);
  }

  const data = isRecord(json?.data) ? json.data : null;
  const widget = isRecord(json?.widget) ? json.widget : null;
  const mobile = firstNonEmpty(
    data?.mobile,
    data?.identifier,
    json?.mobile,
    json?.identifier,
    widget?.mobile,
    widget?.identifier,
    // Some MSG91 versions return the identifier as the success `message`.
    // Only a phone-shaped string counts; it is still exact-matched below.
    typeof json?.message === 'string' && /^\+?\d{10,13}$/.test(json.message)
      ? json.message
      : undefined,
  );

  if (!mobile) {
    // Response shape is undocumented — log keys + masked values (digits → last 4,
    // long strings → length only) so the identifier's location can be found.
    // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
    console.log(`[auth] msg91 verifyAccessToken no identifier shape=${describeShape(json)}`);
    throw new AppError('INVALID_OTP', 'Could not verify the phone number. Try again.', 401);
  }

  // MSG91 returns the identifier with the country code (e.g. 919876543210).
  // Strip it and require an exact match with the claimed phone — a token for
  // a different number must never authorize this phone's login.
  const verifiedDigits = mobile.replace(/\D/g, '').replace(/^91/, '').replace(/^0/, '');
  if (verifiedDigits !== expectedPhone) {
    throw new AppError('INVALID_OTP', 'Phone number does not match the verified number.', 401);
  }
}

// ─── TEST BYPASS (pre-production only) ─────────────────────────────
// With OTP_TEST_BYPASS=1, phones listed in OTP_TEST_PHONES skip the real
// MSG91 OTP send + verify entirely — any code the tester types is accepted.
// Lets a solo dev demo the app on dummy numbers without real SIMs or
// DLT-registered SMS delivery.
//
// OTP_TEST_PHONES is a comma-separated list of bare 10-digit numbers, e.g.
// "9000000001,9000000002". RC-088: there is no wildcard and no default list
// (an unset list bypasses nothing), and with NODE_ENV=production the flag is
// ignored unless OTP_TEST_BYPASS_ALLOW_PROD=1 is also set. Shared by the
// retailer (/v1/auth) and team (/v1/team) OTP routes.
function otpTestPhones(): Set<string> {
  const phones = (process.env.OTP_TEST_PHONES ?? '')
    .replace(/[\[\]"']/g, '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      try {
        return normalizeIndianPhone(p);
      } catch {
        return p.replace(/\D/g, '').slice(-10);
      }
    })
    .filter((p) => p.length === 10);
  return new Set(phones);
}

export function otpTestBypassActive(phone: string): boolean {
  if (process.env.OTP_TEST_BYPASS !== '1') return false;
  if (process.env.NODE_ENV === 'production' && process.env.OTP_TEST_BYPASS_ALLOW_PROD !== '1') {
    return false;
  }
  return otpTestPhones().has(phone.replace(/\D/g, '').slice(-10));
}
