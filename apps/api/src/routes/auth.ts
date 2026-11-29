import { randomBytes, timingSafeEqual } from 'node:crypto';
import { type Prisma, prisma } from '@kanchuki/db';
import { isValidIndianPhone, normalizeIndianPhone } from '@kanchuki/shared';
import type { Session, User } from '@supabase/supabase-js';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { supabase } from '../index.js';
import { seedDefaultAttributes } from '../lib/default-attributes.js';
import { seedDefaultCategories } from '../lib/default-categories.js';
import {
  isMsg91OtpConfigured,
  otpTestBypassActive,
  sendOtpViaMsg91,
  verifyMsg91WidgetToken,
  verifyStoredOtp,
  withPhoneSessionLock,
} from '../lib/msg91-otp.js';
import { hashStaffInviteToken, staffInviteLinksEnabled } from '../lib/staff-invite.js';
import { AppError, validationError } from '../plugins/error-handler.js';
import { signTeamToken } from '../plugins/team-auth.js';

const SendOtpSchema = z.object({
  phone: z
    .string()
    .min(10)
    .max(15)
    .refine((v) => isValidIndianPhone(v), 'Enter a valid 10-digit Indian mobile number')
    .transform((v) => normalizeIndianPhone(v)),
  // Namespaces the Redis OTP slot per flow — a login OTP and a payment
  // step-up OTP for the same phone never overwrite each other. Defaults to
  // 'login'; step-up flows (checkout) may pass 'stepup'.
  purpose: z.enum(['login', 'stepup']).optional().default('login'),
  // RC (versioncode-5-changes.md #2): the mobile app calls /otp/send first to
  // check OTP_TEST_BYPASS, then — for a real phone — ALSO fires its own
  // MSG91 Widget SDK send. Both used to dispatch a real SMS unconditionally,
  // so every real login sent two different OTPs from two different MSG91
  // templates/senders. `widget: true` means "the caller's native MSG91
  // widget will send its own OTP" — skip the classic-API dispatch here.
  widget: z.boolean().optional(),
});

const OtpVerifySchema = z
  .object({
    // phone is optional because the tokenized-invite flow (D3) never sends it:
    // the join screen carries only the invite_token, and the server derives
    // the bound phone from the invite row. The invite_token refine below
    // guarantees at least one of phone / invite_token is present.
    phone: z
      .string()
      .min(10)
      .max(15)
      .refine((v) => isValidIndianPhone(v), 'Enter a valid 10-digit Indian mobile number')
      .transform((v) => normalizeIndianPhone(v))
      .optional(),
    // Legacy / web-billing channel: the 6-digit code the user typed. Verified
    // against the Redis entry written by /otp/send (MSG91), or against
    // Supabase when no entry exists (legacy installs/scripts).
    otp: z
      .string()
      .length(6)
      .regex(/^\d{6}$/, 'OTP must be 6 digits')
      .optional(),
    // MSG91 widget channel (mobile app): the access token returned by the
    // SDK's verifyOTP after the widget verified the code client-side. The
    // API re-verifies it with MSG91's Verify Access Token API server-side.
    msg91_token: z.string().min(10, 'msg91_token must be a valid access token').optional(),
    // Must match the purpose passed to /otp/send so verify checks the same
    // Redis slot the code was issued into (see SendOtpSchema).
    purpose: z.enum(['login', 'stepup']).optional().default('login'),
    // Tokenized staff invite (docs/tasks/done/staff-invite-tokens.md §5.5):
    // carried from the invite link into the FIRST login so this phone is
    // routed to the staff join instead of a brand-new retailer. Additive —
    // absent means exactly today's behavior.
    invite_token: z.string().min(20).optional(),
  })
  .refine((d) => d.otp || d.msg91_token, 'Provide an OTP or a verified MSG91 token')
  .refine((d) => Boolean(d.phone || d.invite_token), 'Provide a phone number or an invite token');

const RefreshSchema = z.object({
  refresh_token: z.string().min(1),
});

// ─── Supabase session minting for MSG91-verified phones ────────────
// When MSG91 (not Supabase) verifies the OTP, Supabase never saw the code and
// has no session to hand out. GoTrue's admin API can't mint a session
// directly, so: find-or-create the auth user with a server-generated random
// password, then phone+password sign-in to obtain a real session token. The
// password is rotated on every login and never exposed to the app — it is a
// pure session-issuance mechanism.

