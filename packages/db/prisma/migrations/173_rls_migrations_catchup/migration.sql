-- 173: Enable ROW LEVEL SECURITY in the migrations on the 38 tables that have it
-- on the live database only (bug-hunt #21, RC-231).
--
-- ─── THE GAP ──────────────────────────────────────────────────────────────────
--
-- The live project (thpqcylmcxokajxoerjx) has RLS on every public table — 136's
-- header records the 2026-10-22 check, all 86 on. But for the 38 tables below
-- no migration ever ran `ENABLE ROW LEVEL SECURITY`; it was switched on by hand.
-- A database rebuilt from the migrations (a branch, staging, disaster recovery)
-- would have these tables with RLS OFF, and Supabase's PostgREST would serve
-- them to the public anon key — referral_payout_accounts' bank details,
-- social_accounts' tokens, staff_invites, and the rest.
--
--   - 37 were never enabled: 099 and 119 left RLS out on purpose ("zero-policy
--     RLS breaks the pooled Prisma read path"), as did the tables added around
--     them, and `_RelatedShowcaseCategories` is Prisma's implicit m2m join table.
--   - try_on_jobs was enabled in 003/010, dropped in 082 and recreated without
--     RLS in 119, so it lost it.
--
-- 136 removed the reason 099/119 gave: it put the `backend_roles_full_access`
-- policy for kanchuki_app / kanchuki_purge on exactly these 38 tables (51 in
-- all). So enabling RLS here keeps the backend working and leaves anon /
-- authenticated at deny-all, the same state live is in today.
--
-- No policies here (136 owns them), no FORCE ROW LEVEL SECURITY (live does not
-- force it), and `_prisma_migrations` is untouched (015 covers it).
--
-- ─── APPLYING ─────────────────────────────────────────────────────────────────
--
-- Owner applies. Prod already has RLS on all 38, so mark it applied there without
-- running it:  prisma migrate resolve --applied 173_rls_migrations_catchup
-- Running it anyway is harmless: ENABLE on a table that already has RLS is a
-- no-op, and a missing table only raises a WARNING.
--
-- Guard: apps/api/src/lib/rls-migrations.test.ts fails if any table created by
-- a migration has no ENABLE at or after its last CREATE TABLE.

DO $$
DECLARE
  tables constant text[] := ARRAY[
    '_RelatedShowcaseCategories',
    'admin_commission_expenses',
    'bug_reports',
    'campaign_sends',
    'campaigns',
    'catalog_items',
    'catalog_sync_logs',
    'channel_syncs',
    'customer_engagement_summaries',
    'customer_resource_limits',
    'customer_usage_counters',
    'default_product_attributes',
    'default_product_categories',
    'festivals',
    'gst_invoice_sequences',
    'hsn_rules',
    'plan_pricing',
    'platform_gst_profile',
    'post_templates',
    'product_attributes',
    'product_reviews',
    'product_videos',
    'promotions',
    'referral_codes',
    'referral_conversions',
    'referral_payout_accounts',
    'referral_payouts',
    'referral_settings',
    'resource_packs',
    'retailer_engagement_daily',
    'showcase_design_categories',
    'showcase_designs',
    'social_accounts',
    'social_posts',
    'staff_invites',
    'store_reviews',
    'studio_styles',
    'try_on_jobs'
  ];
  t text;
BEGIN
  FOREACH t IN ARRAY tables LOOP
    -- format('%I') quotes the mixed-case Prisma m2m table name.
    IF to_regclass(format('%I', t)) IS NULL THEN
      RAISE WARNING '173: table % does not exist - skipped', t;
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