async function findSupabaseUserByPhone(phone: string) {
  // No admin filter-by-phone in supabase-js — paginate. Kanchuki's auth user
  // count is small at MVP scale, so this is typically a single page.
  // Supabase stores phone without the leading '+' (confirmed via auth logs:
  // signup wrote user_phone "918872101879" for input "+918872101879") — strip
  // it from both sides before comparing (stored data may or may not carry
  // one), or a lookup with only one call (ensureSupabaseSession) misses an
  // existing user and createUser gets retried into a 422 phone_exists.
  const target = phone.replace(/^\+/, '');
  for (let page = 1; page <= 200; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data?.users?.length) return null;
    const hit = data.users.find((u) => (u.phone ?? '').replace(/^\+/, '') === target);
    if (hit) return hit;
    if (data.users.length < 1000) return null; // last page
  }
  return null;
}

function sessionIssuanceError() {
  return new AppError('OTP_VERIFY_FAILED', 'Could not complete sign-in. Please try again.', 500);
}

// TEST BYPASS: see `otpTestBypassActive` in lib/msg91-otp.ts (no wildcard, no
// default list, ignored in production unless explicitly allowed — RC-088).

// ─── APPLE REVIEW BYPASS (App Store review only) ──────────────────
// A FIXED demo phone + FIXED code so an Apple reviewer can reach the app
// without an SMS (their SIM is not Indian, and the real path depends on
// DLT-registered delivery). Gated on BOTH `REVIEW_PHONE` and `REVIEW_OTP`
// being set: unset either one and every function below returns early, which is
// the production default. Unlike `OTP_TEST_BYPASS` this accepts exactly ONE
// code, never "any 6 digits".
//
// NEVER log from here, and never let a call site log the review phone: the
// phone and the code are credentials for the duration of the review. That is
// why the two call sites below carry no `console.log` and why the verify path
// skips the operator line it would otherwise print. Unset both vars once the
// build is approved.
const REVIEW_OTP_PATTERN = /^\d{6}$/;

function reviewPhone(): string | null {
  const raw = process.env.REVIEW_PHONE;
  if (!raw) return null;
  try {
    return normalizeIndianPhone(raw);
  } catch {
    const digits = raw.replace(/\D/g, '').slice(-10);
    return digits.length === 10 ? digits : null;
  }
}

function reviewOtp(): string | null {
  const raw = process.env.REVIEW_OTP;
  return raw && REVIEW_OTP_PATTERN.test(raw) ? raw : null;
}

/** True only when both review env vars are set AND the phone is the review one. */
function isReviewLogin(phone: string): boolean {
  const expectedPhone = reviewPhone();
  return expectedPhone !== null && reviewOtp() !== null && phone === expectedPhone;
}

/** Constant-time compare of the submitted code against `REVIEW_OTP`. */
function reviewOtpMatches(otp: string | undefined): boolean {
  const expected = reviewOtp();
  if (!expected || !otp) return false;
  const submitted = Buffer.from(otp);
  const want = Buffer.from(expected);
  if (submitted.length !== want.length) return false;
  return timingSafeEqual(submitted, want);
}

async function ensureSupabaseSession(phone: string): Promise<{ user: User; session: Session }> {
  const e164 = `+91${phone}`;
  const password = randomBytes(24).toString('base64url');

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await findSupabaseUserByPhone(e164);
    if (existing) {
      const { error } = await supabase.auth.admin.updateUserById(existing.id, { password });
      if (error) {
        console.error(
          `[auth] ensureSupabaseSession: updateUserById failed for ${e164}:`,
          error.message,
        );
        throw sessionIssuanceError();
      }
    } else {
      const { error } = await supabase.auth.admin.createUser({
        phone: e164,
        password,
        phone_confirm: true,
      });
      if (error) {
        if (attempt === 0 && /already/i.test(error.message ?? '')) continue;
        console.error(
          `[auth] ensureSupabaseSession: createUser failed for ${e164}:`,
          error.message,
        );
        throw sessionIssuanceError();
      }
    }
    break;
  }

  const { data, error } = await supabase.auth.signInWithPassword({ phone: e164, password });
  if (error || !data.session || !data.user) {
    console.error(
      `[auth] ensureSupabaseSession: signInWithPassword failed for ${e164}:`,
      error?.message,
    );
    throw sessionIssuanceError();
  }
  return { user: data.user, session: data.session };
}

export const authRoutes: FastifyPluginAsync = async (server) => {
  // ─── GET /auth/otp/widget-config ────────────────────────────────
  // MSG91 widget id + tokenAuth, read from Railway env at RUNTIME so rotating
  // them never needs a web rebuild or a new app build, and no key lives in the
  // repo. Both are client-visible by MSG91's design (they only authorize this
  // widget) — the secret MSG91_AUTHKEY is never returned. null = unset, and
  // the clients fall back to the classic API OTP flow.
  server.get('/otp/widget-config', async () => ({
    data: {
      widget_id: process.env.MSG91_WIDGET_ID || null,
      token_auth: process.env.MSG91_WIDGET_TOKEN || null,
      // MSG91 tokens are Web-only or Mobile-only, so the app gets its own pair.
      // ponytail: id falls back to the web id (one widget, two tokens).
      widget_id_mobile: process.env.MSG91_WIDGET_ID_MOBILE || process.env.MSG91_WIDGET_ID || null,
      token_auth_mobile: process.env.MSG91_WIDGET_TOKEN_MOBILE || null,
    },
  }));

  // ─── POST /auth/otp/send ────────────────────────────────────────
  server.post('/otp/send', async (request, reply) => {
    const body = SendOtpSchema.safeParse(request.body);
    if (!body.success)
      throw validationError(body.error.issues[0]?.message ?? 'Invalid phone', 'phone');

    const phone = body.data.phone;
    const e164 = `+91${phone}`; // Indian numbers only for MVP

    // APPLE REVIEW BYPASS (§7A.3): fixed phone + fixed code. Returns the same
    // `bypass: true` shape as the test bypass so the app skips the native
    // MSG91 widget and shows the code field the reviewer types into.
    // Deliberately NOT logged — no phone, no code, no `path=` marker.
    if (isReviewLogin(phone)) {
      return reply.status(200).send({
        data: { message: 'OTP sent', phone: `****${phone.slice(-4)}`, bypass: true },
      });
    }

    if (otpTestBypassActive(phone)) {
      // TEST BYPASS: whitelisted phone — no MSG91 call, no DLT-dropped SMS.
      // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
      console.log(`[auth] /otp/send phone=${phone} path=test-bypass`);
      return reply.status(200).send({
        data: { message: 'OTP sent', phone: `****${phone.slice(-4)}`, bypass: true },
      });
    }

    if (body.data.widget) {
      // The caller's native MSG91 Widget SDK sends + verifies its own OTP
      // (auth-msg91.md flow) — this call only needed to run the bypass check
      // above. Dispatching the classic-API OTP here too would double-send.
      // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
      console.log(`[auth] /otp/send phone=${phone} path=widget-skip-dispatch`);
      return reply.status(200).send({
        data: { message: 'OTP will be sent by the app', phone: `****${phone.slice(-4)}` },
      });
    }

    if (isMsg91OtpConfigured()) {
      // Real OTP configuration: MSG91 generates + sends the SMS directly and
      // the API stores the code in Redis for server-side verification.
      // sendOtpViaMsg91 throws 429 RATE_LIMITED / 400 OTP_SEND_FAILED.
      // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
      console.log(`[auth] /otp/send phone=${phone} path=msg91 purpose=${body.data.purpose}`);
      await sendOtpViaMsg91(phone, body.data.purpose);
      // NOTE: we do NOT also send via Supabase here. Supabase generates a
      // DIFFERENT random OTP, so if the user enters the MSG91 OTP and Redis
      // returns 'absent' (expired/TTL), falling to Supabase verifyOtp would
      // check against the wrong code and always fail.
    } else {
      // Legacy Supabase path — only used in environments without MSG91 keys
      // on the API (local dev). The Supabase send-sms-hook Edge Function is
      // the SMS carrier there.
      // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
      console.log(`[auth] /otp/send phone=${phone} path=supabase`);
      const { error } = await supabase.auth.signInWithOtp({
        phone: e164,
        options: { channel: 'sms' },
      });

      if (error) {
        // Don't leak Supabase internals — map to safe messages
        if (error.message.includes('rate')) {
          throw new AppError(
            'RATE_LIMITED',
            'Too many OTP requests. Try again in 15 minutes.',
            429,
          );
        }
        throw new AppError(
          'OTP_SEND_FAILED',
          'Failed to send OTP. Check phone number and try again.',
          400,
        );
      }
    }

    return reply.status(200).send({
      data: { message: 'OTP sent', phone: `****${phone.slice(-4)}` },
    });
  });

  // ─── POST /auth/otp/verify ──────────────────────────────────────
  server.post('/otp/verify', async (request, reply) => {
    const body = OtpVerifySchema.safeParse(request.body);
    if (!body.success) throw validationError(body.error.issues[0]?.message ?? 'Invalid', 'otp');

    let { phone, otp, msg91_token, purpose, invite_token } = body.data;

    // ── 0. Resolve a tokenized staff invite BEFORE verifying the OTP ──
    // (staff-invite-tokens.md §5.5). The invite flow NEVER sends a phone
    // (D3 — the number is server-owned), so this is the one place the bound
    // phone is derived: it feeds both the OTP Redis-slot lookup below and the
    // final phone match. On ANY invalid state → 400, and crucially we do NOT
    // fall through to retailer.upsert (the whole point: a failed invite must
    // never silently create a junk retailer). The token is single-use +
    // onboarding-only — after this, staff.auth_user_id is set and every
    // future login hits the normal staff path.
    let invite: {
      id: string;
      staff_id: string;
      status: string;
      expires_at: Date;
      staff: {
        id: string;
        name: string;
        role: string;
        phone: string;
        is_active: boolean;
        retailer_id: string;
        retailer: { id: string; deleted_at: Date | null; shop_name: string; city: string | null };
      };
    } | null = null;
    if (invite_token) {
      if (!staffInviteLinksEnabled()) {
        throw new AppError('INVITE_INVALID', 'This invite link is no longer valid.', 400);
      }
      invite = await prisma.staffInvite.findUnique({
        where: { token_hash: hashStaffInviteToken(invite_token) },
        include: {
          staff: {
            include: {
              retailer: { select: { id: true, deleted_at: true, shop_name: true, city: true } },
            },
          },
        },
      });
      const inviteInvalid = () =>
        new AppError('INVITE_INVALID', 'This invite link is no longer valid.', 400);

      if (!invite || invite.status !== 'pending' || invite.expires_at.getTime() < Date.now()) {
        throw inviteInvalid();
      }
      if (!invite.staff.is_active || invite.staff.retailer.deleted_at) {
        throw inviteInvalid();
      }
      // D3: if a phone WAS supplied it must be the invite's bound phone — a
      // forwarded link to a stranger can't claim the invite with their own
      // number. (Absent phone is fine: it's derived below.)
      if (phone && phone !== invite.staff.phone) {
        throw new AppError(
          'INVITE_PHONE_MISMATCH',
          'This phone number does not match the invite. Ask the store owner to check the number.',
          400,
        );
      }
      phone = invite.staff.phone;
    }

    // With no invite_token the schema refine guarantees phone is present;
    // with one, it was just derived above. Both paths converge on a defined
    // phone here.
    if (!phone) {
      throw validationError('Enter a valid 10-digit Indian mobile number', 'phone');
    }

    const e164 = `+91${phone}`;

    // ── 1. Verify the OTP (three channels, all server-side) ──────────
    //  - msg91_token: the widget verified the code client-side; re-confirm the
    //    access token with MSG91 before trusting it.
    //  - otp + Redis entry: /otp/send issued this OTP via MSG91; check the
    //    stored code (one-time use).
    //  - otp without a Redis entry ('absent'): falls through to Supabase
    //    verification (legacy path for local dev / environments without MSG91).
    let user: User;
    let session: Session;
    let msg91Verified = false;
    const bypassActive = otpTestBypassActive(phone);
    const reviewActive = isReviewLogin(phone);

    if (reviewActive) {
      // APPLE REVIEW BYPASS (§7A.3): the FIXED code only, never "any code".
      // Checked before the test bypass so a review phone that also appears in
      // OTP_TEST_PHONES still has to produce REVIEW_OTP. No log line.
      if (!reviewOtpMatches(otp)) {
        throw new AppError('INVALID_OTP', 'Invalid or expired OTP. Try again.', 401);
      }
      msg91Verified = true;
    } else if (bypassActive) {
      // TEST BYPASS: any code the tester types is accepted.
      // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
      console.log(`[auth] /otp/verify phone=${phone} path=test-bypass`);
      msg91Verified = true;
    } else if (msg91_token) {
      await verifyMsg91WidgetToken(msg91_token, phone); // throws 401 on failure
      msg91Verified = true;
    } else if (otp) {
      const result = await verifyStoredOtp(phone, otp, purpose);
      // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
      console.log(
        `[auth] /otp/verify phone=${phone} storedOtpResult=${result} msg91Configured=${isMsg91OtpConfigured()}`,
      );
      if (result === 'verified') {
        msg91Verified = true;
      } else if (result === 'invalid' || result === 'locked') {
        throw new AppError('INVALID_OTP', 'Invalid or expired OTP. Try again.', 401);
      } else if (isMsg91OtpConfigured()) {
        // 'absent' with MSG91 configured means the Redis entry expired or was
        // never stored. Falling to Supabase verifyOtp would check against a
        // DIFFERENT random OTP (Supabase's own) and always fail. Throw a
        // clear error so the operator knows to re-send.
        throw new AppError(
          'OTP_EXPIRED',
          'OTP has expired or was not found. Please request a new one.',
          401,
        );
      }
      // 'absent' WITHOUT MSG91 configured: legacy Supabase path (local dev).
      // Fall through to supabase.auth.verifyOtp below.
    }

    if (msg91Verified) {
      // MSG91 verified the phone — mint a Supabase session for it (see
      // ensureSupabaseSession: find-or-create the auth user with a rotated
      // random password, then phone+password sign-in to obtain a session).
      // The review path is intentionally quiet, so this operator line — the
      // one place the phone would reach the logs — is skipped for it.
      if (!reviewActive) {
        // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
        console.log(
          `[auth] /otp/verify phone=${phone} msg91Verified=true → minting Supabase session`,
        );
      }
      // RC-225: one mint per phone at a time — each mint resets the password it signs in with.
      const created = await withPhoneSessionLock(phone, () => ensureSupabaseSession(phone));
      user = created.user;
      session = created.session;
    } else {
      // Legacy: verify the OTP with Supabase (auto-creates the auth user).
      // biome-ignore lint/suspicious/noConsoleLog: operator-facing OTP diagnostics
      console.log(`[auth] /otp/verify phone=${phone} falling through to Supabase verifyOtp`);
      const { data: authData, error: authError } = await supabase.auth.verifyOtp({
        phone: e164,
        token: otp ?? '',
        type: 'sms',
      });

      if (authError || !authData.user || !authData.session) {
        throw new AppError('INVALID_OTP', 'Invalid or expired OTP. Try again.', 401);
      }
      user = authData.user;
      session = authData.session;
    }

    // ── 1b. Complete the staff join (staff-invite-tokens.md §5.5) ────
    // The invite was already validated in step 0 (INVITE_INVALID /
    // INVITE_PHONE_MISMATCH would have thrown before the OTP was even
    // checked). By here the OTP verified and the session was minted for the
    // invite's bound phone — link the auth user, mark the invite used, and
    // return the standard staff payload (completeLogin in the app routes by
    // role).
    if (invite) {
      await prisma.$transaction([
        prisma.staff.update({
          where: { id: invite.staff_id },
          data: { auth_user_id: user.id },
        }),
        prisma.staffInvite.update({
          where: { id: invite.id },
          data: { status: 'used', accepted_at: new Date() },
        }),
      ]);

      return reply.status(200).send({
        data: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_in: session.expires_in,
          is_staff: true,
          staff: {
            id: invite.staff.id,
            name: invite.staff.name,
            role: invite.staff.role,
            retailer_id: invite.staff.retailer_id,
            retailer_shop_name: invite.staff.retailer.shop_name,
            retailer_city: invite.staff.retailer.city,
          },
        },
      });
    }

    // ── 2. Determine Account Type (Retailer vs Staff vs TeamMember) ──
    // Prioritize Retailer owner account if one already exists for this phone,
    // or if this is a test bypass number (e.g. 9000000002).
    let pending = await prisma.retailer.findUnique({ where: { phone } });
    if (pending?.deleted_at && bypassActive) {
      // TEST BYPASS: revive a soft-deleted account instead of 409-ing —
      // testers commonly reuse the same dummy numbers across sessions.
      await prisma.retailer.update({
        where: { id: pending.id },
        data: { deleted_at: null, auth_user_id: user.id },
      });
      pending = await prisma.retailer.findUnique({ where: { phone } });
    }

    // FR-2.1 (team-member-access-control): staff/team detection runs whenever
    // this phone has no retailer row — INCLUDING when the OTP test bypass is
    // active. Previously `!bypassActive` short-circuited the whole block, so a
    // test phone that belonged to a staff/team row was turned into a brand-new
    // blank Retailer (which the app then routed to /onboarding). A dummy
    // phone that matches an active staff row must return the staff payload.
    if (!pending) {
      // ── Staff Login Detection ────────────────────────────────────────
      // Only check Staff if this phone is not an existing retailer owner.
      const staffWhere = { phone, is_active: true, retailer: { deleted_at: null } };
      const staffSelect = {
        id: true,
        name: true,
        role: true,
        retailer_id: true,
        auth_user_id: true,
        retailer: { select: { id: true, shop_name: true, city: true } },
      } as const;
      // RC-226: the row already linked to this auth user wins (a phone can be staff at two
      // shops), so a login never moves another shop's link.
      const staffMember =
        (await prisma.staff.findFirst({
          where: { ...staffWhere, auth_user_id: user.id },
          select: staffSelect,
        })) ?? (await prisma.staff.findFirst({ where: staffWhere, select: staffSelect }));

      if (staffMember?.retailer) {
        // Link on first join; RELINK when the Supabase user was recreated (old id → every
        // staff call 403'd forever, RC-226) — same as the retailer relink below.
        if (staffMember.auth_user_id !== user.id) {
          await prisma.$transaction([
            // auth_user_id is @unique: free it from any other (inactive / deleted-shop) row.
            prisma.staff.updateMany({
              where: { auth_user_id: user.id, id: { not: staffMember.id } },
              data: { auth_user_id: null },
            }),
            prisma.staff.update({
              where: { id: staffMember.id },
              data: { auth_user_id: user.id },
            }),
            // Phone-only first join (no link): the verified OTP already proves the number the
            // owner invited, so consume the pending invite too — otherwise the owner's list
            // shows "invite pending" forever.
            ...(staffMember.auth_user_id
              ? []
              : [
                  prisma.staffInvite.updateMany({
                    where: { staff_id: staffMember.id, status: 'pending' },
                    data: { status: 'used', accepted_at: new Date() },
                  }),
                ]),
          ]);
        }

        return reply.status(200).send({
          data: {
            access_token: session.access_token,
            refresh_token: session.refresh_token,
            expires_in: session.expires_in,
            is_staff: true,
            staff: {
              id: staffMember.id,
              name: staffMember.name,
              role: staffMember.role,
              retailer_id: staffMember.retailer_id,
              retailer_shop_name: staffMember.retailer.shop_name,
              retailer_city: staffMember.retailer.city,
            },
          },
        });
      }

      // ── TeamMember Login (Kanchuki's own field/sales/support agents) ──
      // ADMIN is a web-only role: refused here so a phone OTP never mints a team token for it
      // (the mobile staff screens are for field/support agents; RC-161 follow-up).
      const teamMember = await prisma.teamMember.findFirst({
        where: { phone, is_active: true, role: { not: 'ADMIN' } },
        select: { id: true, name: true, email: true, role: true, referral_code: true },
      });

      if (teamMember) {
        const teamToken = await signTeamToken({ sub: teamMember.id, role: teamMember.role });
        return reply.status(200).send({
          data: {
            access_token: teamToken,
            is_staff: true,
            team_member: {
              id: teamMember.id,
              name: teamMember.name,
              email: teamMember.email,
              role: teamMember.role,
              referral_code: teamMember.referral_code,
            },
          },
        });
      }
    }

    // ── Retailer Login Flow ───────────────────────────────────────────
    if (pending) {
      // Soft-deleted account still owns the unique phone.
      if (pending.deleted_at) {
        throw new AppError(
          'ACCOUNT_DELETED',
          'This mobile number is linked to a deleted account. It can be released once the account purge completes — try again later or use a different number.',
          409,
        );
      }
      // Relink auth_user_id if Supabase auth user changed
      if (pending.auth_user_id !== user.id) {
        await prisma.retailer.update({
          where: { id: pending.id },
          data: { auth_user_id: user.id },
        });
      }
    }

    const retailerSelect = {
      id: true,
      phone: true,
      shop_name: true,
      city: true,
      plan: true,
      plan_status: true,
      onboarding_completed: true,
      onboarding_step: true,
      is_suspended: true,
    } as const;

    // Upsert retailer (first login = registration, subsequent = login)
    let retailer: Prisma.RetailerGetPayload<{ select: typeof retailerSelect }>;
    try {
      retailer = await prisma.retailer.upsert({
        where: { auth_user_id: user.id },
        create: {
          auth_user_id: user.id,
          phone,
          shop_name: '', // filled during onboarding
          city: '',
          plan: 'STARTER',
          plan_status: 'TRIAL',
          trial_ends_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), // 14 days
          onboarding_completed: false,
          onboarding_step: 0,
        },
        update: {}, // existing retailer — no updates on login
        select: retailerSelect,
      });
    } catch (err) {
      // A double-submitted OTP verify (auto-verify-on-6th-digit racing the
      // still-tappable Verify button — see otp.tsx loading guard) can send
      // two concurrent requests for the same brand-new phone. Prisma's
      // upsert only guards the conflict target named in `where`
      // (auth_user_id) — the separate unique `phone` constraint still
      // throws a raw P2002 for the losing request. The winner's row already
      // exists under this same auth_user_id — fetch it instead of 500ing.
      if ((err as { code?: string } | null)?.code === 'P2002') {
        const existing = await prisma.retailer.findUnique({
          where: { auth_user_id: user.id },
          select: retailerSelect,
        });
        if (!existing) throw err;
        retailer = existing;
      } else {
        throw err;
      }
    }

    // F-015: Block suspended retailers from logging in
    if (retailer.is_suspended) {
      throw new AppError(
        'ACCOUNT_SUSPENDED',
        'This account has been suspended. Please contact support for assistance.',
        403,
      );
    }

    // F-024: on signup, seed this retailer's Shop-By-Categories from the
    // admin-editable global template (idempotent — a repeat login while
    // still brand-new just no-ops; a retailer who deleted a default keeps
    // it deleted once shop_name is set).
    if (retailer.shop_name === '') {
      await seedDefaultCategories(retailer.id);
      await seedDefaultAttributes(retailer.id);
    }

    return reply.status(200).send({
      data: {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_in: session.expires_in,
        is_staff: false,
        retailer,
        is_new: retailer.shop_name === '', // no shop name = new retailer
      },
    });
  });

  // ─── POST /auth/refresh ─────────────────────────────────────────
  server.post('/refresh', async (request, reply) => {
    const body = RefreshSchema.safeParse(request.body);
    if (!body.success) throw validationError('Missing refresh_token');

    const { data, error } = await supabase.auth.refreshSession({
      refresh_token: body.data.refresh_token,
    });

    if (error || !data.session) {
      throw new AppError('REFRESH_FAILED', 'Session expired. Please log in again.', 401);
    }

    // F-015: a suspension must also stop token refresh, not just fresh login —
    // otherwise a suspended retailer stays logged in indefinitely by refreshing.
    const authUserId = data.session.user.id;
    const [suspendedRetailer, suspendedStaff] = await Promise.all([
      prisma.retailer.findUnique({
        where: { auth_user_id: authUserId },
        select: { is_suspended: true, deleted_at: true },
      }),
      prisma.staff.findFirst({
        where: { auth_user_id: authUserId, is_active: true },
        select: { retailer: { select: { is_suspended: true, deleted_at: true } } },
      }),
    ]);
    if (suspendedRetailer?.is_suspended || suspendedStaff?.retailer.is_suspended) {
      await supabase.auth.admin.signOut(data.session.access_token).catch(() => undefined);
      throw new AppError(
        'ACCOUNT_SUSPENDED',
        'This account has been suspended. Please contact support for assistance.',
        403,
      );
    }
    // RC-210: a soft-deleted shop must not keep minting tokens until purge.
    if (suspendedRetailer?.deleted_at || suspendedStaff?.retailer.deleted_at) {
      await supabase.auth.admin.signOut(data.session.access_token).catch(() => undefined);
      // 403 (not login's 409): the mobile client logs out on a refresh 403 (RC-202).
      throw new AppError('ACCOUNT_DELETED', 'This account has been deleted.', 403);
    }

    return reply.status(200).send({
      data: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_in: data.session.expires_in,
      },
    });
  });

  // ─── DELETE /auth/session (logout) ──────────────────────────────
  server.delete('/session', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      // Best-effort sign out — don't fail if token already invalid
      await supabase.auth.admin.signOut(token).catch(() => undefined);
    }
    return reply.status(204).send();
  });
};
