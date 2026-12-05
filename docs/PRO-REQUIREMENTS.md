# Kanchuki — Product Requirements Document (PRD)

**Version:** 1.0  
**Date:** June 2026  
**Status:** Active  
**Source:** `docs/final-research.md` + `docs/AI Fashion Sales Assistant - Phase 1.md`

---

## 1. Product Overview

**Kanchuki** is an AI-powered fashion commerce platform for Indian clothing retailers. It digitizes offline stores, enables AI-assisted in-store sales, and lets retailers share product collections with customers via WhatsApp — without requiring any website, ERP, or technical setup.

### Core Promise
> "Digitize your clothing store in minutes, send personalized collections on WhatsApp, and let customers try outfits from home — no website, no app, no tech skills needed."

### Unique Value Proposition
Only platform combining:
- AI Virtual Try-On for Indian ethnic wear
- Fashion DNA CRM (customer preference engine)
- WhatsApp-native commerce (no customer app install needed)
- Works without website, ERP, barcode scanner
- Photo-first product upload with AI auto-tagging

---

## 2. Target Users

### 2.1 Primary: Retailer (Small Shopkeeper)

**Profile:**
- Indian clothing retailer (suits, kurtis, sarees, ethnic wear)
- 1–3 staff, no website, no ERP
- 200–1,000 customers, ₹10–50L annual revenue
- Currently shares product photos on WhatsApp manually
- Tier 1–2 cities

**Jobs to be done:**
- Upload new stock quickly without manual data entry
- Find matching products when customer describes what they want
- Show products on tablet/TV in store
- Share product collections with customers who couldn't visit
- Remember customer color/style preferences
- Avoid opening 50 stock bundles to find one suit

**Success:** Retailer saves 2+ hours/day and closes 3+ extra sales/week from WhatsApp sharing

---

### 2.2 Secondary: Customer (Store Visitor or Remote)

**Profile:**
- Visits retailer's store OR receives WhatsApp collection link
- Age 18–55, female skew (ethnic wear), joint-family purchase decisions
- Has smartphone, uses WhatsApp daily

**Jobs to be done:**
- See matching clothes without asking salesperson to show 20 bundles
- Compare colors and designs side by side
- Virtually try shortlisted items on their photo
- Share try-on image with family for approval
- Mark favorites and enquire about price/availability

**Does NOT need:** Install any app, create account, upload photos to unknown server

---

### 2.3 Tertiary: Wholesaler

**Profile:**
- Supplies stock to 50–500 retailers
- Currently shares catalog via PDF or WhatsApp photos
- Wants retailers to place orders digitally

**Jobs to be done:**
- Upload catalog once, share to selected retailers
- Add MOQ, wholesale pricing, available stock
- Receive retailer interest/orders digitally

---

### 2.4 Tertiary: Manufacturer

**Profile:**
- Creates original designs, sells to wholesalers/retailers
- Wants to track which designs are popular
- Wants to prevent unauthorized catalog distribution

**Jobs to be done:**
- Upload master catalog with design numbers
- Share selectively with verified wholesalers
- Track design popularity analytics

---

## 3. Features by Phase

### Phase 0: MVP (Month 1–4)

**Goal:** Prove product-market fit. Retailer digitizes store + customer engages with collection links.

#### F-001: Photo Upload & AI Auto-Tagging
**Priority:** P0 (must have)  
**Description:** Retailer captures one complete product photo, top to bottom (suit/saree/kurti). AI auto-extracts:
- Category (unstitched suit, kurti, saree, lehenga, etc.)
- Primary color, secondary colors
- Fabric estimate (cotton, silk, georgette, chanderi, etc.)
- Pattern (plain, printed, embroidered, bandhani, etc.)
- Embellishments (zari, mirror, gota, sequin, etc.)
- Occasion tags (casual, party, wedding, office, festive)
- Neck style, sleeve type
- Price range (if visible on tag/board)
- Auto-generated search tags

**Capture modes** (`apps/mobile/app/product/add.tsx`):
- **Photo** — single tap or gallery import (existing).
- **Scan** — retailer pans the phone over the product; the app bursts ~5 stills client-side over ~1s and keeps the largest-file-size frame as a sharpness proxy, discarding the rest. No video is ever recorded or uploaded — only the one winning still enters the normal upload path. Ceiling: file-size-as-sharpness is a rough heuristic; upgrade to on-device Laplacian variance scoring if quality complaints show it picking bad frames.

**One product, one photo, one AI tag:** Product creation captures a single primary photo (no front/back split). That primary photo is the only image ever sent to AI tagging (`addTaggingJob` / `handleTagProduct`). Additional photos can be attached afterward via `POST /v1/products/:id/photos` (up to 10 total) — these are stored and served but never queued for AI tagging.

Crop + white-background cleanup (`cleanupProductPhoto`, retailer-toggleable via `auto_cleanup`) still runs server-side on the primary photo after upload, same as before — Scan mode feeds into this unchanged.

**Acceptance Criteria:**
- Upload completes in < 5 seconds on 4G
- AI tagging completes in < 10 seconds
- Accuracy ≥ 80% on category, color (validated on 100 ethnic wear samples)
- Retailer can edit any AI-generated field before saving
- Bulk upload: up to 20 photos simultaneously

---

#### F-001b: PDF / Printed-Catalog Bulk Import
**Status:** ✅ **Built** (2026-07-13).

**Dual-path architecture:**

1. **Path A — Client-side page rendering (default, works on mobile):** The mobile device renders each PDF page to an image using its built-in PDF viewer (mobile WebKit / browser). Each rendered page is uploaded via `POST /v1/catalog-import/import-pdf?page_images[]=url1&page_images[]=url2...`. The server runs the same `detectCropAndTag()` pipeline (F-001c) on each page image.

2. **Path B — Server-side page rendering (requires `canvas` npm package):** The server uses `pdfjs-dist` to parse page metadata (count, dimensions) and render pages to images if the `canvas` package is installed. A metadata-only path is always available when `canvas` is not installed.

**Detection + creation endpoints:**
- `POST /v1/catalog-import/import-pdf` — Accepts raw PDF URL + optional `page_images[]`. Returns detected items with cropped images and AI tags.
- `POST /v1/catalog-import/bulk-create-products` — Saves reviewed items as real `Product` records and queues AI tagging.

**Key components:**
- `packages/ai/src/detector.ts` — `detectItems()`, `cropImage()`, `detectCropAndTag()` using Claude Vision for garment detection + sharp for cropping.
- `apps/api/src/routes/catalog-import.ts` — API endpoints for upload, detection, PDF metadata, bulk creation.
- `apps/mobile/app/product/catalog-import.tsx` — Review-detected-items screen with approve/edit/reject per item.

---

#### F-001c: Multi-Item Detection & Splitting from a Single Photo
**Status:** ✅ **Built** (2026-07-13). `packages/ai/src/detector.ts` implements `detectItems()` using Claude Vision to find garment bounding boxes in a single image. Each detected region is cropped via `cropImage()` and runs the existing `detectCropAndTag()` pipeline per crop. The `catalog-import.ts` bulk-create endpoint (`POST /v1/catalog-import/bulk-create-products`) presents all N drafts to the retailer for review/edit before saving.

Both F-001b and F-001c share the same underlying `detector.ts` with the same `detectCropAndTag()` call — a PDF catalog page IS a "photo with multiple items in it." The detection pipeline was built once and covers both PDF pages (F-001b's rasterized page images) and direct multi-product camera photos (F-001c).

---

#### F-001d: Guided Bulk Onboarding Flow (500–3000+ SKU stores)
**Status:** ✅ **Built**
**Priority:** P0 (for retailers above ~100 SKUs; below that, single-photo F-001 flow is sufficient)

**Description:** Two capture paths feeding into a shared review queue, packaging existing F-001b/F-001c pipelines into a dedicated onboarding wizard:

1. **Path A — Rack/Shelf Batch Capture** (`apps/mobile/app/product/bulk-onboard.tsx`). Retailer photographs one rack/shelf at a time; location entered once per photo instead of once per item. Each photo runs `detectCropAndTag()`. Running counter shows "N / target catalogued" across multiple sessions.
2. **Path B — Supplier Catalog Reuse** — PDF import endpoint surfaced in onboarding, linking to `/product/catalog-import`.

**Key implementation details:**
- `packages/ai/src/phash.ts` — 64-bit aHash perceptual hash (`computePhash`, `hammingDistance`, `DUPLICATE_HAMMING_THRESHOLD = 8`)
- `packages/db/prisma/migrations/019_product_photo_phash/migration.sql` — `ProductPhoto.phash` column
- `apps/api/src/routes/catalog-import.ts::flagDuplicates()` — scans all existing non-null phashes for this retailer, flags nearest match within threshold (non-blocking — retailer can still save)
- `bulkCreateProducts` endpoint accepts `default_section_id` (once-per-photo) + per-item `section_id` (override) — both validated to belong to the retailer, silently dropped if not

**Acceptance Criteria:**
- ✅ Retailer can capture a rack photo, AI detects 10–20 items, location entered once for the whole batch
- ✅ Review queue shows detected items with crop thumbnail, AI tags, location chip (tappable to override), and duplicate warning badge
- ✅ Duplicate warning fires on same-design re-shoots; retailer can still approve and save
- ✅ Bulk onboarding screen is an independent route (`/product/bulk-onboard`), does not alter the existing single-photo F-001 flow

---

#### F-001e: Ghost-Mannequin AI Generation — ❌ Removed 2026-10-24
Snappyit has no public API, so the planned vendor integration was never built and the scaffolding is gone. The local LaMa `--ghost-mannequin` photo-cleanup mode (admin test page, `batch-clean-photos.py`, photo-cleanup service) was removed too; the LaMa model stays for `--remove-hardware`. Worn / invisible-mannequin looks now come from prompt-based AI Studio styles. The `GHOST_MANNEQUIN_AI` plan-feature key is removed from code (the Prisma enum value stays until an owner-applied migration). Research history stays in `docs/ai-studio/ghost-mannequin-research.md`.

---

#### F-002: Product Catalog with Store Location
**Priority:** P0  
**Description:** Digital catalog where each product has rack/shelf location for physical retrieval.

**Fields:**
- Product photo(s)
- AI-generated tags (editable)
- Price (MRP + selling price)
- Store location: Floor → Section → Rack → Shelf → Stack/Box number
- Status: Available / Sold / Reserved / Not Sure
- Color variants (same design, different colors)
- Notes field

**Acceptance Criteria:**
- Product searchable by any tag within 1 second
- Store location shown clearly when salesperson needs to retrieve item
- Can mark product as sold in 1 tap
- Offline-capable: catalog viewable without internet (cached)

---

#### F-003: Customer List & Preference Capture
**Priority:** P0  
**Description:** Basic CRM — retailer manually enters customer preferences.

**Customer Fields:**
- Name, mobile number (WhatsApp)
- Preferred colors (multi-select)
- Preferred styles (casual/party/office/wedding/festive)
- Preferred fabrics
- Budget range (₹500–1000 / ₹1000–3000 / ₹3000–7000 / ₹7000+)
- Occasion tags
- Size/measurements (optional)
- Notes ("likes bright colors", "avoids polyester", "buying for daughter's wedding")
- Last visit date, purchase history (manual entry)

**Acceptance Criteria:**
- New customer added in < 2 minutes
- Customer searchable by name or phone number
- Customer profile viewable instantly when they call/visit

---

#### F-004: In-Store AI Product Search
**Priority:** P0  
**Description:** Salesperson types/speaks natural language query, gets matching products instantly.

**Example queries:**
- "Light pink cotton suit under ₹2500"
- "Something for wedding function in maroon"
- "Simple office wear, not too fancy"
- "Suit for mother, around 45, festive, not too heavy"
- "Punjabi suit in wine or dark red color"

**Matching logic:** Semantic search using pgvector on product embeddings + structured filter fallback

**Acceptance Criteria:**
- Results in < 2 seconds
- Shows top 8–12 matching products with photo + location
- Results filterable by price, color, occasion, fabric
- Works in Hindi (transliteration) — "neeli cotton suit dikhao"
- Works with partial/informal descriptions

---

#### F-005: WhatsApp Collection Link Generator
**Priority:** P0  
**Description:** Retailer selects 5–20 products → system generates shareable link → retailer copies and sends via WhatsApp manually.

**Collection link features:**
- Custom title ("Festive Collection 2026" / "Raksha Bandhan Specials")
- Products shown in mobile-friendly grid
- Each product: photo, name, price, tags
- Customer can tap "heart" to favorite
- Customer can tap "Enquire" to send WhatsApp message back to retailer
- Link valid for 30 days (configurable)
- View count + enquiry count visible to retailer

**Acceptance Criteria:**
- Link generated in < 3 seconds
- Link opens in mobile browser (no app download)
- Page loads in < 3 seconds on 3G
- Retailer sees real-time view + enquiry counts

---

#### F-006: Customer Mobile Web Page (Collection View)
**Priority:** P0  
**Description:** The page customers see when they open a collection link. No app install, no account needed.

**Page features:**
- Product grid with high-quality photo
- Filter by color, price, occasion
- Favorite/shortlist button
- "I'm interested" enquiry button (opens WhatsApp to retailer)
- Product detail view with all colors, close-up photos
- Share button (forward to family/friends) — collection-level built with F-005/F-006; product-level share (single-item deep share from the product detail sheet) closed 2026-07-30, see `docs/design/feature-ideas-2026-07-30.md` §3

**Acceptance Criteria:**
- Loads without account/login
- Mobile-first, works on Android 4G browsers
- Enquiry creates pre-filled WhatsApp message to retailer
- No personal data stored without explicit consent

**Known gap (fixed 2026-07-25):** "Enquire about N items" once resolved favorited-product name/price from a session-only cache of fetched grid pages (`lib/wishlist.ts` stored only product IDs), so a product favorited on a page never re-fetched this session wouldn't resolve into the enquiry message. Fixed by storing a small product summary (id, name, price_min, price_max, category) in the wishlist at heart-click time (`CollectionView.tsx::toggleFavorite()` → `productToWishlistItem()`, commit `4f9cfb0`); the session cache (`productCacheRef`) remains only as a cold-load fallback. See the duplicate note below.

---

#### F-006B: Offline Catalog Browsing (Service Worker + Cache Storage)
**Status:** ✅ **Built**

**Priority:** P2 — real UX win for poor-connectivity India retail.

**Implementation (updated 2026-07-27 — runtime caching strategies added, was previously just Serwist defaults):**
- **Serwist** (`@serwist/next@9`) installed in `apps/web/package.json`, wired via `withSerwist()` in `next.config.mjs` (`swSrc: 'src/app/sw.ts'`, `swDest: 'public/sw.js'`, `cacheOnNavigation: true`, `reloadOnOnline: true`)
- `apps/web/src/app/sw.ts` — `skipWaiting`/`clientsClaim`/`navigationPreload`, plus explicit `runtimeCaching` rules ahead of Serwist's `defaultCache`:
  - **R2 product images** (`*.r2.dev`, `*.r2.cloudflarestorage.com`, `*.cloudflare.com`) — `CacheFirst`, `ExpirationPlugin` (200 entries / 7 days)
  - **`/api/c/*`** (the actual same-origin collection product-list route used for pagination) — `StaleWhileRevalidate`
  - **`/c/*`** collection pages — `NetworkFirst`, 3s timeout before falling back to cache (handles slow 2G)
  - **`/offline`** — precached at install time (`precacheEntries`), served via `fallbacks.entries` when a document request has no cache and no network
- `apps/web/public/manifest.json` — `icons` array added (`icon-192.png`/`icon-512.png`, generated via `sharp`), fixes Android "Add to Home Screen"
- `apps/web/src/app/offline/page.tsx` — branded offline fallback page

**What works offline today:**
1. **Catalog + product-detail browsing** — `/c/*` pages NetworkFirst, `/api/c/*` product data StaleWhileRevalidate. Online serves fresh; offline serves last-seen for that exact filter/page.
2. **Product photos** — CacheFirst, bounded 7-day/200-image expiry
3. **Wishlist/cart** — already worked offline before this via `localStorage` (synchronous, no network). The only network call (fire-and-forget analytics ping) already no-ops silently offline.
4. **Enquiry send via WhatsApp** — already works offline inherently: `handleEnquire` is a pure client `wa.me` redirect with no Kanchuki backend call. WhatsApp's own app queues the message and auto-retries on reconnect. (Confirms the original review-doc assumption that this needed a localStorage retry queue was wrong — there's no `fetch()` in this path to fail.)
5. **First-visit-without-network** — new: a branded `/offline` page instead of the browser's default error screen, precached at SW install.

**Cache invalidation:** Serwist's versioned cache + `skipWaiting`/`clientsClaim` ensures a stale service worker never serves a broken app shell after a deploy — new SW activates immediately on install.

**Hard limit (same as any offline-capable app, Starbucks included):** Offline can only serve what was already fetched once while online. A product the customer never browsed can't appear offline.

**Not built (not needed for MVP):** IndexedDB-backed offline enquiry outbox for Kanchuki-backend routing. Only needed if enquiries must also land in the retailer's Kanchuki dashboard (not just WhatsApp chat). If added later, use manual `window.addEventListener('online', ...)` flush rather than Background Sync API (Chromium-only, no Safari/iOS support).

**Acceptance Criteria:**
- ✅ Previously-viewed collection + product detail pages render with photos when the device has zero network
- ✅ Favoriting/cart-adding while offline persists and survives a page reload
- ✅ A stale service worker never serves a broken/outdated app shell after a deploy (versioned cache + `skipWaiting` auto-activation)
- ✅ Enquiry-send keeps working exactly as it does online (no regression to the existing WhatsApp-redirect flow)
- ✅ A branded offline page renders instead of the browser default when there's no cache and no network

---

#### F-mobile-offline: Retailer App Offline Catalog Browsing + Mutation Queue
**Status:** ✅ **Built (2026-07-27)** — companion to F-006B for the React Native retailer app.

**Implementation:**
- `apps/mobile/app/_layout.tsx` — React Query `networkMode: 'offlineFirst'` on queries and mutations (serves cache immediately when offline instead of pausing)
- `apps/mobile/app/(tabs)/catalog.tsx` — catalog list query `staleTime: 10min` / `gcTime: 24h` (catalog data is stable; favors offline browsing over refetch churn)
- `apps/mobile/src/lib/image-prefetch.ts` — `prefetchProductImages()` warms `expo-image`'s disk cache after the catalog list loads, so photos render offline after first view
- `apps/mobile/src/hooks/useNetworkStatus.ts` — proactive online/offline state via React Query's `onlineManager` (no `@react-native-community/netinfo` dependency needed — `NetworkBanner.tsx` already had equivalent logic inline)
- `apps/mobile/src/lib/mutation-queue.ts` + `apps/mobile/src/hooks/useSyncQueue.ts` — when "Mark Sold" fails while offline, the change is queued to disk (same `expo-file-system` JSON pattern as `offline-persister.ts`, not MMKV — MMKV isn't actually installed) and replayed automatically on reconnect; the cached product list is optimistically patched so the retailer sees the change immediately

**Acceptance Criteria:**
- ✅ Catalog browses (list, filter, photos) with zero network after first load
- ✅ Marking a product SOLD while offline updates the UI immediately and syncs when connectivity returns

---

#### F-006A: Product Status Propagation to Collection Links (Sold / Reserved)
**Status:** ✅ **Built** — Product status (AVAILABLE/SOLD/RESERVED/NOT_SURE) propagates via ISR revalidation.
**Priority:** P0  
**Description:** Collection links are live pages, not snapshots. Product status changes made by the retailer propagate automatically to every shared collection link.

**Important distinction:** The Kanchuki MVP does NOT use Meta's native WhatsApp Business catalog (the in-app product list under a business profile). "WhatsApp catalog" in this document means a **collection link** — a web page hosted by Kanchuki, shared as a URL inside a WhatsApp chat. Meta Cloud API catalog integration is a Phase 2 roadmap item (Month 13–14). Until then, collection links ARE the catalog, and they stay live-editable from product status.

**How sold item management works:**

1. **Single source of truth = product status in DB.** The Product model has `status`: `AVAILABLE / SOLD / RESERVED / NOT_SURE`. The shopkeeper opens the product in the retailer app (`product/[id].tsx`) and taps status → SOLD.
2. **Collection links reflect the change automatically.** The collection page (`apps/web/src/app/c/[slug]/page.tsx`) renders products from the DB. The same product can sit in many collection links — mark SOLD once, every shared link updates. No need to edit or resend links.
3. **Display rule — show a "Sold Out" badge, do not hide.** Hiding items makes a shared link look broken/empty to a customer who saw it earlier. A badge shows scarcity ("moves fast, enquire early"). A sold item renders as a greyed card with a "Sold Out" ribbon, and the enquiry button disabled.
4. **ISR caching caveat.** Collection pages use Next.js SSG/ISR — a page may serve a cached version for the revalidation window. A status change appears after revalidation (typically ≤ 60s depending on config), not instantly. Additionally, `PATCH /products/:id/status` triggers on-demand ISR revalidation via `revalidateCollectionsForProduct()` which calls `WEB_URL/api/revalidate` with the collection slug — purging the ISR cache immediately instead of waiting for the revalidation window.
5. **RESERVED status.** When a customer says "hold it for me", the shopkeeper marks the product RESERVED. The link shows a "Reserved" badge so other customers see it is pending.

**Out of scope for MVP:** Pushing updates into Meta's native WhatsApp Business catalog. That requires Meta Cloud API + catalog sync — Phase 2 (Month 13–14).

**Acceptance Criteria:**
- ✅ Marking a product SOLD updates all collection links containing it via on-demand ISR revalidation
- ✅ Sold products remain visible in collection links with a greyed card + "Sold Out" ribbon; enquiry disabled
- ✅ Reserved products show a "Reserved" badge
- ✅ No manual link editing or resending required after a status change

**Known gap (fixed 2026-07-25):** The F-006 wishlist bug — "Enquire about N items" could miss products favorited on pages never re-fetched this session — was fixed. Now the wishlist stores a small product summary (id, name, price_min, price_max, category) at heart-click time instead of a bare product ID. The session-only cache fallback (`productCacheRef`) still exists for cold-load scenarios but is now a secondary fallback rather than the primary resolution mechanism. This was already addressed in `CollectionView.tsx::toggleFavorite()` which calls `productToWishlistItem()` at heart-click time.

---

#### F-007: Retailer Onboarding & Setup
**Status:** ✅ **Built** — Full 6-step onboarding flow with step indicator, animated transitions, confetti animation on completion. API support for step tracking (`PATCH /retailers/me/onboarding`). Default rack/shelf presets available. Can skip steps and return later.

**Priority:** P0  
**Description:** First-time setup assistant to get retailer from install → first 10 products uploaded in < 30 minutes.

**Steps:**
1. Phone number OTP verification
2. Shop name, city, category selection
3. Set up rack/shelf structure (or use defaults)
4. Upload first product (guided)
5. Add first customer
6. Create first collection link

**Acceptance Criteria:**
- Complete setup in < 30 minutes without support
- Guided tooltips for each step
- Can skip steps and return later

---

#### F-008: Analytics Dashboard (Retailer)
**Status:** ✅ **Built** — `GET /retailers/me/stats` and `GET /retailers/me/analytics` endpoints. Mobile home screen shows quick stats (products, views, enquiries, pending enquiries) + 2×2 quick actions grid + recent collections with stats.

**Priority:** P1 (should have for MVP)  
**Description:** Simple metrics for retailer.

**Metrics:**
- Total products in catalog / available
- Total customers
- Active collections
- Collection views this month + 7-day daily trend
- Enquiries this month + 7-day daily trend
- Top 5 most-viewed products
- Top 5 most-enquired products
- Category breakdown (pie/bar)
- Status breakdown (Available/Sold/Reserved)
- Recent collection performance (view/enquiry/favorite counts)
- Plan usage (limits vs actual)

---

#### F-009: Retailer Account & Team Settings
**Status:** ✅ **Built**

**Priority:** P1  
**Description:** Retailer-facing settings screen (`apps/mobile/app/settings/index.tsx`) covering account, team, KYC, and WhatsApp configuration.

**Sections (all built):**
1. **Profile** — edit shop name, owner name, city, state, address line 1, GSTIN, pincode. Store logo upload with square crop + presigned URL to R2. Account delete/deactivate with "type DELETE" confirmation modal (soft-delete via `Retailer.deleted_at`).
2. **Subscription** — view current plan, usage vs limits per resource from F-010 ("Usage" section with progress bars, color-coded at 80%/100%). **Since 2026-08-10 (Play Billing compliance) the mobile screen is read-only**: upgrade/downgrade/cancel/add-ons moved to the web billing page `kanchuki.app/billing` (phone-OTP login). See `docs/PLAY-STORE-LAUNCH-CHECKLIST.md`.
3. **Team** (`apps/mobile/app/settings/staff.tsx`) — invite shop staff via phone number, list staff with role badges (owner/manager/salesperson), remove with confirmation. Reuses the existing `Staff` table.
4. **WhatsApp** — configure separate WhatsApp business number (10-digit validation, falls back to `phone` if empty). `Retailer.whatsapp_number` stored independently.
5. **WhatsApp Business API** — bring-your-own Meta credentials: phone number ID, permanent access token, template name/language. When configured, collection bulk-send uses it instead of one-by-one `wa.me` links. Disconnect option.
6. **KYC Verification** — upload GST certificate + Aadhar front/back via gallery picker. Status shown (Not Submitted / Pending / Verified / Rejected). Rejection reason displayed when applicable.

**Migrations:** `023_whatsapp_number`, `024_retailer_logo_kyc`

**Acceptance Criteria:**
- ✅ Retailer can edit every profile field (including logo upload with crop)
- ✅ Account delete requires "DELETE" text confirmation; soft-delete preserves GST/audit records
- ✅ Team screen lists staff with role, add/remove without support involvement
- ✅ WhatsApp number validated as 10-digit Indian mobile before save
- ✅ KYC docs uploadable individually; status transitions viewable in-app

---

#### F-010: Quota & Limits System (Admin-Configurable, Cross-Resource)
**Status:** ✅ **Built**

**Priority:** P0 — blocks safe monetization; see CLAUDE.md Key Risk #4 (AI cost per try-on, margin tight at ₹4,999/month Starter plan)

**Problem solved:** Limits are no longer hardcoded columns on `Retailer`. Every metered resource (product upload, AI tagging, try-on, image crop, bg-removal, API request) has a shared quota gate — no new column per resource ever needed.

**Implementation:**
- `plan_limits` table: `(plan, resource_type, limit_per_period, period)` — admin edits rows; no schema change for new limits
- `retailer_limit_overrides` table: per-retailer bespoke limits without inventing new plan tiers
- `usage_counters` table: `(retailer_id, resource_type, period_start, count)` — upserted by shared `incrementUsage()`
- `quota_addon_purchases` table: self-serve overage purchase for any resource_type via Razorpay
- `QuotaResourceType` enum: `PRODUCT_UPLOAD, AI_TAGGING_CALL, TRY_ON, IMAGE_CROP, BG_REMOVAL, API_REQUEST, STUDIO_SHOOT` (STUDIO_SHOOT added 2026-08-21, no seed rows — fails open until an admin sets a cap)
- `apps/api/src/lib/quota.ts` — `checkQuota()` fails open when no `plan_limits` row exists (graceful for unconfigured resources); `periodStart()` calculates DAY/MONTH/LIFETIME boundaries
- `effectiveLimit()` checks `retailer_limit_overrides` first, falls back to `plan_limits` via retailer's plan
- `plan_pricing` table (added 2026-08-21, annual removed 2026-09-01): `(plan, monthly_paise)` — admin-editable base price (ex-GST), replaces the hardcoded `PLAN_PRICING` shared constant (which remains as the fallback when a plan has no row yet). Retailer pays base + 18% GST.

**Wired into routes:** `products.ts` (PRODUCT_UPLOAD, BG_REMOVAL), `tag-product.ts` (AI_TAGGING_CALL, BG_REMOVAL), `tryon.ts` (TRY_ON), `catalog-import.ts` (IMAGE_CROP, AI_TAGGING_CALL, PRODUCT_UPLOAD), `products-studio.ts` (STUDIO_SHOOT — F-032 FLUX Kontext studio shoots, added 2026-08-21)

**Admin surface:**
- `GET/PUT /admin/plan-limits` — list and update per-plan limits (`apps/web/src/app/admin/plan-limits/page.tsx`)
- `GET/POST/DELETE /admin/retailers/:id/overrides` — per-retailer overrides (`apps/web/src/app/admin/retailers/[id]/page.tsx`)
- `packages/db/prisma/seed-plan-limits.ts` — seeds PRODUCT_UPLOAD (LIFETIME), AI_TAGGING_CALL (LIFETIME), TRY_ON (MONTH) for all 3 plans

**Migration:** `020_quota_system` (applied live)

**Explicitly not in this feature:** per-second/burst rate limiting (Fastify/Cloudflare plugin) and usage-based dynamic pricing (flat overage packs only).

**Acceptance Criteria:**
- ✅ Every metered action gated by `checkQuota` before it runs
- ✅ Admin can change any plan's limit for any resource without a deploy
- ✅ Retailer sees usage vs limit per resource in F-009's settings screen ("Usage" section with color-coded progress bars)
- ✅ checkQuota fails open when no plan_limits row exists (graceful for unconfigured resources)

---

#### F-011: Custom Product Background Library
**Status:** ✅ **Built**

**Priority:** P1 — visual polish for catalog listings, not a launch blocker

**Description:** Admin-curated backdrop library for product photos and 360° spin frames. Reuses the existing bg-removal cutout pipeline; swaps the composite target from plain white to a selected background image.

**Implementation:**
- `BackgroundImage` model: `(id, name, image_url, thumbnail_url, is_active, created_by_admin_id)` — admin-only writes
- `packages/db/prisma/migrations/027_product_background_images/migration.sql` — RLS enabled, admin-only policy (same deny-all pattern as `plan_limits`)
- `Product.background_image_id` — nullable FK, null = white default (unchanged behavior)
- `apps/web/src/app/admin/background-images/page.tsx` — admin panel screen to upload (direct file upload to R2 via presigned URL) + toggle active/inactive
- `apps/api/src/routes/admin.ts` — `GET/POST/DELETE /admin/background-images` with R2 presigned upload URL;
- `cleanupProductPhoto()` in `packages/ai/src/detector.ts` takes optional `backgroundImageUrl`, composites RGBA cutout onto it via `sharp.composite()`; falls through to `flatten({ background: '#ffffff' })` when unset
- Spin frame extraction (`apps/api/src/jobs/extract-spin-frames.ts`) passes the same URL through for consistent background across all frames

**Explicitly not in this feature:** retailer-uploaded custom backgrounds (admin-only for now).

**Acceptance Criteria:**
- ✅ Admin can upload a background image and mark it active/inactive from `/admin/background-images`
- ✅ Selected background composites onto the bg-stripped product cutout via `sharp.composite()`
- ✅ Both static product photo and 360° spin frames use the same background
- ✅ Existing products with no background selected keep white-flatten behavior unchanged

---

### Phase 1: Core AI Features (Month 5–8)

#### F-101: Fashion DNA — AI Customer Matching
**Status:** 🟡 **Partial — Style Quiz built (2026-08-21)**, matching engine infrastructure exists (CustomerFashionDNA schema, BullMQ job, `update-fashion-dna.ts`), but customer-facing data capture now includes 5-question style quiz (commit `e3f5250`) and AI Stylist v1 (commit `52af9fb`). Full behavior-based learning still requires 3–6 months of MVP data.
**Description:** AI learns customer preferences from behavior (views, favorites, enquiries, purchases) and automatically suggests matching products.

**Built (2026-08-21):** Style quiz onboarding (occasion/region/budget/fabric/color), AI Stylist v1 (Claude-powered outfit recommendations over tagged catalog + deterministic color/fabric rules from §4).
**Still requires:** 3–6 months of MVP behavior data for behavior-based learning.

**Matching signals:**
- Explicit preferences (captured in F-003)
- Products favorited from collection links
- Products enquired about
- Products purchased (if recorded)
- Products viewed ≥ 3 seconds (from link analytics)

---

#### F-102: AI Virtual Try-On (Self-Hosted)
**Status:** ❌ **Removed** (2026-08-31, `chore/remove-unwanted-features`) — all VTO code, tables, routes, and infrastructure removed. V-Tone server still exists on Hetzner but is no longer wired into the platform.
**Description:** Customer uploads their photo, selects product, AI generates try-on preview.

**Tech:** Fashion V-Tone v1.5 (self-hosted Python microservice via `fashn-vton`)  
**Cost:** ~₹0.025 per try-on on CPU (~$0.0003), ~₹0.25 on L4 GPU (~$0.003)  
**GPU Requirement:** None — runs on CPU or GPU for faster inference  
**Latency (measured 2026-08-06, Railway CPU):** ~26 min per try-on (52s × 30 diffusion steps). Not interactive — suitable for async/batch jobs (admin tool polls the job feed), not for customer-facing synchronous VTO. A GPU service or fewer steps would be needed for interactive latency.  
**Quality threshold:** 80% of try-ons rated "acceptable" by sample retailer panel

**Maskless Architecture (Key Advantage):**
Fashion V-Tone does NOT require background removal or segmentation masks — it handles raw product photos directly. This eliminates the `rembg` preprocessing step that CatVTON required, saving ~$0.003/image and removing a fragile dependency.

**Deployment:**
- Python/FastAPI microservice in `services/fashion-vtone/`
- Containerized with `services/fashion-vtone/Dockerfile`
- Runs on CPU alongside the API server, or GPU for faster inference
- Models auto-download from Hugging Face on first run (~2.3 GB)

**Cost:**
| Method | Cost per try-on | Monthly (1000 try-ons) |
|--------|----------------|----------------------|
| **V-Tone on CPU** | **₹0.025** | **₹25** |
| V-Tone on L4 GPU | ~₹0.25 | ~₹250 |

**Category mapping:** V-Tone accepts one of `tops` / `bottoms` / `one-pieces` per call:
  - Mapping from product category: `upper` → `tops`, `lower` → `bottoms`, `overall` → `one-pieces`
  - Kameez + Salwar (2-piece): two sequential calls (tops, then bottoms on the first result)
  - Dupatta: excluded from V-Tone pass (draping physics unsupported)

**Customer photo requirements:** front-facing, full body, plain background, standing straight. V-Tone is more forgiving of background complexity than CatVTON.

**Product Photo Requirements:** Less strict than CatVTON — raw retailer photos work without background removal preprocessing.

---

#### ~~F-102c: Size Recommendation~~ (REMOVED 2026-08-31)
**Status:** ❌ **Removed** — size charts, measurements, and recommendation engine all dropped in `chore/remove-unwanted-features`.
**Status:** 🟡 **Full stack** — schema, API, mobile UI, lookup function all done. Customer-web integration deferred (no anonymous customer identity on share-link flow).
**Description:** Recommend a size (S–10XL) to the customer by matching their `CustomerMeasurement` record (F-102b) against the retailer's own ready-garment size chart, distinct from and complementary to F-102 visual try-on.

**Input:** Retailer-uploaded size chart per garment type (e.g. Kurtas/Tops/Anarkalis/Dresses: bust/waist/hip by size; Pants/Palazzos/Skirts: waist/hip/length by size) — same shape as sample chart supplied for this feature.

**Logic:** Simple range lookup — customer bust/waist/hip → nearest matching chart row → recommended size, no AI/GPU cost.

**Explicitly NOT in scope:** Rendering the try-on visual at the customer's actual body proportions. CatVTON is image-conditioned only (no numeric measurement input) — feeding height/weight into it has no effect on output. A measurement-driven 3D render (SMPL/STAR body model + pose-conditioned diffusion, e.g. IDM-VTON/OOTDiffusion) could do this but is deferred — see `docs/adrs/ADR-006-defer-3d-parametric-vto.md`.

---

#### ~~F-102b: Body Measurement Capture~~ (REMOVED 2026-08-31)
**Status:** ❌ **Removed** — customer_measurements table and all measurement capture code dropped in `chore/remove-unwanted-features`.
**Status:** ✅ **Full stack (mobile)** — MediaPipe Python script (`scripts/measurement_extractor.py`), camera capture flow with front/back photos (React Native, Expo Camera), upload-to-R2 pipeline, extraction job (BullMQ → Python), and manual tape-measure entry form all built and wired end-to-end.

**Description:** Two input paths, both write to same `CustomerMeasurement` record — VTO engine consumes either identically.

**Path A — Photo (front + back) — Built, tested:**
- Mobile screen (`apps/mobile/app/customer/[id]/measurement.tsx`): Height input → Camera capture (front then back, 2/2 guide) → Preview side-by-side → Upload to R2 via presigned URLs → Queue MediaPipe extraction
- Backend: `POST /customers/:id/measurements/photo-upload-url` creates measurement row + presigned URLs → `POST /customers/:id/measurements/:id/extract` queues job
- Job: `apps/api/src/jobs/extract-measurement.ts` downloads both photos from R2, shells out to Python script, extracts landmarks, deletes originals, writes bust/waist/hip/inseam/confidence to DB
- Photo retention: originals deleted immediately after landmark extraction (see SECURITY.md ephemeral rule)
- Customer/retailer enters height (required — sole scale reference; no absolute scale from pixels alone)
- Accuracy: ±3–5cm typical (2D single-angle limitation — disclosed as estimate)

**Path B — Manual (inch-tape) — Built:**
- Mobile form (`apps/mobile/app/customer/[id].tsx`): Modal with fields for Height (required), Bust, Waist, Hip, Pant Waist, Pant Hip, Inseam
- Labels optional fields clearly, shows measuring-tip banner
- Uses `POST /customers/:id/measurements` (same endpoint the existing comprehensive-test.ts already uses)
- Always available regardless of photo path status — zero AI cost

**Customer profile display — Built:**
- `apps/mobile/app/customer/[id].tsx` shows latest 3 measurements with source badge (AI/Tape) + date + values
- Upper/lower size recommendations computed from measurements via size chart lookup (F-102c)
- "Add Measurement" button offers both Manual and Camera options

**Not built (web):** Customer-facing measurement capture on the web collection page. The web app (`apps/web`) is a customer-facing PWA for anonymous collection viewers — no customer identity available to store measurements against. Would require Phase 1 customer-identity flow.

---

#### ~~F-102d: Consented Training-Data Collection + Photo Crop-Tagging~~ (REMOVED 2026-08-31)
**Status:** ❌ **Removed** — try-on pipeline code dropped in `chore/remove-unwanted-features`.
**Description:** Two related additions to the F-102 try-on pipeline, built together 2026-07-13.

**Part 1 — Crop-tagging for single-photo "set" shots.** Many vendor catalog photos show a 2-piece outfit (kameez+dupatta draped on a mannequin, folded bottom piece on a stand) all in **one** frame — the existing F-102 piece-tagging (`ProductPhoto.piece_type`) is per-whole-photo, so a single combined photo can't be split into upper+lower for the two-call chaining path; it falls back to a single `overall` call, which mis-renders (confirmed root cause, see `docs/adrs/ADR-006-defer-3d-parametric-vto.md` session notes 2026-07-12).

**Fix:** in `apps/mobile/app/product/[id].tsx`, for `PIECE_TAGGABLE_CATEGORIES` products missing an upper or lower tag, a "Crop {piece} piece from a photo" button re-opens the same gallery photo through `expo-image-picker`'s native `allowsEditing` crop screen, uploads the cropped result as a new `ProductPhoto`, and tags it directly. No new dependency — reuses `expo-image-picker`/`expo-image-manipulator`, already installed, both Expo-Go-compatible (a native crop *library* was deliberately avoided — would need a dev build, breaking the Expo Go workflow, per the native-module lesson already logged for MMKV in `docs/PROGRESS.md` 2026-07-08).

**Part 2 — Consented training-data collection.** Separate, unchecked-by-default checkbox (web `TryOnModal`, mobile in-store try-on) that lets a customer additionally allow Kanchuki to keep a copy of that try-on's photos to fine-tune the try-on model later. Fully specified in `docs/SECURITY.md` §3b — key points:
- New `TryOnJob.consent_to_training` flag + `TrainingPhotoConsent` table (migration `008_training_photo_consent`).
- `TrainingPhotoConsent` has **no `retailer_id`** and **no retailer-facing RLS policy** — admin/service-role only, architecturally separate from every retailer-visible table, per the user's requirement that this not live "on vendor database/profile." (Same Postgres instance as everything else — Kanchuki is single-database, multi-tenant via RLS, not one database per tenant; isolation here is "zero policies for this table," the same mechanism, not a literal second database.)
- Stored under R2 prefix `training-data/`, not covered by the existing 24h try-on-result cleanup cron.
- Implemented in `packages/ai/src/tryon.ts::saveTrainingConsentCopy`, called from `apps/api/src/jobs/process-tryon.ts` only after a successful try-on, only when the flag is set, failure non-fatal to the try-on itself.

**Is this "possible," i.e. does it actually improve the try-on model?** Yes, structurally — every time a different customer tries on the *same product*, this naturally accumulates "same real garment, different real body" pairs, which is exactly the paired-data shape a dual-UNet fine-tune needs (see ADR-006's "Option B" build-like-Google path), and since Kanchuki owns this data outright it sidesteps the VITON-HD/DressCode licensing taint documented there. **Not useful yet at Phase 0 pilot volume** — needs real accumulated scale before it's trainable on, and no training pipeline consumes this table yet (that's future work, not built in this pass).

**Explicitly NOT done in this pass (flagged, real gaps):**
- No retention/deletion policy for `training-data/` R2 objects or `TrainingPhotoConsent` rows.
- No customer-facing consent-revocation flow.
- Consent copy text has not had a legal review pass (India DPDP Act 2023 applies) — same "placeholder, needs legal sign-off" status as the existing F-102 consent modal text.
- Migration `008_training_photo_consent` is schema-only, **not applied to the live Supabase DB** — same review-before-apply convention as every prior migration in this project.
- No training pipeline actually consumes `TrainingPhotoConsent` rows yet — this pass only builds the collection mechanism.

---

#### F-103: Remote Try-On via WhatsApp
**Status:** 🟡 **Customer-facing VTO enabled (2026-08-21)** — flipped `TRY_ON_ENABLED` gate (commit `6dcf35c`). Backend already live on Hetzner. Customer uploads photo on collection page → TryOnModal → polls for result. WhatsApp channel for try-on still not started.
**Description:** Retailer sends product via WhatsApp. Customer replies with their photo. AI generates try-on. Retailer sends back result.

---

#### F-104: Auto-Personalized Collection Building
**Status:** 🔴 **Not started** — depends on F-101 (Fashion DNA).
**Description:** AI auto-suggests collection of 10–15 products for a specific customer based on their Fashion DNA. Retailer reviews, edits, sends.

---

### Customer Profile Features (P0-P3, Built 2026-08-21)

**Full spec:** `docs/customer/customer-profile-req.md` §12

| # | Feature | Status | Commit |
|---|---------|--------|--------|
| 1 | Customer-facing VTO self-serve | ✅ Built | `6dcf35c` |
| 2 | Showroom booking form | ✅ Built | `367ba34` |
| 3 | Reviews/ratings social proof | ✅ Built | `1fa2262` |
| 4 | Seasonal collections surfacing | ✅ Built | `ea8d81d` |
| 5 | Mix-and-match lookbooks | ✅ Built | `3bee868` |
| 6 | Promotion alert banner | ✅ Built | `c4cbec7` |
| 7 | Fabric glossary + tooltips | ✅ Built | `06a5fcf` |
| 8 | Recently viewed row | ✅ Built | `d2a7ae7` |
| 9 | Restock notification | ✅ Built | `3e40d88` |
| 10 | Saved size capture | ✅ Built | `fb26d03` |
| 11 | Style quiz onboarding | ✅ Built | `e3f5250` |
| 12 | AI Stylist v1 | ✅ Built | `52af9fb` |
| 13 | Unstitched Design Gallery | ✅ Built | `3e695f4` |
| 14 | Regional weave/style filters | ✅ Built | `f122c19` |
| 15 | Customer referral rewards | ✅ Built | `504e565` |
| 16 | Family/gifting mode | ✅ Built | `7ec21c7` |

**⚠️ Pending:** Migration 069 (design_references table) needs `prisma migrate deploy`.

---

### Phase 2: B2B Supply Chain (Month 9–12)

#### F-201: Wholesaler Catalog Import
#### F-202: Retailer Order to Wholesaler
#### F-203: Manufacturer Catalog Upload
#### F-204: Design Popularity Analytics for Manufacturers

---

### Phase 3: Advanced Commerce (Month 13–18)

#### F-301: WhatsApp Business API Automation

---

#### ~~F-302: L2 Ecommerce Checkout~~ (REMOVED 2026-08-31)
**Status:** ❌ **Removed** — orders, checkout, cart, payment infrastructure all dropped in `chore/remove-unwanted-features`.
**Status:** ✅ **Built** — backend, customer web UI, Razorpay integration, webhook all complete. See `docs/PLAN.md` (deployed ahead of the original Month 15–16 roadmap slot), `packages/db/prisma/schema.prisma` (Order/OrderItem/RetailerPaymentAccount), `apps/api/src/routes/checkout.ts`, `docs/SECURITY.md` §11.

**Priority:** P1 — new revenue lever (commerce tier upsell).

**Problem solved:** Today a customer can only favorite + "Enquire on WhatsApp" (manual handoff, retailer closes the sale offline). Now retailers with a connected Razorpay account get a full "Add to cart → Address → Pay online" flow — money goes directly to *them*, Kanchuki never custodies sale funds.

**Architecture — direct-to-retailer, no platform custody of funds:**
WhatsApp stays a share/notify channel (same as always). The cart/checkout/payment flow lives in the existing customer PWA (`apps/web/src/app/c/[slug]`). "Enquire on WhatsApp" becomes "Buy Now" for retailers who've connected a payment account.

**Implementation details:**

**Database (Prisma):**
- `RetailerPaymentAccount` model — `(retailer_id, payment_mode, razorpay_key_id, razorpay_key_secret_encrypted, razorpay_webhook_secret_encrypted, is_active, verified_at)`. Encrypted via AES-256-GCM (reuses F-012's `encryptSecret`/`decryptSecret` from `@kanchuki/db/secrets`).
- `Order` model — `(retailer_id, collection_id, customer_name, customer_phone, shipping_address JSON, status:PENDING_PAYMENT|PAID|CANCELLED|REFUNDED|FULFILLED, subtotal_amount, gst_amount, total_amount, payment_mode:DIRECT|ROUTE, razorpay_order_id, razorpay_payment_id, gst_invoice_number)` — all amounts in paise, same convention as `Product.price_min`.
- `OrderItem` model — `(order_id, product_id, product_name_snapshot, price_snapshot, quantity)` — prices snapshotted at order time so retailer catalog changes don't rewrite history.

**Backend API (`apps/api/src/routes/checkout.ts`):**
- `GET /retailers/payment-account` — returns masked credential status (last 4 chars only)
- `POST /retailers/payment-account` — connect/update Razorpay account. Verifies credentials with a live Razorpay API test call. Step-up OTP required for existing active accounts (SECURITY §11.8).
- `DELETE /retailers/payment-account` — disconnect (hard delete encrypted secrets immediately). Step-up OTP required.
- `POST /public/checkout/create-order` — creates Order + Razorpay order. Server-computes amounts (SECURITY §11.6). Atomic conditional product reservation `AVAILABLE→RESERVED` in a transaction (SECURITY §11.7). Generates GST invoice number. Uses the *retailer's* Razorpay credentials to create the order.
- `POST /public/checkout/verify-payment` — client-side signature verification for immediate UI feedback. Status stays PENDING_PAYMENT until webhook confirms.
- `POST /public/webhooks/razorpay` — Razorpay webhook handler. Raw-body signature verified against the retailer's stored webhook secret (looked up via `razorpay_order_id`). Replay-protected via event timestamp. Idempotent transitions: only PENDING_PAYMENT→PAID. `payment.failed` releases products back to AVAILABLE.
- `GET /public/orders/:id` — anonymous order lookup by order ID.
- `GET /retailers/orders` — retailer's order list (last 100).
- `PATCH /retailers/orders/:id/status` — fulfill or cancel order. Only PAID orders can be fulfilled. Cancellation releases products.
- `GET /public/checkout/retailer-status/:slug` — public tier-gate endpoint. Checks if retailer has an active payment account.

**Customer web UI (`apps/web/src/app/c/[slug]/`):**
- **Cart** (`cart/CartPage.tsx`) — add/remove/clear items from localStorage. Shows subtotal + GST line. "Proceed to Checkout" button when retailer has payments enabled; amber notice "does not accept online payments yet" when not.
- **Checkout** (`checkout/CheckoutForm.tsx`) — address form (name, phone, address line 1/2, city, state, pincode). Loads Razorpay Checkout.js dynamically. Creates order via API, opens Razorpay payment modal with the retailer's branded checkout. After payment: clears cart, redirects to order view.
- **Order View** (`order/[orderId]/OrderView.tsx`) — shows order status, items, amounts, GST invoice number.
- **Wishlist** (`wishlist/WishlistView.tsx`) — shows favorited products with photos, prices, locations.
- **Collection view** (`CollectionView.tsx`) — checks `retailer-status` endpoint on mount. When `checkoutEnabled` is true, passes it to `ProductDetailSheet` which shows "Add to Cart" alongside "Enquire".

**Tier gate:** A retailer with no active `RetailerPaymentAccount` sees today's flow unchanged (Enquire only) — the existence of an active connected account *is* the L1/L2 distinction. No separate `commerce_enabled` flag.

**GST compliance:** `computeGst()` in checkout.ts computes 5% GST for items ≤₹1000, 12% for >₹1000 (apparel HSN rates). GST invoice number (`INV-YYYYMMDD-XXXXXX`) generated per order. Stored on `Order.gst_invoice_number`.

**Acceptance Criteria:**
- ✅ Retailer can connect/disconnect their own Razorpay account from Settings; key/secret never rendered back in plaintext (masked, last 4 chars only)
- ✅ Customer can add product(s) to cart, checkout with address, pay via Razorpay Checkout.js, only on retailers with an active payment account
- ✅ Order and product status update atomically on webhook-confirmed payment (`AVAILABLE→RESERVED→SOLD`); `payment.failed` releases products back to AVAILABLE
- ✅ GST invoice generated per order (5%/12% apparel HSN rates)
- ✅ A retailer's own Razorpay dashboard shows the transaction — Kanchuki's dashboard never does
- ✅ Order total always computed server-side from snapshotted `OrderItem` prices — never trusted from client checkout payload (§11.6)
- ✅ Product reservation on order-create is an atomic conditional update (`updateMany WHERE status=AVAILABLE`) in a transaction — prevents two customers buying the same one-off garment (§11.7)
- ✅ Payment success driven by server-verified signature (webhook is durable source of truth) — not by client-reported "success" alone (§11.6)
- ✅ Changing/disconnecting a retailer's connected payment account requires step-up re-auth (OTP) — compromised retailer login alone is not enough to redirect payouts (§11.8)

---

#### F-303: Order Management & Delivery Tracking
**Status:** ✅ **Built** (2026-08-20). Order list + detail + status management in mobile app. Delivery tracking (Shiprocket/Delhivery) deferred — retailers fulfill manually at launch.
**Description:** Retailer-facing order list (mobile + admin): view, mark fulfilled/shipped/cancelled, filter by status. Delivery tracking (Shiprocket/Delhivery, see PRO-REQUIREMENTS §8 Optional/Future) is a later add, not required for F-302 to ship — retailers can fulfill manually (call/WhatsApp customer) at launch.

---

#### F-304: GST Invoice Generation (CRITICAL — needed at Phase 3 or earlier if mandated)
**Status:** ✅ **Built** — Phase I: PDF generation + HSN mapping. Generates GST-compliant PDF invoices for all online orders with 5%/12% apparel HSN rates. Includes per-order invoice numbers, line-item HSN codes, and GSTR-1 compatible ledger export.

**Priority:** P1 — critical for legal compliance for all Indian retail software; mandated before first monetized sale.

**Description:** Retailer-facing order automatically generates a GST invoice PDF at payment confirmation. Invoice includes:
- Retailer GSTIN and legal name
- Customer details (name, phone, address)
- Line items with product names, quantities, unit prices
- HSN codes mapped per apparel product (AI-suggested + admin override)
- GST amounts (5% for items ≤₹1000, 12% for >₹1000)
- Invoice total in words
- PDF stored in Cloudflare R2 with presigned download URL
- GST ledger entry written for GSTR-1 monthly reporting

**Acceptance Criteria:**
- ✅ Every paid order generates a GST invoice PDF stored in R2
- ✅ Invoice includes correct HSN code per apparel product
- ✅ GST rates correctly computed (5%/12% per apparel slab)
- ✅ GST ledger entries created for GSTR-1 export
- ✅ Retailer can download invoice from mobile/web UI
- ✅ Admin can view cross-retailer invoice summary
---

#### F-307: WhatsApp Native Catalog Sync (Phase II)
**Status:** ✅ **Built** — Extends Meta integration to sync product catalog into WhatsApp Business native catalog (in-app product list under business profile).

**Priority:** P2 — enables product discovery within WhatsApp without needing collection link URLs; parallel surface to collection links.

**Description:** Two-way synchronization between Kanchuki product database and WhatsApp Business native catalog:
- Product data (name, description, price, HSN code, images) syncs from Kanchuki to WhatsApp catalog
- Price and availability syncs back from WhatsApp to Kanchuki (via webhook)
- Retailer can select which products/categories to sync to WhatsApp catalog
- Customer can browse product list directly in WhatsApp app (not just via external link)
- Sync runs as background job; manual trigger from retailer UI
- Uses existing Meta Graph API client (F-031) with catalog CRUD endpoints
- Product images stored in Cloudflare R2, linked via presigned URLs

**Acceptance Criteria:**
- ✅ Retailer can connect WhatsApp Business API and enable catalog sync
- ✅ Product photos sync to WhatsApp catalog with correct pricing
- ✅ Price changes in Kanchuki reflect in WhatsApp catalog within 5 minutes
- ✅ Product status (AVAILABLE/SOLD) syncs bidirectionally
- ✅ Customer can view and enquire about products from WhatsApp catalog
- ✅ Admin can view sync status and error logs

---
#### F-305: Multi-Store Management

---

#### F-307: Razorpay Route — Marketplace Split-Payment Upgrade
**Status:** 🔴 **Not started** — Stage 2 of F-302, build only after Direct-to-Retailer (Stage A) is live and validated.

**Priority:** P2 — reduces retailer onboarding friction and opens a platform-commission revenue model, but not required for checkout to work.

**Design:**
- Retailer onboards via Razorpay's Linked Account (Route) instead of connecting their own pre-existing Razorpay account — Kanchuki can offer this to retailers who don't already have Razorpay, removing that signup step.
- Kanchuki's own Razorpay account becomes merchant-of-record for the transaction; Razorpay's `transfers` API auto-splits the payment to the retailer's linked account, optionally net of a Kanchuki platform fee.
- `RetailerPaymentAccount.payment_mode` (`DIRECT` | `ROUTE`) — both modes coexist per retailer during migration. Each `Order` snapshots which mode it was placed under at creation time, so a later account-level mode switch never rewrites historical order semantics.
- Order-creation logic branches on `payment_mode`: `DIRECT` creates the order on the retailer's own Razorpay credentials (F-302 behavior, unchanged); `ROUTE` creates it on Kanchuki's Razorpay account with a `transfers[]` array naming the retailer's linked account and split amount.

**Compliance — must confirm before enabling, not assumed:** Razorpay built Route specifically so a marketplace doesn't need its own RBI Payment Aggregator license when used as intended for split settlements (nodal/escrow handling stays on Razorpay's side). This is Razorpay's stated design intent, not a substitute for actual legal sign-off — confirm current RBI marketplace-payment guidance with Razorpay support and legal counsel before any real-money Route transaction ships.

**Acceptance Criteria:**
- Retailer can choose Route onboarding (guided KYC via Razorpay's hosted flow) as an alternative to entering their own Razorpay keys
- Existing Direct-to-Retailer retailers keep working unchanged; nothing forces a migration
- A Route order's funds settlement is visible to the retailer (Razorpay dashboard or Kanchuki order detail — whichever Razorpay's Linked Account dashboard access supports)
- Legal/compliance sign-off recorded before the first real Route transaction

---

## 4. Non-Functional Requirements

### 4.1 Performance
- Product photo upload + AI tagging: < 15 seconds total
- In-store search results: < 2 seconds
- Collection link page load: < 3 seconds on 3G (LCP)
- API response time p95: < 500ms
- App startup: < 3 seconds

### 4.2 Reliability
- Uptime: 99.5% (retailer working hours 9am–9pm IST)
- Offline mode: Catalog viewable without internet
- Auto-sync when connection restored
- No data loss on network interruption during upload

### 4.3 Scalability
- MVP: Handle 500 retailers, 25,000 products, 10,000 customers
- Year 1: Handle 10,000 retailers, 500,000 products
- Horizontal scaling via stateless API + Redis

### 4.4 Mobile
- Retailer app: Android first (80%+ of Indian SMB market), iOS secondary
- Minimum Android: API 28 (Android 9)
- Customer web: Mobile browser (Chrome Android, Safari iOS), no app install

### 4.5 Connectivity
- App designed for 3G/4G reliability
- Image compression before upload (< 500KB per product photo)
- Progressive loading for catalog browsing

---

## 5. GST Compliance Requirements (Critical)

All Indian retail software must support GST invoicing. Kanchuki must:
- Store retailer's GSTIN
- Generate GST-compliant invoices (B2C + B2B)
- Support HSN codes for apparel (5208, 6211, etc.)
- Handle GST slabs: 5% (≤ ₹1000), 12% (> ₹1000) for clothing
- Generate GSTR-1 compatible reports
- E-invoice support (for Phase 3+)

**Timeline:** Must be in the platform by first monetized sale (before Phase 3 launch).

---

## 6. Pricing & Billing Requirements

### Subscription Plans
| Plan | Monthly (base, ex-GST) | Products | Customers | Collection Links/mo | Try-ons/mo |
|------|------------------------|----------|-----------|-------------------|-----------|
| Starter | ₹4,999 | 500 | 200 | 50 | 0 (Phase 2) |
| Growth | ₹9,999 | 2,000 | 1,000 | Unlimited | 100 |
| Pro | ₹14,999 | Unlimited | Unlimited | Unlimited | 500 |

> Retailer pays base + 18% GST. Source of truth: Admin → Plan Limits & Pricing.

### Add-ons
- Extra 50 try-ons: ₹299
- 100 WhatsApp API conversations: ₹49 (pass-through)
- Additional staff seat: ₹199/month
- Generalized to any metered resource (uploads, AI tagging, crop, bg-removal, API calls) via F-010's `quota_addon_purchases` — planned, see Section 3 F-010

### Billing Rules
- Payment via Razorpay (UPI, cards, netbanking) — **live on web billing `kanchuki.app/billing` since 2026-08-10**; the Android app has no in-app purchases (Play Billing compliance — subscriptions/add-ons are sold on the website, see `docs/PLAY-STORE-LAUNCH-CHECKLIST.md`). Launch remains free-trial-first
- Monthly billing only (annual plans removed 2026-09-01)
- 14-day free trial (Growth features), no credit card
- Auto-renewal with advance notice
- GST invoice generated for every subscription payment — CGST/SGST for intra-state, IGST for inter-state. SAC 998314, flat 18%, computed from the ex-GST base (never gross ÷ 1.18). `place_of_supply` stored coded (`"27-Maharashtra"`)
- GST invoice also generated for every add-on / try-on pack purchase (2026-11-16, RC-173): the pack price is GST-**inclusive**, split into base + 18% (`computeInclusiveGst`), number from the same gap-free sequence, stored on `quota_addon_purchases` (migration 163) and never on `subscription_payments`; admin + retailer GST reports and invoice list/download include packs (`kind: 'addon'`). Pack credit expires at month-end.
- Invoice numbers gap-free per financial year (`KAN/YY-YY/NNNNNN`) — allocated in the same DB transaction that records the payment (`INSERT … ON CONFLICT`), so a rollback or a redelivered `subscription.charged` webhook never burns a number
- Invoice PDF stored in R2 under a random-UUID key; retailer/admin download routes hand back a 300-second presigned URL (no permanent public link). If the platform GST profile (`PUT /admin/gst-profile`) is unset when a charge lands, PDF generation retries and a daily `backfill-gst-invoices` job fills the gap once it is configured
- Currency: INR only

### Mid-cycle Plan Switching (Starter ↔ Growth ↔ Pro)
**Model A — switch takes effect next cycle, no proration (current, built 2026-09-05).** A retailer can change plans anytime; the current plan and its full features/billing continue until the current paid period ends, then the new plan starts and bills at full price from that point. No partial refund, no partial charge, no day-by-day math.

Implementation (`apps/api/src/routes/billing/billing-subscription.ts`): `POST /billing/cancel` cancels the old Razorpay subscription at its own period end (Razorpay's default — not immediate). `POST /billing/subscription` (the new plan) floors its Razorpay `start_at` at the **prior subscription's `current_period_end`**, not just the trial-end/now floor — this is the fix for a double-billing bug where the new subscription used to start almost immediately while the old one was still billing out its paid period. Mobile (`plan-select.tsx`) drives this by calling cancel() then subscribe() when a live (TRIAL or ACTIVE) subscription already exists.

**Model B — prorated immediate switch (🔴 Planned, not started).** For a retailer who wants the new plan's features *right now* instead of waiting for renewal — mainly useful for upgrades (Starter→Growth→Pro), not downgrades (no cash refunds planned).

Formula:
```
remaining_days   = (current_period_end − now) in days
period_length    = (current_period_end − current_period_start) in days
unused_credit    = old_plan_price × (remaining_days / period_length)
new_plan_partial = new_plan_price × (remaining_days / period_length)
amount_due_now   = new_plan_partial − unused_credit
```
Example: Starter (₹4,999) → Growth (₹9,999), 30-day cycle, switching on day 20 (10 days remain): unused_credit = ₹1,666.33, new_plan_partial = ₹3,333.00, amount_due_now = ₹1,666.67 (+18% GST), charged today; the following renewal bills full Growth price on the original cycle date.

Build note: use Razorpay's native **"Update Subscription"** endpoint (`PATCH /subscriptions/:id` with `schedule_change_at: 'now'`) to swap the plan on the existing subscription — Razorpay computes and charges/credits the proration itself. Do **not** implement this as cancel+recreate (that's the Model A pattern and lacks proration semantics). Keep downgrades on Model A even if Model B ships for upgrades — no refund path exists or is planned.

---

## 7. Data Requirements

### Product Data
- Photo: min 1, max 10 per product
- Photo storage: Cloudflare R2
- Photo auto-compressed to 800px width max
- AI embeddings: pgvector (1536-dim for OpenAI, 1024-dim for Voyage)
- Metadata: JSON in PostgreSQL JSONB column

### Customer Data (Privacy-Critical)
- Phone number: hashed for WhatsApp identity, stored as last4 for display
- Try-on photos: **ephemeral only** — processed in memory, result stored, original deleted immediately
- No customer photos stored permanently without explicit opt-in
- Customer preference data: retailer-owned, not shared

### Business Data
- All retailer business data: tenant-isolated (row-level security in PostgreSQL)
- Backups: daily snapshots, 30-day retention
- No cross-retailer data sharing (except anonymized aggregates for manufacturer analytics)

---

## 8. Integration Requirements

### Required (MVP)
- **Claude Vision API** (Anthropic) — AI product auto-tagging
- **Cloudflare R2** — product image storage
- **Supabase Auth** — phone OTP authentication
- **Razorpay** — subscription billing

### Required (Phase 1)
- **Fashion V-Tone v1.5** — AI virtual try-on (self-hosted, Apache 2.0)
- **pgvector** — semantic similarity search for Fashion DNA

### Required (Phase 2)
- **Meta WhatsApp Cloud API** — WhatsApp automation
- **MSG91 / Fast2SMS** — SMS fallback

### Optional / Future
- **Shiprocket / Delhivery** — delivery tracking
- **Tally / Busy** — accounting integration
- **Google My Business** — store discovery
- **Auto catalog photo cleanup** — retailer snaps a raw in-store phone photo (mannequin/dummy, shop shelves, mirrors in frame — most local vendors can't afford studio photography and have high stock volume) and the pipeline auto-produces a clean single-product listing image. Building blocks already exist: `detector.ts::detectItems` (Claude Vision bbox-detect + crop) and `tryon.ts::removeBackgroundAndCache` (`@imgly/background-removal-node`, already installed, currently wired only into the try-on flow). **Built** — chained into the catalog upload path via `apps/api/src/jobs/tag-product.ts` (`cleanupProductPhoto()`, `auto_cleanup` defaults `true`). The open decision resolved as both: transparent PNG by default, with an optional composited backdrop when a retailer has picked one via the custom background library (F-013 `CUSTOM_BACKGROUND_LIBRARY` feature). **⚠️ Removed 2026-10-09/10:** the in-process `@imgly/background-removal-node` auto-clean chain (`cleanupProductPhoto`, per-photo background/shadow controls, auto-contrast backdrop, `detectItems` crop, duplicate detection, colour auto-fill) was taken out of the API and mobile app because it held ~1.2 GB resident (API 1.34 → 0.14 GB after #49). Raw photos are saved as-is. The Pro cleanup path (hanger removal + tight crop via the photo-cleanup sidecar) is kept. See `docs/tasks/pending/improvments-railway.md`.

---

## 9. User Story Map (MVP Critical Path)

### Retailer Onboards
```
As a retailer
I want to set up my digital catalog in 30 minutes
So that I can start showing customers products digitally
```

### Retailer Adds Product
```
As a retailer
I want to photograph a suit and have AI fill in all details
So that I don't waste time typing descriptions manually
```

### Retailer Searches In-Store
```
As a retailer/salesperson
I want to type "pink cotton wedding suit under 3000" and see matching products
So that I don't need to physically show 30 bundles to find the right one
```

### Retailer Creates Collection
```
As a retailer
I want to pick 15 festive season products and generate a WhatsApp link
So that I can share with customers who couldn't visit the store
```

### Customer Views Collection
```
As a customer
I want to browse a collection link without installing any app
So that I can shortlist items and WhatsApp the retailer my interest
```

### Customer Favorites Products
```
As a customer
I want to heart/save products I like
So that the retailer knows which ones I'm interested in
```

---

## 10. Internal Team Management (Admin / Marketing / Support)

**Status:** Approved requirement, not yet built. Post-MVP — build after Phase 0 core retailer/customer flows are stable (see `docs/PLAN.md`).

### 10.1 Problem

Retailers don't all self-signup. Kanchuki's marketing team visits stores in person and sets up the retailer account on their behalf. Each marketing rep covers a set of stores based on assigned location. Support needs the same location-aware coverage. Today there is a single shared admin login (env-var based) — no per-user staff accounts, no territory concept, no way to see who onboarded or supports a given retailer.

### 10.2 Staff roles (separate from retailer-side `Staff`/shop-staff)

| Role | Scope | Can do |
|---|---|---|
| Super Admin | Global | Create staff, define territories, billing, reassign anyone, override any cap |
| Marketing Manager | Assigned territories | Manage agents under them, reassign retailers within their region, see over-capacity flags |
| Marketing Agent | Assigned territories | Onboard new retailers in their territory only, view their own onboarded retailers + activation status |
| Support Manager | Assigned territories | Manage support agents, escalations, reassign tickets |
| Support Agent | Assigned territories + region | See routing rules below |

Every staff member gets a real login (replaces the single shared admin credential). Session scopes every retailer-list/detail API call to that staff member's assigned territories.

### 10.3 Territory — hierarchical

State → City → Zone (pincode-cluster). Admin assigns a staff member at whichever level fits (a manager may own a whole state, an agent owns one zone). A retailer's territory is auto-derived from their address/pincode at signup; admin can override.

### 10.4 Retailer attribution

- `territory_id` — which zone the retailer belongs to
- `onboarded_by` — which marketing agent signed them up
- `support_owner` — current support point of contact (can differ from onboarder, can change over time)

### 10.5 Capacity — soft warning, never a hard block

`max_retailers` per staff member (e.g. 50). Onboarding is never blocked mid-visit. Once a rep exceeds their limit, their dashboard and their manager's dashboard flag it (e.g. "52/50 — over capacity") so the manager can rebalance the territory or add coverage.

### 10.6 Support routing — hybrid

- **Requires a store visit** (hardware, in-person issue) → routed to the nearest Support Agent whose territory covers that retailer's zone.
- **Backend-manageable** (billing question, WhatsApp link issue, account setting — anything fixable remotely) → open pool; any Support Agent in the same state/region can pick it up, not locked to the exact zone.

Requires a `SupportTicket` entity: retailer, `requires_visit` flag, assigned staff (nullable until picked up), region scope it's poolable within, status. No ticketing exists today — new build.

### 10.7 Field onboarding surface — phased

- **Phase A:** Marketing Agent role added to the existing Next.js admin panel. Works from a phone browser — fastest to ship, reuses what's deployed.
- **Phase B:** Native "staff mode" inside the existing Expo retailer app, for offline-friendly onboarding (camera, poor-connectivity in-store), matching the project's offline-first constraint.

### 10.8 Build order

1. Real per-user staff login (retire single admin-env-var login) + `Territory` table
2. Staff↔territory assignment, admin UI to build territories + assign staff, capacity flag
3. Marketing Agent onboarding flow (web), scoped to their territory, activation dashboard per agent
4. Support layer: support role, `SupportTicket` entity, hybrid routing
5. Reporting: manager rollups, per-agent leaderboard, coverage-gap view (zones with 0 assigned agent)
6. Staff mode in Expo app (offline-first field onboarding)

### 10.9 F-018: Sales Referral Attribution (Self-Serve Signup)

**Status:** ✅ Built 2026-07-28. Builds on the existing `onboarded_by_id` attribution (§10.4), no new attribution mechanism. `TeamMember.referral_code` (migration `039_referral_attribution`), auto-generated for `MARKETING_AGENT` on creation (`team.ts` `POST /members`), resolved silently in `retailers.ts` `PUT /me` (never overwrites existing attribution). Tests: `retailers.test.ts` "F-018" describe block.
**Priority:** P2

**Problem:** §10.4's `onboarded_by_id` only gets set when a Marketing Agent creates the retailer row in person via `POST /team/retailers`. A retailer who downloads the app and self-registers via OTP (`auth.ts` `/otp/verify`) gets zero attribution today — even if a salesperson pitched them in person and the retailer signs up on their own afterward.

**Design:**
- `TeamMember.referral_code` — short unique code per marketing agent.
- One optional, skippable field in the retailer onboarding wizard (after OTP, alongside the shop-profile step): "Referred by a Kanchuki salesperson? Enter their code (optional)."
- Valid code on submit → resolves to a `TeamMember`, sets `Retailer.onboarded_by_id` — the same field §10.4 already uses, so self-serve and agent-onboarded retailers land in one attribution field, not two parallel ones.
- Invalid or blank code → silently ignored, retailer proceeds, no error shown.
- No new reporting endpoint needed — `/team/reporting/agents` and `/admin/reports` already aggregate off `onboarded_by_id`, so self-serve-attributed retailers show up automatically alongside agent-onboarded ones.

**Acceptance Criteria:**
- Retailer can complete registration with the referral field empty, no friction.
- A valid code correctly attributes the retailer to that agent, visible in `/admin/reports` Agent Performance tab.
- An invalid code does not block or error the registration flow.

---

### 10.10 F-019: Paid On-Site Catalog Upload Service

**Status:** ✅ Built 2026-07-28, gaps closed 2026-07-30. Extends the existing `SupportTicket` entity (§10.6) rather than a new service model — `ticket_type`, `item_count_requested`, `quoted_price_inr`, `proposed_slots`, `confirmed_slot`, `razorpay_order_id`, `paid_at` (migration `040_catalog_upload_service`), plus admin-editable `CatalogUploadPriceTier` (seeded with starter tiers). Retailer request/pay/slot flow: `retailers.ts` `POST/GET /me/catalog-upload-request`, `.../:id/pay`, `.../:id/confirm-slot` — payment verification is a GET redirect callback, `public.ts` `GET /public/catalog-upload-tickets/:id/payment-callback` (Razorpay Payment Link can't carry a Bearer token, so it verifies via HMAC signature instead, same pattern as billing.ts's addon-callback; doc previously said `.../:id/verify-payment`, which never existed). Payment verified server-side before any slot can be confirmed; routes through the existing `routeTicket()`, exported from `team.ts`. Admin quoting: existing `team.ts` `PATCH /team/tickets/:id` extended with `quoted_price_inr`/`proposed_slots`; `GET /team/tickets` filterable by `ticket_type`. Price tier CRUD: `admin.ts` `GET/POST/PATCH/DELETE /admin/catalog-upload-tiers`. Tests: `retailers.test.ts` "F-019" describe block (signature verification + IDOR guard).
**2026-07-30 gap-fix:** the "Built" status above was true for backend + retailer flow, but two acceptance criteria had no UI: (1) the onboarding-time skip entry point didn't exist (only the retailer-dashboard entry did) — added a "Get help adding your catalog" card to `apps/mobile/app/onboarding.tsx` step 6, linking to the existing `apps/mobile/app/settings/catalog-upload.tsx` screen; (2) admin had no way to actually set `quoted_price_inr`/`proposed_slots` — the entire retailer pay/slot flow was unreachable in practice. Added quoting UI (price input, slot picker/list) plus a `ticket_type` filter and badge to `apps/web/src/app/admin/support-tickets/page.tsx`, wired to the already-existing `PATCH /team/tickets/:id` fields.
**Priority:** P2

**Problem:** Retailers with large catalogs (hundreds to thousands of items) who can't or won't photograph/upload themselves need a paid option: a Kanchuki on-site team member visits the shop and adds the catalog for them. Price depends on item count and complexity, set by admin — not hardcoded.

**Design — reuse `SupportTicket`, add fields used only by this ticket type:**
- `SupportTicket.ticket_type` (`GENERAL` default | `CATALOG_UPLOAD`) — new enum value, existing general-support tickets unaffected.
- `item_count_requested` — retailer's estimate at request time.
- `quoted_price_inr` — filled in by admin after review, looked up against a new small admin-editable tier table (`CatalogUploadPriceTier`: `min_items`, `max_items`, `price_inr`) — same admin-grid pattern as `plan_limits`/`plan_features` (F-010/F-013): admin edits rows live, no deploy.
- `proposed_slots` / `confirmed_slot` — admin proposes visit time windows, retailer picks the one that avoids their store's peak-sale hours.
- `razorpay_order_id` / `paid_at` — payment fields mirrored off `SubscriptionPayment`'s shape. Platform's own Razorpay account (retailer pays Kanchuki) — not the F-302 retailer-connected-account rail, which is the opposite payment direction (customer pays retailer).

**Flow:**
1. Retailer requests the service — either a skippable step during onboarding, or later from the retailer dashboard ("Get help adding my catalog"). Captures estimated item count + optional note. Creates `SupportTicket{ticket_type: CATALOG_UPLOAD, requires_visit: true, status: OPEN}`.
2. Admin reviews the request, sets `quoted_price_inr` (via the tier table or manual override) and proposes one or more visit time slots.
3. Retailer sees the quote, **pays first** (Razorpay), then picks their preferred slot from admin's proposed options. No slot is confirmed before payment succeeds.
4. Ticket moves to `ASSIGNED` — routes through the existing `routeTicket()` territory-aware nearest-agent logic (§10.6), same as any other visit-required ticket.
5. On-site team member visits at the confirmed slot, uploads the catalog, ticket → `RESOLVED` → `CLOSED`.

**Explicitly out of scope for this entry (flagged, not built):** a generic (non-catalog) on-site maintenance charge and a standalone commission-per-sale engine were discussed as related asks during scoping but are not yet confirmed — backlog candidates, same treatment as §12.6, not assumed into this design.

**Acceptance Criteria:**
- Retailer can skip the request at registration with no friction, and find the same option later on their dashboard.
- Payment must succeed before a visit slot is confirmed — no team member is ever scheduled against an unpaid request.
- Admin can edit the item-count-to-price tiers without a deploy.
- The routed ticket appears in the same admin ticket view as general support tickets, filterable by `ticket_type`.

---

### 10.11 F-020: Catalog-Upload Delegated Access

**Status:** ✅ Built 2026-07-30.

**Problem:** F-019 gets a team member's visit *scheduled* against a retailer, but never gave them a way to actually act on that retailer's account once on-site — the only alternative would be the retailer handing over their real login, which nothing in this codebase should require.

**Design — deviates from the originally-discussed "new DB model" in one way, flagged here:** instead of a DB-backed session table, this reuses the existing `TEAM_JWT_SECRET`-signed JWT pattern already used for team login (`team-auth.ts`). The JWT's `exp` claim gives expiry for free (8h TTL); revocability before natural expiry comes from a live `SupportTicket` status check on every request instead of a session row — reassigning or resolving the ticket revokes access immediately. This is fewer moving parts for the same guarantees (scoped, expiring, revocable, audited).

| Layer | Files | Summary |
|---|---|---|
| **Token** | `apps/api/src/plugins/team-auth.ts` | `signCatalogUploadToken`/`verifyCatalogUploadToken` — JWT claims `sub`=retailer_id, `tid`=ticket_id, `tm`=team_member_id, `scope`='catalog_upload', 8h TTL |
| **Session endpoint** | `apps/api/src/routes/team.ts` `POST /team/tickets/:id/catalog-session` | Only the ticket's `assigned_to_id` (or super admin) can mint, only once `paid_at`+`confirmed_slot` are set |
| **Auth accept** | `apps/api/src/plugins/auth.ts` | preHandler tries the delegate token before Supabase JWT verification; live-checks `ticket.status === 'ASSIGNED'` + `ticket_type === 'CATALOG_UPLOAD'` on every request (revocation without a session table); new `catalogDelegateCanAccess()` allowlist restricts to `/v1/products`, `/v1/catalog-import`, `GET /v1/categories`, `GET /v1/size-charts` only — narrower than even the retailer-staff allowlist |
| **Audit log** | `apps/api/src/plugins/auth.ts` | One `onResponse` hook writes an `AuditLog` row (`actor_type: 'catalog_delegate'`) for every mutating request made under a delegate session — a single choke point instead of touching every route file |
| **Mobile wiring** | `apps/mobile/src/lib/catalog-delegate.ts` (session swap), `apps/mobile/app/staff/catalog-tickets.tsx` (job list + start button), `apps/mobile/src/components/CatalogDelegateBanner.tsx` (persistent "uploading for {shop}" banner + End Session, wired into `app/_layout.tsx`) | Delegate token temporarily replaces the team member's own `auth_token`, so the existing retailer product-upload screens (`/product/add`, `/product/bulk-onboard`) work unmodified |
| **Tests** | `apps/api/src/plugins/auth.test.ts` (`catalogDelegateCanAccess` allowlist), `apps/api/src/routes/team.test.ts` ("F-020" describe block — mint guard conditions + audit log) | |

**Not built:** a general mobile support-ticket inbox for field staff (today's `/staff` dashboard has no ticket list/detail UI at all, even for `GENERAL` tickets — `catalog-tickets.tsx` is scoped narrowly to ready-for-upload `CATALOG_UPLOAD` tickets only, not a replacement for that missing surface).

---

### 10.12 F-021: Product & Store Ratings

**Status:** ✅ **Built** (2026-08-20). Migration 072 + retailer API (6 endpoints) + admin moderation API (5 endpoints) + mobile ratings screen. See `docs/BUILD-LOG.md` §52.

**Problem:** Customers browsing a collection link have no signal of store or product trustworthiness beyond the retailer's own photos/description — no way to leave or see feedback.

**Design:**
- `ProductReview` (product_id, customer_id, rating 1–5, comment, created_at) and `StoreReview` (retailer_id, customer_id, rating, comment, created_at) — separate tables, product review is item-specific, store review is about service/staff/experience.
- One review per customer per product/store — enforced via a unique constraint.
- **Gating decision (required before build):** rating eligibility should be tied to a prior `CustomerInteraction`/`Order` record, not open to any visitor — otherwise the catalog fills with fake 5-stars from the retailer's own network or fake 1-stars from competitors.
- Denormalized `Product.avg_rating`/`rating_count` and `Retailer.avg_rating`/`rating_count`, updated on write — avoids a live aggregate query on every catalog page load. **This aggregate is never filtered** — every submitted rating counts, including low ones (see Google-review routing below, which is a separate, gated flow).
- Customer-facing: star display on `ProductDetailSheet.tsx` and product cards; a "rate this" affordance gated per above.
- Retailer-facing: reviews visible on the retailer's own product/store view, with an optional owner-reply field.
- Moderation: extends the existing Admin Control Center (F-013–F-017) — admin can remove abusive reviews, `AuditLog`-wired the same as other admin delete actions, rather than a new moderation system.

**Google Business Profile review link:**
- `Retailer.google_place_id` (new field) — retailer pastes their Google Business Profile link once in settings; Kanchuki derives the direct review-write URL (`search.google.com/local/writereview?placeid={id}`). No Google API integration — Google has no public API to post a review programmatically (by design, to block fake/incentivized reviews); this is a plain deep link the customer completes themselves on Google's own page, with their own account.
- **Routing after in-app rating submit:** rating ≥4 → show "Loved it? Leave us a Google review" CTA with the link above. Rating ≤3 → show a private "Tell us what went wrong" prompt instead, routed to the retailer's dashboard (optionally an admin support ticket), never surfaced publicly.
- **Flagged risk — read before building:** this rating-based routing is "review gating," a pattern explicitly prohibited by Google's Business Profile review policies (don't selectively prompt only happy customers to post publicly). Enforcement against small businesses is inconsistent, but Google can flag or suspend a profile it catches doing this. Kanchuki's own in-app `avg_rating` above stays unfiltered specifically so that one honest signal exists regardless of this decision. Building it because explicitly requested — the risk is the retailer's/platform's call, not a technical blocker.

**Complexity estimate:** Moderate, 3–5 days — CRUD + one denormalized-counter decision + admin moderation hook + the Google-link field/routing (adds ~half a day on top, reuses the same rating-submit flow), no new architectural pattern.

**Why not built yet:** not in the locked MVP feature list (Section 3) — MVP success metrics are about catalog upload/collection-link/enquiry conversion, not reviews, and a brand-new catalog has nothing to rate yet. Candidate for Phase 1, once Phase 0 metrics are validated and there's repeat customer traffic worth rating.

---

### 10.13 F-022: Auto-Post New Arrivals to Google Business Profile (Google Posts)

**Status:** 🔴 Planned, not started. Reviewed 2026-07-30. **Do not start development until explicitly told to proceed** — reference this entry + `CLAUDE.md` when the go-ahead is given.

**Problem:** Retailer adds new-arrival products in Kanchuki but has no easy way to also surface them on their Google Business Profile, where local searchers actually find the shop.

**Design:**
- Distinct from F-021's Google review link — this uses the **Business Profile API's `localPosts` resource**, which Google *does* allow creating via API (unlike reviews, which have no create-via-API path).
- Retailer OAuth-connects their Google Business Profile once (reuses the F-012 encrypted-secret/per-retailer-credential pattern already used for Razorpay in F-302).
- Kanchuki posts latest 3–4 new-arrival products (photo + short text + CTA button linking back to the retailer's collection link) via `localPosts.create`.
- Image must meet Google's Post image spec (min resolution etc.) — reuse existing product photo pipeline, no new image processing needed.

**External blocker (not in Kanchuki's control):** Google gates access to the Business Profile API — requires a formal API access request/approval from Google before any production calls work. Approval time is unknown and outside this codebase's control; must be requested/secured before implementation can be verified end-to-end.

**Complexity estimate:** 3–5 dev days for OAuth connect + API wiring + retailer UI toggle ("auto-post new arrivals to Google"), once Google API access is granted. Google approval wait time is separate and unpredictable.

**Why not built yet:** not in MVP scope; also blocked on external Google API access approval, which should be requested well before development starts.

**Related, built 2026-10-26 (separate from F-022, which stays Planned):** spec `docs/tasks/pending/google-business-profile-and-setup-checklist.md`, detail `docs/build-log/part-7.md` §2026-10-26, `CLAUDE.md` rows 108–109.
- **Part A, place-id capture — 🟨 built, not live.** One shared `parseGooglePlaceId` (pasted review link or `ChIJ…` → id), hardened `PATCH /v1/retailers/reviews/google-place`, owner-only Places search (needs `GOOGLE_PLACES_API_KEY`, unset). Migration 143 NOT applied.
- **Part C, dashboard "Complete your profile" checklist + "Ask Kanchuki team" tickets — 🟨 built, not live.** Owner-only `GET /me/setup-checklist`; `support_tickets.setup_item`. Migration 143 NOT applied.
- **Part B, Google Business reviews (read + reply) — 🟨 built, DARK.** Shared Kanchuki Google identity at admin `/admin/gbp`, `gbp_links` + `gbp_reviews` (migrations 140–142 applied in prod 2026-11-02; 140 adds enum values 142 uses, so each ran alone), 6-hourly sync + 30-day purge, plan key `GOOGLE_BUSINESS_PROFILE` (no `plan_features` row = OFF) and quota `GBP_REVIEW_REPLY`. Admin → Plan Features toggle exists (PR #296, 2026-11-16), still OFF; `GBP_REVIEW_REPLY` limits set 20/100/500 (owner, 2026-11-16; it is METERED since 2026-11-17, so a missing row means refused). Managers can read and reply (owner decision 2026-11-17; consent and unlink stay owner-only) and "Suggest a reply" drafts text with AI. The customer store page shows the shop's Google rating via Places (hidden unless `GOOGLE_PLACES_API_KEY` is set). Owner-only star button on the mobile customer list asks a consenting customer for a Google review over WhatsApp. Go-live order: Google Cloud project, Basic API Access request (weeks), OAuth Web client with redirect `https://kanchuki.app/admin/gbp`, five env vars, Connect Google account, API approved, toggle ON, link a location. Not yet requested from Google: OAuth client and `business.manage` API access. Nothing run against real Google, no device test, `/admin/gbp` not browser-checked.
- Known, left: quota check-then-increment is non-atomic (all quotas, small concurrent overshoot); `syncLink` has a small window between its "still this link" check and the review upserts (worst case one batch of old-location reviews, purged in 30 days).

---

### 10.14 F-023: AI Provider Registry — Admin-Configurable Tagging Models + Per-Provider Usage

**Status:** ✅ **Built** (2026-08-01). Migration 041 + `packages/ai/src/providers.ts` DB-driven registry + Admin → AI Providers / AI Usage. See `CLAUDE.md` F-023 entry for the full build table.

**Problem:** AI tagging stops whenever the single configured provider (Claude) exhausts its credit balance — uploading new products and the add-color AI pick both break. The fix that only adds a second hardcoded provider (OpenAI, Gemini) still leaves the platform dependent on whichever few models the codebase happens to name.

**Design (user-chosen direction): full DB registry + generic adapter + cost-weighted credits:**

- **`AiProviderConfig` table** — one row per tagging model: `provider_type` (`ANTHROPIC` | `OPENAI_COMPAT` | `GEMINI`), `model_name`, `lite_model_name` (cheaper model for color detection), `base_url`, `api_key_name`, `priority` (1 = tried first), `is_active`, `credits_per_call`. Migration seeds the 3 legacy adapters as rows (Claude 5 / OpenAI 2 / Gemini 1 credits) plus migration 042 adds two Llama 3.2 Vision free fallbacks (90B / 11B, 1 credit each, NVIDIA NIM `OPENAI_COMPAT` + `base_url`) so failover works out of the box — the Llama rows activate the moment `NVIDIA_API_KEY` is configured.
- **Generic `OPENAI_COMPAT` adapter** — every provider that speaks the OpenAI chat-completions protocol (OpenAI, OpenRouter, DeepSeek, Mistral, Groq, Together, ...) works through one adapter via a `base_url` override. An OpenRouter key alone unlocks hundreds of models behind one credit balance. **One adapter, any model on the market** — no new code per provider.
- **Failover semantics** — only providers with a configured key (`getSecret(api_key_name)` — Admin → Integrations or env var) are tried, in priority order. A provider outage (auth/credit/rate/5xx/transport) trips a 5-min circuit-breaker cooldown and auto-tries the next; a success self-heals immediately. Contract errors (provider responded but unusably) do NOT fail over. A persistent 400 (e.g. a text-only model fed an image) is classified as an outage via the `providerDown` flag so a bad model choice can't halt tagging. `listActiveAiProviders()` returns `null` when the table is missing (legacy fallback) vs `[]` when every row is inactive (admin disabled AI — clear error, no fallback).
- **Weighted credits** — the quota gate (`checkQuota(AI_TAGGING_CALL, reserveAiCredits())`) checks against the most expensive healthy provider's cost — a gate-check, not a held reservation; actual consumption is recorded per call when the winning provider's `credits_per_call` is incremented against the retailer's existing F-010 `AI_TAGGING_CALL` counter (same counter the `/billing/addon-checkout` packs top up). Expensive models drain the same flat quota faster; admins edit weights live. Edge: a retailer near their limit can be gated even when a cheap fallback would have served (gate uses the max healthy cost, the safe direction — never over-spend); topping up via addon packs clears it.
- **`AiUsageLog` per-call attribution** — retailer × provider × model × `resource_type` (`AI_TAGGING_CALL` | `AI_ITEM_DETECT` | `AI_COLOR_DETECT`) × weighted credits. Powers Admin → AI Usage. `legacy-*` synthetic ids never FK to `ai_provider_configs`.

**Acceptance Criteria:**
- Retailer uploads a product while Claude's credits are exhausted → tagging completes via the next configured provider with a key (e.g. Gemini/OpenRouter)
- Admin adds a DeepSeek/OpenRouter row (OPENAI_COMPAT + base_url + key) in Admin → AI Providers → it appears in the failover order without a redeploy
- Admin reorders providers → priorities rewrite 1..N; deactivating all rows stops AI with a clear "No AI provider configured" error (no silent legacy fallback)
- A retailer's AI Usage counter reflects the *winning* provider's `credits_per_call`, and Admin → AI Usage shows per-retailer × per-model weighted breakdown

---

## 11. Out of Scope (MVP)

- AI virtual try-on
- WhatsApp Business API automation
- Manufacturer/Wholesaler layer
- UPI payment tracking
- Order management
- Shipping/delivery
- Multi-staff roles
- Campaign automation
- Regional language UI
- Advanced analytics / BI
- API for third-party integrations
- POS / billing terminal

---

## 12. Admin Control Center — Plan Permission Matrix, Trust & Safety, Deletion Vault

**Status:** ✅ **Built** (2026-07-26). Full implementation of F-013 through F-017. See `docs/PROGRESS.md` 2026-07-26 for details, `docs/SECURITY.md` §19 for guardrail design, `docs/26-night-report.md` for test report.

Reuses the F-010 admin-grid pattern (`plan_limits` table + `/admin/plan-limits` UI) for the new boolean feature matrix instead of inventing a second admin-config system.

### 12.1 F-013: Plan Feature Matrix (Admin-Configurable Checkbox Grid)

**Status:** ✅ **Built** — migrations 035 + `apps/api/src/lib/features.ts` + admin UI at `/admin/plan-features`.
**Priority:** P1 — needed before Growth/Pro tiers are marketed as functionally different from Starter, not just quota-different.

**Problem:** F-010 already lets admin set *numeric* limits per plan (products, AI tagging calls, try-ons) with zero-deploy edits. There is no equivalent for *boolean* features — today every plan can technically use 360° spin, custom backgrounds, checkout, etc.; the pricing table in Section 6 implies differentiation that isn't enforced anywhere.

**Design:** A second admin grid, same shape as `plan_limits`, boolean instead of numeric:

| Feature | Starter | Growth | Pro |
|---|:---:|:---:|:---:|
| Product catalog + AI auto-tagging (F-001) | ✅ | ✅ | ✅ |
| WhatsApp collection links (F-005/F-006) | ✅ | ✅ | ✅ |
| In-store AI search (F-004) | ✅ | ✅ | ✅ |
| Regional language UI (F-306) | ✅ | ✅ | ✅ |
| Bulk/guided onboarding import (F-001d) | ❌ | ✅ | ✅ |
| Custom background library (F-011) | ❌ | ✅ | ✅ |
| 360° product spin view | ❌ | ✅ | ✅ |
| Virtual try-on (F-102) | ❌ | ✅ | ✅ |
| WhatsApp Business API, bring-your-own (F-009 §5) | ❌ | ✅ | ✅ |
| Shopping cart / online checkout (F-302) | ❌ | ✅ | ✅ |
| Data export (CSV) | ❌ | ✅ | ✅ |
| Custom branding on collection page | ❌ | ✅ | ✅ |
| Razorpay Route split-payments (F-307) | ❌ | ❌ | ✅ |
| API access (external integrations) | ❌ | ❌ | ✅ |
| Priority AI tagging queue | ❌ | ❌ | ✅ |
| Multi-store management (F-305) | ❌ | ❌ | ✅ |

Defaults above are a starting proposal — admin edits every cell live, no deploy, same as `plan_limits`. Two more resources join F-010's *numeric* `QuotaResourceType` enum rather than this boolean table, since they're counts, not on/off: `TEAM_SEATS` (Starter 1 / Growth 3 / Pro 10, over-cap via existing ₹199/mo add-on) and `STORAGE_MB` (Starter 2GB / Growth 10GB / Pro 50GB, aggregate R2 usage across products/backgrounds/spin frames).

**Implementation shape (build time):**
- `PlanFeature` table: `(plan, feature_key, enabled, updated_at, updated_by_id)` — see `docs/DATABASE.md`
- `PlanFeatureKey` enum — one entry per row above
- `GET/PUT /admin/plan-features` — mirrors `GET/PUT /admin/plan-limits`
- `/admin/plan-features` web page — checkbox grid, mirrors `/admin/plan-limits` numeric grid
- `hasFeature(retailerId, featureKey)` helper (mirrors `checkQuota`) — **fails closed** (feature OFF) when no row exists, opposite of `checkQuota`'s fail-open, since an unconfigured feature should not silently unlock
- Gate every plan-gated route/screen behind `hasFeature()` at the API layer (never trust a client-side plan check alone)

**Acceptance Criteria:**
- Admin can toggle any feature for any plan without a deploy
- A Starter retailer hitting a Growth+ feature gets a clear "upgrade to unlock" response, not a silent failure
- `hasFeature()` fails closed on missing config (unlike `checkQuota`'s fail-open) — a new feature ships disabled everywhere until admin explicitly turns it on

---

### 12.2 F-014: Retailer & Customer Activity Tracking (Admin Visibility)

**Status:** ✅ **Built** — `AuditLog.create()` wired into all mutation routes + admin pages at `/admin/activity` and `/admin/retailers/:id/activity`.
**Priority:** P1

**Problem:** Retailer-side mutations are only partially logged (`AuditLog` schema exists but few routes actually write to it — see `docs/SECURITY.md` §18 gap). Customer behavior (views/favorites/enquiries) is already captured per-retailer via `CustomerInteraction` (F-008's analytics source) but has no cross-retailer admin view — today an admin can't see "what is retailer X doing" or "what is customer Y doing" in one place.

**Design — reuse existing data, add the missing admin surface, don't invent a second tracking system:**
- **Retailer/staff activity** — every mutating admin-relevant action (login, product create/edit/delete, settings change, payment account change, plan change) writes to the existing `AuditLog` with `actor_type: "retailer"|"staff"`. Today most routes don't call this — closing that gap is the actual build work, not new schema.
- **Customer behavior** — already collected in `CustomerInteraction` (view/favorite/enquiry/purchase/try_on) per F-008. No new table needed.
- **New admin pages only:**
  - `/admin/retailers/:id/activity` — timeline of that retailer's `AuditLog` entries + login history
  - `/admin/retailers/:id/customers/:customerId/activity` — that customer's `CustomerInteraction` timeline (views, favorites, enquiries) across all of that retailer's collections
  - `/admin/activity` — platform-wide feed, filterable by actor type/retailer/date, for anomaly spotting (e.g., one retailer suddenly deleting 200 products)

**Acceptance Criteria:**
- Every product/customer/collection/settings mutation by a retailer or staff member is visible in `/admin/retailers/:id/activity` within seconds
- Admin can see a specific customer's full interaction history without querying the DB directly
- Platform-wide activity feed flags high-volume delete/edit bursts (simple threshold, not ML — e.g., >20 deletes/hour from one retailer)

---

### 12.3 F-015: Account Suspension (Admin-Controlled)

**Status:** ✅ **Built** — migration 036 + login block + collection-link degradation + admin suspend/block UI.
**Priority:** P1 — currently the only account-disable path is soft-delete (F-009), which is permanent-leaning and customer-facing collection links go dark immediately. Suspension needs to be reversible and distinct from delete.

**Design:**
- `Retailer.is_suspended` + `suspended_at` + `suspended_reason` + `suspended_by_id` (FK `TeamMember`) — see `docs/DATABASE.md`
- Suspended retailer: API login blocked (clear "account suspended, contact support" message, not a generic auth error), all their collection links show a "temporarily unavailable" page instead of 404 (avoids leaking suspension as a customer-visible error), mobile app shows a suspended-state screen instead of the normal dashboard
- Reversible — admin can unsuspend, `AuditLog` records both actions with reason
- Same mechanism for `TeamMember` (internal staff) reusing existing `is_active` flag, with `suspended_reason`/`suspended_by_id` added for audit parity
- Customers have no login in this app (Section 2.2) — "suspend a customer" instead means **block/flag** for abuse (e.g., enquiry spam, fraudulent order attempts on F-302 checkout): `Customer.is_blocked` + `blocked_reason`. A blocked customer's enquiries/checkout attempts are rejected server-side; existing retailer-owned CRM data is untouched (retailer still sees the customer record, sees the block flag).

**Acceptance Criteria:**
- Admin can suspend/unsuspend any retailer or staff account from the admin panel, reason required, logged to `AuditLog`
- A suspended retailer cannot log in; their live collection links degrade gracefully (no 404, no data leak)
- A blocked customer cannot submit new enquiries or checkout on F-302, without affecting the retailer's own view of that customer's history

---

### 12.4 F-016: Deletion Vault — Secondary Database for Retailer-Deleted Data

**Status:** ✅ **Built** — vault Prisma schema + `packages/db/src/vault.ts` (vaultDelete helper) + Railway Postgres-PYkI with INSERT-only `vault_app` role + admin UI at `/admin/database/deletion-vault`. Vault permission test passes.
**Priority:** P1 — distinct from the already-planned Cold Backup (`docs/SECURITY.md` §13, whole-DB periodic dumps). This is a **per-delete-event** copy, triggered the moment something is soft-deleted, not a periodic snapshot.

**Problem:** Today soft-deleted rows (`deleted_at` set) live in the same primary Supabase DB and a cron purges them after 30 days (`docs/DATABASE.md` Data Retention Policy). If the primary DB is compromised, mis-migrated, or a retailer disputes a deletion after the 30-day window, there's no independent copy.

**Design — a genuinely separate database, not a second schema on the same instance:**
- New Postgres instance (Railway/Hetzner/Neon — provider TBD at build time, must NOT be the same Supabase project as primary), connection via a new `VAULT_DATABASE_URL`
- Single generic table, not a 1:1 mirror of every model — one row per delete event: `DeletedRecord (id, source_table, source_id, retailer_id, payload JSONB, delete_reason, deleted_by, deleted_at)` — `payload` is the full row as JSON at time of deletion
- Written by the same application code path that sets `deleted_at` on the primary — one shared `vaultDelete()` helper wraps every soft-delete call site, so it can't be forgotten per-route
- **The DB role behind `VAULT_DATABASE_URL` has INSERT-only grants — no UPDATE, no DELETE, not even for the app itself.** A vault entry, once written, cannot be altered or removed by application code at all — only a human with direct DB admin access could purge it. This is what makes it meaningfully independent of "trust the app got it right."
- Retention: indefinite by default (it's small — one row per delete, not per active record); admin can hard-purge a specific retailer's vault entries only via a manual, audited, human-triggered action (e.g., GST-compliance-driven right-to-erasure request), never automatically

**Acceptance Criteria:**
- Every soft-delete of a Product/Customer/Collection/Retailer writes a full-payload snapshot to the vault DB before or atomically with the primary-DB soft-delete
- Vault DB credentials used by the app grant INSERT only — verified by attempting an UPDATE/DELETE against the vault connection and confirming it's rejected at the DB permission level, not just application logic
- Admin can look up and restore a specific deleted record's payload from `/admin/database/deletion-vault` (view-only in v1; restore-to-primary is a manual admin action, not automated)
- 30-day primary-DB purge cron is unaffected — the vault entry already exists independently before the cron ever runs

---

### 12.5 F-017: Database Guardrails — Preventing AI-Agent/Application Delete Access

**Status:** ✅ **Built** — see `docs/SECURITY.md` §19, `scripts/check-delete-guard.sh`, CI workflow step, migration 037 triggers, and `scripts/setup-role-separation.sql`.
**Priority:** P0 — this is the direct answer to "how do I stop an AI coding agent or a code bug from deleting anything," not a nice-to-have. Full technical design in `docs/SECURITY.md` §19 — this entry is the requirements summary.

**Problem:** `docs/SECURITY.md` §15 already states AI agents "must never" run migrations or destructive commands — but that's a written policy, not a technical control. An agent (or a careless PR) with the same `DATABASE_URL` as the API server *can* physically issue `DELETE`/`DROP`/`TRUNCATE` today; nothing at the database level stops it.

**What closes the gap (see SECURITY.md §19 for full detail):**
1. **Postgres role separation** — the app's runtime role (used by the API server, local dev, and any AI coding agent's `DATABASE_URL`) has its `DELETE`/`TRUNCATE`/`DROP`/`ALTER`/`CREATE` grants revoked entirely. A separate migrator role, with those privileges, is never present in any `.env` the app or an agent reads — only used interactively by a human running `prisma migrate deploy`.
2. **`BEFORE DELETE OR TRUNCATE` DB triggers** on every business table, raising an exception unless a session flag only the 30-day purge cron sets — belt-and-suspenders even if the app role somehow retained DELETE. (The cron runs as the scoped `kanchuki_purge` role via `PURGE_DATABASE_URL` — DELETE on the purge tables only, no DDL; see `scripts/setup-role-separation.sql` and `docs/SECURITY.md` §19.1.)
3. **No raw `.delete()` in application code for business models** — enforced by a CI grep check (parallel to the existing secrets-scanning pre-commit hook in §15.4), allowlisting only the purge-cron file.
4. **F-016's Deletion Vault** as the actual recovery path if every other layer somehow fails.
5. **Env separation already partially stated in §15.4, now made concrete**: production `DATABASE_URL`/`VAULT_DATABASE_URL` never appear in any file an AI coding agent's working directory can read; local/agent dev points at a local or branched dev database only.

**Acceptance Criteria:**
- Running `DELETE FROM products;` (no WHERE) with the app's runtime DB credentials fails with a Postgres permission error, independent of any application-code guard
- CI fails a PR that introduces a raw `.delete()` call on a business Prisma model outside the allowlisted purge-cron file
- The migrator role's credentials do not appear in `.env.example`, `.env`, Railway env vars used by the API service, or anywhere an AI coding agent's session would read them

---

### 12.6 Other Admin Controls — Suggestions (Not Yet Scoped as Features)

Beyond retailer/customer management, permission matrix, and DB guardrails, worth admin control per this domain (SaaS platform ops for Indian SMB retail):

- **Maintenance mode / platform-wide banner** — take the customer PWA into a read-only or "back soon" state during a migration, without a deploy
- **Fraud/abuse thresholds** — auto-flag (not auto-block) unusual patterns: one retailer creating 500 products in an hour, one customer hitting checkout on 20 different retailers in a day, repeated failed OTP attempts
- **AI cost budget alerts** — per Key Risk #4 (CLAUDE.md) — admin-set monthly ₹ ceiling on Claude Vision/try-on spend with email alert at 80%/100%, since margin is tight at ₹4,999/month Starter plan
- **Uploaded-photo content moderation** — spot-check or auto-flag queue for inappropriate uploads (product photos are public on collection links)
- **Retailer impersonation / "view as"** for support — admin can see exactly what a retailer sees, logged, time-limited, without knowing their password
- **Terms of Service / consent-copy version tracking** — F-102d already needs legal review of consent text; admin should be able to publish a new version and see which retailers/customers accepted which version
- **Geographic/IP blocking** — block signups or requests from specific regions/IP ranges if abuse concentrates there
- **Webhook/integration health monitor** — Razorpay webhook failures (F-302), WhatsApp API errors — surfaced to admin instead of silently failing in logs
- **Notification template management** — the SMS/email/WhatsApp template copy sent to retailers, editable without a deploy

These are backlog candidates, not committed features — flag to user for prioritization before building.

---

## 13. AI Tagging Expansion — Subtype, Auto SKU/Name/Description, Slider Fix, Color-Tap, Catalog Redesign (BUILT 2026-08-03)

Full spec, rationale, and exact file:line targets: `CLAUDE.md` "Built" section + approved plan `C:\Users\Dell\.claude\plans\wiggly-floating-meerkat.md` (not duplicated here to avoid drift between two copies). **Status: BUILT 2026-08-03.** Backend (DB schema, AI tagging schema, SKU generator, all 3 write paths, public API facet counts) + web catalog listing redesign (FilterBar `{value,count}` chips + always-visible category row, ProductCard subtype badge + name caption) + mobile (editable name/subtype/SKU/description on product detail, photo-slider variant-photo fix, tap-photo color detect, catalog-import review fields) all shipped and verified (`apps/web` + `apps/mobile` + `apps/api` tsc clean; web unit + api vitest green).

---

## 14. F-024 DB-Backed Default Shop-By Categories + AI Auto-Category Assignment — ✅ BUILT 2026-08-04 (commit `be02012`)

> **2026-12-05 — default seeding retired (owner decision, PR #414).** New stores start with no categories; the retailer adds their own. `DefaultProductCategory` table + admin page are kept, unused, so seeding can return. AI auto-assignment (`resolveCategoryId`) unchanged: no matching category → product stays uncategorized. Onboarding now asks Women / Men / Kids (`Retailer.segments`, migration 174). The design below is history.

**User ask (verbatim intent):** the "Shop By Categories" nav list must live in the database, not as a hardcoded array in code, and AI tagging must auto-assign each uploaded product to the right one so the retailer never manually picks a category. Retailer can still add their own on top (already possible today).

**Requested default set (15 garment-type entries + 2 special entries):**
Kurta Sets, Salwar Suits, Short Kurtis, Kurta, Co-ords, Plus Sizes, Dresses, Bottoms, Lehengas, Loungewear, Sarees, Shirts for Women, Tops for Women, **New Arrivals**, **Sale**.

### What already exists (checked by reading the code, not assumed)

- `ProductCategory` (`packages/db/prisma/schema.prisma:295`) is **already** a DB-backed, per-retailer, admin/retailer-editable merchandising group — full CRUD at `apps/api/src/routes/categories.ts`, drives `Product.category_id` (the customer-facing "browse by category" nav). This is a different field from `Product.category` (free-text AI garment-type tag like "Saree"/"Kurti", sourced from `PRODUCT_CATEGORIES` in `packages/shared/src/constants/index.ts:37` — that hardcoded array is a *fine* AI-vocabulary constant, not the thing the user is asking to move to DB).
- Gap confirmed: nothing seeds `ProductCategory` rows for a new retailer today (list starts empty until the retailer manually adds one via the mobile "Add Category" screen, `apps/mobile/app/category/new.tsx`). Nothing in `apps/api/src/jobs/tag-product.ts` touches `category_id` — AI tagging currently never assigns a merchandising category, confirming the gap is real, not stale-doc noise (see `docs/PROGRESS.md` doc-staleness pattern).

### Design (ladder-first — reuses `ProductCategory`/`categories.ts` wholesale, no parallel category system)

1. **New global template table**, e.g. `DefaultProductCategory` (`id`, `name`, `sort_order`, `is_active`) — admin-editable grid, same pattern already shipped 3x in this codebase (`PlanFeature`, `CatalogUploadPriceTier`, `AiProviderConfig`). Seed migration inserts the 15 garment-type names (not "New Arrivals"/"Sale" — see below). Admin can add/remove/reorder the *template* without touching code.
2. **Retailer onboarding** copies the current active `DefaultProductCategory` rows into that retailer's own `ProductCategory` rows (one-time, at signup — same moment `Staff`/theme defaults etc. already get provisioned). A one-off backfill migration does the same for existing retailers with zero categories, so nobody regresses.
3. **AI auto-assignment — no new AI plumbing needed.** `tagger.ts`'s vision call already returns `category` (free-text) each run. `tag-product.ts` additionally does a case-insensitive match of the returned category name against **that retailer's current `ProductCategory` list** (defaults + any custom ones — one mechanism handles both, no default-vs-custom special-casing) and sets `category_id` when it finds one. No match → `category_id` stays null, retailer assigns manually exactly like today. This also means a retailer's custom category ("Bridal Wear") becomes an AI target for free the moment it exists, matching the "retailer can add more" ask without extra code.
4. **"New Arrivals" and "Sale" are not garment types — flagging before anyone builds this wrong.** A photo cannot tell you a product is newly stocked or discounted; these two are date/price-derived, not AI-taggable. Two honest options, needs a decision before coding:
   - **A (recommended, cheaper — and there's already a working precedent in this exact codebase):** keep them out of `ProductCategory`/AI entirely — compute at query time as virtual filter chips, same as the existing occasion/color/price facets. **"New Arrivals" specifically doesn't need new logic at all** — `isNewArrival()` already exists (`apps/api/src/routes/products.ts:110`, `created_at` within 30 days) and is already wired into the retailer-facing mobile catalog filter (`docs/PROGRESS.md` 2026-07-16 #6). It has just never been exposed on the *customer-facing* public API (`apps/api/src/routes/public.ts`) that the Shop-By-Categories nav actually renders — so the real work here is porting the existing helper to `public.ts`, not building fresh. It's currently duplicated once already (`apps/api/src/routes/search.ts:11`) — adding it to `public.ts` makes a 3rd copy, which is the rule-of-three trigger to extract it into one shared helper instead. "Sale" (`mrp > price_min`) is new but trivially the same shape.
   - **B:** seed them as real `ProductCategory` rows too, but leave `category_id` assignment to the retailer only for these two (AI never targets them) — matches the visual "15-tile grid" request more literally but needs the retailer to manually re-curate both every time stock/price changes, which real retailers won't keep up with.

### Not decided yet / explicitly not started

- Table/model naming above (`DefaultProductCategory`) is a proposal, not final.
- Option A vs B for New Arrivals/Sale needs a call.
- Whether the admin template edit retroactively pushes to existing retailers' `ProductCategory` rows, or only affects future signups (existing precedent — `PlanFeature`/`plan_limits` changes are forward-only, not retroactive — lean same way here, flag if the user wants retroactive push).

**Do not start coding without explicit go-ahead** — this is a reviewed/scoped entry, not an approved plan. When approved: DB migration → `ecc:database-reviewer`; `tag-product.ts` category-match logic + onboarding seed → `ecc:typescript-reviewer`/`ecc:api-design`; admin template grid UI → reuse the existing plan-features/catalog-upload-tiers admin page pattern (no new design system work needed, `impeccable` not required for an admin-only checkbox/reorder grid per this project's established "admin stays motion/decoration-restrained" stance, see the Loom design-system entry in `CLAUDE.md`).

---

## 15. F-025 Scan-to-Sell — Offline Sale Reconciliation via SKU/QR Scan — ✅ BUILT 2026-08-04 (commit `53f627c`)

**Problem:** retailer sells an item in the physical shop (not through the app). Nothing tells the digital catalog. Item stays `AVAILABLE`, customers keep enquiring/ordering a product that's gone. `Product.status` (`AVAILABLE`/`SOLD`/`RESERVED`/`NOT_SURE`) and a manual status toggle already exist (`apps/mobile/app/product/[id].tsx`, `apps/mobile/app/(tabs)/catalog.tsx`) and are already offline-safe (`apps/mobile/src/lib/mutation-queue.ts` replays "Mark Sold" once back online). Gap is the *trigger*: today the retailer must open the app, search/scroll to find the product, then tap status — friction real shop owners skip under load, so the catalog drifts stale.

**Options researched** (full comparison: manual toggle / barcode-QR scan / full POS / RFID / AI photo-diff of the rack / WhatsApp text command) — see session research 2026-08-04. AI-vision "auto-detect what's missing from a rack photo" was explicitly rejected as the primary mechanism: unreliable (an item moved ≠ an item sold; occlusion/lighting), burns AI credit budget per scan (locked cost constraint), and a false SOLD costs a real sale — worse than a stale AVAILABLE costs one annoyed enquiry. Full POS/RFID rejected as disproportionate for this ICP (1-3 person shops, no POS today). WhatsApp text-command ("SOLD KS0032") is the closest zero-friction alternative but is blocked on Meta Cloud API, which is Phase 2, not built.

**Decided approach: scan-to-sell, folded into the existing product-detail screen — no new dedicated screen.** Scanning only replaces the "find the product" step; everything after (the SOLD toggle, the offline queue, the UI) is reused unchanged.

**How it works:**
1. Retailer taps a new scan icon (catalog tab, next to search).
2. `expo-camera`'s `CameraView` opens in barcode-scan mode — **already an installed dependency** (`apps/mobile/package.json`), no new package needed.
3. Scans a QR/SKU tag on the rack card. SKU is already auto-generated per product at tagging time (`apps/api/src/lib/sku.ts`, e.g. `LS0001`) and unique per retailer (`@@unique([retailer_id, sku])`, `schema.prisma:386`) — the tag just needs to encode that existing string, nothing new to generate.
4. App resolves SKU → product id via a small addition to the existing `GET /products` list endpoint (exact-match `sku` query param) — not a new route, reuses `apps/api/src/routes/products.ts`.
5. Navigates straight into the existing `product/[id].tsx` screen for that product.
6. Retailer taps the existing status control → `SOLD`. Offline: already queued and replayed by the existing mutation queue, zero new offline handling needed.

**Staff/team-member permission (added 2026-08-04, user request):** shop staff (F-009 `Staff` model, not the retailer owner) must be able to scan-to-sell too — most offline sales happen at the counter, which is staff, not the owner. Checked and this is already the default: the product status-update route (`PATCH /products/:id`) has **no** `request.staffRole !== null` gate, unlike the trash-related routes (`GET /products/deleted`, `restore`, `purge` — all explicitly owner-only, see F-026 bug below for how that gate broke one of them). So scan-to-sell inherits staff access automatically once built — no new permission code needed. The one thing to verify when building: the new SKU-lookup query param on `GET /products` must **not** pick up an owner-only gate by copy-paste from the nearby trash routes — it needs the same no-gate behavior as the existing list/detail endpoints staff already use today.

**New pieces required (small, all additive to existing code):** one scan-icon button + camera screen in the mobile app; one SKU exact-match query param on the existing products list endpoint; a printable QR/SKU tag surface at product-tagging time (sticker/label — design open, could be as simple as a print-friendly view of the SKU + QR, no physical hardware integration required).

**Explicitly not built by this feature:** GST invoice generation for offline sales. Checked — only the online-order path (`checkout.ts`) generates a GST-relevant invoice today; offline sales have no invoice flow at all. Flagged as a natural future hook (retailer already legally needs to issue a GST invoice per the platform's locked GST-compliance requirement — attaching invoice generation to this same scan flow later would give the retailer a reason to use it beyond bookkeeping hygiene) but deliberately out of scope for this entry — scope creep risk, decide separately if wanted.

**Do not start coding without explicit go-ahead** — design is decided (folded-in, not a dedicated screen), but no code written yet. When approved: mobile scan screen + navigation → `ecc:react-reviewer`/react-native conventions; SKU query param addition → `ecc:typescript-reviewer`/`ecc:api-design` (trivial, one optional filter on an existing endpoint); label/tag print surface → design pass if it needs to look good, otherwise cosmetic-only.

---

## 16. F-026 BUG — Mobile "Recently Deleted" → Permanently Delete throws APIError — ✅ FIXED 2026-08-04 (commit `ac50fe8`)

**Report:** retailer opens Settings → Recently Deleted on the Expo mobile app, tries to permanently delete a product, gets a generic `APIError`, delete doesn't happen.

**Root cause (confirmed by reading the code path end to end, not guessed):** `apps/api/src/routes/products.ts:730-731`, the purge route calls `prisma.product.delete({ where: { id } })` directly:

```
try {
  await prisma.product.delete({ where: { id } });
} catch (err) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') { ... }
```

F-017's DB guardrail migration (`packages/db/prisma/migrations/037_db_guardrails/migration.sql`) put a `BEFORE DELETE OR TRUNCATE` trigger on the `products` table (`prevent_hard_delete()`) that raises an exception on **any** hard delete unless the session first runs `SET app.allow_hard_delete = 'true'`. This route never sets that flag, so the trigger fires and raises on every purge attempt. The `catch` block only handles Prisma's `P2003` (foreign-key-constraint) error code — the trigger's `RAISE EXCEPTION` surfaces as a different, uncaught Prisma error class, so it falls through as an unhandled 500, which the mobile client shows as the generic `APIError`.

This is a regression introduced by F-017 (shipped 2026-07-26, "Database Guardrails") — the guardrail work correctly locked down accidental/malicious hard deletes but never circled back to update this one legitimate caller. The fix pattern already exists and works elsewhere in this codebase: `apps/api/src/jobs/purge-soft-deleted.ts` (the automated 15-day purge cron) wraps its hard deletes with `db.$executeRawUnsafe("SET app.allow_hard_delete = 'true';")` in the same transaction/connection before deleting.

**Fix applied (2026-08-04, commit `ac50fe8`):** the purge route now uses `getPurgePrisma()` (the `kanchuki_purge` scoped role — see below) and wraps the delete in a `$transaction` that runs `SET app.allow_hard_delete = 'true'` on that transaction's connection before calling `.delete()` — same bypass, scoped to this one request instead of a long-running cron connection. The existing `P2003` catch is kept (a product referenced by a past order/collection genuinely can't be hard-deleted, and that's the correct, already-handled behavior) — the transaction wrapper only fixes the trigger block, doesn't change the legitimate FK-block case. `apps/api/src/routes/products.test.ts` carries a regression comment for the purge route.

**Role-separation question — resolved by the same fix:** the route now runs through `getPurgePrisma()` (`PURGE_DATABASE_URL`, the `kanchuki_purge` scoped role from 2026-08-02), which has DELETE on exactly the purge tables — so even under live role separation (`kanchuki_app` without DELETE grants) this legitimate caller keeps working, identical to the purge cron. It falls back to the shared client with a warning if `PURGE_DATABASE_URL` is unset.

---

## 17. Standalone Product-Photo Cleanup Script — ✅ BUILT 2026-08-05 18:04 IST (not an app feature)

**Not part of the product** — a personal CLI tool, `scripts/batch-clean-photos.py`, built ad hoc this session for manually cleaning raw retailer product photos before catalog upload. Not wired into any app surface, no route/UI/DB touched. Documented here only so it's discoverable next session. `pip install rembg pillow`.

**What it does:** two modes, one per run —
- **Default:** rembg background removal → composite onto a flat `--bg` color or a `--bg-image` backdrop photo (cover-cropped) + soft drop shadow.
- **`--blur RADIUS`:** portrait mode — subject stays sharp, the shot's own background gets gaussian-blurred instead of removed. More forgiving than the swap mode on cluttered rack shots (a bad segmentation edge just looks soft, not obviously pasted).

Both take `--crop x1,y1,x2,y2` (isolates the subject before segmentation — tested and confirmed rembg segments by saliency, not subject identity, so it keeps overlapping neighbor garments/mannequins as "foreground" too; crop only fixes clutter that doesn't physically touch the subject) and `--shine` (contrast/saturation/brightness boost + a soft screen-blended highlight on the subject only, via stdlib-adjacent `PIL.ImageEnhance`/`ImageChops` — no new dependency).

**Explicitly discussed and not built:** compositing the garment onto a stock/AI human-model photo. That's virtual try-on (pose-aware garment transfer), not background work — a flat paste ignores body pose/perspective/drape and looks obviously fake. This project already has the real path half-built (RunPod CatVTON, confirmed working end-to-end in an earlier session — see `docs/PROGRESS.md`) or the planned self-hosted Fashion V-Tone v1.5 engine (`docs/TECH-STACK.md`); real per-run RunPod cost means don't build this without an explicit ask.

**Verified:** ran end-to-end on 3 real retailer product photos across all mode/flag combinations, outputs saved at `scripts/demo/2026-08-05/`.

---

## 18. F-027 DB-Backed Category/Style/Occasion/Fabric Taxonomy — ✅ BUILT + DEPLOYED 2026-08-07

**User ask:** move Category/Style/Occasion/Fabric off hardcoded lists onto the DB — admin-editable, seeded as defaults per new retailer, AI tagging auto-detects Style/Fabric (Occasion/Category already did), dynamic select/multi-select on product add. Ladies-only today, schema ready for Men/Kids later via a `segment` column (zero migration to add them, just new rows). Style/Fabric are multi-select (user-confirmed); Category stays single (`category_id`), Occasion stays multi (`occasions[]`) — both pre-existing.

**Design (mirrors F-024's template pattern, generalized across three kinds instead of three near-duplicate tables):** new `ProductSegment` (LADIES/MEN/KIDS) and `ProductAttributeKind` (STYLE/OCCASION/FABRIC) enums; one generic `DefaultProductAttribute`/`ProductAttribute` model pair (not three copies of the Category pattern) covering all three kinds; `Product.styles`/`Product.fabrics` (`String[]`, no FK — same soft-match convention `Product.occasions` already used). Category keeps its own dedicated `ProductCategory`/`DefaultProductCategory` models since it drives a real `category_id` FK; Style/Occasion/Fabric are soft-matched name lists instead.

**Built:** migration `046_product_attributes` (schema + seed: 9 style/11 occasion/13 fabric defaults + backfill for existing retailers), backend seed helper wired into both signup paths, admin CRUD (`GET/POST/PATCH/DELETE /admin/default-attributes?kind=`), retailer CRUD (`GET/POST/DELETE /v1/product-attributes?kind=`), AI tagger schema extended (`style`/`fabrics` on the same vision call, no new AI cost), `tag-product.ts` never-clobbers `styles`/`fabrics`/`occasions` on re-tag so retailer picks survive the background tagging job. Mobile: product add/edit, customer Fashion DNA preferences, and the bulk catalog-import review screen all wired to the new `productAttributeApi` instead of hardcoded `OCCASION_TYPES`/`FABRIC_TYPES` (deleted from `packages/shared/src/constants`). Admin web UI at `/admin/default-attributes` (kind-tab switcher, same table pattern as Default Categories).

**Migration deployment (2026-08-07):** applying 046 surfaced the live Supabase DB was **four migrations behind**, not one — `_prisma_migrations` topped out at `042_seed_llama_vision_fallbacks`. Diagnosed via direct `information_schema`/`pg_indexes`/`to_regclass` checks rather than trusting the migrations table: 043 (`products.sku/description/subtype`) and 044 (`team_members.phone`) had their DDL already applied by hand at some earlier point but were never recorded; 045 (`default_product_categories`) and 046 (this taxonomy) were genuinely unapplied. All four resolved via Supabase SQL Editor — 043/044 recorded as no-op (columns already existed), 045/046 run fresh — each backed by a manual `_prisma_migrations` INSERT keyed to that file's real sha256 checksum.

**Verified:** live DB query confirms 10 default categories, 33 default attributes (9/11/13 exact), 66 backfilled `product_attributes` rows (2 existing retailers × 33). `pnpm db:generate` + `tsc --noEmit` clean across `@kanchuki/db`/`@kanchuki/api`. API 306/306 tests across 23 files (incl. a 12-test admin CRUD suite + 9-test `product-attributes.test.ts` incl. IDOR), AI 58/58, DB 10/10. Browser-verified (headless, real admin session) at `/admin/default-attributes`: all three tabs render correct seeded names, 0 console errors; live CRUD confirmed by adding a test row through the real admin UI. Full build/deploy log: `docs/PROGRESS.md` "2026-08-07" entries.

---

## 19. F-028 Auto-Contrast Background + AI-in-Background Add-Product Flow — ✅ BUILT 2026-08-08 (commits `ec525bd`, `ed6496b`, `d63ebc2`, `b5897ec`)

**User ask:** "cross check all process of adding new product. every step has errors, i want everything clean and processing AI in background. retailer or team member click photos and save them with adding price, rest everything detected by AI tagging, and set the background, admin will add photos of background and AI detect if product item is in dark color then auto use light background and if product item is light color, then auto switch with dark background image."

**Part 1 — Add-product flow rework (AI runs in the background, `apps/mobile/app/product/add.tsx`):** the blocking "Uploading Product" progress screen (AI-tagging step + spinner machinery) is gone. The flow is now shoot → preview → Use Photo → edit (price) → Save, with the photo uploaded at Save time and everything else (AI tagging + cleanup + background) done server-side after creation. Auto-clean is ON by default; the background-picker chip now reads "Auto" (null = auto-contrast, not plain white); the pre-save color-detect chip was dropped (AI fills color after save).

**Part 2 — F-028 auto-contrast background (full stack):**

| Layer | Files | Summary |
|---|---|---|
| Shared | `packages/shared/src/constants/index.ts` + `src/colors.test.ts` (5) | `classifyColorTone(name)` — resolves the color name to hex via `FASHION_COLOR_ALIASES`, maps to WCAG luminance bands (dark < 0.35, light > 0.6, mid/unknown → null) |
| AI | `packages/ai/src/image-quality.ts` (+ 4 tests) | `imageLuminance()` (32×32 sharp average) + `isDarkImage()` |
| DB | `schema.prisma` + `migrations/047_background_tone` | `BackgroundTone` enum + nullable `background_images.tone` (auto-computed at upload, admin-overridable) |
| API lib | `apps/api/src/lib/backgrounds.ts` (+ 3 tests) | `pickContrastBackground(tone)` — newest ACTIVE backdrop of the opposite tone |
| Tag job | `apps/api/src/jobs/tag-product.ts` (+ 2 tests) | explicit retailer background pick wins; else `classifyColorTone(primary_color)` drives auto-contrast; mid-tone → white default. Never-clobber intact |
| Pro cleanup | `apps/api/src/routes/products/products-pro-cleanup.ts` | no explicit bg → `isDarkImage()` on the raw frame → auto-contrast |
| Admin API | `apps/api/src/routes/admin/admin-media.ts` | tone computed at upload; PATCH override (null clears); audit before/after |
| Admin UI | `apps/web/src/app/admin/background-images/page.tsx` | tone badge + Auto/Light/Dark override select |

**Ops:** migration 047 must be applied (dev `pnpm db:push`, prod Supabase SQL Editor) — `scripts/apply-047-background-tone.sql` (made idempotent in `b5897ec`) is the deploy handoff.

**Known limitation (by design):** the pro-path auto-contrast uses raw-frame luminance as a garment proxy — a busy backdrop can skew it; `tag-product`'s AI-color path is the accurate one.

**Verified:** api/mobile/web/shared/ai `tsc --noEmit` clean; API 342/342, AI 67/67, shared 15/15.

---

## 20. F-029 Photo Rotate (Pre-Save + Post-Save) + Post-Save Background Picker — ✅ BUILT 2026-08-09

**User ask:** let a retailer rotate a product photo in fixed 90° steps — both the pre-cleanup original and the current primary — from the pre-save add-product preview and the post-save product-detail screen, and pick a background from the admin library on the post-save screen (the endpoint already existed; this wires an already-working API into a UI location that never called it).

**Architecture — two rotate mechanisms split by where the photo bytes live at the time:**

- **Pre-save (client-side, `apps/mobile/app/product/add.tsx`):** the photo is still a local device URI, so rotate is pure `expo-image-manipulator` — no server, no new dependency. The untouched capture is kept in `rawPhotoUriRef`; every tap recomputes fresh from it (single extra arg), so 4 taps back to "360°" never compounds lossy re-encodes. The 4th tap restores the original pixels with no re-encode. Scope: the single main preview photo only — Pro-mode multi-shot (`extraFrames`/`proUploads`) excluded.
- **Post-save (server-side, `POST /v1/products/:id/photos/:photoId/rotate`):** both the primary (`photo.r2_key`) and the preserved pre-cleanup original (`metadata.original_r2_key`, exposed to the client as `photo.original_url`) live in R2, so rotate is a server round trip. New `rotateImage(input, degrees)` in `packages/ai` (lazy-imported sharp, JPEG q90 mozjpeg). The route is ownership-scoped (404); `target: 'original'` 422s when the photo was never background-cleaned, rotates the sibling key and never touches `productPhoto.width/height` (those describe the primary); the primary branch swaps stored width/height. Each call rotates 90° **relative to whatever is currently stored** — deliberately no pristine/lossless snapshot mechanism (4 lossy re-encodes to complete a circle on a garment photo isn't a real quality problem worth a sibling-key-preservation mechanism; revisit only on a real complaint). No quota charge — cheap CPU op, not an AI/BG_REMOVAL call.

**Post-save background picker (`apps/mobile/app/product/[id].tsx`):** UI-only — `PATCH /:id/background` and `productApi.setBackground()` already existed and were already exercised by add.tsx. Auto chip (`background_image_id: null`) + one thumbnail chip per active admin background, selection driven by local state hydrated from `product.background_image_id` (a plain scalar column already returned by `GET /products/:id`, newly typed on the client). No new feature-flag check: `getBackgroundImages()` returns `[]` without `CUSTOM_BACKGROUND_LIBRARY`, so the row naturally disappears.

**Mobile:** `productApi.rotatePhoto()` client mirrors `cleanupPhoto` (POST + 30s). Product-detail rotate button shown for both the primary and original carousel slides (cleanup stays primary-only); a client-only per-photo label cycles 90/180/270/360 for feedback (not persisted). `photoCacheBust` reused for both slides (same URL, new bytes). Busy-state guards mirror the cleanup pattern (`rotatingPhotoId`, `rotatingPreview`).

**Verified:** AI 4/4 (image-rotate), API full suite 364/364 (incl. 4 new route tests), api + mobile `tsc --noEmit` clean. Mobile UI unverified on device (no RN simulator). Plan + build detail: `docs/superpowers/plans/2026-08-09-photo-rotate-and-background-picker.md`, design spec `docs/superpowers/specs/2026-08-09-photo-rotate-and-background-picker-design.md`.

### F-029 extension — Photo Set-as-Main + per-photo background picker — ✅ BUILT 2026-08-09 (commit `714a564`)

**User ask:** “when I edit the product and Crop/Remove Background and click on rotate then it works fine, but [it's] not save[d] in database. I want when I edit the product then click on save then product image save into database. … there will add background image, when I remove the background then there will be an option to select background image and add it on the product image, this is the whole process of edit product image and once save this image is main image to shown on catalog and display, rest will be others.”

**Decisions (user-confirmed):** explicit **“Set as main”** button (not auto-promotion on save), applied instantly with the existing Save persisting form edits.

**Core insight:** every customer/catalog surface already orders photos by `is_primary DESC` (`public-products.ts` list + detail, `public-collections.ts`, `public-retailers.ts` all use `orderBy: [{ is_primary: 'desc' }, { sort_order: 'asc' }]`), and web cards render `primary_photo_url` — so “make this the main image” is a single flag flip, and every display surface follows with zero further wiring.

| Layer | Files | Summary |
|---|---|---|
| **API — promotion** | `apps/api/src/routes/products/products-media.ts` | `PATCH /v1/products/:id/photos/:photoId` now accepts `{ is_primary: true }` → `prisma.$transaction([updateMany demote-all (scoped to product+retailer), update promote target])`. Exactly one primary guaranteed; race-safe under Postgres READ COMMITTED (concurrent promoters serialize on the row locks, last writer wins). Ownership-verified `findFirst` before the unscoped promote `where: { id }`. Body schema uses `is_primary: z.literal(true).optional()` — a `false` payload 422s instead of silently falling into the piece_type branch. Response returns the re-fetched photo |
| **API — per-photo background** | same file | `POST /:id/photos/:photoId/cleanup` accepts optional `background_image_id` (nullable). When set: gated behind `hasFeature(CUSTOM_BACKGROUND_LIBRARY)` (fail-closed 402 — same feature surface as `GET /background-images` and `PATCH /:id/background`), looked up active-only (422 if inactive/missing), and its `image_url` wins over the product-level backdrop. When null/absent: falls back to the product-level active background (or white), unchanged behavior. Composite is baked into the photo bytes (no per-photo bg column — deliberate) |
| **Mobile client** | `apps/mobile/src/lib/api/products.ts` | `setPhotoPrimary(productId, photoId)` (PATCH `{ is_primary: true }`) + `cleanupPhoto(productId, photoId, backgroundImageId?)` now sends the per-photo backdrop |
| **Mobile UI** | `apps/mobile/app/product/[id].tsx` | **Set-as-main button** (star icon; gold-filled + “Main photo ✓” when already primary; busy-state `settingPrimaryId`; disabled on variant/original slides) → `handleSetPrimary`. **“Main” badges** on the carousel overlay + thumbnail strip (turmeric/star; hidden for variant + original slides). **Background row** per currently-viewed photo: Auto chip (null → white/product-level) + one thumbnail per active admin background; recomposites THAT photo via `cleanupPhoto(..., backgroundImageId)`; session picks in `photoBackgrounds` **merge** (never replace) on the 3s AI-tagging poll refetch so they survive; hidden without `CUSTOM_BACKGROUND_LIBRARY` (picker API returns `[]`) |
| **Tests** | `apps/api/src/routes/products.test.ts` | Products suite 18 → 26: promotion demote-all + promote inside `$transaction` (atomicity asserted), piece-only PATCH does no demotion, 404 on foreign photo, per-photo bg lookup called with the id, 422 inactive/missing bg, **402 fail-closed without the feature**, product-bg fallback with no lookup, 404 ownership |

**Verified:** API full suite 372/372, api + mobile `tsc --noEmit` clean (required rebuilding `@kanchuki/ai` — stale dist without `rotateImage`). **Deployed 2026-08-09:** pushed to origin, API auto-deployed `bbadc4ce` (SUCCESS, built from `714a564`). **Live-verified in browser** on the Priya Cloth House storefront: category-grid card image and product-detail first image both render the DB primary photo (`is_primary` ordering confirmed end-to-end across code → live API → rendered DOM). Mobile UI still ships via EAS build (pending).

## 21. Bugfix — edited photos (crop/rotate/background) not visible after save — ✅ FIXED + DEPLOYED 2026-08-10 (commit `4067306`)

**User report (with screenshots):** crop/remove-background and background-swap "works well, but still not saved" — the product-detail screen and the catalog grid both kept showing the same old (raw, pre-edit) photo after saving and navigating back.

**Root cause (confirmed by reading the code, not guessed):** `/cleanup`, `/rotate` (primary target), `PATCH /:id/background`, and the automatic post-upload cleanup in `tag-product.ts` all overwrite a photo's bytes **in place at its existing R2 key** — the stored `ProductPhoto.url` never changes. `tag-product.ts` even had a comment stating this was intentional ("Same r2_key/photo_url, so no DB write needed"). Because the URL is stable, CDN and client image caches (expo-image, browser, Cloudflare edge) keep serving the pre-edit bytes indefinitely — the R2 object and DB row *were* actually updated correctly, the client just never re-fetched.

**Fix:** new `bumpPhotoUrlVersion(url)` helper (`apps/api/src/lib/photo-cleanup.ts`) stamps a `?v=<timestamp>` query param on the stored `ProductPhoto.url` after every in-place overwrite, forcing a fresh fetch everywhere that URL is read — retailer app, customer storefront, admin — with no per-client cache-busting workaround needed. Wired into all four overwrite sites listed above. Also removed the dead Upper/Lower piece-tag buttons + hint text from `apps/mobile/app/product/[id].tsx` (user-requested UI removal) and added a shadow to the photo-carousel card frame (this was a misread of the "shadow" ask — see F-030 below for the actual request).

**Deploy gotcha hit:** the fix was written and tested in a prior session but left **uncommitted** — the user's app points `EXPO_PUBLIC_API_URL` at production (`https://api.kanchuki.app` via `apps/mobile/.env.local`, which overrides `.env`), so nothing changed until it was actually committed, pushed, and Railway auto-deployed it. Lesson: a local code fix means nothing to a prod-pointed mobile client until it ships — always confirm deploy status before treating a photo-pipeline fix as done.

**Verified:** `apps/api`/`apps/mobile` `tsc --noEmit` clean, `products.test.ts` (36/36 incl. 2 assertions updated for the new versioned-URL behavior) + `tag-product.test.ts` green. **Deployed:** pushed to `main` (`4067306`), Railway auto-deploy triggered. **Not yet re-verified live** — needs a fresh crop/rotate/background-swap test against production after deploy completes to confirm the catalog/detail screens now show the edited image.

## 22. F-030 Shadow toggle for cropped/background-removed photos — ✅ BUILT + DEPLOYED 2026-08-10

**User ask:** "i asked to give shadow options for cropped product item... i want same like background image shadow selection option" — clarified via question: a single on/off toggle (not multiple shadow-style presets), composited under the garment cutout, same place/pattern as the existing BACKGROUND swatch row on the product-detail screen. Confirmed as part of the same upfront flow already built for background removal/pick: retailer sets the toggle before/at Save, AI applies it in the background job while the retailer moves on to the next product.

**Design:** mirrors `background_image_id` exactly — a product-level `add_shadow` boolean (default false), read by the automatic post-upload cleanup job, overridable per-call by the per-photo `/cleanup` endpoint (same override pattern `background_image_id` already uses there) without persisting the override.

**Built (all of the above, shipped 2026-08-10):**
- `packages/db/prisma/schema.prisma` — `Product.add_shadow Boolean @default(false)`; migration `048_product_shadow` written. **Migration APPLIED live 2026-08-10** (Supabase SQL Editor) — `add_shadow` column confirmed present; deployed API verified healthy. Code shipped before the column existed per the F-029 deploy-gotcha; the column must exist before any `add_shadow` write/read succeeds.
- `packages/ai/src/detector.ts` — `cleanupProductPhoto(buffer, backgroundImageUrl?, addShadow?)` shadow path: `buildShadowLayer()` builds a blurred, faded (35% opacity), downward-offset black silhouette of the cutout's own alpha shape via a raw-pixel loop, composited under the cutout before the background/white layer. Backward-compatible — param defaults to false/undefined. Also hardened `bgRemovalPublicPath()` with an `import.meta.resolve` guard (Node 20.6+ native API, absent under vitest's SSR transform — fallback to `''` there; the module is mocked in tests, so the value is never consumed).
- `apps/api/src/routes/products/products-helpers.ts` — `add_shadow: z.boolean().optional()` on `CreateProductSchema`/`UpdateProductSchema`.
- `apps/api/src/routes/products/products-media.ts` — `/cleanup` accepts optional `add_shadow` per-call override, resolved `body.data.add_shadow ?? photo.product.add_shadow` (wins for THAT cleanup only, never persisted); `PATCH /:id/background` honors the product-level `add_shadow` when re-cleaning after a background change.
- `apps/api/src/jobs/tag-product.ts` — auto-cleanup passes `withBg?.add_shadow` through to `cleanupProductPhoto` (upload-time toggle honored by the background job).
- `apps/mobile/app/product/add.tsx` — Shadow toggle in the upload-flow edit step (shown when Auto-clean is on), sent as `add_shadow` in `productApi.create()`.
- `apps/mobile/app/product/[id].tsx` — SHADOW toggle chip next to the existing BACKGROUND row: session per-photo preference seeded from the product default (merge-never-replace hydration, safe against the 3s polling refetch), flipping it re-runs cleanup on the currently-viewed photo with its current background preserved; both "Crop & remove background" and background swaps carry the preference.
- `apps/mobile/src/components/product-detail/types.ts` — `Product.add_shadow?: boolean`; `apps/mobile/src/lib/api/products.ts` — `cleanupPhoto(productId, photoId, backgroundImageId?, addShadow?)`.
- Tests: `packages/ai/src/detector.test.ts` (3 — real sharp, mocked @imgly: shadow changes output bytes, omitted param is byte-identical to false, shadow survives bg-fallback); `products.test.ts` 29 (3 new: explicit override, product-default fallback, default-no-shadow); `tag-product.test.ts` 12 (2 new pass-through cases).
- **Verified:** `db:generate` clean, `tsc --noEmit` clean across `packages/db`/`packages/ai`/`apps/api`/`apps/mobile`, API suite 358/358, AI suite 74/74 (image-compress needs >5s/test on this box — pre-existing, unrelated), biome clean on new code. **Deployed:** pushed to `main` (commit below), Railway auto-deploy triggered. **Migration 048 applied live 2026-08-10** (Supabase SQL Editor) + deployed API re-verified healthy. **Remaining:** app-side toggle re-verify (retailer taps SHADOW in the app).

## 23. F-031 Social Media Publishing — Retailer connects Instagram/Facebook + posts products/collection links

**Status:** ✅ **Built (Phase 1 — Facebook Page, 2026-08-13).** `SocialAccount`/`SocialPost` + migration `052_social_publishing`, Meta Graph client (`apps/api/src/lib/meta-graph.ts`), connect/callback/publish/history/disconnect routes (`retailers-social.ts`), web `/social/connect` OTP flow + Page picker, mobile Settings → Social Media composer. Commits `fbe131a`/`efe6d63`/`148ef4a`; full build table `docs/BUILD-LOG.md` §41. **Remaining for Phase 1 go-live (Meta dashboard, user):** register `https://kanchuki.app/social/connect/callback` as Valid OAuth Redirect URI, add test account as Admin/Developer/Tester, and submit App Review for `pages_manage_posts`/`pages_show_list` before real retailers connect. **Phase 2 (Instagram Business — not started):** carousels, auto-captions, per-platform CTA (Instagram captions can't carry clickable links).

**User ask:** "retailer can configure their social media accounts within the app and they can push the selected product items, or catalog link with listing on their social media account like facebook, instagram etc."

### 23.1 Problem

Retailers already produce catalog-quality assets inside Kanchuki (cleaned product photos, AI-generated name/subtype/description, priced products, a shareable collection page at `/c/[slug]`) — but those assets currently reach customers through exactly one outbound channel: WhatsApp. The same assets are exactly what a good Instagram/Facebook post needs, and the retailer has to redo all of it manually outside the app (download photos, open Instagram, write a caption, upload). No reuse of data Kanchuki already has.

### 23.2 What this builds on (verified existing pieces, not assumptions)

| Existing piece | Role in F-031 |
|---|---|
| Collection links `/c/[slug]` (customer PWA, F-006) | The shareable URL posted in social posts — already renders a full storefront page |
| WhatsApp collection-link share (F-006, built) | Proves the "share an existing asset" pattern; social posts reuse the same link with `?utm_source=` attribution |
| F-012 encrypted per-retailer secrets (Razorpay keys, AI provider keys) | The credential-vault mechanism that stores Meta OAuth tokens encrypted per retailer |
| F-022 Auto-Post to Google Business Profile (planned, `docs/PRO-REQUIREMENTS.md` §10.13) | The same "OAuth-connect an external account → push products" pattern — F-031 should share one generic connected-account/publishing engine, not a third parallel integration |
| Product photo pipeline (background cleanup, ≤80KB compression, primary-image ordering) | The image assets for posts, already fit for social-media specs |

### 23.3 Platform realities (facts that shape the design — verified 2026-08-13)

- **Instagram Graph API requires a Business or Creator account** linked to a Facebook Page. Personal accounts cannot be posted to via API. Retailers running personal accounts must convert (free, one-time) or get a non-API fallback (below).
- **Instagram feed captions cannot contain clickable links.** The collection link must live in the bio, a Stories link sticker, or the CTA must route to WhatsApp ("DM us"). Facebook page posts *can* carry clickable links. CTA handling is therefore per-platform.
- **Meta app review is a process gate**: publishing permissions (`pages_manage_posts`, `instagram_business_content_publish`) require a Meta for Developers app + Meta review (demo screenshots/video, days–weeks, external timing). Must be submitted in parallel with development, not after.
- **Tokens expire** (~60-day user tokens) and need refresh + re-auth flows; token lifecycle is a real work item (store via F-012 encrypted-secret mechanism).

### 23.4 Scope — what the retailer can push

Three post types, ascending effort:

1. **Single product post** — pick one product → post its hero image + AI-generated name + price + CTA. Most common ("new arrival").
2. **Multi-product carousel** — up to ~10 products → Instagram carousel / Facebook album, one image per swipe. Best for "new collection" drops.
3. **Catalog/collection link post** — one image + the `/c/[slug]` collection link → the social post becomes a doorway to the full storefront.

### 23.5 Phased build plan

**Phase 1 — Facebook foundation (simplest API, no business-account barrier):**
- Meta OAuth connect for a Facebook Page (retailer picks which Page; token stored via F-012 encrypted secrets)
- Token expiry tracking + one-tap re-auth
- Single-product post: select product → preview → post to Facebook Page
- Post history (what was posted, when, link to the live post)
- Meta app review submission for `pages_manage_posts` (parallel with build)

**Phase 2 — Instagram + richer posts: ✅ BUILT + LIVE 2026-09-04** — the Social Create-Post Composer (`docs/tasks/social-create-post-composer.md`) supersedes this phase's piecemeal scope with one shipped whole:
- Instagram Business connect + **multi-target fan-out**: one composer screen posts to *every* connected FB/IG account (`POST /v1/retailers/me/social/posts`, per-target dispatch, partial-success results)
- Multi-product **carousel** posts (migrations 090/092) + single photo/video + link-card posts
- **Auto-generated captions**: templated server-side captions + admin-curated **Post Templates** (plan-gated, `usage_count`) + **Caption AI** (`POST /v1/growth/social/caption-suggest` — `@kanchuki/ai`, debounced composer prefill, always fail-open)
- Per-platform CTA: Instagram → no clickable caption links handled per-platform; Facebook → clickable collection link (server-owned link resolution)
- 5 composer entry points: Settings → Social Media Post button, product detail header, AI Studio result, collection detail header, Growth hub tile
- **Review findings 1–5 all fixed (2026-09-05, task doc §12):** (1+2) idempotency — the fan-out route dedupes on `socialPost` rows in addition to the Redis marker (a concurrent twin or Redis-down retry replays instead of double-posting; a P2002 reconcile upgrades FAILED twin rows when our publish actually landed — no 500), and the composer reuses `client_post_id` across retries of an unchanged payload (re-mints only after a definitive outcome); (3) IG posts store the real Graph `permalink` (shared `fetchIgPermalink`, fail-open — never fabricated `/p/<media-id>`); (4) only `MetaApiError` messages persist/surface (DB/network internals sanitized to a generic line) and a live post is never recorded FAILED when the history-row write blips (Phase 2 `createPostedRowWithRetry` → transient 500 + idempotent retry); (5) IG captions clamped to 2,200 chars at the platform boundary (`clampIgCaption`, code-point aware) and IG video→photo fallbacks record the photo actually posted in the media snapshot.
- **Non-API fallback for personal-account retailers**: still open (personal IG has no Business API path — documented tradeoff)

**Phase 3 — Automation & attribution:**
- ~~"Post to all connected accounts"~~ — **delivered by the fan-out composer** (2026-09-04); Google Business Profile sharing stays with F-022's shared engine when that ships
- Opt-in auto-post on new arrivals (mirror of F-022; default OFF, preview-first, never silently auto-post) — still open
- UTM-tagged collection links (`?utm_source=instagram&utm_campaign=...`) for visit attribution — still open

**Phase 4 — Stretch (decide later):** Instagram Stories link sticker, YouTube Shorts, scheduling (draft + pick time).

### 23.6 Usability requirements

- Settings → Social Media: Meta-branded connect flow (login popup → pick Page) with zero developer jargon; status shown (connected account name, post count)
- Composer: product multi-select grid (reuse existing pickers) → live post preview (caption + image) → editable caption → Post
- Post success: "Posted ✓ View on Instagram" linking to the live post
- Failure states: token expired → "Reconnect to continue posting" (one tap, no data loss); API error → human-readable message + retry
- **Every post is a deliberate retailer action** (or an explicit preview-first auto-publish toggle). No surprise posting.

### 23.7 Architecture note (important)

Build this as a **generic "connected publishing accounts" module** (one `SocialAccount` model: platform, account id, tokens, status) + one publishing service with per-platform adapters. Facebook, Instagram, and the planned Google Business Profile (F-022) then become *configurations* of the same engine instead of three parallel integrations. If that feels heavy for Phase 1, the pragmatic middle: Facebook adapter first, but the model/service shaped so adding Instagram (and later Google) is additive, not a rewrite.

### 23.8 Acceptance criteria (Phase 1)

- Retailer connects a Facebook Page via Meta login → Page name shown in Settings → Social Media
- Retailer selects one product → previews the auto-generated post → posts → success screen links to the live FB post
- Post history lists every post with timestamp + live link
- Token expiry → app prompts one-tap reconnect (no silent breakage)
- Personal-account Instagram retailer sees the guided conversion path (not a dead end)

### 23.9 External blockers / risks

- **Meta app review** — external timing, can stall a sprint; mitigation: submit in parallel with Phase 1 build, use development-mode for live retailer testing
- **Instagram no-clickable-link rule** — CTA strategy must be WhatsApp-first ("DM us"), which plays to Kanchuki's core strength
- **Token churn** — password changes break tokens; reconnect must be low-friction or posting silently breaks (covered by 23.6 failure states)
- **Value depends on retailer social audience** — amplifier, not lead generator by itself; position accordingly in sales/marketing

### 23.10 Complexity estimate

- Phase 1 (Facebook single-product): ~3–5 dev days + Meta review time (external)
- Phase 2 (Instagram + carousel + captions): ~4–6 dev days
- Phase 3 (multi-post + auto-publish + UTM): ~3–4 dev days
- Total ~2–3 weeks of build, plus Meta review wait and (if chosen) Instagram-commercial-app review

### 23.11 Why not built yet

Post-launch feature. Not in locked MVP scope; the launch (Play Store batch, billing, privacy) is the current focus. Slots into Phase 1 (post-MVP) — see `docs/PLAN.md`. Meta app review should be requested well before development starts if this becomes a priority.

## 24. F-032 AI Studio Shoots + Product Videos (PhotoRoom-style) — Phase A ✅ BUILT, Phase B/C 🔴 PLANNED; engine/photo path rebuilt 2026-09-18 (§24.13; retailer option layer re-specced 2026-10-08, bench synced 2026-10-10 (§24.14))

**Correction 2026-08-20:** Phase A (studio backgrounds) was built without a
doc update — commits `5d5ae44` (2026-08-13) and `d67484d` (2026-08-19),
found via `docs/photoshoots/photo-feature-audit.md` + verified against the
real code (`apps/api/src/lib/studio-shoot.ts`, `apps/api/src/jobs/studio-shoot.ts`,
`apps/api/src/routes/products/products-studio.ts`,
`apps/mobile/app/product/[id].tsx` template picker + polling). §24.11 below
said **"do NOT start until the user says go"** — this was never revisited
when Phase A shipped. Full working-vs-remaining breakdown:
`docs/photoshoots/photo-feature-audit.md` §1.3, backlog:
`docs/tasks/ai-photo-generation.md` §5 R8. Phase B (product video)
and Phase C (AI Fashion Model) — no code found for either, §24.11's
do-not-start still applies to those.

**Written 2026-08-13** after deep research into PhotoRoom's published tech stack
and the 2026 image/video model landscape. See `docs/BUILD-LOG.md` (F-032
entry) for the full research write-up. Roadmap slot: `docs/PLAN.md` (Future,
post-MVP — after F-031 ships).

### 24.12 Studio style catalog → DB-managed + per-plan — ✅ Built 2026-08-30

Styles now live in the `studio_styles` DB table (migration `075_studio_styles`,
owner applies), managed from the **Admin → Studio Styles** page:

- Per style: `status` DRAFT / PUBLISHED / HIDDEN, `plans` (Starter / Growth /
  Pro checkboxes — admin assigns each style to specific tiers, no default),
  `tab` PRODUCT (no person) / MODEL (person swapped by product demographic),
  optional `engine` override, `audience` demographic tags, admin-uploaded
  sample-output `thumbnail`, `sort_order`.
- Retailer picker: new `GET /v1/studio-styles` (plan-filtered, no prompt in
  payload). Mobile `ProductStudioModal` becomes **Product Only** / **Models**
  tabs; Models filtered by `demographicForCategory(product)`. Rows keep the
  `Label (/slug)` text.
- IDM-VTON photo-model path (`STUDIO_MODELS`, `getStudioModel`) retired —
  the Models tab is prompt-based person-swap only.
- Seed: 29 existing styles (21 MODEL + 8 PRODUCT) inserted as DRAFT /
  unassigned by migration `075_studio_styles` (owner applies). Owner
  curates + assigns plans + uploads thumbnails post-deploy; picker is
  empty until then, by design.
- `STUDIO_TEMPLATES` / `STUDIO_MODELS` constants deleted from
  `@kanchuki/shared` (Task 6). Admin bench page migrated to API fetch.

Full spec: `docs/superpowers/specs/2026-08-30-studio-styles-admin-design.md`.
Supersedes step 6 of the AI Studio Shoot scene-expansion plan, now merged into `docs/tasks/ai-photo-generation.md` §2.3.

### 24.13 Engine + photo path rebuilt — ✅ Built 2026-09-18 (stages 1–3), never run against live providers

**Root cause found 2026-09-18 (RC-027): the product photo was never reaching the
model.** `generateGoogleImagen()` posted `instances: [{ prompt }]` to
`imagen-3.0-generate-002:predict` — a body with **no image field** — and
`generateStudioImage()` never passed the source photo to it either.
`imagen-3.0-generate-002` is **Imagen 3**, a diffusion text-to-image family, not
Gemini's image capability (the "Nano Banana" line — `gemini-3.1-flash-image` /
`gemini-3-pro-image` on the Interactions API, which takes an input image). So
`engine = 'imagen_3'`, set on the 8 MODEL rows by migration `102`, did not
switch generation to Gemini: it switched it to a generator that had never seen
the garment, driven by a prompt that never named a garment type either
(`colorSpec` carries colour / fabric / pattern / embellishment, never `category`
or `name`). The admin bench compounded it — it called `generateStudioImage()`
with no `product` object and never sent `engine`, so it exercised a strictly
weaker prompt than the retailer path.

**Stage 1 — name the garment, and make the bench able to reproduce production.**
`garmentIdentityClause()` names the garment from `subtype` / `category` and
*always* forbids substitution and re-draping (so the half that does not need row
data fires on every caller); `sanitizeGarmentText()` cleans retailer free text
before it enters a third-party prompt (control chars stripped, double quotes
neutralised, length bounded); `isTopOnlyGarment()` is now variadic and takes
`subtype`; `subtype` is piped through the job; the bench takes Category /
Subtype / Name / Colour / Fabric / Pattern **and `engine`**.

**Stage 2 — `vton_kontext`, a garment-conditioned two-step pipeline.** Plain
frontal human reference → **FASHN v1.5 try-on, with the product photo as input
(the garment-fidelity step)** → FLUX Kontext scene swap. If the try-on stage
fails the pipeline returns `null` and the caller falls through to the existing
single-shot Kontext path, so a provider outage degrades the shot instead of
failing the job. `generateFashnTryon()` was **dead code that would have 404'd on
first use** — the endpoint was `fal-ai/fashn/tryon-v1.5` (the real v1.5 path
uses slashes) and it sent `long_top`, `nsfw_filter`, `cover_feet`,
`adjust_hands`, `restore_background`, none of which exist in the v1.5 schema.

**Stage 3 — delete the Imagen client, use Gemini properly.** `imagen-client.ts`
is deleted; `gemini-image.ts` is a real Interactions-API client (image input
block as base64, `x-goog-api-key` header rather than a query param, and a parse
that takes the **last** image block because Gemini 3 emits interim "thought
images"). Engines: `gemini_image` / `gemini_image_pro` replace `imagen_3` /
`imagen_3_fast`, and `vton_gemini` runs the two-step pipeline with Gemini as the
scene renderer (`sceneRenderer: 'kontext' | 'gemini'`), so both renderers can
be A/B'd on identical try-on output. `STUDIO_ENGINES` (`@kanchuki/shared`) is
now the single source of truth for the engine list — it had been duplicated
across four surfaces — and `StudioEngine` is derived from it.

**Stage 4 — a bench A/B over BOTH pipeline orders (bench only, 2026-09-18).**
`generateStudioOrderAb()` runs the same product photo through both orders
concurrently and returns them together: **forward** = reference → try-on →
scene render, **reversed** = scene render → try-on. Neither is obviously right
(the forward order feeds the try-on the plain frontal reference it was trained
on and finishes at the scene renderer's resolution; the reversed order saves a
provider call but feeds the try-on a generated scene and finishes at FASHN
v1.5's 576×864), which is why the decision is left to output rather than to
argument. `POST /admin/photo-cleanup/studio-ab` is the entry point; the bench
page renders the arms side by side with their intermediate stages, wall-clock
and failure reason. **Both arms are strict** — no fallback — because
`generateStudioImage()`'s single-shot fallback would silently turn the A/B into
a comparison of two different pipelines, the same mistake as the bench that
sent less product data than production. `buildStudioPromptContext()` guarantees
byte-identical prompt text in both arms, and `persistStage` re-serves Gemini's
base64 scene render so the reversed order can reach its try-on stage at all.
This is the instrument for the open pose-robustness question below: it makes
"is the try-on input the problem, or the scene?" answerable per stage.

**Migrations (owner applies):** `104_studio_styles_model_engine_revert_kontext`
(reverts the 8 MODEL rows to the Kontext default) and
`105_studio_styles_engine_rename` (normalizes the two retired engine strings — an
unrecognised value does not crash, `generateStudioImage` silently falls through
to Kontext while the DB claims otherwise).

**Not verified:** nothing has run against the live providers — no
`GEMINI_API_KEY` / `FAL_KEY` and no production access in that session. The proof
is request shape plus tests (`apps/api` 1002/1002, `apps/web` 279/279, tsc and
Biome clean), including the assertion that the request carries an image block
whose `data` is the base64 of the fetched photo bytes. Output quality, pose
robustness on generated human references, Gemini's `3:4` framing on a full-length
garment shot, and whether the Interactions API accepts a ~1 MB base64 block are
all open until the first bench run. **Gemini is also not garment-locked** — it
reinterprets, and does not guarantee this retailer's dye, print, embroidery or
cut; only the try-on step does, which is the point of the `vton_*` pair.

Full detail: `docs/BUILD-LOG.md` §2026-09-18 (both entries), RC-027 in
`docs/root-cause/root-cause issues.md`.

### 24.14 Retailer option layer — 🟡 Spec final 2026-10-08; admin bench synced 2026-10-10; retailer layer 🔴 not built

Spec: `docs/tasks/done/studio-shoot-option-matrix.md` (companion: `docs/tasks/pending/ai-photo-generation.md`; resume notes: `docs/tasks/done/studio-shoot-session-handoff.md`).

- **Options (owner-final):** two sections only. Product Only = 14 styles (PS-03..16); Model Only = 6 indoor (MI-01/02/04/05/08/10) + 7 outdoor (MO-01..07). 29 owner-written prompts, none missing. Lighting automatic per style. Pose lives inside each prompt (server picks from a per-scene pool). Frame / Angle / Photography Style / Product View / Mannequin-Ghost removed. Kids = Product Only; models 13+.
- **Retailer model picker (spec §15, Fal.ai):** `Grok - Best` (default), `ChatGPT - Fast`, `Qwen - Good`, `Nano Banana - Best`; credits = admin-test-page credits + 2, no prices shown; models added from admin (`studio_engines` table, not yet created).
- **Built (admin bench only):** final prompts + `resolveStylePrompt()` in `apps/web/src/lib/studio-effects.ts` and the bench page (PR #52, `1220c8b5`, 2026-10-10).
- **Not built:** product-aware gating on `studio_styles`, detection UI, Quick Looks, `studio_engines` + admin CRUD, "Generate with" list, server-side per-generation pool picks, collage.
- **Blocked on:** bench runs 2 (indoor) and 3 (product only) — checklist in `ai-photo-generation.md` §8.1e, owner-run — then engine routing; owner decisions in spec §15.7 and `ai-photo-generation.md` §10.

### 24.1 Problem

Retailers photograph products on a rack or in a plain room — the photo is
real but looks unprofessional. Today Kanchuki's pipeline (rembg cutout +
F-028 auto-contrast background) already produces a clean
cutout, but the *background* is still a flat color and there is no video at
all. PhotoRoom built a business on exactly this gap: "photo → studio shot →
video ad." Retailers get a storefront that looks like a brand instead of a
stall, and shareable video content for WhatsApp/social.

### 24.2 What PhotoRoom actually does (research findings)

| Layer | PhotoRoom's approach | Why it matters for us |
|---|---|---|
| Segmentation | Proprietary on-device background-removal model | We already have this: rembg + SAM2/LaMa hardware removal (`scripts/batch-clean-photos.py`) |
| Studio backgrounds | Custom diffusion foundation model (~1B params, trained on ~90M images) doing **outpainting** — preserves the product's pixels exactly, invents matching lighting/shadow | Subject preservation is the #1 lesson: keep user pixels, generate only the scene |
| Speed | Sub-second inference (distillation + TensorRT) | Interactive UX expectation; we can accept seconds, not realtime |
| Video | Product-focused image-to-video + **300+ motion templates**; Multi-Image Video API (up to 7 refs → 360° spins) | Template-first (not prompt-first) is the right UX for SMB retailers |
| AI Fashion Model | Lifestyle on-model shots from a single product photo (retailers report 25–32% photographer-cost cuts) | The stretch goal — V-Tone is the seed of this |

**PhotoRoom's lessons to copy:** (1) own the subject, not the scene; (2) one
model, many features; (3) templates beat free text for business users; (4)
latency is part of the product.

### 24.3 Model landscape (2026)

**A. Studio images (product → studio shoot):**
- **FLUX.1 Kontext** (Black Forest Labs, open weights + paid API) — 12B
  instruction-based editing model, purpose-built for "put this product in X
  scene" with strong subject consistency. Self-host needs ~24GB VRAM; API is
  pay-per-image (~₹2–6/image via BFL/Replicate).
- **FLUX Redux** — style re-render (secondary).
- **SDXL/SD1.5 + ControlNet(depth) + LoRA** — the budget ComfyUI path, 8–12GB
  GPU, needs per-retailer LoRA for subject consistency.
- **SaaS APIs** (PhotoRoom, Remove.bg, Clipping Magic) — zero infra, per-image
  cost forever, data leaves the platform.

**B. Product videos:**
- **Seedance 2.0** (ByteDance, API) — best reference-image consistency; ~5–10s
  clips; **~$0.09–0.20/s ≈ ₹40–90 per 5s clip**.
- **Kling 2.x** (API) — strong product motion presets.
- **Veo 3** (API) — best quality, priciest.
- **Wan 2.1/2.2** (Alibaba, open weights) — best open image-to-video; 1.3B
  variant on ~8GB VRAM (slow); full model 24GB+.
- **HunyuanVideo / LTX-Video** (open) — heavier / faster-and-lower-fidelity.

### 24.4 Scope

**Phase A — Studio shoot (build first):**
- "Studio shoot" button on product detail (mobile) → server pipeline:
  cutout (existing) → subject-consistent background generation → compose →
  ≤80KB compress → write back to R2 (existing pipeline) → `?v=` cache bump
- **Template presets only** (PhotoRoom-style dropdown): White Studio, Warm
  Luxury, Gold Festive (Diwali), Flat-Lay Casual. No free-text prompts.
- Generation via **FLUX Kontext** — start on paid API (BFL/Replicate), move
  to a self-hosted GPU box (Hetzner GEX44-class, ~₹8–12k/mo) once usage is
  real. GPU is mandatory — the CPU-only CX43 cannot run a 12B diffusion model.

**Phase B — Product video:**
- Product photo + motion preset (slow zoom, 360° spin, fabric sway) → 5s
  1080p clip via commercial API (**Seedance 2.0** first for consistency;
  **Kling** for motion presets).
- Charge as a **paid add-on** (~₹49–99/clip) so the ~₹45 API cost is covered
  (mirrors F-019's paid-service pattern).
- Self-host **Wan 2.1 (1.3B)** later for a zero-API-cost automated spin-video
  queue — defer until video is a proven revenue line.

**Phase C — AI Fashion Model (stretch, not scoped):**
- Consistent brand model (same face/pose) across listings — V-Tone's
  garment-transfer is the seed, but this is the riskiest quality-wise for
  ethnic wear (saree draping remains the known weakness). Explicitly a
  post-post-MVP exploration, not a build commitment.

### 24.5 Reuses existing infra (verified)

- `scripts/batch-clean-photos.py` (rembg cutout, SAM2/LaMa hardware removal)
- R2 image pipeline + ≤80KB compressor + `bumpPhotoUrlVersion()` cache bust
- F-028 background tone auto-selection
- V-Tone try-on engine (future AI Fashion Model seed)
- F-012 encrypted secrets + admin-configurable provider pattern (AI Provider
  Registry) — video/studio providers fit the same registry

### 24.6 Explicitly NOT doing

- ❌ Training a custom foundation diffusion model (PhotoRoom's 9-person ML
  team / ~90M-image / multi-$M path is not ours)
- ❌ Running image/video generation on the CX43 CPU box (V-Tone at ~32
  min/image is the warning — video would take hours)
- ❌ Flat-pasting cutouts onto stock photos (the fake look already rejected in
  ghost-mannequin research)
- ❌ Free-text prompts for retailers — templates only

### 24.7 Costs / pricing math

| Item | Est. cost | Charged as |
|---|---|---|
| Studio background (API) | ~₹2–6/image | Included in Growth/Pro (fits the existing AI cost budget pattern) |
| Product video (API) | ~₹40–90 / 5s clip | Paid add-on ₹49–99/clip |
| GPU box (self-host, optional Phase B) | ~₹8–12k/mo | Replaces per-image API cost at scale |

### 24.8 Risks

1. **Subject consistency** is the whole game — a warped or re-lit product
   reads as fake instantly (PhotoRoom invested years here). FLUX Kontext is
   the safest starting point.
2. **Ethnic-wear fidelity** — drapes, pleats, and dupatta layering stress
   generation models; expect template iteration per category.
3. **API-vs-self-host cost curve** — API is fine for testing; self-host only
   after usage justifies the GPU.
4. **Trust** — an AI-edited product photo that misrepresents the actual item
   is a customer-trust risk; keep the original photo one tap away in the
   product gallery.

### 24.9 Acceptance criteria (Phase A)

- Retailer taps "Studio shoot" on a product → selects a template → receives a
  studio-background image preserving the product's shape/color/pattern
- Background looks cohesive (lighting matches), not a pasted cutout
- Original photo stays available; edited image can be set as primary
- Generation cost tracked per retailer (reuse `AiUsageLog` pattern) and
  gated per plan
- Works fully through the existing offline-tolerant mobile flow

### 24.10 Complexity estimate

Phase A ~2–3 weeks (integration + templates + plan gating). Phase B ~1–2
weeks after A (API wiring + add-on billing). Phase C unestimated (research).

### 24.11 Phase A status (was: "Why not built yet")

Spec written 2026-08-13 on user request, originally scoped as post-F-031,
**do NOT start until the user says go.** Phase A shipped anyway (commits
`5d5ae44`, `d67484d`) — see the correction note at the top of this section.
**Phase B and Phase C were NOT built — the do-not-start instruction still
applies to those two.**

---

## 25. Admin Commission Tracker — 3% of Monthly Payments + Expense Ledger — ✅ BUILT 2026-08-17

### 25.1 Problem

The admin takes **3% of each month's total payments** as a commission pool and
spends from it (marketing, travel, software, staff, ...). There was no place to
see the pool size per month or record what was spent from it — money moved
around without a ledger.

### 25.2 What was decided (user-confirmed 2026-08-17)

- **3% base = successful subscription payments only** (user choice) —
  `subscription_payments` where `status='success'`, grouped by `paid_at`
  month. Addon purchases intentionally excluded (can be added later).
- **UI shape:** one admin page with two tabs — **Monthly Summary** (per-month
  totals) and **Expenditure** (expense grid + add-expense form + row detail).
- Commission is **computed on the fly** from payments — nothing is snapshotted,
  so a refunded payment immediately shrinks the month's pool. Only expense
  entries are stored.

### 25.3 Data model

`admin_commission_expenses` (migration `053_admin_commission`, new table only):

| Column | Type | Meaning |
|---|---|---|
| `id` | TEXT PK | cuid |
| `period` | TEXT | YYYY-MM commission month the expense is charged against |
| `amount_inr` | INT | paise |
| `category` | TEXT | free-text "where did the money go" (Marketing, Travel, ...) |
| `expense_date` | TIMESTAMP(3) | date of the expense |
| `notes` | TEXT? | explanation |
| `deleted_at` | TIMESTAMP(3)? | soft delete (migration `054`; the app role is DELETE-less under SECURITY §19, so delete = `UPDATE deleted_at`, every read filters it out) |
| `created_at` / `updated_at` | TIMESTAMP(3) | audit trail |

### 25.4 API (all `/v1/admin/*`, admin key + CSRF guarded)

| Endpoint | Purpose |
|---|---|
| `GET /commission/overview?months=N` | Per-month rollup (last N, default 12, max 36): total payments, 3% commission, spent, remaining (can be negative = overspent), expense count. Newest month first. |
| `GET /commission/expenses?month=YYYY-MM` | Month summary + ordered expense grid. Month defaults to current IST month. |
| `POST /commission/expenses` | Record expense `{period, amount_inr, category, expense_date, notes?}`. Writes audit entry. |
| `PATCH /commission/expenses/:id` | Edit any subset of `{period, amount_inr, category, expense_date, notes}` (`notes: null` clears it). Audited with before/after. Empty payload → 422. |
| `DELETE /commission/expenses/:id` | **Soft delete** — sets `deleted_at` (UPDATE, works under the DELETE-less app role); missing/already-deleted → 404; errors surface as 500 (never masked). Audited. |
| `GET /commission/export?months=N` | CSV download (`text/csv`, `Content-Disposition` attachment): header block with period range, total payments, 3% pool, spent, remaining + per-expense rows (date, where, category, amount, notes). N in {1, 3, 6, 12}; soft-deleted rows excluded. Same IST bucketing. |

**Timezone:** months are bucketed in **IST** (+5:30) — the admin's business
calendar — via `periodKey()`/`monthRange()` helpers (pure, unit-tested).

**CORS:** the API's `Access-Control-Expose-Headers` includes
`Content-Disposition`, so browsers receive the server's CSV filename.

### 25.5 Admin UI (`/admin/commission`)

- Top row: 4 current-month cards — Total Payments, 3% Commission Pool, Spent,
  Remaining (red + "overspent" when negative).
- **Monthly Summary tab:** full table of months (24 shown); each row shows
  payments → 3% → spent → remaining; click a row to jump to that month's
  Expenditure tab.
- **Expenditure tab:** month picker (`<input type="month">` + quick chips),
  month summary strip, "Add Expense" button → modal form (amount ₹, where,
  date, notes), expense grid; clicking a row opens a detail popup with full
  notes and a delete (with confirm).
- **Export CSV dropdown** on the Expenditure tab: This month / 3 months /
  6 months / 12 months — downloads a CSV (summary block + expense rows)
  via `GET /commission/export`.
- Admin **dashboard** (`/admin`) gains a "3% Commission Pool — this month"
  card with payments/pool/spent/remaining and a link into the page.
- Sidebar: new **Commission** item under Billing.

### 25.6 Acceptance criteria

- Admin sees per-month total payment and exactly 3% of it
- Admin can add an expense (amount, where, date, notes) and it appears in the
  month's grid + reduces that month's remaining
- Clicking a grid row shows the complete details, with an **Edit expense** action (in-place form for amount / where / date / notes / month) and a delete (with confirm)
- Overspending shows red, not a crash
- All mutations (create / update / delete) land in the audit log
- Admin can export expenditure as CSV for 1 / 3 / 6 / 12 months and open
  it in a spreadsheet (UTF-8 BOM + quoted fields, rupee amounts in paise→INR)

---

## 26. Retailer Auth — Login / Create Account toggle — ✅ BUILT 2026-08-17

### 26.1 Problem

New retailers and returning retailers previously shared one undifferentiated
phone-entry screen. The user asked whether to split into two separate
Login/Register screens.

### 26.2 Decision (user-confirmed 2026-08-17)

**Keep ONE phone screen with a Login / Create Account segmented toggle.**
Rationale: OTP is the only authentication method (no password), so two full
screens would be two identical flows — the backend already distinguishes new
retailers (`is_new` = no shop name → onboarding) from returning ones
automatically. The toggle gives users the login-vs-register mental model
without duplicating screens.

### 26.3 What changed

`apps/mobile/app/auth/phone.tsx`:

- Segmented pill toggle below the logo: **Login | Create Account** (default
  Login, `accessibilityState.selected` wired).
- Copy switches per mode: "Welcome back to Kanchuki" vs "Create your Kanchuki
  account"; subtitle and CTA change too ("Send OTP →" vs "Create Account →").
- Both modes push to the same `/auth/otp` screen and the same backend flow —
  the OTP/verify path is untouched, so `is_new` routing still decides
  onboarding vs dashboard.

### 26.4 Acceptance criteria

- Toggle clearly shows Login vs Create Account
- Both modes send an OTP and complete login exactly as before
- Returning user → dashboard; first-time user → onboarding

## 27. India Retailer Growth Engine — ✅ BUILT (backend + first UI) 2026-08-17

### 27.1 Problem

The app was an operations-efficiency tool: it digitized catalogs and enabled
remote selling, but did not (1) bring new customers to the retailer, (2)
automate marketing at scale, (3) manage the shop's financial life, or (4)
adapt to Indian retail culture and language. The roadmap
(`docs/INDIA-RETAILER-GROWTH.md`) groups the fixes into four gaps: Customer
Acquisition, Marketing Strategy, Shop Organization, and Localized Indian
Features.

### 27.2 Scope shipped (backend + full mobile UI)

| Letter | Feature | Status |
|---|---|---|
| B | QR lead capture — `customers.source` tracking (`QR_SCAN` stamped on the public contact gate) | ✅ |
| C | Referral program — retailer settings, code gen, public landing/signup, credit ledger | ✅ |
| D | Festival campaign automation — festival calendar + campaign CRUD/send | ✅ |
| F | Smart promotions — promo CRUD + eligibility/apply logic | ✅ |
| G | Customer reactivation — `inactive_days` audience filter + suggestions endpoint | ✅ |
| J | Inventory intelligence — dead-stock/high-velocity/top-performer/unlisted alerts | ✅ |
| K | Supplier management — CRUD + transaction ledger + pending calc | ✅ |
| L | Showroom booking — retailer CRUD + public self-service slot booking | ✅ |
| M | Multi-language AI — Hindi/Hinglish/regional descriptions **and campaign/WhatsApp messages** (placeholders preserved) + AI-search screen (voice via keyboard dictation) | ✅ Built 2026-08-17 (BUILD-LOG §47) |
| N | Indian size & fit — flags + `customers.usual_size` capture + per-customer recommendation (usual → purchase history → size chart) + plus sizes XS/4XL–8XL | ✅ Built 2026-08-17 (BUILD-LOG §47) |
| Q | Product videos — presigned R2 upload + register/list/delete + public exposure | ✅ |
| R | Campaign analytics — send/open by festival/type/segment/hour + category + video-vs-photo + A/B results | ✅ Built 2026-08-17 (BUILD-LOG §47) |
| S | A/B testing — per-variant product sets + stagger + variant stats + two-proportion z-test significance | ✅ Built 2026-08-17 (BUILD-LOG §47) |
| E | AI Campaign Assistant | ✅ Built 2026-08-18 (BUILD-LOG §48) — NLP intent → audience/product filters → WhatsApp message template + save-to-campaign |
| I | GST-ready invoicing | ✅ Built 2026-08-18 — PDF generation + HSN mapping |
| P | WhatsApp native catalog sync | ✅ Built 2026-08-18 — extends Meta integration |

> **Scope change 2026-08-17:** **Khata (H)** and **Udhar (O)** removed
> completely — models, enums, routes, and migration sections deleted. No
> khata, no udhar. 11 tables remain.

> **UI (2026-08-17, same-day follow-up):** every growth module now has a
> live mobile screen — growth hub + campaigns + admin festival calendar
> (BUILD-LOG §45) and referrals, promotions, suppliers, showroom
> bookings, inventory alerts, product videos, AI translate (BUILD-LOG
> §46). The hub's "Soon" cards are gone; each card routes to its module.

### 27.3 Data model

Migration `055_growth_engine` (11 tables — the `GROWTH_ENGINE` enum value
and its `plan_features` rows were split into migrations `056`/`057` because
PostgreSQL 55P04 forbids using a newly-added enum value in the same
transaction that adds it): `festivals`, `campaigns`
(`audience_json` = declarative Customer filter spec, `ab_variants` for
A/B), `campaign_sends` (per-customer QUEUED/SENT/OPENED rows),
`promotions` (PERCENT/FIXED, product-restricted or store-wide),
`suppliers` + `supplier_transactions`, `bookings`
(REQUESTED/CONFIRMED/CANCELLED/COMPLETED), `referrals` +
`referral_credits` (PENDING/CREDITED), `product_videos`. Existing-table
additions:
`customers.source` (enum `CustomerLeadSource`, default MANUAL),
`retailers.referral_enabled`/`referral_reward_paise`,
`products.is_unstitched`/`includes_blouse`, `PlanFeatureKey.GROWTH_ENGINE`.

### 27.4 API (all `/v1/growth/*`, retailer auth + `GROWTH_ENGINE` feature gate)

- **Campaigns**: `GET /festivals`; `GET/POST /campaigns`; `GET/PUT/DELETE
  /campaigns/:id`; `POST /campaigns/:id/preview` (audience count + 10
  sample customers); `POST /campaigns/:id/send` (CampaignSend rows →
  WhatsApp Business API when retailer Meta creds + feature enabled, else
  wa.me deep links; A/B variant assignment by cumulative `send_pct`;
  `GET /campaigns/stats` (sends/opens per campaign); `POST
  /reactivation-suggestions` (inactive-customer audience suggestions).
- **Promotions**: CRUD + `POST /promotions/validate` (eligibility +
  discount for a subtotal/product set).
- **Referrals**: `GET/PUT /referrals/settings`; `POST /referrals/codes`;
  `GET /referrals`; `POST /referrals/:id/credit` (manual PENDING →
  CREDITED).
- **Suppliers**: CRUD + `POST /suppliers/:id/transactions`.
- **Bookings**: CRUD with slot-conflict rejection.
- **Inventory**: `GET /inventory-alerts`.
- **Videos**: `POST /products/:id/videos/upload-url` (presigned R2 PUT),
  `POST /products/:id/videos`, `GET /products/:id/videos`, `DELETE
  /videos/:id`.
- **Translate**: `POST /products/:id/descriptions` (Claude-generated
  regional-language description).

### 27.5 Public routes (no auth)

- `GET /public/referrals/:code` — landing data + click increment.
- `POST /public/referrals/:code/signup` — consent-gated lead capture
  (`source: REFERRAL`, sha256 phone hash).
- `POST /public/retailers/:slug/bookings` — self-service try-on slot
  booking (conflict-checked; no consent gate — service request).

### 27.6 Acceptance criteria

- Every growth endpoint requires retailer auth and the `GROWTH_ENGINE`
  feature (F-010) — 403/feature-unavailable otherwise
- Campaign send respects customer consent (`consent_given` only) and
  never re-sends an already-SENT campaign
- All money fields are paise (Int), consistent with the rest of the
  platform
- Public lead-capture and booking endpoints validate Indian phone format
  and require explicit consent where contact is captured
- Product videos exposed on the public product payload alongside photos

### 27.7 Not done / next

- Per-route tests for the growth suite; migration `055_growth_engine`
  (`056`/`057` for the enum value + plan-feature rows) must be applied
  before any live data (Supabase SQL Editor / `prisma migrate deploy`) —
  **not yet applied**
- Out of scope: E (AI Campaign Assistant — needs Fashion DNA), I (GST
  invoicing), P (WhatsApp native catalog)
- Future work (documented on-screen): M native in-app mic (needs a dev
  build — voice currently via keyboard dictation) + PWA/retailer UI
  language toggle; R wedding-vs-daily-wear seasonal dashboards; S
  auto-built per-variant collection links (needs a hidden-collection
  status so they don't hijack the ACTIVE storefront)

**UI follow-up (2026-08-17, same day):** mobile growth hub (`/growth`,
entry from the home-tab **Growth Tools** quick action) + full campaigns
UI (list with type filters, create/edit form with festival picker,
placeholder chips, A/B editor, audience builder; detail screen with
live audience-count preview, send → WhatsApp API or wa.me manual links,
open-rate stats, delete) + admin festival calendar (`/v1/admin/festivals`
CRUD, audit-logged, soft delete; `/admin/festivals` web page with
add/edit modal + status badges). 11 admin-festivals tests; API/mobile/web
tsc clean, 508/508 API tests.

**Remaining 7 module UIs (2026-08-17, same day, BUILD-LOG §46):**
referrals (settings/codes/credit ledger), promotions (CRUD + form
modal), suppliers (list/form/detail with ORDER/PAYMENT ledger), showroom
bookings (status filters + form modal + status transitions), inventory
alerts (kind-grouped signal cards), product videos (gallery picker →
presigned upload → register/set-main/delete), AI translate (product
picker + 7 language chips → Claude description). Mobile `tsc --noEmit`
clean.

---

## 28. F-033 Ken Burns Auto-Video + Video Social Posting — ✅ BUILT 2026-08-19

**Written 2026-08-19 on user request** ("scope the Ken Burns + video-post
feature first ... then start building"). Two small, independent slices —
both pure reuse of infra that already exists, no new dependency, no new
paid API. Roadmap slot: `docs/PLAN.md` (post F-031). CLAUDE.md index #28
("Multi-Photo Ken Burns Effect") is this feature.

### 28.1 Problem

Q (Video Product Support, already built) gives retailers a place to upload
clips, but most won't ever film one — they only have the product *photos*
they already uploaded via F-001. A pan/zoom slideshow stitched from those
existing photos is a free, good-enough video for the ones who never film
anything. Separately, F-031 (social publishing) can only ever post a photo
today — once a product has a video (uploaded or Ken-Burns-generated),
Facebook should get the more engaging video post instead.

### 28.2 Scope

**Slice 1 — Ken Burns auto-video (server-side, ffmpeg):**
- Trigger: on-demand "Generate from photos" button on the existing Q video
  screen (`apps/mobile/app/growth/videos.tsx`), shown when the product has
  ≥2 photos and <3 videos (the existing cap). No automatic/background
  generation for every product — that's speculative load or product decisions
  not needed for what's asked.
- Pipeline: reuse the exact ffmpeg `execFile` pattern already in
  `apps/api/src/jobs/extract-spin-frames.ts` — zoompan (Ken Burns pan/zoom)
  per photo + xfade crossfade between them, up to 5 primary-ordered photos,
  ~2s per photo, output one MP4.
- Storage: reuse `R2_PATHS.productVideo()` (already generic) and the
  existing `ProductVideo` model — add one column, `source` enum
  (`UPLOAD` default | `KEN_BURNS`), so the UI can badge/distinguish a
  generated clip from a retailer-filmed one. No new table.
- Job: reuse the existing `maintenanceQueue`/`maintenanceWorker` dispatch
  (`apps/api/src/jobs/index.ts`) — one new `case` (mirrors the
  `admin-tryon` on-demand pattern), not a new BullMQ Queue/Worker.
- Route: one new endpoint on the existing growth-videos router
  (`apps/api/src/routes/growth/growth-videos.ts`), same `GROWTH_ENGINE`
  feature gate and 3-video cap the upload route already enforces.

**Slice 2 — Video post on F-031 (Facebook):**
- Add `publishVideoPost()` to `apps/api/src/lib/meta-graph.ts` — same shape
  as the existing `publishPhotoPost()`, POSTs to the Page's `videos` edge
  (`file_url` param) instead of `photos`.
- Wire into `retailers-social.ts`'s `SINGLE_PRODUCT` publish branch: select
  the product's main video alongside its main photo; if a video exists,
  post video, else fall back to the existing photo post. No API contract
  change — same endpoint, same request shape, purely which asset it picks.

### 28.3 Explicitly NOT doing

- ❌ No AI video-generation API (Seedance/Kling/Wan — that's F-032 Phase B,
  a different, paid-add-on feature). Ken Burns is a deterministic ffmpeg
  slideshow, not model-generated motion.
- ❌ No automatic background generation for every product on upload —
  on-demand button only, until retailers actually ask for automatic.
  (ponytail: raise this rung if the button goes unused and retailers ask
  for it to just happen.)
- ❌ No new queue/worker/table — see reuse list above.
- ❌ No Instagram video posting (Instagram isn't wired into F-031 yet at
  all, still Facebook-only — out of scope here same as the rest of F-031).

### 28.4 Acceptance criteria

- Retailer with ≥2 product photos and no video taps "Generate from photos"
  → within the maintenance worker's normal turnaround, a ≤15s MP4 appears
  in the product's video list, marked main if it's the first video.
- Generated video plays in the collection link / storefront exactly like
  an uploaded one (same `ProductVideo` row shape, same public URL).
- Posting a product with a video (uploaded or generated) to a connected
  Facebook Page publishes a video post, not a photo post; products with no
  video still post as a photo, unchanged from today.

### 28.5 Complexity estimate

Half a day: migration (1 column) + job (reuses ffmpeg pattern verbatim) +
1 route + 1 mobile button (Slice 1); under an hour for Slice 2 (one new
Graph API function + a 2-line branch in an existing route).

---

## 29. Partner Network Manager (Marketing & Sales Enablement) — 🔴 NOT WIRED (backend exists, schema currently broken)

**Written 2026-08-20** following `docs/marketing/WIRING-AUDIT-2026-08-20.md`, which
found the 10 features in `docs/marketing/IMPLEMENTATION-STATUS.md` were built as
disconnected `services/*` stubs, unreachable from `apps/web` (admin) or
`apps/mobile`. Partner Network Manager was the one exception with a real
`apps/api` route — this section scopes what's left to actually ship it. Full
spec source: `docs/marketing/partner-network-manager.md`,
`docs/marketing/marketing-sales-enablement-overview.md` §1 "Community
Partnerships".

### 29.1 Problem

Retailers acquire customers through informal partnerships with local salons,
tailors, and stylists (e.g. a salon refers a bridal-wear customer). Today
there's no way to track that referral, calculate a commission, or pay it out
— it's word-of-mouth with no system behind it.

### 29.2 What already exists (backend only, do not rebuild)

`apps/api/src/routes/retailers/retailers-partners/index.ts` — full CRUD,
already registered in `retailers.ts` (`server.register(retailersPartnersRoutes)`):
- `GET/POST/PUT/DELETE /retailers/me/partners` — partner CRUD (salon/tailor/
  stylist/makeup-artist/other), auto-generated referral code, soft-delete
  (`is_active`).
- `GET /retailers/me/partners/:id/referrals` — referrals for one partner,
  with customer + order detail.
- `POST /retailers/me/partners/referrals/:id/pay` — mark a commission paid.
- `GET/POST/PUT/DELETE /retailers/me/partners/events` — co-hosted events
  (e.g. "Styling Sunday"), with discount code/amount.
- Every write records an `AuditLog` row. Route-level ownership checks
  (`retailer_id` match) throughout.

`packages/db/prisma/schema.prisma` has `Partner`, `PartnerReferral`,
`PartnerEvent` models (~line 1944) and a `PartnerType` enum — **but the
schema is currently invalid** (see 29.3), so none of this has ever been
migrated or generated.

### 29.3 What was broken (now fixed ✅)

> **Status 2026-08-20:** All 4 issues below are resolved. Schema validates, migration 066 exists, `PARTNER_NETWORK` is in `PlanFeatureKey`, mobile screen is complete (358 lines). API and mobile `tsc --noEmit` clean.

1. ~~**Schema doesn't compile.**~~ ✅ Fixed — enums are top-level declarations.
2. ~~**No migration exists.**~~ ✅ Migration 066 exists (`066_incentive_engine_and_partner_network`).
3. ~~**`PARTNER_NETWORK` not in `PlanFeatureKey`.**~~ ✅ Added (line 147).
4. ~~**No admin UI, no mobile UI.**~~ ✅ Mobile screen built (`apps/mobile/app/growth/partners.tsx` — 358 lines: list + create modal + partner cards).

### 29.4 Design — fix path

**Schema fix (must land before anything else, blocks all four remaining
steps):**
- Replace the two inline `Enum { }` blocks with top-level enums —
  `CommissionType { FIXED_AMOUNT PERCENTAGE_OF_SALE }` and
  `PartnerReferralStatus { PENDING PAID CANCELLED }` — referenced by name,
  same pattern as the existing `PartnerType`.
- Fix the stray `\ Optional: track what was purchased` line above
  `order_id` in `PartnerReferral` (invalid comment syntax, should be `//`).
- Re-run `npx prisma validate` clean before writing the migration.

**Feature gate (follow the `GROWTH_ENGINE`/`WHATSAPP_CATALOG_SYNC` split
pattern — PostgreSQL 55P04 forbids using a freshly-added enum value in the
same transaction it was added in, see migrations 055/056/057):**
- Migration N: add `PARTNER_NETWORK` to `PlanFeatureKey`.
- Migration N+1: insert the `partners`/`partner_referrals`/`partner_events`
  table creation (can ride with the enum-add migration or its own — tables
  don't have the same-transaction restriction, only the enum value does).
- Migration N+2: insert `PlanFeature` rows gating `PARTNER_NETWORK` per plan
  (decide which plans get it — Growth/Pro, consistent with how other B2B
  growth features are gated, not Starter).

**Admin:** no new admin page needed for MVP — the existing generic
`apps/web/src/app/admin/plan-features/` grid already handles enabling/
disabling any `PlanFeatureKey` per plan once the enum value exists. Adding a
dedicated admin partner-directory view is speculative until a retailer asks
for cross-retailer partner visibility — skip it.

**Mobile (new, this is the actual gap):** one new screen,
`apps/mobile/app/growth/partners.tsx`, mirroring the existing
`apps/mobile/app/growth/videos.tsx` structure — list partners, add/edit
partner (name, type, contact, commission %), tap into a partner to see its
referrals + "mark paid" button, plus an Events tab/section for co-hosted
event CRUD. Add the client functions to `apps/mobile/src/lib/api/growth.ts`
(same file every other growth screen already uses) — not a new API client
file.

### 29.5 Acceptance Criteria

- `npx prisma validate` passes clean; `db:generate` succeeds for the whole
  monorepo.
- Retailer on a plan with `PARTNER_NETWORK` enabled can add a partner from
  the mobile app, sees the generated referral code, and can view/mark-paid
  referrals and manage events — full loop, no direct API calls needed.
- Retailer on a plan without the feature sees it gated the same way
  `GROWTH_ENGINE` features are gated elsewhere (not a broken screen).
- Admin can toggle `PARTNER_NETWORK` per plan from the existing
  plan-features grid, no code change needed to adjust which plans get it.

### 29.6 Complexity estimate

Schema fix + 3 migrations: under an hour (small, mechanical). Mobile screen
+ API client wiring: half a day, reusing the growth-screen pattern
end-to-end. No new admin page. No new backend service — the route already
exists and just needs a working schema under it.

---

## 30. F-034 AI Image→Video for Social Promo (Reels / Shorts / Feed) — 🧪 PHASE 1 BUILT (admin bench); Phase 2 (retailer) 🟨 BUILT, OFF

**Status 2026-11-18:** Phase 2 is built and merged (T1–T7c, PRs #309–#317); `docs/tasks/pending/ai-promo-video.md` wins over this section's Phase 2 detail. Off: all `video_models` disabled, no `plan_video_models` / `AI_VIDEO` `plan_limits` rows, no real Fal or Instagram call, Meta App Review pending. The 2026-09-03 text below is history.

**Status 2026-09-03:** Phase 1 (admin test bench) is built — tasks 1–4 of
`docs/tasks/ai-photo-generation.md` §7 (commits `17fe997`, `f57479c`) plus the task-6.1
admin addon-pack surface (migration `089_resource_packs`, applied; `47748a4`).
**The owner decided 2026-09-03 to keep this feature ADMIN-TEST-ONLY for now** — the
retailer mobile screen, queue/job, FB/IG publish and quota wiring (tasks 5–9) are
🔴 hard-deferred until the bench is tested properly and the owner says go. Nothing
retailer-facing ships from this spec yet; see `docs/tasks/ai-photo-generation.md` §7.4–§7.5
for the deferred checklist (that draft's migration numbers 090/091 are now taken by the
`resource_packs` migration and the applied 090–092 social-composer set — renumber to ≥106 before building it).

**Written 2026-09-02 on user request.** Supersedes **F-032 Phase B**
(§24.4 / §24.7 "Product video") — same idea, but concrete decisions locked:
**credit-pack billing** (not per-clip Razorpay charges), **social-first**
framing (YouTube channel + Instagram + Facebook), and the **Fal.ai
image-to-video model set** below. This is a distinct feature from **F-033**
(§28), which is a deterministic ffmpeg pan/zoom slideshow with no AI and no
per-clip cost — F-034 is model-generated motion (garment drapes, fabric
sways, model turns, camera dolly) and has a real per-clip API cost.

### 30.1 Problem

Retailers need short video content for Instagram Reels, YouTube Shorts, and
Facebook feed to promote products — the format that actually gets reach on
those platforms. Most retailers have product *photos* (from F-001) but never
film video. F-033 Ken Burns covers the "no budget, good enough" case with a
photo slideshow; F-034 covers the retailer who wants a **real moving clip**
of the garment — fabric motion, a model turning, a slow push-in — that looks
like a brand ad, not a slideshow. This is a paid feature: the API cost per
clip is ₹13–90 depending on model, so it must be metered and charged.

### 30.2 Decisions (user-confirmed 2026-09-02)

- **Billing = credit pack, not per-video micro-payments.** A retailer paying
  ₹20–30 per clip via Razorpay 50 times a month = per-transaction fee bleed
  (~2%/txn) + checkout friction. Instead: monthly plan quota + **overage
  credit packs** ("20 videos / ₹599", "50 videos / ₹1,299") — one Razorpay
  payment, reuses the F-010 `quota_addon_purchases` + `/billing/addon-checkout`
  pack machinery that AI tagging and F-032 studio shoots already use.
- **Effective price ~₹30–50/video**, set per pack off the worst-case model
  cost + margin. ₹20–30 effective only if the tier is locked to a cheap
  model (Seedance/WAN standard) and run as a growth loss-leader.
- **Model quality by plan tier** — Starter overage uses a budget model,
  Pro tier can use Kling Pro / Luma. Admin sets the model per tier (reuse the
  F-023 AI Provider Registry pattern — a `video` provider kind).
- **Social scope Phase 1 = Facebook + Instagram** (reuse F-031 / F-033
  Slice 2 video-post path). **YouTube upload is Phase 2** — it's a whole new
  OAuth provider (channel connect, resumable upload, token storage), not in
  F-031. Phase 1 gives the retailer the finished 9:16 / 16:9 file to upload
  to YouTube themselves.
- **Motion styles are admin-curated, not free text** — same as F-032 studio
  styles. Reuse the `studio_styles` table with a `kind` column
  (`IMAGE` | `VIDEO`), or a parallel `video_styles` table if the columns
  diverge too much. Each style = a motion prompt + default aspect + allowed
  plan tiers + sample-output thumbnail.

### 30.3 Models (Fal.ai, same `FAL_API_KEY` as F-032, different endpoints)

`apps/api/src/lib/fal-client.ts::runFalTask()` is already a generic
submit + queue-poll + result helper — video needs a small variant because
the result field is `video.url`, not `images[]`.

| Model | Fal endpoint (approx) | ~Cost / 5s clip | Tier |
|---|---|---|---|
| **Seedance** (ByteDance) | `fal-ai/bytedance/seedance/v1/lite/image-to-video` | ₹13–34 | Starter overage / budget |
| **WAN 2.x** (Alibaba) | `fal-ai/wan/v2.2/image-to-video` | ₹15–34 | Starter / Growth |
| **Kling 1.6 std** | `fal-ai/kling-video/v1.6/standard/image-to-video` | ₹21–30 | Growth default |
| **Kling Pro / 2.x** | `fal-ai/kling-video/v2/master/image-to-video` | ₹42–85 | Pro |
| **Luma Ray 2** | `fal-ai/luma-dream-machine/ray-2/image-to-video` | ₹40–170 | Pro / premium |

Cost figures are indicative (late-2026, ~5s clips) — confirm live pricing at
integration time and store the per-call cost in the provider registry so the
credit-pack math stays accurate when Fal changes prices.

### 30.4 Scope

**Phase 1 — generate + save + FB/IG post:**
- "Make promo video" button on product detail (`apps/mobile/app/product/[id].tsx`)
  and/or the growth videos screen (`apps/mobile/app/growth/videos.tsx`) —
  shown when the product has ≥1 photo and is under the 3-video cap.
- Picker: motion style (curated) + aspect (**9:16** Reels/Shorts, **16:9**
  YouTube landscape, **1:1** / **4:5** feed). Style list plan-filtered.
- Async: `POST /v1/products/:id/videos/ai-generate` → 202 + `job_id`;
  BullMQ job calls `generateImageToVideo(mainPhotoUrl, { model, motionPrompt,
  aspect, seconds })` → poll → SSRF-safe download → ffmpeg trim/crop to the
  chosen aspect (ffmpeg already in the image, pattern from
  `jobs/extract-spin-frames.ts` / F-033) → `uploadBuffer(key, buf,
  'video/mp4')` → write a `ProductVideo` row with `source = 'AI_GEN'`
  (extends the F-033 `source` enum: `UPLOAD` | `KEN_BURNS` | `AI_GEN`).
- `GET .../videos/ai-generate/status?job_id=` + `GET .../videos/ai-generate/quota`
  — copy `apps/api/src/routes/products/products-studio.ts` verbatim.
- Quota: new `QuotaResourceType.AI_VIDEO` + `plan_limits` rows + admin
  plan-limits row + credit pack SKUs. Migration.
- Result UI: preview, save to gallery (`expo-media-library`, already used),
  "Post to Facebook / Instagram" → reuse F-033 Slice 2 `publishVideoPost()`
  (extend to the IG `media` → `media_publish` video flow).

**Phase 2 — in-app YouTube:**
- YouTube Data API v3 OAuth (channel connect, encrypted token via F-012),
  resumable upload, title/description/tags from the product + campaign copy,
  privacy = `public` or `unlisted`. Separate build, own estimate.

### 30.5 Reuses existing infra (verified)

- `fal-client.ts::runFalTask()` — generic Fal submit/poll (video result-field
  variant is the only new bit)
- `studio-shoot.ts` job + Redis job-status + poll-endpoint + `downloadCompressAndUpload` pattern (F-032)
- F-010 quota + `quota_addon_purchases` + `/billing/addon-checkout` credit packs
- F-023 AI Provider Registry — add a `video` provider kind, per-tier model + per-call cost
- F-033 `ProductVideo.source` enum + `R2_PATHS.productVideo()` + `publishVideoPost()`
- ffmpeg `execFile` pattern (`jobs/extract-spin-frames.ts`)
- F-032 `studio_styles` admin CRUD + plan-tier assignment + thumbnail upload
- Mobile studio-shoot screen (`ProductStudioModal`) — copy for the video picker

### 30.6 Credit-pack economics

| Pack | Price | Effective ₹/video | Covers model up to |
|---|---|---|---|
| Included in plan | — | — | Starter 3/mo, Growth 12/mo, Pro 40/mo (admin-tunable) |
| Small pack | ₹599 | ~₹30 / 20 videos | Seedance / WAN / Kling std |
| Large pack | ₹1,299 | ~₹26 / 50 videos | Seedance / WAN / Kling std |
| Pro pack | ₹1,999 | ~₹40 / 50 videos | Kling Pro / Luma |

Margin rule: pack price ≥ (worst-case model cost for that tier × count) ×
1.4, after Razorpay's ~2% txn fee and R2 egress. If a tier's model cost rises
above the pack's break-even, bump the pack price or downgrade the tier's
model — don't eat the loss silently.

### 30.7 Explicitly NOT doing

- ❌ Per-clip Razorpay checkout — credit packs only (see §30.2).
- ❌ Free-text motion prompts for retailers — curated styles only.
- ❌ Self-hosted video GPU — API-only until volume proves a GPU box cheaper
  (same call as F-032 Phase B's deferred Wan self-host).
- ❌ In-app YouTube upload in Phase 1 — retailer uploads the file manually.
- ❌ Clips longer than ~8s — cost scales with length and these models warp
  fabric/faces more the longer they run.
- ❌ Treating the output as a catalog-accurate asset — it's a promo mood clip.
  Keep the original photo + a still as the product's primary media.

### 30.8 Risks

1. **Fabric/face warping on motion** — worse than the F-032 studio-shoot
   "changed the product" risk. Print smears, embroidery shimmers, model face
   morphs. Mitigate: 5s clips, subtle camera moves, curated styles, per-model
   QA before enabling a style for a tier.
2. **Cost drift** — Fal repricing breaks the pack margin. Store per-call cost
   in the provider registry; alert if a tier goes underwater.
3. **Platform policy** — IG/FB/YouTube AI-content labelling rules evolve;
   surface an "AI-generated" disclosure toggle on the post composer.
4. **Moderation** — rely on Fal's `nsfw_filter` / safety checker; log the
   input photo + style for any flagged generation.

### 30.9 Acceptance criteria (Phase 1)

- Retailer taps "Make promo video" on a product with a photo → picks a motion
  style + aspect → within the job worker's turnaround, a ≤8s MP4 in the chosen
  aspect appears in the product's video list, `source = 'AI_GEN'`.
- Generation is gated by `AI_VIDEO` quota; hitting the limit shows the
  credit-pack buy sheet (reuse the F-032 credits banner), and a completed
  pack purchase clears the gate.
- The clip preserves the garment's colour and pattern well enough to publish
  (per-style QA sign-off, not an automated check).
- Original photo + a poster still remain the product's primary media.
- "Post to Facebook / Instagram" publishes the video via the F-031 path;
  products with no AI video are unaffected.
- Per-generation cost recorded per retailer (reuse `AiUsageLog`) with the
  model used, so the credit-pack margin is auditable.

### 30.10 Complexity estimate

**Phase 1 (Facebook + Instagram): ~1.5–2 weeks.**

| Piece | Est. |
|---|---|
| `fal-client.ts` `generateImageToVideo()` + video result-field variant | 0.5 d |
| Video R2 path — SSRF fetch, larger buffer cap, ffmpeg trim/aspect-crop | 1–1.5 d |
| BullMQ job + 3 routes (generate / status / quota) — copy `products-studio.ts` | 1.5 d |
| `AI_VIDEO` quota + `plan_limits` rows + credit-pack SKUs + migration | 0.5–1 d |
| Admin motion-style CRUD (`studio_styles` + `kind`, or `video_styles`) | 0.5–1 d |
| Mobile picker screen + api-client methods + preview/save | 1.5 d |
| FB/IG video-post wiring (extend F-033 Slice 2 + IG video flow) | 0.5–1 d |
| Aspect/format polish, error states, per-model QA, tests, review | 1–2 d |

**Phase 2 (in-app YouTube upload): +2–3 days** — YouTube Data API OAuth,
resumable upload, channel-connect UI, encrypted token storage.

### 30.11 Build status

Phase 1 started on user go (2026-09-03, tasks 1–4 + task-6.1 admin addon-pack
surface — see §30 header note). **Phase 2 (retailer integration) is hard-deferred
2026-09-03 on owner decision: this feature is admin-test-only until the bench is
signed off.** The F-010 credit-pack path and F-032 studio-shoot job infra are both
live, so the retailer work is integration, not new architecture — it just waits
for the go signal.

---

## 31. F-035 Kanchuki-Managed WhatsApp Sending (Meta Tech Provider + Embedded Signup) — 🔴 PLANNED, POST-LAUNCH

**Written 2026-09-08 on user request.** Full dev spec, task list, skills, and
testing plan: **`docs/tasks/whatsapp-embedded-signup-managed-sending.md`**.

### 31.1 Problem

Collection bulk-share and reactivation campaigns can already send one WhatsApp
message to every selected customer in one call
(`POST /v1/collections/:id/bulk-send`, `growth-campaigns-send.ts`) — but **only if
the retailer has manually pasted a Meta `phone_number_id`, access token, and an
approved template name** into Settings (`PATCH /v1/retailers/me/whatsapp-api`).
Almost no SMB retailer can do that. Without it the app falls back to `wa.me` deep
links, which open **one chat at a time** (an Android/WhatsApp limitation — there is
no fan-out deep link). So "share this collection to all 40 customers" is 40 taps.

### 31.2 Decision (owner, 2026-09-08) — Model A

Kanchuki registers as a **Meta Tech Provider**. The retailer taps **"Connect
WhatsApp"**, completes a ~3-minute **Embedded Signup** Facebook popup, and gets
**their own** WhatsApp Business Account + number. Kanchuki exchanges the returned
code for a long-lived system-user token, subscribes its app to that WABA's
webhooks, registers the number, submits the default message templates, and stores
the token — then the **existing** send code paths work unchanged.

**Rejected: one shared Kanchuki number for all retailers.** Meta policy treats a
WABA as one business; sending unrelated third-party shops' catalogs from Kanchuki's
number risks template rejection and a number-wide ban, and every customer would see
"Kanchuki" instead of their local shop. This is also the pattern every competitor
(Wati, AiSensy, Interakt) uses.

### 31.3 Scope summary

- **Meta prerequisites (owner, 4–8 wk calendar):** Business Verification, WhatsApp
  product on a (probably dedicated) Meta App, Tech Provider status, App Review for
  `whatsapp_business_messaging` + `whatsapp_business_management`, an Embedded Signup
  `config_id`, an app-level webhook subscription.
- **Schema:** migration adds nullable `Retailer` columns (`whatsapp_waba_id`,
  `whatsapp_business_id`, `whatsapp_api_token_type`, `whatsapp_display_number`,
  `whatsapp_verified_name`, `whatsapp_quality_rating`,
  `whatsapp_messaging_limit_tier`, `whatsapp_api_token_expires_at`) + a new
  `whatsapp_template` table (per-retailer template status) with RLS. Existing
  manual-config retailers backfilled `token_type='manual'`, nothing breaks.
- **Security:** `whatsapp_api_access_token` moves to **encrypted-at-rest** (reuse
  F-012 key); a `getDecryptedWhatsAppToken()` accessor; token never logged or
  returned in any response.
- **API:** `retailers-whatsapp-embedded.ts` — `GET …/start`,
  `POST …/whatsapp-embedded-signup` (the code→token→provision callback, idempotent),
  `…/whatsapp-templates/:name/resubmit`; extend `GET/DELETE …/whatsapp-api`;
  `webhooks/whatsapp.ts` (HMAC-verified `message_template_status_update` /
  `account_update` / `statuses`). Extract a shared `lib/whatsapp-cloud.ts` (drops
  the inline `fetch` in bulk-send / campaign-send).
- **Web:** `apps/web` `/whatsapp/embedded-signup` page hosts the FB JS SDK popup
  (RN can't run it), captures the `code` + `WA_EMBEDDED_SIGNUP` event, POSTs to the
  API, deep-links back to `kanchuki://settings/whatsapp?connected=1`.
- **Mobile:** replace the 4-field form in `settings/social.tsx` with a one-tap
  "Connect WhatsApp Business" button + connected state (verified name, number,
  quality dot, template chips) + a "More options → enter manually" fallback. The
  collection share sheet and campaign screens need **no change** — `apiConfigured`
  already flips to `true` once the columns are set.
- **Admin:** per-retailer WhatsApp panel + cross-retailer health list (RED quality,
  rejected templates, `PENDING_DELETION`) + force-resubmit / force-disconnect.
- **Billing (open — D-2):** either each retailer adds a payment method to their WABA
  (Meta bills them) or Kanchuki bills centrally (OBO) and passes through
  ₹0.38/conversation + margin via a plan allowance / credit pack + a new
  `WHATSAPP_CONVERSATIONS` `QuotaResourceType` (F-010 pattern) with a per-tier
  daily cap. CLAUDE.md pricing already assumes passthrough.

### 31.4 Acceptance criteria

- A retailer with a fresh Meta account connects WhatsApp end-to-end from inside the
  app in under 5 minutes, with no copy-paste of IDs or tokens.
- After connecting, "Share collection → Select all → Send" delivers to every
  selected customer from the retailer's own number / verified name, and returns
  `{ sent, failed_count }`.
- Template status (PENDING / APPROVED / REJECTED) is visible to the retailer and in
  admin; a rejected template can be re-submitted.
- Disconnect fully removes the app's webhook subscription and nulls the stored
  credentials; an `auditLog` row is written for connect, every send path, and
  disconnect.
- Existing manual-credential retailers keep working with zero changes.
- Per-tier daily conversation cap is enforced (hard stop + remaining count shown in
  the share sheet).

### 31.5 Not doing (F-035)

Two-way WhatsApp inbox in the app; WhatsApp Flows / interactive buttons /
carousels; scheduled or drip campaigns (F-035 is one-shot sends); auto-migrating a
retailer's personal WhatsApp number into a WABA (support-assisted manual path
only).

---

## 32. F-036 Customer PWA — Home-Screen Icon, Visited-Store List & Push Notifications — 🟨 PHASE A ✅ BUILT; PHASE B 🟨 BUILT (NOT LIVE); PHASES C–D 🔴 PLANNED

**Phase A built 2026-09-17** — see §32.7. **Phase B (Android-first web push) built
2026-10-25** on branch `feat/f-036-web-push` — migration `138`, not live until the owner
applies it and sets VAPID keys; detail in the spec's Phase B build note. Phases C (iOS
parity) and D (consent/mute UI + retailer visibility) are not started.

**Written 2026-09-17 on owner request.** Full research, technical mechanics,
platform limitations, and precedent analysis:
**`docs/tasks/pending/customer-pwa-push-notifications.md`**. Builds directly
on the identity/consent architecture in `docs/customer/customer-qr-identity-solution.md`
("Shopper Passport" — `CustomerAccount`/`CustomerStoreVisit`, partially built via
migrations `079_passport_core`, `080_passport_preferences`,
`081_passport_personalization_toggle`).

### 32.1 Problem

Customers who scan a QR at a boutique verify by phone+OTP today but have no
persistent, app-like way back into the stores they've visited — no icon, no list of
"my boutiques." Retailers can only reach a customer about new stock or a new
collection by manually sending a WhatsApp link — nothing happens automatically when
a product is uploaded or a collection is published.

### 32.2 Decision

Ship as a **PWA (installable, home-screen-icon web app)** — no native app, no app
store. Two independent halves:

1. **Store directory + install icon** — a `/my-stores` page listing every
   `CustomerStoreVisit` for the signed-in passport, tap-through to that store's
   existing catalog exactly as today; `manifest.json` `start_url` points here
   instead of the marketing home page so the installed icon opens straight to it.
2. **Web Push notifications** — standard Web Push (VAPID + `web-push`, no SaaS
   cost) fired on the existing product-create and collection-publish events, sent
   only to customers with a verified passport who visited/consented to that
   specific retailer. **WhatsApp share stays exactly as-is** — push is an
   additive, free channel for routine updates, not a replacement (push engagement
   is materially lower than WhatsApp's — see task doc §11).

### 32.3 Scope summary

- **DB:** new `PushSubscription` model (customer_account_id, retailer_id,
  endpoint, keys) with RLS from day one.
- **API:** `POST/DELETE /v1/public/passport/push/{subscribe,unsubscribe}`; a
  send job hooked into the existing product-create / collection-publish code
  paths, respecting per-store mute + the passport doc's 2/week/store frequency
  cap.
- **Web:** `/my-stores` page; `push` event handler added to
  `apps/web/public/sw.js` (currently precache-only, no push handling); Android
  install-prompt CTA (`beforeinstallprompt`); iOS "Add to Home Screen" banner
  enforced **before** requesting notification permission (Apple requires the
  PWA be installed first — Safari 16.4+, a plain tab cannot receive push at
  all); notification settings (master + per-store mute) added to the existing
  `/my-profile` page.
- **Consent:** reuses the passport doc's existing per-store, unticked,
  affirmative-opt-in consent pattern and `ConsentEvent` audit log — no new
  compliance surface. Anonymous "just browsing" visitors are not push-eligible
  until they verify, same as today's WhatsApp-consent gating.

### 32.4 Roadmap (task doc §8)

| Phase | Deliverable |
|---|---|
| A | `/my-stores` list + install-icon CTA (no push yet) |
| B | Push infra (Android-first): `PushSubscription`, VAPID, service-worker handler, wired to product/collection publish events |
| C | iOS parity: enforced "Add to Home Screen" banner ahead of the permission prompt |
| D | Consent/mute UI on `/my-profile`; aggregate-only subscriber counts surfaced to retailers |

### 32.5 Acceptance criteria

- A customer with a verified passport sees `/my-stores` listing every retailer
  they've visited, each tapping through to the live catalog.
- Installing the PWA opens directly to `/my-stores` (or a single store if only
  one has been visited).
- A retailer's new product or new collection triggers a push notification only
  to customers who (a) hold a verified passport, (b) have visited/consented to
  that retailer, and (c) have not muted that store or exceeded the frequency
  cap.
- Turning off notifications (master or per-store) on `/my-profile` stops all
  future sends for that scope, audited via `ConsentEvent`.
- WhatsApp collection/catalog share continues to work with zero behavior
  change.

### 32.6 Not doing (F-036 v1)

Replacing WhatsApp as the primary retailer-to-customer channel; push for
customers without a verified passport; native app / app-store distribution;
push delivery-guarantee SLAs (Web Push is best-effort, same as every other
implementation of it).

### 32.7 Phase A — ✅ BUILT 2026-09-17

Full build detail: `docs/BUILD-LOG.md` §2026-09-17.

**Shipped.** `/my-stores` lists every `CustomerStoreVisit` for the signed-in
passport, newest first, each row tapping through to the store's existing
`/{public_slug}` catalog. `public_slug` was added to the passport-stores API
select so a row has something to link to. `manifest.json` `start_url` now points
at `/my-stores`, so an installed icon opens the store list instead of the
marketing home page. An install CTA (our own button, not the browser's) appears
at the two moments a visit is confirmed: the returning-shopper passport sheet,
and a non-empty store list.

**`start_url` decision — plain route, not a smart redirect.** The task doc
offered "single-store visitor → straight to that store" as an alternative; that
was **not** taken. The list already renders all three cases (no visits / one row /
many rows), so one code path that has to work regardless beats a second
per-launch branch whose failure modes — landing on the wrong store, or looping
for a zero-visit shopper — are worse than one extra tap in the single-store
case. It is also a one-line manifest change with no server work. Revisit against
real launch data.

**Non-obvious implementation constraint — the install event is captured at
module scope, not in a component effect.** Chrome fires `beforeinstallprompt`
once per page load, before hydration, and both CTA mount points render only
after an async step (the passport lookup, the stores fetch). A listener attached
in an effect therefore missed the event on exactly the visits the CTA exists for
and the button silently never appeared; the listener is now attached when
`lib/install-prompt.ts` enters the client bundle, with an inert
`InstallPromptCapture` in the root layout pulling it into the initial bundle.
`preventDefault()` is consequently called sitewide — intended, since the omnibox
install affordance is unaffected, while a missed event cannot be recovered.

**Verification.** `apps/web` tsc clean + 178/178 tests; `apps/api` tsc clean +
967/967. The startup-capture test was proven to fail with the fix disabled.
`[store]` and `ContactGate` are not in the diff (the tap-through opens the same
page a QR scan does), no WhatsApp/share file is touched, and zero files under
`apps/mobile` changed.

**`return_to` is now consumed (built later the same day).** The guard used to
bounce a visitor without a passport to `/` with `?return_to=` attached and nothing
reading it — and `/` is the retailer-facing marketing page, so an installed-icon
launch with an expired cookie dead-ended with nowhere to enter an OTP. The guard
now sends them to a dedicated **`/login`** route carrying the page they wanted, and
a successful OTP returns them there.

A new route rather than a login form on `/`: `/` is the marketing page for
retailers, so putting customer auth there would change that page's job and bury a
shopper's only way in. This also gives organic visitors a login entry point, which
previously existed nowhere outside a store catalog page. `ContactGate`/`PassportSheet`
are untouched — the shopper never needs a store page to log in, so the returning-
shopper behaviour is preserved by construction.

The target carries the whole intercepted URL — path **and** query string — so a
shopper on `/my-stores?tab=orders` returns there exactly, not to the bare path.

`return_to` is attacker-controllable, so it is validated (`apps/web/src/lib/return-to.ts`)
at both ends of the round trip — rejected classes include protocol-relative
`//host`, any backslash (browsers normalise `\` to `/`), control characters,
schemes (`https:`, `javascript:`, `data:`), missing leading slash, and over-length
input; it is percent-decoded up to 3× before judging, then resolved and required to
stay on our origin. Everything falls back to `/my-stores`. The live suite proves the
round trip in a browser and that a hostile target cannot leave the origin.

Verified live (prod build + Chrome): anonymous `/my-stores` → `/login` → OTP → back
on `/my-stores` signed in (the query string rides along too). Web 242/242, API 967/967 (API untouched). Detail:
`docs/BUILD-LOG.md` §2026-09-17 (later), `docs/tasks/return-to-post-login-redirect.md` §8.

**A state-aware entry point on `/stores` (built later still).** Phase A's `/login`
was reachable only by being *intercepted* by the guard — a shopper had to already
want a guarded page to find it — and nothing in the site acknowledged an existing
passport once one existed. `/stores` now carries the entry point: `Log in` →
`/login` when signed out, the shopper's own name → `/my-stores` when signed in.

It is deliberately **not** in the shared `Navbar`/`Footer`. Those render on every
statically-rendered marketing page, so a session check there would cost *every*
page view — including `/` — one `/api/passport/me` call (the passport cookie is
HttpOnly, so only the API can answer), and would put a customer entry point in the
retailer-facing nav next to "Start Free Trial". `/stores` is the one genuinely
shopper-facing surface. While the session check is in flight the component renders
an inert reserved-height placeholder rather than `Log in`, so a signed-in shopper
is never briefly told they are signed out. Web **249/249**; both states verified
live in Chrome. Detail: `docs/BUILD-LOG.md` §2026-09-17 (later still).

---

## 33. F-037 Customer Engagement Enhancements + Admin Behavior Analytics — 🟨 Phases 1–3 ✅ Built; Phase 4 partly built (2026-09-28)

**Written 2026-09-17 on owner follow-up to F-036.** Current status and detailed
work plan: **`docs/tasks/pending/customer-engagement-analytics.md`**; build history:
`docs/build-log/part-6.md` (F-037 entries dated 2026-09-28/29).

**Phase 1 built 2026-09-18** — `CustomerInteraction` model (migration `100_customer_interaction`,
net-new per §33.1, RLS on/default-deny) + `POST /v1/public/passport/events` now writes
mapped rows (was a stub since the table was dropped) + a `STORE_VISIT` write on the QR
lead-capture path (`public-retailers-leads.ts`), both gated on `profiling_enabled`. Client
beacon wired at the four other capture points: dwell-timed `view` (`ProductDetailSheet`
unmount), `favorite`/`unfavorite` (`CollectionView.toggleFavorite`), `enquiry`
(`CustomerConsentModal.handleContinue`), debounced `search` (`CollectionView`, query +
filters + result_count). API 973/973, web tsc + 279/279 — see BUILD-LOG §2026-09-18.

### 33.1 Schema correction (load-bearing — read before estimating this)

`docs/customer/customer-qr-identity-solution.md` §15.1 claims `CustomerInteraction`
and `CustomerFashionDNA` already exist and only need widening. **They do not.**
Migration `082_remove_unwanted_features` (2026-08-31, one day after that doc was
written) drops both tables plus `store_affinities`. Confirmed live in
`packages/db/prisma/schema.prisma`: the Shopper Passport identity core
(`CustomerAccount`, `CustomerStoreVisit`, `ConsentEvent`, `PassportSession`,
`CustomerRecentlyViewed`, `CustomerWishlistItem`) survived and is live; the
behavioral-tracking tables did not. Treat `CustomerInteraction` as **net-new**,
built directly at `CustomerAccount` scope — do not plan work around "reusing" a
table that no longer exists.

### 33.2 Problem

Two asks: (1) beyond F-036, what increases customer time-on-catalog; (2) how does
admin see, per customer, time spent per store, most-liked products, search
queries, and view history.

### 33.3 Engagement recommendations and current status

The task table and rationale are in `docs/tasks/pending/customer-engagement-analytics.md` §2.
Built storefront items are: store-local “Picked for you” (item 1), recently viewed
(item 2), same-store related products (item 4), real social-proof chips (item 5),
product videos (item 6), prominent size filtering (item 8), and guarded catalog
paging/prefetch (item 9). AI Stylist promotion (item 3) was already built as part
of Customer Profile P2. Ratings/reviews on product cards (item 7) remain planned.

The “Picked for you” feed uses consent-gated interactions scoped to the current
retailer for recognized shoppers and validated current-tab visit IDs for anonymous
shoppers. It does **not** depend on, restore, or rebuild `CustomerFashionDNA` and
uses no cross-store profile signals. Social-proof chips use real aggregates only;
missing values are omitted rather than fabricated. Pagination-time chip refresh
was considered and deliberately not built; see the task spec and BUILD-LOG
§2026-09-29 follow-ups.

**Explicitly not recommending:** 360° spin, Virtual Try-On, purchase-tied loyalty
— all deliberately removed in `chore/remove-unwanted-features`; reintroducing any
for engagement purposes needs its own owner decision, not a side effect of this
feature.

### 33.4 Admin analytics — scope

- **Event capture:** client beacon logging `view` (with real dwell_ms via
  visibility-change/unload timing, not page-load), `search` (query + filters +
  result count), `favorite`/`unfavorite`, `enquiry`, `store_visit` (session
  dwell, entry channel).
- **Storage:** new `CustomerInteraction` model, `CustomerAccount`-scoped, RLS
  from day one. The design calls for 24-month raw retention; a prune job was not
  found in the source scan for this status update and remains to be verified or
  implemented before this retention requirement can be claimed complete.
- **Aggregation:** nightly rollup job — never query the raw table for dashboard
  charts. Computes per store: dwell totals, top-viewed/top-favorited products,
  top search terms **including zero-result searches** (doubles as a catalog-gap
  report), view→favorite→enquiry funnel. Same precompute pattern already
  proposed for the passport doc's `StoreAffinity` (§16.4) — one job serves both.
- **Admin dashboard:** store-level aggregate view (default) using the existing
  Campaign Analytics / Commission Tracker visual pattern; per-customer
  drill-down as an on-demand, `AuditLog`-gated investigation tool, not a default
  browsing screen.
- **Retailer-facing view:** same data, aggregate-only, retailer's own consented
  customers only — retailer isolation rule already locked in passport doc §18.

### 33.5 Privacy

This is profiling under DPDP, same consent umbrella already designed for
personalized recommendations (passport doc §18) — default ON, one-tap off, no
new consent flow needed, just accurate notice copy covering search/view
recording. Per-customer drill-down by admin writes an `AuditLog` row (reuses
F-014), so "who looked at this customer's data" always has an answer.

### 33.6 Roadmap (task doc §6)

| Phase | Deliverable |
|---|---|
| 1 | `CustomerInteraction` model + RLS; consent-gated client beacon (view dwell, search, favorite, enquiry, store_visit) — ✅ Built 2026-09-18 |
| 2 | Nightly aggregation job (dwell totals, top products, search terms + zero-result, funnel) — ✅ Built 2026-09-29 (migration `121`) |
| 3 | Admin dashboard: store-level page + `AuditLog`-gated per-customer drill-down — ✅ Built 2026-09-29 (migration `122` applied and verified live) |
| 4 | Retailer-facing aggregate view — ✅ Built; engagement items 1, 2, 4, 5, 6, 8, 9 — ✅ Built; item 7 (ratings/reviews on product cards) — 🔴 Planned. Separately, raw-event retention/pruning still needs verification or implementation. |

### 33.7 Not doing (F-037 v1)

Reviving the dropped retailer-scoped `CustomerInteraction`/`CustomerFashionDNA`
tables as-is; live dashboard queries against raw interaction rows; fabricated
social-proof numbers; a default admin view that exposes named-customer raw
behavior without an audit trail; any re-introduction of 360°/VTO/loyalty-points
under the engagement banner. The store-local “Picked for you” feed is not a
FashionDNA revival: it is explicitly bounded to the active store and current
shopper signals. No schema change or migration was needed for the two 2026-09-28
storefront batches; item 7 remains the open engagement UI item.

---

## 34. DPDP Notice Update + Right to Nominate — ✅ BUILT 2026-09-20

Source: DPDP founder guide (Sept 2026, 20 points). Most day-to-day duties are scheduled for 13 May 2027 — this is a build-now pass, **pending lawyer review**.

| Guide point | Where |
|---|---|
| 1–3 lawful grounds, legitimate uses, who is responsible | `/privacy` "Why we process your data, and who is responsible"; `/terms` §7 (retailer decides purpose for its customer list, Kanchuki processes) |
| 4 processor contracts, 15 overseas processing | `/privacy` "Third parties" |
| 5, 11 accuracy, access incl. who data was shared with | `/privacy` "Your rights" (30-day response) |
| 6–7 security | `/privacy` "Security" |
| 8 breach notification | `/privacy` "Data breaches"; `/terms` §7 (retailer must report incidents) |
| 9 retention | `/privacy` "Keeping data only as long as needed" |
| 10 children | `/privacy` "Children"; `/terms` §7 |
| 12 grievance | `/privacy` "Grievance officer" — `privacy@kanchuki.app`, 30 days (guide caps the published period at 90) |
| 13 nominate | `/my-profile` Nominee card + migration 108 (see DATABASE.md); `/privacy` "Your rights" |
| 20 Data Protection Board | `/privacy` "Your rights → Complaints"; `/account-deletion` |
| 14, 16–19 Consent Manager, SDF, DPO, DPIA, audit | Not applicable unless notified as an SDF — no page text |

Marketing: FAQ "Is my data protected under India's DPDP Act?"; `/for-customers` safety blurb names the DPDP Act. FAQ prices corrected to ₹4,999 / ₹9,999 / ₹14,999 monthly ex-GST (annual billing was removed 2026-09-01).

**Open:** lawyer review of all wording; migration 108 must be applied from the admin dashboard before the Nominee card works on live.

---

## 35. Retailer Affiliate Referral Program — 🟨 T1–T10 ✅ BUILT (T8 mobile screen deferred to Play-review clearance); migrations 109–114 applied in prod (Supabase SQL Editor) 2026-09-23

Full spec, research and the T1–T10 breakdown: `docs/tasks/referral-program-retailer-affiliate.md`. Build detail: `docs/BUILD-LOG.md` §2026-09-22. Tables: `docs/DATABASE.md` → "Retailer referral / affiliate program".

**What it is:** an existing paying retailer earns a recurring commission for bringing another retailer onto Kanchuki. Retailer → retailer. One shareable code per retailer, one conversion row per referred retailer, and payouts settled in batches.

| Task | Scope | Status |
|---|---|---|
| T1 | Prisma models + migration `109_referral_program` + purge wiring | ✅ Built (migration applied in prod) |
| T2 | Admin settings API (`GET`/`PUT /v1/admin/referral-settings`) + `/admin/referral-settings` screen | ✅ Built |
| T3 | Code namespace (`apps/api/src/lib/referral-codes.ts`) + `GET /v1/retailers/me/referral-code` + reserved-namespace guard on the F-018 staff field | ✅ Built |
| T4 | Signup **capture** — `apps/api/src/lib/referral-conversions.ts`, hooked into the **existing** `PUT /v1/retailers/me` (no mobile change, no new route). Four guards: shape decides the ledger, self-referral refused, one attribution (staff wins), UNIQUE-constraint idempotency with the bonus applied in the same transaction. Also narrowed the settings: `FLAT_DISCOUNT` is refused because nothing in the repo can apply a discount | ✅ Built |
| T5 | **Qualification cron** — `apps/api/src/jobs/referral-qualify.ts` + daily `0 2 * * *` maintenance job. Due `PENDING` conversions → `QUALIFIED` (base snapshotted from `Subscription.amount_inr`, paise) or `CLAWED_BACK`. Compare-and-swap idempotency, per-row failure isolation, no `qualify_days` dependency (the window is stamped at signup by T4 and only enforced here) | ✅ Built |
| T6–T10 | Commission ledger, payout job (T7, cron `30 2 30 * *`), admin monitoring (T9), retailer-facing mobile UI (T8) | T6/T7/T9/T10 ✅ Built; **T8 deferred** — needs `apps/mobile`, blocked on Play Console review |

**Every economic term is data, not a literal.** Commission %, duration, qualification window, referred-side bonus, second tier, payout minimum and cadence all live in the singleton `referral_settings` row and are admin-editable, so pricing changes need no deploy — and no roadmap doc is the source of truth for a number. Same principle as `plan_pricing` (CLAUDE.md §59).

**Deliberately not the removed engine.** The customer-facing "Referral Program Engine" (Sprint Block B, roadmap item C) was dropped by migration 082 — `referrals`, `referral_credits`, `partner_referrals`, the `ReferralCreditStatus` / `PartnerReferralStatus` enums, and `retailers.referral_enabled` / `referral_reward_paise`. None of those identifiers is reused. This program is also **distinct from F-018** (`TeamMember.referral_code` → `retailers.onboarded_by_id`), which attributes an onboarded retailer to an internal marketing agent — separate ledgers, separate actors. Onboarding's existing "Referral Code (Optional)" field belongs to F-018, **not** to this program, and it is the single point where both namespaces arrive — so T3 separated them by code **shape**, since `?ref=` is already used by F-018's own share links (`survey/SurveyForm.tsx`) and lookup order would silently decide which ledger gets paid. Affiliate codes are `KAN-XXXXXX` from an ambiguity-free alphabet; the F-018 field now **refuses** that namespace, and the duplicate `generateReferralCode()` orphan in `growth-helpers.ts` is deleted so there is one generator per namespace.

**Payout terms are validated server-side in three layers** (zod bounds → enum membership → the migration's `CHECK` constraints mirrored against the *merged* state), so an admin cannot put the ledger in an impossible state and an enum value the consuming code does not understand is rejected rather than stored and silently ignored (the RC-027 rule). Only changed fields are written, so resubmitting an untouched form cannot churn a row or trip validation.

**RC-030's 7-table purge gap was found during this build (unrelated to the feature) and is fixed:** all seven bare-`retailer_id` tables are now swept by both purge jobs, six grants added, and a schema-driven completeness test prevents the next one. ⚠ Four of the seven are RLS-protected and `kanchuki_purge` has no `BYPASSRLS`, so those sweeps may affect 0 rows silently until a policy is decided — documented, not guessed.

**T4 — capture, and the three things research changed about it.** The capture point **already shipped**: `referral_code` on `PUT /v1/retailers/me` is F-018's field and already resolves against `TeamMember`, so an affiliate code typed into the existing onboarding field was *arriving at the API and being silently dropped*. T4 adds a second, shape-decided destination to a value that already travels — which is why it needs **no `apps/mobile` change** during the Play Console review. Three spec changes, all owner-decided: the **`?ref=` cookie was not built** (there is no retailer signup form on the web, so it would be a hook with no consumer — RC-025's shape, avoided a second time); the self-referral guard's third check is **impossible** (`Retailer` has no bank-account column, so it checks phone + GSTIN and says so); and **`FLAT_DISCOUNT` was removed from the settings** (selectable since T2, but nothing discounts a Razorpay charge or a GST invoice, so it stored a term that never reaches the store — RC-027 one layer up). No bank-account column means the guard cannot be stronger than it is, and that is documented rather than implied.

**T5 — qualification, and why it is deliberately narrow.** The gate is literally *paid and active through the window*: a soft-deleted store is clawed back, no successful `SubscriptionPayment` stays `PENDING`, and a success **plus** an `ACTIVE` subscription **plus** a live, non-suspended store qualifies. **`is_suspended` and `PAST_DUE` deliberately do NOT claw back** — both are recoverable (F-015 ships an unsuspend, dunning retries cards) while `CLAWED_BACK` is **irreversible**, so writing it on a reversible state would let a temporary suspension end a referral permanently; those rows wait, and the never-paid ones are **counted** in the run summary rather than left invisible. Two orderings are load-bearing with tests that fail if swapped. **`paid_at` is not written here** — it is the referrer's *payout* date (T7), not the date the referred store paid us, and the DB CHECK forbids it on `QUALIFIED`; `commission_accrued` is T6's. **RC-033:** `billing-webhook.ts` maps both `subscription.cancelled` and `subscription.completed` to `CANCELLED`, so "finished its paid term" and "churned" are one row — T5 is the first consumer to decide money on it. The decision is correct either way (a completed subscription is not active), but the audit distinction is lost; the fix is a schema + webhook change in **billing**, so it is recorded and deferred. **Refunds remain unimplemented** — nothing in the repo writes `SubscriptionPayment.status = 'refunded'`, so only the churn half of the clawback exists; a refund check reading a value nothing produces would be a guard that can never fire.

**Open:** nothing in the code path — migrations 109–114 applied (Supabase SQL Editor, 2026-09-23); T8 (mobile Refer & Earn screen) deferred until Play review clears. RazorpayX provisioning (runbook) still owner-side. Before: **no affiliate link earned anything** (T4 writes a `pending` conversion and T5 moves it to `qualified`; nothing **accrues** or **pays** until T6–T7) · the refund half of the clawback · RC-033's billing fix · the `?ref=` cookie capture (only meaningful once a web signup exists) · the super-admin path-list gap on `/v1/admin/referral-settings` (pre-existing, shared with `/v1/admin/commission`).

---

## 38. F-039 Style Match Lite (AI Fit/Style Recommendation) — 🔴 PLANNED, NOT APPROVED

**Written 2026-09-26 on owner request** (scoping the research in §37's sibling doc
`docs/tasks/archived/ai-fit-recommendation-research.md`, dated 2026-09-25). Full
dev spec: **`docs/tasks/pending/style-match-lite.md`**.

### 38.1 Problem

Customers browsing (self or gifting) get stuck comparing 3–5 items and buy fewer
than they shortlisted. Owner asked: is an AI agent for this feasible, can a
customer photo drive fit/style matching, and what actually converts a doubtful
shortlist into a purchase.

### 38.2 Decision — MID tier only; full VTO is not part of F-039

Three tiers were researched (LOW/MID/HIGH). **MID is scoped here**: style quiz
(wired to the backend for the first time — it currently only writes to
`localStorage`, a gap this spec closes) + an optional one-shot selfie → Claude
Vision skin-tone read, narrowing the catalog to 3 curated picks with a stated
reason. **F-039 renders no garment-on-body image, ever.**

**Not in F-039: full virtual try-on (HIGH tier).** This is the VTO feature already
built and deliberately removed 2026-08-31 (migration 082) for cost/accuracy
reasons, made weaker here by the catalog's unstitched/semi-stitched-suit mix (no
fixed "fit" exists pre-tailoring). Reopening it needs a fresh brainstorm + budget
sign-off from the owner, not a silent rebuild.

> **Superseded in part, 2026-09-26.** D-3 was answered (§38.7) and the owner
> chose a **readymade-only** VTO. That feature has its own number, **F-040**
> (`docs/tasks/pending/catvton-runpod-tryon-launch.md`) — it renders a
> garment-on-body image, and it is built and launch-gated behind
> `VIRTUAL_TRY_ON_V2`. F-039 and F-040 are independent: F-039 is unapproved/not
> started, F-040 is built.

### 38.3 Scope summary

- **Quiz wiring (real gap, not just reuse):** `StyleQuiz.tsx` currently persists
  to `localStorage` only, never to `CustomerAccount`. New
  `PATCH /v1/public/passport/style-quiz` maps answers into the existing
  `pref_colors/pref_styles/pref_fabrics/pref_occasions/budget_*` columns.
- **Schema:** additive migration — `CustomerAccount.skin_undertone`,
  `skin_depth`, `skin_match_at` (all nullable); `QuotaResourceType` gains
  `STYLE_MATCH_CALL`; `ConsentEvent.kind` gains `SELFIE_MATCH_CONSENTED` (no enum
  change, string field).
- **Selfie match:** `POST /v1/public/passport/skin-match` — one Claude Vision
  call, tool-use with a strict enum (`warm|cool|neutral` undertone,
  `fair|medium|deep` depth), **the photo is never uploaded to R2 or stored in any
  row** — call-then-discard, stronger than the existing 15-day product-photo
  retention promise because there is no retention clock to keep.
- **Stylist extension:** `public-stylist.ts`'s existing prompt + `
  COMPLEMENTARY_COLORS` table gain the skin-tone signal as an additional
  pre-filter/rationale input; shortlist capped to 3 picks (Hick's Law).
- **Quota:** new `STYLE_MATCH_CALL` resource, admin `plan_limits` row, same
  hard-stop pattern as `STUDIO_SHOOT`/`AI_TAGGING_CALL`.

### 38.4 Acceptance criteria

See `style-match-lite.md` §6 in full. Headline: quiz answers persist across
devices for a logged-in Shopper Passport; a selfie call never writes an image
byte to storage; AI Stylist output visibly changes when a skin-tone result
exists; per-retailer quota enforced.

### 38.5 Not doing (F-039)

Photoreal VTO/garment render (split out to **F-040** on 2026-09-26 — see §38.7);
storing or displaying the selfie image; body-shape
or height-based size recommendation (separately removed feature — this is
color/style only); re-running the skin match every visit (cached, re-run only on
staleness or explicit retake).

### 38.6 Open decisions (owner, blocking)

D-1 confirm MID-tier scope (this doc is that confirmation, pending final
go-ahead) · D-2 is the consent/DPDP overhead worth it for this base, or ship
LOW-only (quiz wiring + narrowing + badges, no vision call) · D-3 revisit HIGH/
VTO — unanswered, not blocking · D-4 success metric — recommend tying to the
existing ≥15% enquiry-to-order MVP metric rather than a new one.

### 38.7 Readymade-only VTO — now F-040; D-3 answered

Full VTO stays rejected for the catalog as a whole (unstitched-majority
problem), but scoping strictly to `Readymade` `product_type` removes that
specific objection — readymade garments have a fixed shape, which is what
VTO models need. Priced two ways in `style-match-lite.md` §9: managed API
(FASHN AI, $0.075/try-on ~₹6.6, no ops) vs. self-hosted CatVTON on RunPod
(already built once, confirmed end-to-end 2026-07-11, ~$0.035/image ~₹3
compute — cheapest number, but removed 2026-08-31 for an unresolved
multi-piece-garment accuracy bug plus real debugging-ops cost, not GPU price).
Recorded for the next owner conversation on D-3 — does not itself reopen VTO.

**D-3 answered 2026-09-26:** owner chose the self-hosted path and gave the
go-ahead to build now, gated behind a `VIRTUAL_TRY_ON_V2` plan-feature flag
(default off, server-side-enforced, not a UI-only hide) until explicit launch,
with separate admin-editable monthly quotas for retailers (example: 100) and
phone-OTP-verified customers (example: 3–5). Full task list:
`docs/tasks/pending/catvton-runpod-tryon-launch.md`.

**Numbering:** that work is **F-040**. It was briefly filed as "F-039 Phase 2"
for ~11 minutes on 2026-09-26 (see §38's sibling links below); renumbered so
**F-039 = Style Match Lite** and **F-040 = the try-on**, because the two have
independent statuses and a single index row could not express both. The five
commit messages that say "F-039 Phase 2" are historical and are not rewritten.

**Application status:** migrations `118`–`120` applied 2026-09-26; the launch
itself is owner-side — see `docs/runbooks/tryon-launch-owner-steps.md`.

---

## 39. F-041 Pre-Loved — Customer Resale, Rental & Family Gifting of Used Clothes — 🔴 IDEA, NOT APPROVED

**Written 2026-09-29 on owner request.** Full spec + research (one file):
**`docs/tasks/pending/how-customer-earn-from-this-platform.md`** — Part A is the
spec, Part B the India + US/UK/EU/Asia research (figures from model knowledge,
not live-verified).

### 39.1 Problem

Indian shoppers buy for occasions and wear an outfit 1–5 times; high-value ethnic
wear then sits unused. Low-income families already buy used clothes offline
(old-clothes markets, bartanwali resale) with no trust, size information, or
reach. Kanchuki today only lets retailers earn — shoppers have no way to turn
their wardrobe into value.

### 39.2 Scope summary

- **Shoppers list their own used clothes** from the existing phone-OTP
  `CustomerAccount`, in four modes: `SELL`, `RENT` (suggested when original price
  ≥ ₹5,000; rent per event + deposit), `FREE`, `FAMILY_FREE` (private WhatsApp
  link only). Visibility `PUBLIC | LINK_ONLY | PROFILE`; shareable profile page.
- **Size solved in four layers:** flat-garment measurements in inches (per garment
  type), `stitched_state` (unstitched/sarees skip size logic), recorded
  alteration margin, and a per-seeker **fit badge** (✅ fits / ✂️ fits with
  alteration, naming the change / ❌ won't fit).
- **Tailor directory (Phase 2):** nearby tailors with a price list; "Get it
  altered" sends the alteration note + photos over WhatsApp.
- **Handover defaults to a partner retailer's store** (safety, no home addresses,
  retailer footfall). Phone numbers hidden until the lister accepts.
- **No on-platform payments in Phase 1** — UPI/cash at handover. Checkout/orders
  were removed 2026-08-31; this does not reintroduce them until Phase 3.
- **Dignity rule:** no "poor" labelling anywhere; neutral "Free / Under ₹200" wording.
- **Banned categories:** innerwear, nightwear, socks.

### 39.3 How the shopper earns or saves

Sell (P1) · rent out occasion wear via retailer custodian (P3) · retailer
trade-in store credit (P2) · bonus voucher for selling/giving via Kanchuki (P2) ·
buy cheaply with a fit badge (P1) · give free to family (P1) · retailer buy-back
on new purchases. Listing and buying stay free for shoppers.

### 39.4 Phases

P0 no-code WhatsApp-group pilot at 2–3 stores (recommended: Diwali 2026 clear-out)
· P1 listings + measurements + fit badge + share + store handover + moderation ·
P2 tailor directory + retailer trade-in voucher + ratings · P3 rental with
deposit, retailer custodian, Razorpay Route payments · P4 unsold → donate/recycle,
pooled across retailers.

### 39.5 Retailer benefit

Handover footfall, same-visit voucher conversion, in-house tailor jobs, rental
custodian cut (P3), consented listing/seeking insight, sustainability story.
Kanchuki revenue comes later from retailer plans, rental commission, and featured
listings — never from low-income buyers.

### 39.6 Not doing (Phase 1)

On-platform payments/escrow, courier shipping, P2P rental, public phone numbers,
home-address display, tailor fees.

### 39.7 Prerequisites before any code

Legal/CA review — intermediary status (IT Rules 2021), Consumer Protection
(E-Commerce) Rules 2020, GST/TCS once payments exist, DPDP for listing photos.
Schema per `docs/DATABASE.md` with RLS on every new table (sketch in spec §11).

### 39.8 Open decisions (owner, blocking)

D-1 approve at all, before or after launch · D-2 Phase 1 local pickup, no
payments (recommend yes) · D-3 store handover as default (recommend yes) · D-4
launch categories · D-5 free-claim cap shape · D-6 tailor onboarding path · D-7
inside customer PWA (recommend) or separate sub-brand. Full list: spec §13.

---

## 36. Customer Profile & Shopper Passport — Research Background

Background research behind F-036 (§32, Customer PWA / Shopper Passport, built) and F-037 (§33, Customer Engagement, built). Kept for the rationale and decisions-considered detail that §32/§33 don't restate.

### Customer Profile + Multi-Retailer AI Stylist — Research & Requirements

**Date:** 2026-08-21
**Status:** 🟡 Partly built — this was written before the build, and its "nothing built" header was left behind. The P2 set shipped (fabric glossary, recently-viewed row, restock notify, saved size, 5-question style quiz, AI Stylist, Unstitched Design Gallery — see `CLAUDE.md` row 51), while the P3 items were **removed** by the 2026-08-31 teardown. Re-checked against code 2026-09-23 during the docs reorg: `FabricGlossary.tsx`, `StyleQuiz.tsx`, `public-stylist.ts` and the `CustomerRecentlyViewed` model all exist.
**Decision:** User confirmed **unified cross-retailer customer identity** (one phone-OTP login, one profile, browse/favorite across all retailers) — this is what §6 below labels **Option C**. Note the label collision: the user's own shorthand "Option B" (from the initial fork question) means the *full unified identity* model, not the narrower "opt-in cross-store product matching, no shared login" option this doc separately calls Option B. Written out in full below so the letters don't matter.

---

#### 0. Verdict

**Two separable pieces, both now scoped:**

- **AI Stylist** (combo suggestions from tagged catalog) — good fit, buildable now, cheap. LLM + deterministic color/fabric rules over attributes already captured by the AI Catalog Builder. See §3–4.
- **Cross-retailer customer identity** — confirmed direction, but it is a **business-model pivot**, not a feature slot. It directly reverses PRO-REQUIREMENTS §2.2 ("customer does NOT need... create account") and requires the `Customer` model to stop being solely `retailer_id`-owned (`docs/database/DATABASE.md:382-427`, phone unique per-retailer today, not globally). Auth mechanics are cheap (Supabase Auth phone OTP + MSG91 rail already live for retailers, 2026-08-12 — directly reusable for customers). The real cost is the identity/data-model rework + retailer buy-in, not the login screen.

**Retailer-relationship risk, stated plainly since the call is made:** putting all 12+ boutiques behind one customer login turns Kanchuki into a marketplace competing for that customer's attention across stores it also serves individually. Retailers may read this as Kanchuki disintermediating their customer relationship. Not a reason to reverse the decision — a reason to sequence rollout with retailer communication/opt-in, not silently.

---

#### 1. Market grounding

- Ethnic wear online penetration ~32% of category revenue, growing >15%/yr; offline (~68%) still dominates — **fabric/fit trust doesn't transfer to a screen** for sarees and unstitched suits. (6Wresearch, SkyQuest)
- Overall ethnic wear market CAGR ~12.6%, driven by rising income + renewed preference for traditional garments. (Technavio)
- Tier-2/3 buyers — Kanchuki's actual base — still prefer in-store fabric/fit assessment despite rising smartphone penetration. Online growth there is discount/convenience-led, not trust-led.
- **Implication for the unified-identity decision:** trust today is anchored to *the retailer*, not "Kanchuki" as a brand. A marketplace layer has to preserve each store's identity on top of the shared login, or it fights the very trust dynamic that makes these customers buy at all.

---

#### 2. Cautionary precedent: Craftsvilla

Craftsvilla raised $58M over 8 years as "Etsy for Indian ethnic wear," aggregating independent boutiques. Failed: supply chain quietly consolidated to Surat mass-manufacture, breaking the authenticity promise; 3 pivots, never found fit, sold off 2019 at a loss. (Entrackr, Wikipedia)

**Lesson for the now-confirmed unified-identity build:** the marketplace layer must keep each boutique's real identity and real stock visible and attributed — don't let the "one Kanchuki profile" abstraction flatten 12+ distinct stores into one undifferentiated catalog. That flattening is exactly what killed Craftsvilla's credibility.

Contrast: **GlowRoad/Meesho** — social resell of a shared dropship catalog, works because reseller owns zero inventory, but boutiques lose brand identity entirely. Wrong pattern to copy — Kanchuki's pitch to retailers is "you keep your own storefront."

---

#### 3. AI Stylist — what's buildable now

##### 3.1 Precedent architectures

| Product | Approach | Data needed |
|---|---|---|
| Myntra "My Stylist" (2023) | CNN + Bi-LSTM trained on ~450k styles; input = purchase/browse history + wardrobe photo; output = complete-the-look | Volume Kanchuki does not have |
| Stitch Fix | ML narrows/ranks candidates, ~1,600 human stylists make final call | Large fit/feedback dataset + human-in-the-loop |

##### 3.2 What Kanchuki has right now

- AI Catalog Builder already tags category/color/fabric/subtype/occasion per product (BUILD-LOG §12).
- `CustomerFashionDNA` model exists in schema (`docs/database/DATABASE.md:467-491`) — color/style/fabric/occasion affinities + budget range — currently unused by anything customer-facing.
- No 450k-style training set, no embedding pipeline, no click-stream volume — training a recommender is not realistic yet.

##### 3.3 Correct v1

**LLM-prompt matching over already-tagged attributes, layered on a deterministic color/fabric rule set — no training, no vector model for v1.** Customer types free text → Claude receives parsed intent + tagged catalog subset (filtered by occasion/budget/affinity) → returns a combo + one-line rationale. Deterministic rules in §4 pre-filter so the LLM can't propose combos that violate basic conventions. Reuses existing Claude Vision infra, existing attribute fields, finally gives `CustomerFashionDNA` a consumer.

---

#### 4. Matching rules (documented Indian styling conventions)

| Element | Rule | Source pattern |
|---|---|---|
| Dupatta-to-outfit | **Match-to-bottom** (coordinated/safe), **match-to-kurta** (monochrome/elegant), **contrast** (festive/high-impact) | Shreekama |
| Color pairing | **Analogous** = soft/harmonious daily wear. **Complementary** = vibrant/festive (royal blue + gold, mustard + maroon) | Fordiva |
| Fabric weight | Printed/heavy-embroidered suit → plain dupatta. Solid suit → printed/embellished dupatta. Chiffon/georgette for flowy suits, silk/velvet for structured | AzaFashions |
| Footwear (jutti/mojari) | **Tonal-match dominates** — picks up a color already in the outfit. Black/brown/beige = safe base. Sherwani: mojari matches kurta, not bottom | AzaFashions, PureElegance |
| Region ≠ generic occasion | North Indian bridal → Banarasi silk. South Indian bridal → Kanjeevaram. "Occasion: wedding" alone misfires without a region/state field | CBazaar, G3Fashion |
| Regional color skew | Punjab: bold red/yellow/green/orange. North: heavier silk/brocade, dense embroidery. South: lighter cotton/silk. East: breezy cottons | G3Fashion |

Encode as a small static ruleset — a pre-filter/validator under the LLM, not a trained model.

---

#### 5. Quiz design (feeds `CustomerFashionDNA`)

5 questions, map to existing schema fields, no new tables for v1:

1. **Occasion** → `pref_occasions` / `occasion_affinities`
2. **Region/state** (new field — not currently on `Customer` or `CustomerFashionDNA`) — required per §4's regional-bridal finding
3. **Budget range** → `budget_min`/`budget_max` (exists)
4. **Fabric preference / avoidances** → `pref_fabrics`, `notes`
5. **Color preference or "surprise me"** → `pref_colors` / `color_affinities`

`customers.usual_size` (migration 058 — **not yet applied**) feeds size filtering once live; don't build against it before it lands.

---

#### 6. Cross-store mechanic — options considered, decision recorded

**Option A — Same-store only.** Zero identity-layer work. Not chosen — user wants cross-store.

**Option B — Cross-store opt-in product matching, no shared login.** Each store keeps its own separate `Customer` row; only product discovery crosses stores, via the existing referral engine as the commission primitive. Lighter lift, smaller blast radius. Not what the user asked for here — noted for reference only.

**Option C — Full unified customer identity across all 12+ boutiques. ← CONFIRMED DECISION.** One phone-OTP login (reuse Supabase Auth + MSG91 rail, already live), one profile, cross-store favorites/wishlist, `CustomerFashionDNA` becomes retailer-agnostic (or retailer-scoped rows get merged under one identity). Requires:
- New identity layer above today's retailer-scoped `Customer` model.
- Consent/data-sharing flow per SECURITY.md §12-18 governance — new cross-tenant PII surface, not covered by existing per-retailer RLS design.
- Retailer communication on the model change (see risk note in §0) — not a technical blocker, a rollout-sequencing one.

---

#### 7. Data model gaps

- No region/state field on `Customer`/`CustomerFashionDNA` — needed per §4/§5.
- `CustomerFashionDNA` currently `retailer_id`-scoped (`docs/database/DATABASE.md:470`) — under Option C this needs to become identity-scoped (one DNA profile per customer, aggregating signal across all retailers they've interacted with) rather than one-per-retailer-relationship.
- `customers.usual_size` (migration 058) not yet applied — blocks size-aware stylist output.
- No product-to-product "pairs well with" relation — v1 stylist output stays LLM-composed from independently tagged items, no schema change required yet.
- Unified identity needs a `CustomerAccount`-style table (phone as global key) sitting above per-retailer `Customer` rows, plus a migration path to link/merge existing retailer-scoped customer records to the new identity without duplicating consent.

---

#### 8. AI Stylist + Engagement + Retention — full feature set (approved backlog)

##### 8.1 Engagement — keep customers browsing more catalogs

1. **Personalized home feed** — "For You" row using Fashion DNA (color/style/budget/occasion) — biggest lever once unified DNA is live.
2. **Wishlist/favorite across stores** — syncs to the unified profile, not a single-store session — direct consequence of the Option C decision.
3. **"Similar from other stores"** — cross-sell when viewing a product, surface a matching item from a different retailer — needs retailer opt-in + the referral/commission mechanism from §6 Option B, reused here as the settlement layer even though full identity (Option C) is the login model.
4. **Festival/seasonal collections surfaced** — Diwali, Navratri, wedding season — festival campaign engine already built (Sprint Block B) — extend to customer-facing surfacing across the unified feed.
5. **Restock/new-arrival notify** for favorited stores — via WhatsApp (existing retailer→customer channel) or web push.
6. **Price-drop/promotion alert** — Smart Promotion Engine already built retailer-side — wire a customer-facing alert.
7. **Recently viewed + browsing history** — cheap, standard retention hook, now spans stores under one profile.
8. **Style quiz onboarding** — see §5 — removes cold-start for Fashion DNA on day one.

##### 8.2 Retention services beyond browsing

- **Virtual Try-On, customer self-serve** — Fashion V-Tone self-hosted, LIVE on Hetzner (BUILD-LOG §27/23), currently admin/retailer-only tool ("Generate on model"). Opening this to customers directly is the platform's stated moat and the single highest-leverage retention feature — currently backend-ready, frontend-gated only.
- **AI Stylist Chat** — "what goes with this kurta" — natural language extension of §3's stylist, conversational rather than single-shot.
- **Saved measurements** — bust/waist/hip, usual size (F-102, migration 058 pending) — reused for unstitched/blouse-stitching orders without re-entry.
- **Showroom/try-on room booking** — already built (Sprint Block C) — surface prominently in the unified customer web app.
- **Order tracking + GST invoice download** — checkout built (L2 ecommerce); invoicing pipeline designed, not built (Phase I).
- **Easy reorder** — one-tap reorder of the same item/size — common pattern for repeat saree/kurta purchases for family members.
- **Referral rewards, customer side** — retailer referral engine already built; extend so the customer also earns a discount for referring a friend to a store.
- **Reviews/ratings** — already built (F-021) — surface as social proof on product/store pages, now visible across the unified profile's browsing history.

##### 8.3 India-fashion-specific product/content layer

- **Unstitched + tailoring flow** — capture measurements once, order stitching (blouse-stitching, fall-pico) as an add-on — high-frequency ask in Indian retail. Design-selection mechanic now confirmed — see §9.
- **Occasion-based curated collections** — wedding (sangeet/mehendi/reception differ), festival (Diwali/Eid/Karva Chauth/Pongal/Durga Puja), daily-wear vs ethnic.
- **Regional style filters** — Banarasi/Kanjeevaram/Chanderi/Bandhani, Punjabi suits, South Indian silk, Bengali taant — filter by weave/region, not generic "saree."
- **Fabric glossary/education** — cotton vs khadi vs georgette vs silk blends — AI tagging already extracts fabric (BUILD-LOG §12) — surface as filter + tooltip, builds first-time-online-buyer trust (see §1's trust finding).
- **Family/gifting mode** — buy for a family member using their saved size profile — extension of the usual-size feature.
- **Mix-and-match lookbooks** — retailer Lookbook Generator already built — surface styled combos (kurta + dupatta + jutti) to the customer, drives basket size, directly reuses §4's matching rules.
- **Rental/exchange for one-time wear** — sangeet lehenga, sherwani — real unmet need, not built, adds logistics complexity — flag as a later differentiator, not v1.
- **Regional language UI** — Hindi groundwork laid (migration 063, `preferred_locale`), customer-facing toggle still not built. Real Tier-2/3 adoption blocker — arguably higher-leverage than new features, since it blocks people from using what already exists.

---

#### 9. Unstitched Suit Design Gallery — Admin-Curated Reference Catalog (confirmed feature)

**Mechanic (user-confirmed):** Admin uploads reference design images, each tagged to one of the 5 trade-standard categories below with a specific named option. Customer, viewing an unstitched-suit product, opens "Explore Designs" → browses/filters the gallery by category → picks a design → taps WhatsApp share to send the design image to their tailor, family, or anyone (not limited to the retailer's own number).

**Scope note — this is the simpler, static-catalog pattern (UDesign-style), not the AI-composite pattern (StitchMagic-style: customer's own fabric photo + design reference → AI-generated photorealistic preview) surfaced in the AI Stylist research earlier in this doc.** Confirmed as out of scope for this version — see the explicit callout at the end of this section. That's a deliberate scope cut, not an oversight: this version needs no new AI/image-generation pipeline at all, only admin upload + categorization + share, all buildable on infra that already exists:

- **Image upload/storage** — same R2 pipeline every product photo already uses.
- **Categorization** — same pattern as the existing DB-backed Category/Style/Occasion/Fabric taxonomy (F-027, BUILD-LOG §29) — reuse that structure for design categories/options, don't build a new taxonomy subsystem.
- **Share mechanism** — existing per-product WhatsApp share button (F-006, BUILD-LOG §7) — already sends an image/link out; same button, pointed at a design-reference image instead of a product photo.

**Design category taxonomy (admin tags each upload to one category + one named option — real trade-standard names, not invented):**

| Category | Named options |
|---|---|
| Neckline ("gala") | V-shape, round, boat neck, square, keyhole, high neck, mandarin/collar, banded, asymmetric, sweetheart, halter, off-shoulder, button-front, angrakha-style |
| Blouse back design | Deep V-back, round-cut back, square back, keyhole back, dori/string-tie back, criss-cross back, backless, bow-back, pot neck (South Indian rounded), zipper/collar-back |
| Sleeve/shoulder | Full, 3/4, bell, puff, cape, dolman |
| Salwar/bottom | Churidar, Patiala, palazzo, sharara, straight-pant, dhoti-style |
| Kurti/kameez silhouette | A-line, straight-cut, Anarkali, high-low |

**Scope decided: platform-wide.** Curated once via the existing Admin Control Center, all retailers' customers browse the same shared gallery. A "keyhole neckline" reference photo isn't retailer-specific — no reason for 12+ retailers to each re-upload the same ~14 neckline photos. (Per-retailer would only make sense for a different feature — showcasing each retailer's own tailor's past work as a portfolio, not a taxonomy-tagged style catalog — not what's being built here.)

**Data model implication:** new `DesignReference` entity — image + category (enum, 5 values above) + option (enum per category, from the named lists above) — a sibling to the existing taxonomy tables (F-027 pattern), not a new subsystem. No relation to `Customer` needed for this static-gallery version — it's a standalone browsable catalog linked from the unstitched-suit product page, admin-managed via the existing Admin Control Center pattern (same shape as the Photo Cleanup / Studio Shoot admin tools already built).

**Explicitly out of scope for this version:** AI-generating a preview of the *customer's own fabric* stitched in the chosen design (the StitchMagic-style composite from §3's research). This version only shows the *reference* design on a model/generic fabric — the customer imagines their own fabric in that cut, then shares the reference to their tailor to execute. Cheaper, no AI dependency, ships fast on existing infra. The AI-composite upgrade stays open as a later, separate build if the static gallery alone doesn't move the trust needle enough — don't build it preemptively.

---

#### 10. Consent/Privacy (non-negotiable, SECURITY.md §12-18)

Collecting customer contact + building the unified cross-store profile (§6 Option C) is a new PII surface, not an extension of the existing per-retailer RLS model:

- Explicit consent capture at signup — "share my profile/activity across Kanchuki stores" — cannot be bundled into a generic ToS checkbox.
- Deletion rights — a customer must be able to delete the unified identity without needing to contact each of the 12+ retailers individually.
- No silent cross-store data pooling — a retailer should not see another retailer's interaction history for a shared customer without that customer's explicit opt-in.

Do not skip this when scoping the Option C build — it's a governance requirement, not a nice-to-have.

---

#### 11. Build priority (original, identity-first) — SUPERSEDED for near-term scope by §12

1. **Customer login + cross-store favorites** — the Option C decision itself: unified identity via existing Supabase Auth/MSG91 rail, `CustomerAccount` layer, consent flow.
2. **Customer-facing VTO self-serve** — backend already live (Hetzner), this is a frontend/access-gating change, not new AI infra — highest-leverage next feature given it's already built.
3. **Hindi UI toggle** — groundwork (migration 063) already laid — removes a real adoption blocker for Tier-2/3 customers ahead of adding more new features.

AI Stylist (§3) and the rest of §8's backlog follow once the identity layer (#1) exists to hang cross-store favorites/feed personalization on.

**Note (2026-08-21):** this order optimizes for "identity foundation first." It conflicts with a later ask for *minimum dev time* — Option C (item 1) is XL effort. See §12 for the minimum-time-ordered list actually confirmed for near-term build.

---

#### 12. Finalized build priority — minimum dev time, user-confirmed 2026-08-21 (P0–P2, no coding started)

Supersedes §11 for near-term scope. Selected: items 1–13 below (P0/P1/P2). Items 14+ deferred, not scoped for this build pass. Nothing coded yet — scope lock only.

| # | Feature | Effort | Priority | Notes |
|---|---|---|---|---|
| 1 | Customer-facing VTO self-serve | S — frontend gate only, backend already LIVE (Hetzner) | 🔴 P0 ✅ Built | Commit `6dcf35c` — flipped `TRY_ON_ENABLED` gate 2026-08-21 |
| 2 | Showroom booking — surface in customer web | S — already built (Sprint Block C) | 🟡 P1 ✅ Built | Commit `367ba34` — BookingForm + bottom bar button + API proxy 2026-08-21 |
| 3 | Reviews/ratings — surface as social proof | S — already built (F-021) | 🟡 P1 ✅ Built | Commit `1fa2262` — ReviewList component + rating distribution 2026-08-21 |
| 4 | Festival/seasonal collections — surface | S — engine already built | 🟡 P1 ✅ Built | Commit `ea8d81d` — SeasonalPicks + public collections endpoint 2026-08-21 |
| 5 | Mix-and-match lookbooks — surface | S — Lookbook Generator already built | 🟡 P1 ✅ Built | Commit `3bee868` — CustomerLookbooks + public lookbooks endpoint 2026-08-21 |
| 6 | Price-drop/promotion alert | S — Smart Promotion Engine already built | 🟡 P1 ✅ Built | Commit `c4cbec7` — PromotionBanner + public promotions endpoint 2026-08-21 |
| 7 | Fabric glossary + tooltip | S — fabric already tagged by AI | 🟢 P2 ✅ Built | Commit `06a5fcf` — FabricGlossary +25 fabrics 2026-08-21 |
| 8 | Recently viewed (same-store scope) | S — no identity dependency | 🟢 P2 ✅ Built | Commit `d2a7ae7` — localStorage tracker + horizontal row 2026-08-21 |
| 9 | Restock/new-arrival notify | M — needs favorite-trigger wiring | 🟢 P2 ✅ Built | Commit `3e40d88` — NotifyWhenAvailable on sold-out products 2026-08-21 |
| 10 | Saved measurements | S once migration 058 applied | 🟢 P2 ✅ Built | Commit `fb26d03` — SavedSize localStorage capture XS-8XL 2026-08-21 |
| 11 | Style quiz onboarding (§5) | M — needs new region field | 🟢 P2 ✅ Built | Commit `e3f5250` — 5-question quiz with skip 2026-08-21 |
| 12 | AI Stylist v1 (§3–4) | M — LLM + static rules, no training | 🟢 P2 ✅ Built | Commit `52af9fb` — Claude-powered chat + deterministic pre-filter 2026-08-21 |
| 13 | Unstitched Design Gallery (§9) | M/L — new `DesignReference` entity + admin CRUD | 🟢 P2 ✅ Built | Commit `3e695f4` — schema + migration 069 + admin CRUD + customer gallery 2026-08-21 |

**P3 Built (2026-08-21):** ✅ Regional filters (`f122c19`), ✅ Referral rewards customer-side (`504e565`), ✅ Family/gifting mode (`7ec21c7`).

**Still deferred:** easy reorder, occasion collections, AI Stylist Chat, full Hindi UI toggle, item 21 (Customer login + cross-store identity / Option C — XL, foundation for items 22–24), items 22–24 (blocked on 21: wishlist cross-store, personalized home feed, "similar from other stores"), item 25 (order tracking + GST invoice download — blocked on Phase I invoicing), item 26 (rental/exchange — explicitly out of scope, logistics complexity).

**Consequence of deferring Option C (item 21):** items 1–13 above stay same-store-scoped where identity would otherwise matter (#8 recently-viewed, #9 restock-notify) — cross-store versions follow once/if item 21 is later approved.

---

##### 2026-08-30 — Option C (item 21) + items 22–24 now specced (no code yet)

Full architecture + phased task breakdown written:

- **Design / architecture:** `docs/customers/shopper-passport-identity.md` — §1–§14 = "Shopper Passport" (one OTP-verified identity, server-set `HttpOnly` cookie carried across all `kanchuki.com/{store}` QR codes, per-store affirmative contact-share tap, DPDP Rules 2025 corrections). §15–§19 = cross-store activity tracking, unified `CustomerFashionDNA`, pgvector+rules recommendation engine, `/my-profile` + `/my-stores`, profiling-consent controls.
- **Implementation plan:** `docs/references/history/executed-plans/plans/2026-08-30-shopper-passport-and-profile.md` — 28 tasks across 8 phases, each tagged with dev/design/planning/testing skills, files, interfaces, test plan, acceptance.
- **Mapping:** item 21 → Phases 1–2 (Tasks 1–10). Item 22 (cross-store wishlist) → Task 19. Item 23 (personalized home feed) → Task 21. Item 24 ("similar from other stores") → Tasks 20 + 22–23.
- **Status:** documentation only. Open decisions listed in the spec §13 (a–j). Nothing coded.

---

### Customer Phone Number & Universal QR Profile Architecture

> Merged from the former `docs/customers/shopper-passport-identity.md`.


**Document:** `docs/customers/shopper-passport-identity.md`
**Date:** 2026-08-30 (research pass 3 — adds cross-store activity tracking, unified profile & recommendation engine, §15–§19)
**Status:** 🟢 Core built — §1–§14 (QR entry / phone capture) and the identity core are **live**, not a proposal: `CustomerAccount`, `CustomerStoreVisit`, `ConsentEvent`, `PassportSession`, `CustomerRecentlyViewed` and `CustomerWishlistItem` exist in the schema with migrations `079`–`081` applied, and F-036 Phase A shipped (`CLAUDE.md` row 73). This header previously read "No code started", which was stale. What remains unbuilt is the F-036 **Phase B–D** work (push notifications) and the §15–§19 activity/recommendation layer — re-checked against code 2026-09-23 during the docs reorg.
**Context:** Concrete build spec for the "unified cross-retailer identity" decision recorded in `docs/customers/customer-profile.md` (there called **Option C**, roadmap item 21). §1–§14 = QR entry / phone capture. §15–§19 = the activity/profile/recommendation layer that identity unlocks (delivers deferred items 22–24). **Task breakdown:** `docs/references/history/executed-plans/plans/2026-08-30-shopper-passport-and-profile.md`.

---

#### 1. Problem

In offline ethnic-wear hubs (Chandni Chowk, Commercial Street, T. Nagar, Bapu Bazaar) a shopper walks into **5–10 boutiques in one afternoon**. Today's `ContactGate.tsx` makes each of those a wall:

- **A 4-field wall before any inventory** — name, phone, gender, consent — repeated per store. Benchmarks: a 3-field form converts ~10.1% vs ~3.6% at 9 fields; every added required field measurably drops completion; actions that take **under 30 s convert ~2×** those taking 2 min+ ([digitalapplied](https://www.digitalapplied.com/blog/landing-page-statistics-2026-conversion-data-points), [Kirro](https://kirro.io/landing-page-conversion-rate)). A warm in-store scan *should* convert 15–25% ([qr-code-generator](https://www.qr-code-generator.com/blog/qr-code-scan-rate-benchmark/)) — the gate is what burns it.
- **Privacy hesitation** — handing a raw mobile number to 10 unknown shopkeepers to *look at clothes*.
- **Dirty leads** — shoppers type `9899999999` to get past the gate. `ContactGate.tsx` doesn't verify anything today (it just writes `localStorage`), so every fake number lands in the retailer CRM.
- **No memory** — nothing links the 10 visits, for the shopper or across the platform.

#### 2. Solution — "Kanchuki Shopper Passport"

One verified identity, held by Kanchuki, reused across every partner boutique.

1. **Verify phone once** (first partner store, or online beforehand) — number + OTP.
2. **Stores 2–10: catalog opens with zero typing.** A returning-shopper sheet, one tap (or browse straight through — see §3.3).
3. **Contact is shared with a store only on an explicit tap** — until then the number stays Kanchuki-scoped. This is the hesitation-killer (§4).
4. **On share:** visit logged to the shopper's `/my-stores`, verified walk-in lead written to that retailer's CRM, retailer's WhatsApp catalog link auto-dispatched (reuses the built WhatsApp Catalog Sync, CLAUDE.md #45).

**External precedent:** cross-merchant single-identity checkout networks (Bolt, Shop Pay, PayPal Fastlane) report ~50% conversion lift and ~50% larger orders once a shopper is on the network ([cardrates](https://www.cardrates.com/news/bolt-checkout-boosts-account-signups-and-conversions/), [PYMNTS](https://www.pymnts.com/news/ecommerce/2022/bolt-ceo-commerce-identity-checkout-operating-system-makes-one-click-checkout-ubiquitous/)). Same mechanic, applied to catalog entry instead of checkout.

---

#### 3. UX Flow

##### 3.1 Store #1 — first-time (~15 s)

```mermaid
sequenceDiagram
    autonumber
    actor C as Shopper (Ananya)
    participant W as kanchuki.com/{store}
    participant A as API (Fastify + MSG91)
    participant R as Retailer CRM / WhatsApp
    C->>W: Scan Shree Sarees QR
    W->>A: GET passport session? (HttpOnly cookie)
    A-->>W: none
    W-->>C: Co-branded gate — phone + "unlock 500+ boutiques" + [Skip, just browse]
    C->>W: Enters number, taps Verify
    A->>C: OTP via WhatsApp (SMS fallback)
    C->>W: Enters / auto-reads OTP
    A->>A: Upsert CustomerAccount(phone_hash); Set-Cookie passport (HttpOnly, 180d)
    C->>W: Affirmative tick "Send my contact to Shree Sarees for WhatsApp catalog" + Enter
    A->>R: Upsert Customer(retailer_id, phone) source=QR_SCAN, consent_given=true, consent_at
    A->>R: Enqueue WhatsApp welcome + catalog link
    W-->>C: Catalog
```

##### 3.2 Stores #2–10 — returning (~1 s)

Cookie validates on load. Sheet:

> **Welcome back, Ananya ✨** — entering **Meena Bazaar**
> ☐ Send my contact to Meena Bazaar for its WhatsApp catalog & updates
> **[ Enter catalog → ]**

- **Enter catalog** works whether or not the box is ticked — entering the catalog shares no new PII (the passport already exists).
- Ticking the box + Enter = writes the `Customer` row + consent + WhatsApp dispatch for *this* store only.
- **No auto-submit of the consent tick.** Auto-advancing into the catalog after ~2 s is acceptable *only* if it does not also share contact — DPDP consent must be an affirmative action, never a timer (§6).

##### 3.3 The "just browse" ladder (new — reduces the store-1 wall)

Store 1's gate offers **"Skip — just browse"**. Shopper sees the full catalog with no passport. The gate re-appears only when they hit a **contact-requiring action**: Enquire, Favorite (needs cross-store profile), "Get on WhatsApp", checkout. This moves the ask from "before you see anything" to "when you want something" — the single biggest conversion lever after the scan is a page with one clear action, not a wall ([digitalapplied](https://www.digitalapplied.com/blog/landing-page-statistics-2026-conversion-data-points)).

> **Decision needed (§13-a):** does the retailer still get a lead for a browse-only visit? Recommended: an *anonymous* visit counter, no phone, no CRM row until an action.

---

#### 4. Why the shopper stops hesitating

The ask is explicitly "so customers don't hesitate to share their number." Design for that:

| Lever | Mechanism |
| --- | --- |
| **Number isn't handed to strangers** | Verified to Kanchuki. Each store gets it only on a per-store affirmative tap. Pitch on the gate: *"Your number stays with Kanchuki — you choose which shops get it."* |
| **Verify once, not 10×** | One OTP. Stores 2–10 are 1-tap. |
| **Proof we're not flashing it around** | Number shown back masked (`98765-XXXXX`) everywhere in the shopper UI. |
| **One-tap mute that actually works** | `/my-stores` → mute any store. Enforced at WhatsApp send time (`is_muted` check), not just a UI toggle. |
| **Reversible** | New passport withdrawal flow — per-store mute/remove on `/my-stores`, whole-passport delete on `/my-profile`. (The existing `/consent/revoke` is VTO-training-only and `/account-deletion` is retailer-only — neither is reused.) |
| **No password, no app** | Cookie-backed; PWA. |
| **Skip is a real option** | §3.3 — browsing never requires the number. |

---

#### 5. Retailer value

Shopkeepers want leads and sales, not an auth silo. Framed right this is a straight upgrade:

| Factor | Per-store form (today) | Passport |
| --- | --- | --- |
| QR → catalog conversion | ~15–25% warm scan, minus the gate | 1-tap for repeat scanners; "just browse" removes the wall |
| Lead quality | Unverified; fake numbers common (no OTP today) | 100% OTP-verified Indian mobiles |
| CRM record | Only what was typed | Verified name + phone + visit timestamps + `usual_size` from the global profile |
| WhatsApp follow-up | Manual | Auto catalog-link dispatch on the consent tap (reuses Catalog Sync) |
| Lead alert | None | Push to retailer app: *"Ananya Sharma is browsing your catalog via QR"* |

Retailer never sees the raw number until the shopper's consent tap for that store — which is also what makes the shopper willing to tap.

---

#### 6. DPDP compliance (Rules 2025 — corrected)

India's **DPDP Rules 2025** were notified **13 Nov 2025** and operationalise the DPDP Act 2023 ([EY](https://www.ey.com/en_in/insights/cybersecurity/decoding-the-digital-personal-data-protection-act-2023), [PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2190014&reg=3&lang=2)). Consequences for this design:

- **Consent = free, informed, specific, unambiguous, affirmative.** → The per-store WhatsApp consent box **must ship unticked**. AntiGravity's earlier draft (default-checked, "auto after 2 s") would not be valid consent. Schema default is `whatsapp_consent = false`.
- **Itemised notice at the point of collection** — what's collected (mobile, name, gender-optional), why (universal profile + share with stores you tap to enable WhatsApp catalog/order updates), and a link to withdraw. Show it on the store-1 gate and link it on the 2–10 sheet.
- **Withdrawal as easy as granting** — per-store mute + whole-passport delete via a **new** passport flow (`/my-stores`, `/my-profile`, `POST /v1/public/passport/delete`). The existing `/consent/revoke` (VTO-training-only) and `/account-deletion` (retailer-only) are not reusable. Each consent + each withdrawal writes a timestamped row (`whatsapp_consent_at`, plus an append-only `ConsentEvent` log for audit).
- **Purpose limitation** — the passport's phone is used for profile + shopper-tapped store sharing only. No selling, no cross-store marketing without a further specific consent.
- **Kanchuki is the Data Fiduciary** for the passport; each retailer is a **separate Data Fiduciary** for their CRM copy once shared. The share event is the lawful basis hand-off — log it.
- **Children:** if `age`/`gender` capture ever implies under-18, DPDP needs verifiable parental consent — keep age out of the passport for now.

---

#### 7. Data model

Reuse what exists. `CustomerLeadSource` enum **already has `QR_SCAN`** (`packages/db/prisma/schema.prisma:1805`); `Customer` is already keyed `@@unique([retailer_id, phone])` with `phone_hash`, `consent_given`, `consent_at`, `usual_size`, `source`.

```prisma
// NEW — global shopper identity, sits above per-retailer Customer rows
model CustomerAccount {
  id           String   @id @default(cuid())
  // No auth_user_id — Supabase Auth is retailer-only; passport is cookie-based (§8).
  phone        String   @unique          // E.164 +9198...
  phone_hash   String   @unique          // SHA-256, lookup + privacy index (matches Customer.phone_hash)
  name         String?
  gender       Gender?
  city         String?
  state        String?
  usual_size   String?                   // feeds cross-store size reco (roadmap N)
  is_verified  Boolean  @default(true)   // set true only after OTP
  created_at   DateTime @default(now())
  updated_at   DateTime @updatedAt
  deleted_at   DateTime?

  store_visits   CustomerStoreVisit[]
  retailer_links Customer[]              // back-reference; add customer_account_id to Customer
  consent_events ConsentEvent[]

  @@map("customer_accounts")
}

// NEW — one row per (shopper, retailer); scan + per-store consent state
model CustomerStoreVisit {
  id                  String   @id @default(cuid())
  customer_account_id String
  retailer_id         String
  source              CustomerLeadSource @default(QR_SCAN)   // reuse existing enum
  first_visited_at    DateTime @default(now())
  last_visited_at     DateTime @default(now())
  visit_count         Int      @default(1)
  contact_shared      Boolean  @default(false)               // has the raw number been written to this retailer's Customer row
  whatsapp_consent    Boolean  @default(false)               // DPDP: NOT default true
  whatsapp_consent_at DateTime?
  is_muted            Boolean  @default(false)               // checked at WhatsApp send time

  customer_account CustomerAccount @relation(fields: [customer_account_id], references: [id], onDelete: Cascade)
  retailer         Retailer        @relation(fields: [retailer_id], references: [id], onDelete: Cascade)

  @@unique([customer_account_id, retailer_id])
  @@index([retailer_id, last_visited_at])
  @@map("customer_store_visits")
}

// NEW — append-only consent/withdrawal audit (DPDP record-keeping)
model ConsentEvent {
  id                  String   @id @default(cuid())
  customer_account_id String
  retailer_id         String?
  kind                String   // PASSPORT_CREATED | STORE_CONSENT_GRANTED | STORE_MUTED | STORE_CONSENT_WITHDRAWN | PASSPORT_DELETED
  notice_version      String   // which notice text was shown
  ip_hash             String?
  user_agent          String?
  created_at          DateTime @default(now())
  customer_account    CustomerAccount @relation(fields: [customer_account_id], references: [id], onDelete: Cascade)

  @@index([customer_account_id, created_at])
  @@map("consent_events")
}

// enum CustomerLeadSource — add:  WHATSAPP_LINK  DIRECT_WEB   (QR_SCAN already present)

// model Customer — add:
//   customer_account_id String?
//   customer_account    CustomerAccount? @relation(fields: [customer_account_id], references: [id])
```

**RLS:** `customer_accounts`, `customer_store_visits`, `consent_events` are new PII tables → RLS from day one (see `kanchuki-rls-convention`, `customer-profile-req.md` §"new PII surface"). Retailer role reads only `customer_store_visits` rows for its own `retailer_id`, and only where `contact_shared = true`.

---

#### 8. Session & cookie architecture

##### 8.1 Same root domain — already true

Storefronts are path-based on one domain: `kanchuki.com/{store}/...` (`ContactGate` redirects to `/${slug}/categories`; legacy `/c/{slug}` redirects to canonical). A cookie set at store 1 is sent to every other store automatically. **No third-party-cookie problem, no redirect dance.**

##### 8.2 The cookie — server-set, ITP-exempt

- Set via `Set-Cookie` **response header from the Kanchuki server** (Next route handler or API) — **not** `document.cookie`.
- `HttpOnly; Secure; SameSite=Lax; Domain=kanchuki.com; Max-Age=15552000` (180 d).
- Safari ITP's 7-day cap applies **only to JS-set cookies**; server-set first-party `HttpOnly` cookies persist their full TTL (up to 400 d) ([Stape](https://stape.io/blog/safari-itp), [Datafly](https://www.dataflysignal.com/blog/itp-7-day-cookies-and-how-to-fix-them)). **Caveat:** Safari 16.4+ re-imposes 7 days if the setting server looks like a tracker behind a CNAME — set the cookie from the apex app origin, not a CNAME'd subdomain or tag host.
- Contents: opaque session id → Redis/DB lookup to `CustomerAccount`. No PII in the cookie.
- **`localStorage` is not identity storage** — ITP caps JS-written storage similarly and in-app webviews wipe it. At most cache a display name for instant paint, and render correctly when it's absent.

##### 8.3 In-app browser reality (the actual hard case)

Scanning via Paytm / GPay / Instagram / Google Lens opens an **isolated WebView with its own cookie jar** — the Chrome/Safari passport cookie is not visible there. This, not subdomains, is what breaks "scan 10, type once."

Mitigations, in order:
1. **Detect the WebView** (UA sniff) → banner: *"Open in Chrome for 1-tap entry across shops"* with an `intent://` / `x-safari-` deep link.
2. **WhatsApp deep-link login** — `wa.me/<kanchuki-number>?text=LOGIN-<nonce>`; shopper sends it, our webhook verifies the sender number = passport, issues the session on return. One tap, no OTP typing, and it round-trips through a stable identity. Reuses the WhatsApp rail already built.
3. **Accept the floor:** worst case the shopper does **one OTP per distinct browser**, not per store. Still 1× in Paytm, 1× in Chrome — vs 10× today.

---

#### 9. Abuse & rate limiting

- **Per-passport scan velocity** — cap distinct-retailer first-visits per hour (bot / scraper).
- **Retailer self-inflation** — retailer scanning their own QR repeatedly to fake leads: dedupe on `(customer_account_id, retailer_id)` (the `@@unique`), and don't count a visit as a lead until `contact_shared = true`.
- **OTP endpoint** — reuse existing MSG91 send throttle + `awaitRedisReady` handshake guard (CLAUDE.md "Redis handshake race" — do not reintroduce `lazyConnect`).
- **Phone enumeration** — `/my-stores` and passport lookup must require the session cookie; never expose "does this number have a passport" unauthenticated.

---

#### 10. Migration from current state

1. **`ContactGate.tsx` today:** no OTP, per-store `localStorage` keys (`kanchuki_lead_{slug}`), POST → `/api/{store}/leads` → `POST /v1/public/retailers/{store}/leads`. OTP on web is **net-new** (mobile has the MSG91 widget; API has the server-side MSG91 lib — reuse `apps/api/src/lib/msg91-otp.ts`).
2. **Backfill:** for existing `Customer` rows, create a `CustomerAccount` per distinct `phone_hash`, link `customer_account_id`. Existing `consent_given` / `consent_at` copy into a `CustomerStoreVisit` with `contact_shared = true`. **Consent does not retroactively become platform-wide** — it stays per store as recorded.
3. **Cutover:** `ContactGate` checks the passport cookie first; falls back to the current inline form (now + OTP) when absent. Old `localStorage` keys can stay as a legacy "seen this store" hint but are no longer the source of truth.

---

#### 11. Current vs proposed

| | Today (`ContactGate.tsx`) | Passport |
| --- | --- | --- |
| Verification | none (localStorage only) | OTP once (WhatsApp + SMS fallback) |
| Store 1 | 4-field form, no skip | phone + OTP, or "just browse" |
| Stores 2–10 | full form re-typed each store | 1 tap, or auto-enter catalog (no re-consent) |
| Persistence | `localStorage` per slug (ITP-capped, webview-wiped) | server-set `HttpOnly` cookie, 180 d, ITP-exempt |
| Retailer gets number | immediately, unverified | only on per-store affirmative tap, verified |
| Consent | one pre-required checkbox | unticked per-store opt-in + audit log |
| Shopper hub | none | `/my-stores` — visits, mute, delete |
| WhatsApp | manual | auto dispatch on consent tap (Catalog Sync) |

---

#### 12. Roadmap

**Phase 1 — Passport + 1-tap entry**
- Migration: `CustomerAccount`, `CustomerStoreVisit`, `ConsentEvent`, `Customer.customer_account_id`, enum additions. RLS policies.
- Web OTP: `POST /v1/public/passport/otp/{send,verify}` on the API, reusing `msg91-otp.ts` + `awaitRedisReady`.
- Session: server-set `HttpOnly` cookie + Redis session store + `GET /v1/public/passport/me`.
- `ContactGate.tsx`: cookie check → returning sheet (§3.2) or first-time (phone+OTP+notice, §3.1) or "just browse" (§3.3).
- Lead write only on the consent tap → existing `/v1/public/retailers/{store}/leads` path, extended with `customer_account_id` + `contact_shared`.
- Security tests (checkout/auth touched) + `admin.login.test.ts` if admin auth touched.

**Phase 2 — Auto WhatsApp dispatch**
- On `STORE_CONSENT_GRANTED`, enqueue the retailer's WhatsApp welcome + catalog link via the built Catalog Sync / MSG91 rail. Respect `is_muted` at send.

**Phase 3 — Shopper hub `/my-stores`**
- Visited boutiques (masked number, dates), per-store mute, whole-passport delete (new `POST /v1/public/passport/delete` — not the retailer `/account-deletion` page), cross-store wishlist + `CustomerFashionDNA` unification (the rest of Option C).

---

#### 13. Decisions needed — **LOCKED (2026-08-30)**

All decisions locked with recommended defaults. Implementation follows.

- **a. Browse-only visit** → **Anonymous counter only.** No phone, no CRM row until a contact-requiring action.
- **b. Passport scope of `name`/`gender`** → **Name optional, gender off the passport.** Retailer can still ask in CRM. Removes a DPDP edge (children).
- **c. OTP channel default** → **Option 1: MSG91 web widget** (recommended). Mobile already ships the widget; `verifyMsg91WidgetToken()` already exists server-side (`msg91-otp.ts`). No DLT dependency (MSG91's provisioned route). SMS stays as fallback once DLT clears.
- **d. Cookie TTL** → **180 days, sliding** — refresh on each scan.
- **e. Session store** → **DB row + Redis cache.** DB for durability, Redis for hot-path reads.
- **f. Auto-enter timer on stores 2–10** → **No timer.** Explicit 1-tap only. Timer consent is not valid under DPDP.
- **g. Personalized recommendations default** → **ON with clear notice + easy off.** Core UX; toggle covers withdrawal.
- **h. Embedding provider** → **Keep `text-embedding-3-small` for v1.** Revisit if cost/latency bites.
- **i. Interaction retention window** → **24 months for raw `CustomerInteraction` rows.** Aggregates (affinities, vector) retained while account is active.
- **j. "For You" as home** → **Separate tab** until CTR is proven.
- **k. c/[slug] vs [store] surface** → **`[store]` is canonical.** `c/[slug]` stays for backward compat; profile features target `[store]`.
- **l. Retailer alert** → **Drop for v1.** Retailer sees the new lead in their Customers tab on next app open. No push notification backend exists.

---

#### 14. Recommendation

Build it — but three corrections to the earlier draft are load-bearing:

1. **Consent ships unticked, per store, with an audit log.** Pre-checked / timer consent is not valid under DPDP Rules 2025.
2. **Separate "enter the catalog" from "share my contact."** Entering is free (passport already exists); sharing is the affirmative tap. This is both the compliance line and the reason shoppers will actually tap.
3. **The cookie must be server-set `HttpOnly` from the apex origin** — the only way it survives Safari ITP past 7 days; `localStorage` identity is dead on arrival. In-app WebViews still cost one OTP each — mitigate with a WhatsApp deep-link login, accept the floor.

Everything else in the "Shopper Passport" concept holds: verify once, 1-tap thereafter, verified leads, auto WhatsApp, `/my-stores` hub, network effects.

---

#### 15. Cross-Store Activity Tracking & Unified Profile

Once a passport exists, **every action the shopper takes at any Kanchuki store attaches to their `CustomerAccount`**, not just one retailer's silo. This is the raw material for the profile screen (§17) and the recommendation engine (§16). It delivers `customer-profile-req.md` deferred items 22–24.

##### 15.1 What already exists (reuse, don't rebuild)

| Asset | Today | Change needed |
| --- | --- | --- |
| `CustomerInteraction` (`schema.prisma:868`) | `type: view\|favorite\|enquiry\|purchase\|try_on`, `customer_id` (retailer-scoped) + `metadata Json` | add `customer_account_id String?`; widen `type`; write it on every event when a passport session is present |
| `CustomerFashionDNA` (`schema.prisma:844`) | `preference_vector vector(1536)`, `*_affinities Json`, `budget_range Json`, `confidence_score` — one row per retailer relationship | add `customer_account_id String? @unique`; the identity row becomes the source of truth for recs, retailer rows kept for back-compat |
| `ProductEmbedding` (`schema.prisma:700`) | 1536-dim `text-embedding-3-small` per product, `input_hash` de-dupe | ensure coverage for every public ACTIVE product (backfill job) |
| pgvector | enabled (`schema.prisma:9`), `<->` KNN available | none |
| Style quiz, AI Stylist, restock-notify, recently-viewed | built (`customer-profile-req.md` §12 items 8, 9, 11, 12) — same-store / localStorage scope | re-point to identity scope when a passport session exists |

##### 15.2 Signal taxonomy

Extend `CustomerInteraction.type`:

```
view | favorite | unfavorite | enquiry | purchase | try_on
| search | collection_open | not_interested | store_visit | quiz_answer
```

`metadata Json` contract per type:

| type | metadata |
| --- | --- |
| `view` | `{ product_id, dwell_ms, source: "feed"\|"search"\|"catalog"\|"discovery" }` |
| `search` | `{ query, filters: { category?, color?, fabric?, price_max? }, result_count }` |
| `not_interested` | `{ product_id, tags: string[] }` |
| `collection_open` | `{ collection_id, retailer_id, channel: "whatsapp"\|"web" }` |
| `store_visit` | `{ retailer_id, entry: "qr"\|"link"\|"discovery" }` |
| `quiz_answer` | `{ question_id, answer }` |

##### 15.3 Signal weights & decay (feeds the vector + affinities)

| Signal | Weight |
| --- | --- |
| `purchase` | +10 |
| `favorite` | +5 |
| `enquiry` | +4 |
| `try_on` | +3 |
| `collection_open` | +2 |
| `view` | +1 (×1.5 if `dwell_ms > 8000`) |
| `not_interested` | −5 |

Recency decay: exponential, **half-life 60 days**. `confidence_score` = `min(1, interaction_count / 20)`.

##### 15.4 Unified profile store

- **`preference_vector`** = recency-decayed, signal-weighted **mean of `ProductEmbedding.embedding`** over products the shopper interacted with (any store). No model training. Recompute: debounced on write (≤1/min per account) + nightly batch reconcile.
- **`*_affinities` JSON** = tag histograms (color / style / fabric / occasion), aggregated across stores, same shape as today.
- **`budget_range`** = inferred from `search` filters applied + `purchase` prices → `{ p25, p50, p75 }` in paise.
- **Explicit overlays** (always beat inferred signal, applied as hard filters, stored on `CustomerAccount` / `CustomerStoreVisit`): `usual_size`, quiz answers, regional-weave prefs, followed / muted stores.

##### 15.5 New derived tables

```prisma
// Identity-scoped recently-viewed — replaces the localStorage-only same-store
// tracker (customer-profile-req.md item 8) for shoppers with a passport.
model CustomerRecentlyViewed {
  id                  String   @id @default(cuid())
  customer_account_id String
  product_id          String
  retailer_id         String
  viewed_at           DateTime @default(now())
  @@unique([customer_account_id, product_id])
  @@index([customer_account_id, viewed_at])
  @@map("customer_recently_viewed")
}

// Identity-scoped cross-store favorites — delivers deferred item 22.
model CustomerWishlistItem {
  id                  String   @id @default(cuid())
  customer_account_id String
  product_id          String
  retailer_id         String
  created_at          DateTime @default(now())
  @@unique([customer_account_id, product_id])
  @@index([customer_account_id])
  @@map("customer_wishlist_items")
}

// Nightly precomputed store-discovery score per shopper (§16.4).
model StoreAffinity {
  id                  String   @id @default(cuid())
  customer_account_id String
  retailer_id         String
  score               Float
  computed_at         DateTime @default(now())
  @@unique([customer_account_id, retailer_id])
  @@index([customer_account_id, score])
  @@map("store_affinities")
}
```

##### 15.6 Cold start

Until `interaction_count >= 5`: recs fall back to **quiz-tag filter + `usual_size` + trending**. The built style quiz + `usual_size` + first 3 favorites seed the vector.

---

#### 16. Recommendation & Discovery Engine

**No ML training. pgvector cosine + a rules layer.** One ranking function, reused by every surface.

##### 16.1 Ranking pipeline

1. **Candidates** — pgvector KNN (`preference_vector <-> ProductEmbedding.embedding`, ~200) across all public ACTIVE products. Exclude: out-of-stock, muted-store products, `not_interested` product ids, suspended retailers.
2. **Hard filters** — size availability vs `usual_size`; price within `budget_range` ±20%; city / radius when the surface is location-bound; retailer active.
3. **Re-rank** — base = cosine score; boosts: followed store +0.10, same city +0.05, new arrival (<14 d) +0.05, active price-drop +0.05.
4. **Diversity** — max 3 products per retailer in the top 20.

##### 16.2 "For You" feed

- Route: `/for-you` (customer web). Endpoint returns paginated ranking output.
- Cold / empty → quiz-tag + trending (§15.6).

##### 16.3 Personalized search

- Existing keyword / NL search (`"cotton pink suits under ₹2000"`) runs first for recall.
- When a passport session is present, results are **re-ranked** by `cosine(preference_vector, product)` blended 50/50 with the text relevance score.
- Autocomplete suggestions seeded from the shopper's top affinity tags.

##### 16.4 Store discovery

- Route: `/discover-stores`; also feeds the existing Kanchuki Store Directory (`/stores`).
- `StoreAffinity.score` = `cosine(preference_vector, store_catalog_centroid)` + same-city bonus + **co-visitation** ("shoppers with similar taste also visited", from `CustomerStoreVisit`).
- `store_catalog_centroid` = mean of that retailer's `ProductEmbedding`s, recomputed nightly.

##### 16.5 Proactive triggers (push / WhatsApp)

Gated by per-store consent + `is_muted` + **frequency cap 2 / week / store**:

| Trigger | Condition |
| --- | --- |
| New-arrival match | new product, `cosine > 0.82`, followed or previously-visited store |
| Restock | favorited item back in stock (reuses built NotifyWhenAvailable, now identity-scoped) |
| Price drop | active discount on a viewed / favorited item |
| Collection published | a followed store publishes a collection |

---

#### 17. Customer Profile Screen

Routes: `/my-profile`, `/my-stores`. **Everything tracked is visible, editable, and deletable** — this is both DPDP (§18) and the trust mechanic (§4).

| Section | Content |
| --- | --- |
| **Your Style** | affinity tags as chips (`Silk · Bandhani · Festive · ₹3k–8k`); "Retake quiz"; edit / remove any chip (writes an explicit override that beats inferred signal) |
| **Visited Stores** (`/my-stores`) | list with **masked** number shown back (`98765-XXXXX`), first / last visit, per-store mute toggle, "remove me from this store" |
| **Saved** | cross-store favorites (`CustomerWishlistItem`) — delivers item 22 |
| **Recently Viewed** | cross-store (`CustomerRecentlyViewed`) |
| **Enquiries & Orders** | items enquired / purchased, per store, with status |
| **Notifications** | master toggle + per-trigger toggles (new arrivals / restock / price drop / collections) |
| **Data controls** | "Download my data" (JSON), "Turn off personalized recommendations" (keeps account, stops profiling), "Delete my Kanchuki passport" → new `POST /v1/public/passport/delete` (retailer `/account-deletion` page is not reused) |

---

#### 18. DPDP — Profiling (extends §6)

- Behavioral tracking / profiling is a **distinct purpose** → its own itemised notice line: *"Kanchuki records what you view, save, and buy across stores to recommend collections and shops you'll like."*
- **"Personalized recommendations" toggle** on the profile — default ON, one tap OFF. OFF ⇒ stop writing behavioral signals, freeze then clear `preference_vector`, feed falls back to non-personalized. This is the withdrawal mechanism.
- **No profiling of children** — age stays off the passport.
- `ConsentEvent.kind` adds: `PROFILING_ENABLED | PROFILING_DISABLED | DATA_EXPORTED`.
- **Retention** — raw `CustomerInteraction` rows older than 24 months auto-pruned (cron); aggregates (affinities, vector) retained while the account is active.
- **Retailer isolation** — a retailer never sees another store's activity. Retailer-facing taste analytics are **aggregate-only** over their own `customer_store_visits` where `contact_shared = true` (e.g. "62% of your visitors want bridal lehenga under ₹50k"). Build with the `dataviz` skill.

---

#### 19. Roadmap (supersedes §12 — full scope)

§12's Phases 1–3 stay as written (identity + WhatsApp dispatch + `/my-stores`). The profile / recommendation layer adds:

| Phase | Deliverable | Depends on |
| --- | --- | --- |
| **4 — Activity tracking** | `CustomerInteraction` identity-scoped + widened; client event beacon; `CustomerRecentlyViewed`; retention cron | Phase 1 |
| **5 — Unified Fashion DNA** | `CustomerFashionDNA` identity-scoped; affinity + `budget_range` aggregation job; `preference_vector` compute; `ProductEmbedding` coverage backfill | Phase 4 |
| **6 — Profile screen** | `/my-profile` (Your Style, Saved cross-store, Recently Viewed, Enquiries/Orders, notif toggles, data controls); `CustomerWishlistItem` | Phases 4–5 |
| **7 — Recommendations** | ranking pipeline service; "For You" feed; personalized search re-rank; `StoreAffinity` job + `/discover-stores` | Phases 5–6 |
| **8 — Proactive triggers** | new-arrival / restock / price-drop / collection triggers → WhatsApp/push with frequency cap | Phases 2, 7 |
| **9 — Profiling compliance & retailer analytics** | recommendations toggle + freeze/clear; data export; DPDP notice-copy pass + `notice_version`; aggregate retailer taste report | Phases 4–7 |

Full task breakdown with per-task skills, files, interfaces, test plans and acceptance criteria: **`docs/references/history/executed-plans/plans/2026-08-30-shopper-passport-and-profile.md`**.

**Docs to update when each phase ships** (per CLAUDE.md rule 10–11): CLAUDE.md feature index + `docs/BUILD-LOG.md`; `docs/PLAN.md`; `docs/PRO-REQUIREMENTS.md`; `docs/database/DATABASE.md` (new tables + RLS); `docs/API.md` (new endpoints); `docs/SECURITY.md` (§12–18 profiling + PII surface); `docs/customers/customer-profile.md` §12 (items 21–24).

---

##### Sources

- QR / form conversion: [digitalapplied](https://www.digitalapplied.com/blog/landing-page-statistics-2026-conversion-data-points), [Kirro](https://kirro.io/landing-page-conversion-rate), [qr-code-generator](https://www.qr-code-generator.com/blog/qr-code-scan-rate-benchmark/)
- Cross-merchant identity lift: [cardrates/Bolt](https://www.cardrates.com/news/bolt-checkout-boosts-account-signups-and-conversions/), [PYMNTS](https://www.pymnts.com/news/ecommerce/2022/bolt-ceo-commerce-identity-checkout-operating-system-makes-one-click-checkout-ubiquitous/)
- DPDP Rules 2025: [EY](https://www.ey.com/en_in/insights/cybersecurity/decoding-the-digital-personal-data-protection-act-2023), [PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2190014&reg=3&lang=2), [Lexology](https://www.lexology.com/library/detail.aspx?g=7e3af947-10aa-4712-bc1e-54179a613409)
- Safari ITP / cookies: [Stape](https://stape.io/blog/safari-itp), [Datafly](https://www.dataflysignal.com/blog/itp-7-day-cookies-and-how-to-fix-them), [Snowplow](https://snowplow.io/blog/tracking-cookies-length)
- OTP India (SMS vs WhatsApp): [messagecentral](https://www.messagecentral.com/en-in/blog/sms-otp-pricing-india), [anantya](https://anantya.ai/blog/sms-fallback-for-whatsapp-otp-india/), [Authgear](https://www.authgear.com/post/whatsapp-api-pricing/)

---

## 37. Market Research Foundation

> Merged from the former `docs/references/research/` folder. Original founding research now condensed here — the platform has narrowed scope significantly since (Manufacturer/Wholesaler layer, Fashion DNA matching, and checkout all removed; see §1 and the teardown row in BUILD-LOG.md).

### Final Research Report: AI Fashion Commerce Platform for Indian Retailers

> Merged from the former `docs/references/research/final-research.md`.


**Prepared:** June 2026
**Based on:** Retailer → Customer AI Fashion Commerce Platform.md + AI Fashion Sales Assistant - Phase 1.md
**Research Method:** Live web search + structured market analysis

---

#### Executive Summary

Your idea targets a real, massive, and underserved gap: **1.25 million Indian fashion/apparel stores, 70–80% undigitized, with no single platform that combines catalog digitization + AI personalization + WhatsApp commerce + remote virtual try-on + B2B supply chain** in one tool.

No direct all-in-one competitor exists in India for your exact combination. The market is fragmented between VTO tools (which have no CRM) and CRM tools (which have no VTO). **Your platform would be the first to unify these for the offline-first Indian SMB retailer.**

**Verdict: Strong opportunity. Market timing is right. MVP scope is too large — must be cut.**

---

#### 1. Market Size & Opportunity

##### India Fashion Retail Market (2024)

| Metric | Data | Source |
|---|---|---|
| Fashion retail market size | **~$60–70 Billion** | Nexdigm, ResearchAndMarkets |
| Total fashion & accessories stores | **~1.25 Million** | xmap.ai |
| Total retail locations in India | **~7.7 Million** | xmap.ai |
| Market structure | **70–80% unorganized** | India Connected |
| Market growth (CAGR) | **8–13%** | Multiple sources |
| Employment in textile/apparel | **~100 Million people** | FashionUnited India |

**Key insight:** Only ~195,000 clothing stores have verifiable digital presence (listed phone numbers). That means **~1 million stores are completely offline** — this is your addressable market for digitization.

##### AI Virtual Try-On Market (Global, 2024–2026)

| Metric | Data | Source |
|---|---|---|
| Virtual Try-On market size (2025) | **$10–15 Billion** | Mordor Intelligence, SNS Insider |
| AI in Fashion market (2024) | **$2.2–4.9 Billion** | Metatech Insights |
| VTO market CAGR through 2030 | **23–26%** | Grand View Research |
| AI in Fashion broader CAGR | **39–40%** | SNS Insider |
| Conversion lift with VTO | **Up to 94% higher** | Multiple sources |
| Fastest growing region | **Asia-Pacific (incl. India)** | Mordor Intelligence |

**Key insight:** Asia-Pacific is the fastest-growing region for AI fashion tech. India's ethnic wear complexity (saree draping, suit layering) is a specific technical problem — players who solve it well will own the market.

---

#### 2. Competitor Analysis

##### 2A. Direct Competitors: AI Virtual Try-On (India)

| Competitor | What They Do | Gap vs Your Idea |
|---|---|---|
| **TryOnCloud** | High-conversion VTO for Indian ethnic wear, website plugin | No CRM, no WhatsApp commerce, requires a website |
| **AI Vastra** | VTO app for Indian fashion, body mapping, website integration | No CRM, no WhatsApp, online-only |
| **AILUSION** | VTO + AI catalog photography + analytics | Analytics only, no customer DNA, no supply chain |
| **Textronics (Tryon AI)** | Online + in-store smart mirror | Hardware focus, expensive, no CRM |
| **Twinverse (TwinTry)** | India's first 2D AI VTO platform | No CRM, no WhatsApp |
| **TensorGo** | Real-time garment change, return reduction | Online/enterprise focus |

**Critical finding: None of these serve retailers without a website. None have WhatsApp-native commerce. None have a Customer Fashion DNA / AI matching engine.**

##### 2B. Direct Competitors: Retail CRM / WhatsApp Commerce (India)

| Competitor | What They Do | Gap vs Your Idea |
|---|---|---|
| **Interakt** (Jio Haptik) | WhatsApp Business API CRM, Shopify integration | Requires website/Shopify, no VTO, no fashion DNA |
| **Meon CRM** | WhatsApp CRM for Indian SMB retailers, POS integration | No VTO, no AI product matching |
| **DigifyERP** | AI retail management, inventory, CRM, billing | No VTO, no WhatsApp commerce, complex for SMBs |
| **Kylas** | Agentic AI sales CRM, WhatsApp-first | Generic CRM, not fashion-specific |
| **Bikayi** | Online storefront builder for SMBs | Requires customer to browse — not personalized push |
| **DotPe** | Omnichannel POS + digital store | Complex, enterprise-focused, quote-based pricing |

**Critical finding: No existing CRM tool has AI-powered product-to-customer matching based on fashion preferences. No tool works for retailers without a website or ERP.**

##### 2C. Gap Matrix

```
                    Has AI    Has       Has         Works     Has
                    Try-On    Fashion   WhatsApp    Without   B2B
                              DNA CRM   Commerce    Website   Supply Chain
                              
TryOnCloud           YES       NO        NO          NO        NO
AI Vastra            YES       NO        NO          NO        NO
AILUSION             YES       NO        NO          NO        NO
Interakt             NO        NO        YES         NO        NO
Meon CRM             NO        NO        YES         PARTIAL   NO
DigifyERP            NO        PARTIAL   NO          NO        NO

YOUR PLATFORM        YES       YES       YES         YES       YES   ← UNIQUE
```

**This is your moat: the combination that no one else has.**

---

#### 3. WhatsApp Commerce in India

##### Why WhatsApp is the Right Channel

- India has **500M+ WhatsApp users** — the highest in any country
- Small retailers already use WhatsApp to share product photos manually
- Customers are comfortable ordering on WhatsApp
- No app download required for customers = zero friction
- WhatsApp Business API enables automation at scale

##### Key Tools in the Ecosystem

| Tool | Pricing | Best For |
|---|---|---|
| **Interakt** | ₹1,799–2,499/month + Meta conversation fees | D2C brands on Shopify |
| **Picky Assist** | Freemium + paid tiers | Multi-agent team inbox |
| **WACTO** | Subscription-based | Automation + multi-channel |
| **Getgabs** | Subscription | Bulk marketing campaigns |
| **AiSensy** | Free tier available | Micro-businesses |

**Warning: WhatsApp Business API adds Meta's per-conversation fees (Marketing/Utility/Service categories) on top of platform fees. Your pricing model must account for this pass-through cost.**

---

#### 4. India SaaS Pricing Benchmarks

| Tier | Monthly Price (INR) | Included Features |
|---|---|---|
| **Starter** | ₹500–₹1,000 | Basic billing, GST, limited products |
| **Growth** | ₹1,500–₹3,500 | Inventory + CRM + analytics |
| **Enterprise** | ₹5,000+ | Multi-store, advanced AI, custom |

**Annual plan alternative:** ₹7,000–₹15,000/year — preferred by Indian SMBs who resist monthly subscriptions.

**Critical pricing rules for India:**
- Price in INR only (USD billing creates friction + tax complexity)
- Support UPI payment for subscriptions
- Offer annual discount (20–30%) to overcome subscription fatigue
- Bundle onboarding support — Indian SMBs expect "service as software"
- Your real competition is **free tools: WhatsApp, Google Sheets, paper ledgers**
- ROI framing works better than feature listing: "earn ₹X more per month"

---

#### 5. Idea Refinement & Critical Analysis

##### What the Idea Gets Right

1. **Retailer-first, customer-optional** — customer doesn't need to install an app. Correct.
2. **WhatsApp as the delivery channel** — matches Indian shopping behavior exactly.
3. **AI matching engine (Fashion DNA)** — this is the highest-value differentiator. No competitor has it.
4. **Works without website/ERP/barcode** — removes the biggest barrier to SMB adoption.
5. **Photo-first product upload with AI tagging** — right approach for non-technical retailers.
6. **Family sharing on try-on** — culturally sharp insight for Indian joint-family purchase decisions.
7. **Manufacturer → Wholesaler → Retailer network** — network effects that lock in all three tiers over time.

##### Hidden Assumptions That Must Be Validated

| Assumption | Risk Level | How to Validate |
|---|---|---|
| Retailers will consistently upload product photos | HIGH | Pilot with 10 shops, measure upload rate after 2 weeks |
| AI try-on quality will be acceptable for ethnic wear (saree draping, unstitched suits) | HIGH | Test Fashion V-Tone v1.5 on 50 ethnic wear samples before shipping |
| Customers will upload their own photo for remote try-on | MEDIUM | Survey 50 customers about photo upload comfort |
| Retailers will pay ₹999–2,499/month | MEDIUM | Offer 30-day free trial, track conversion to paid |
| WhatsApp collection links get opened and acted on | MEDIUM | A/B test with 5 retailers, measure open + enquiry rate |
| Retailer staff will actually use the AI search in-store | MEDIUM | Observe store workflow before building — staff may prefer manual |

##### What is Missing from Current Plan

1. **GST integration** — [CRITICAL] Any retail software in India MUST support GST invoicing. Currently not mentioned. Required for legal compliance.
2. **Regional language UI** — Hindi, Gujarati, Punjabi, Tamil essential for Tier 2/3 city adoption. Not in MVP scope but needed for Year 1.
3. **AI try-on quality benchmark** — No acceptance criteria defined. What percentage of try-ons must look "good enough"? Define before building.
4. **WhatsApp API cost budget per retailer** — Meta charges per conversation. At 200 customers × 4 messages/month = 800 conversations × ₹0.38 = ₹304/month in API costs alone. Must be included in your pricing math.
5. **Pricing model gaps** — Per-try-on usage billing is smart for cost control, but creates unpredictable costs for retailers. Consider bundled try-on credits instead.
6. **Onboarding model** — No mention of how retailers get started. First 10 products are the hardest. Need a "setup assistant" flow or human onboarding support.

---

#### 6. MVP Scope — What to Build First

##### Problem with Current Phase 1 Scope

The current Phase 1 is too large. It includes:
- Customer mobile web experience
- Remote AI try-on
- WhatsApp commerce
- Full Fashion DNA CRM
- Campaign system
- UPI payment tracking
- Order management
- Shipping module

This is 12–18 months of work, not an MVP.

##### Recommended MVP (3–4 months)

**Goal:** Prove that retailers will use AI-assisted product digitization and that customers engage with WhatsApp collection links.

**Build only:**
1. Retailer mobile app — photo upload + AI auto-tagging (category, color, fabric, occasion)
2. Basic product catalog with rack/shelf location
3. Basic customer list (name, phone, color/style/budget preferences — manual input)
4. WhatsApp collection link generator — retailer selects products, system generates shareable link
5. Customer mobile web page — view products, mark favorites, send enquiry to retailer
6. Basic in-store AI search — "show cotton pink suits under ₹2000"

**Defer to Phase 2:**
- AI matching engine / Fashion DNA (build after collecting preference data)
- Remote virtual try-on (add after proving collection link engagement)
- WhatsApp Business API automation (start with manual sharing, upgrade later)
- Manufacturer/Wholesaler layer
- UPI payment tracking

**Why this order matters:** The AI matching engine is only as good as the preference data behind it. You cannot build it well without 3–6 months of real retailer + customer behavior data. Build the data collection layer first.

##### MVP Success Metrics

| Metric | Target at 90 Days |
|---|---|
| Retailers onboarded | 50 shops |
| Products uploaded per retailer | ≥ 50 products |
| Collection links sent per retailer/month | ≥ 10 |
| Collection link open rate | ≥ 40% |
| Enquiry-to-order conversion | ≥ 15% |
| Retailer retention at 60 days | ≥ 60% |

---

#### 7. Recommended Positioning

##### Product Name (Suggestion)

> **VastraAI** — "Your Store's AI Sales Assistant"
> (vastra = garment in Sanskrit/Hindi; familiar to target audience)

##### Core Promise (One Line)

> "Digitize your clothing store in minutes, send personalized collections on WhatsApp, and let customers try outfits from home — no website, no app, no tech skills needed."

##### Target Customer (Phase 1)

- **Primary:** Indian clothing retailers (suits, kurtis, sarees, ethnic wear) in Tier 1–2 cities
- **Shop size:** 1–3 staff, no website, 200–1,000 customers, ₹10–50L annual revenue
- **Most receptive:** Retailers already sending product photos on WhatsApp manually

##### Positioning vs. Competitors

| vs. | Your Advantage |
|---|---|
| TryOnCloud / AI Vastra | You work offline-first; you have CRM + customer matching |
| Interakt / Meon CRM | You have product intelligence + virtual try-on |
| DigifyERP | You require zero tech setup; photo-first, not data-entry |
| WhatsApp + Google Sheets | You make it AI-powered and trackable |

---

#### 8. Pricing Recommendation

##### Tiered Subscription (INR, per retailer/month)

| Plan | Monthly | Annual | Included |
|---|---|---|---|
| **Starter** | ₹999 | ₹9,999 | 500 products, 200 customers, 50 collection links/month, basic AI tagging, manual WhatsApp share |
| **Growth** | ₹2,499 | ₹24,999 | 2,000 products, 1,000 customers, unlimited links, AI matching, 100 try-ons/month, TV display mode |
| **Pro** | ₹4,999 | ₹49,999 | Unlimited products/customers, multi-staff, WhatsApp API automation, 500 try-ons/month, campaign system, analytics |

##### Usage-Based Add-Ons

| Item | Price |
|---|---|
| Extra try-on credits (per 50) | ₹299 |
| WhatsApp API conversations (per 100) | ₹49 (pass-through of Meta cost) |
| Additional staff seat | ₹199/month |

**Freemium entry:** 14-day free trial, all Growth features, no credit card required. Convert on trial end.

---

#### 9. Key Risks

##### High Risk

1. **AI try-on quality for ethnic wear** — Saree draping, dupatta placement, and unstitched suit layering are technically harder than Western wear. Fashion V-Tone v1.5 (Apache 2.0, maskless) handles raw product photos better than CatVTON. Fine-tune with LoRA for sarees, lehengas, and unstitched suits if needed.

2. **Retailer behavior change** — Getting a shopkeeper to upload 200 products and maintain them is hard. Many will try once and drop off. Solve with: bulk WhatsApp image import, staff who help with initial upload (service model), and AI that does 90% of the work from one photo.

3. **WhatsApp API dependency** — Meta can change pricing, restrict access, or ban accounts. You need a fallback (SMS, email, app notification).

##### Medium Risk

4. **Unit economics with AI** — Each try-on costs real money (API call to image generation model: ₹5–15/image). At ₹999/month with 50 try-ons included, margins are tight. Monitor cost per try-on carefully.

5. **Competition from Reliance / Jio** — Reliance already owns Jio, JioMart, and invested in Haptik (Interakt). They have the distribution to enter this space. Your moat must be deep fashion domain expertise and ethnic wear quality.

##### Low Risk (but watch)

6. **Data privacy for customer photos** — Your plan already addresses this (auto-delete, consent). Regulatory risk is low if you implement correctly.

---

#### 10. Final Recommendation

##### Go / No-Go?

**GO — with scope reduction.**

The market gap is confirmed and real. No single competitor combines your full stack. The timing is right: Indian retailers are being pushed to digitize post-COVID, WhatsApp commerce is mainstream, and generative AI has made virtual try-on accessible.

**The idea is strong. The Phase 1 scope is too broad. Cut it to the catalog + WhatsApp link MVP, validate in 90 days, then build the AI matching engine and try-on on top of real data.**

##### Immediate Next Steps

1. **Identify 10 clothing retailers** (friends, family, local market) willing to be beta users. Do not build anything yet — observe their workflow for 1 week.
2. **Test existing VTO APIs** on 20 ethnic wear product images. Score quality honestly. Decide: use existing API or wait for better one?
3. **Build the WhatsApp collection link manually first** — create a simple mobile web page, populate products by hand for 2–3 retailers, send links, measure if customers open and enquire. If yes, build the automation.
4. **Validate price point** — ask 20 retailers "would you pay ₹999/month for this?" Get honest answers, not polite ones.
5. **Register GST** and plan for GST invoice generation from day one.

---

#### Sources

- nexdigm.com — India fashion retail market size
- xmap.ai — India retail store counts
- indiaconnected.co.uk — India SMB retail structure
- mordorintelligence.com, snsinsider.com — VTO market size and CAGR
- metatechinsights.com — AI in Fashion market
- aivastra.com, tryoncloud.com — India VTO competitor landscape
- digifysoft.in, meon.co.in — India retail CRM competitors
- timesmobile.in, interakt.shop, groweon.com — WhatsApp commerce tools
- productgrowth.in, hubler.ai — India SaaS pricing benchmarks
- gokwik.co, interakt.shop, dotpe.in — Platform pricing comparison

---

*Report generated by AI assistant using live web search. All market figures are estimates from third-party sources. Validate critical numbers independently before making investment decisions.*

---

### Original Founding Blueprint (2026-07, superseded)

> Condensed from the former `docs/references/research/ai-fashion-sales-assistant-phase-1.md` (1,135 lines) — the earliest product vision, kept here for historical rationale rather than in full, since most of it describes scope that was never built or was later cut.

The original blueprint envisioned a 4-tier network — Manufacturer → Wholesaler → Retailer → Customer — with a 5-phase rollout (Phase 1 Retailer In-Store MVP → Phase 2 Wholesaler Catalog Network → Phase 3 Manufacturer Layer → Phase 4 Marketplace/Ordering → Phase 5 Advanced AI Platform), per-tier subscription monetization, and a Fashion DNA preference-matching engine as a core differentiator.

What actually shipped diverged early and stayed diverged: development committed to Phase 1 only (Retailer + Customer, no Wholesaler/Manufacturer tier ever built — see §2 Target Users and §10 Out of Scope), and Fashion DNA matching was built then fully removed 2026-08-31 (migration 082 teardown, BUILD-LOG.md). The AI auto-tagging, color-variant, and in-store search ideas from this blueprint did ship, in simplified form, as part of the actual MVP (§3).



## 40. F-043 Social Post Scheduler — daily FB/IG carousel plans — 🟨 APPROVED 2026-10-15, TASKS 1–5 BUILT (PRs #80–#82 + hardening unmerged except Task 1)

> Full spec: `docs/tasks/pending/post-scheduler.md` (decisions D1–D9, build order §10). Extends F-031 Phase 2 composer;
> closes its "auto-post" and "scheduling" open items.

**What:** a retailer defines one posting plan per platform (Facebook, Instagram): weekdays, one daily IST time, a
batch-size range per day (cap 10 slides, IG), product source, optional cover slide, free image-template rotation,
horizon (1 wk / 2 wk / 1 mo). Kanchuki fills a calendar; the retailer reviews it once; posts then publish
automatically through the existing Composer fan-out path. Caption is AI-filled and editable per post.

**Rules locked by the owner:**
- Scheduling is owned by Kanchuki (queue + clock in our app). Meta is only the publish endpoint.
- No AI Studio generation inside the scheduler — it uses the product's existing images; free templates only.
- Admin controls per-plan limits from the admin dashboard (plan feature matrix F-013 + quota system F-010);
  all plans seeded equal (post daily) at launch.
- Alerts are in-app only (no WhatsApp): a status card on the retailer dashboard and for the retailer's manager,
  showing Meta token days left, scheduled posts left, AI Studio shoots left, and failures with plain-language
  reasons. Manager can retry/skip/edit/pause; reconnecting Meta stays owner-only.

**Owner-side:** Meta App Review checklist (spec §9); migrations applied by the owner from the admin dashboard.

**Status:** spec approved. **Task 1 built 2026-10-15** — schema (`post_schedule_plans`, `scheduled_posts`,
`scheduled_post_items`), plan builder, calendar API, admin keys (`SOCIAL_SCHEDULER`, `SCHEDULED_POST`,
`ACTIVE_SCHEDULE_PLAN`), manager routes. Migrations 128 + 129 applied in prod.
**Task 2 built 2026-10-16** — publish tick (`jobs/scheduled-post-publish.ts`, cron every 5 min): CAS claim
READY→PUBLISHING, original photos through the Composer's Meta primitives (idempotent on `client_post_id`), 3× retry with
backoff, 2 h grace then MISSED, feature/quota/plan-status re-checked at publish time, `SCHEDULED_POST` counted on success
only, curated failure reasons from `MetaApiError` codes, daily token-health pause. **Task 3 built 2026-10-16** — mobile scheduler UI
(`apps/mobile/app/social/schedule/*`: status card, plan form, calendar review + confirm, caption edit / skip / swap /
remove, pause / resume / end) and the derived `GET /v1/retailers/me/social/schedule/status`; banner on the home tab +
Growth hub. **Task 4 built 2026-10-16** — five free image templates rendered with sharp (white + price strip, New Arrival badge,
festival frame, store-logo corner, collage cover), styled per slide / post / plan with a rotation pool; rendered at
publish so price and festival are current. **Task 5 built 2026-10-16** — hardening: API image now ships a font (template
text rendered blank on `node:22-slim`), status card keeps platforms whose account went inactive while a plan is live,
manager/styling route pins; launch checklist `docs/runbooks/f-043-scheduler-launch-checklist.md`. Not built: Meta
code-map widening, ended-plan R2 cleanup, scheduled-row retention purge (triggers in the checklist). Not verified on
device / live Meta / live R2. Built-vs-spec deviations: `docs/tasks/pending/post-scheduler.md` §10a–§10e.

## 41. F-044 Enquiry Basket → Team Inbox (Release 1) + In-Store Try-On (Release 2) — 🟨 APPROVED 2026-10-17, IN BUILD

**Spec:** `docs/tasks/pending/enquiry-basket-team-inbox-and-instore-tryon.md` (§3, §8, decisions §11.1, release plan §11.7).

Customer sends all their picks to the store in one enquiry; the store team sees them in an Enquiries inbox, one person takes each one (owner, manager, salesperson), owner + manager can reassign. Phone masked server-side for non-owners. No try-on, no push in Release 1.

| Task | Status |
|---|---|
| E7 — pin try-on POST to owner + manager (`staff-access.test.ts`) | ✅ Built 2026-10-17 |
| E6 — customer try-on off (`CUSTOMER_TRY_ON_ENABLED = false`, customer routes 404, `try_on_enabled` false with no plan read; in-store try-on unchanged; withdraw stays live) | ✅ Built 2026-10-17 |
| E1 — persist all `product_ids` + assignment columns (migration 130 applied 2026-10-17), RC-066 phone-mask fix | ✅ Built 2026-10-17 — migration 130 applied 2026-10-17 |
| E2 — customer web "Send my picks to the store" (web enquire proxies + one POST from the wishlist, wa.me fallback) | ✅ Built 2026-10-17 — needs E1 deployed (migration 130 live 2026-10-17) |
| E3 — Enquiries inbox + Take / reassign | ✅ Built 2026-10-17 — every role sees + takes (D2), reassign owner + manager, phone masked for non-owners; migration 130 live 2026-10-17 |
| E4-lite — unread badge (poll) | ✅ Built 2026-10-17 — home "Enquiries" tile shows the NEW count, polled every 30 s only while Home is focused, refetched on return from the inbox |
| E5 — route to `whatsapp_number ?? phone` + shared-number copy | ✅ Built 2026-10-17 — enquire route + every public payload resolve the number once (`enquiryPhone`), same `phone` key; settings copy + "Not set" warning; RC-067 (+91 dropped for 91-prefixed numbers) fixed |

### Release 2 — in-store try-on ("Try on with customer", E8) — 🟨 MERGED to `main` 2026-10-17 (PR #103, `2343e492`), flag OFF, device-unverified

Owner / manager photographs the customer once from an enquiry card and gets a swipeable gallery of one try-on per enquiry product, on the staff phone only. The wearer photo is never stored; results are discarded on exit (and swept after `IN_STORE_RESULT_TTL_HOURS` = 2). Customer-facing try-on stays OFF. Plan: `docs/superpowers/plans/2026-10-17-enquiry-r2-instore-tryon.md`; owner checklist + known gaps: spec §11.7.

| Task | Status |
|---|---|
| T1 — pending-aware quota, in-store-pure Bearer path, `GET /v1/products/try-on/quota` | ✅ Built 2026-10-17 |
| T2 — `POST /v1/products/try-on/discard` + 2 h in-store age sweep | ✅ Built 2026-10-17 |
| RC-068 — delegates refused on all try-on routes (`requireTryOnStaff`) | ✅ Fixed 2026-10-17 |
| T3 — mobile session orchestrator | ✅ Built 2026-10-17 |
| T4 — `enquiry-try-on` screen + keep-awake (EAS rebuild) + server-side discard of running jobs | ✅ Built 2026-10-17 — device-unverified |
| T6 — try-on top-up packs (admin `ResourcePack`, Razorpay web checkout, inactive until launch) | ✅ Built 2026-10-17 — no real Razorpay round trip |
| T7 (E11) — GPU-seconds logging + super-admin usage report | ✅ Built 2026-10-17 — migration 131 **applied in prod 2026-10-17 (owner)** |
| T5 — docs + owner checklist | ✅ 2026-10-17 |

---

## 42. F-045 My Style — customer photo → cross-store suggestions — 🟨 PHASES 0-2 BUILT AND MERGED 2026-10-19 (PR-1..PR-10b), NOT BROWSER/DEVICE-VERIFIED; PR-11 GATED, NOT STARTED

> **Update 2026-11-27 (customer-profile Phase 4 "Size that works", branch `feat/my-style-size`, not merged, no migration):** a standard women's size chart in code (`STANDARD_SIZE_CHART` / `standardChartFor`, stitched women's wear only) backs "Your size" when a product has no chart of its own; the store chart always wins. Only products with `sizes[]` ticked get a label. Kids feed never sized. Feed `meta.size_matches` counter, illustrated measuring guide, optional retailer chart (inches) on the mobile add/edit form. Spec `docs/superpowers/specs/2026-11-27-my-style-size-design.md`. Not device-tested.

**Spec:** `docs/tasks/pending/my-style.md` (decisions D1–D6 §0, PR map §6, test plan §7). Supersedes F-039 MID; independent of F-040 customer try-on (which is OFF, F-044 E6).

> **Update 2026-11-15 (product audience, branch `feat/product-audience`, not merged):** "Who is it for" is now stored (`products.audience`: WOMEN / MEN / BOYS / GIRLS / KIDS_UNISEX, plus `kids_age_group` for kids; NULL = not decided; migration 160, owner applies before deploy). Retailers set it with chips on add / edit / import review, the AI tagger pre-fills blanks, and an owner-run dry-run-first backfill covers old rows. The feed's "For my child" now narrows by the stored audience (Girl or Boy, unisex matches both; NULL rows fall back to the keyword rule) and boosts matching age bands (+0.1 exact, +0.05 adjacent, never a filter). Not device/browser verified, backfill and real-model tagging never run, age weights untuned. Detail: BUILD-LOG part-7 §2026-11-15 (product audience).
>
> **Update 2026-11-15 (RC-167, branch `fix/my-style-find-similar-filter`, not merged):** "Find similar" is a filter, not a re-rank. Only products in the photo's category (strict gate; `Other` skips it) with similarity ≥ `MY_STYLE_SIMILAR.minSimilarity` (0.6) are shown, closest first; `meta.similar.matched` counts them and the page says "No close match nearby" when it is 0. Untagged products (no colour/category) are hidden by design. Not browser/device-verified; threshold untuned.

Signed-in customer opens `/my-style` (customer web only), gives a selfie / a garment screenshot / a short form (kids: form or AI Stylist text only, never a photo), and gets in-stock articles ranked **best-match first** across stores (sort: Best match · Nearest · Price), then enquires per store. **Enquire only — no online purchase for the next 3–5 months (owner decision D6); online purchase is a later phase and nothing for it is built.** Photos are never stored. Kanchuki pays AI cost; per-customer monthly limit is admin-editable.

| Phase | PRs | Status |
|---|---|---|
| 0 — no photo (schema, colour families, feed API, web shell, multi-store enquiry) | PR-1…PR-5 | 🟨 Built, merged 2026-10-18 (not browser-verified) |
| 1 — selfie analysis + admin | PR-6…PR-8 | 🟨 Merged (#122, #123, #124); migrations 133/134 applied in prod; never run against a real Vision provider |
| 2 — find-similar + feed tabs + complete-the-look | PR-9, PR-10a, PR-10b | 🟨 Merged (#125, #132, #133, no migrations); AI occasion tagging #127 (backfill built, not run); not browser/device-verified |
| 3 — try-on hand-off | PR-11 | ⛔ Gated on `CUSTOMER_TRY_ON_ENABLED` + F-040 launch |

---

**2026-11-15 redesign + fixes (RC-168/169/170, branch `fix/my-style-redesign-and-fixes`, not merged, not device-tested):** cards use one 4:5 frame; Sort has its own row and Near me / Filters wrap; "Complete the look" is a real button. The adult feed leaves kids' wear out (keyword match on category + subtype, no new column); "For my child" shows kids' wear only. The quick quiz save is awaited and a "Your style" card shows what is saved (`meta.taste`). The photo-read limit (3 / month, shared by selfie and Find similar) is unchanged; its refusal now says when it resets.

## 43. F-046 Retailer staff push notifications (F-044 Release 3) — 🟨 SLICES 1–3 MERGED 2026-10-19, BUILT, NOT DEVICE-TESTED

**Spec:** `docs/tasks/pending/staff-push-notifications.md` (decisions, slice notes, owner steps). Parent: F-044 §41. Separate from F-036 (customer web push).

The owner, managers and salespeople get a push on their phone when a customer sends a new enquiry (new enquiry only; no taken or reassigned pushes). Delivery is the Expo push service, which relays to FCM and APNs. The payload carries "New enquiry" plus the item count and the enquiry id only, never the customer phone, name or product names (F-037, RC-066). Catalog and support delegates never receive it. The 30 s badge poll stays as the fallback.

| Slice | Status |
|---|---|
| 1 — migration 135 `staff_push_devices` (RLS, no app DELETE), `POST /v1/push-devices/register` and `/unregister`, staff allowlists | ✅ Merged 2026-10-19 (PR #137) |
| 2 — `jobs/enquiry-push.ts`, queue `kanchuki-push`, hooked into both enquiry creators, `DeviceNotRegistered` soft-disable, delayed receipts job (no `repeat.limit`) | ✅ Merged 2026-10-19 (PR #137) |
| 3 — mobile: `expo-notifications`, registration after sign-in (owner and shop staff only), tap opens `/enquiries`, Home badge refetch on push | ✅ Merged 2026-10-19 (PR #138), not device-tested |
| 4 — docs (this section, BUILD-LOG, PLAN, CLAUDE.md index) | ✅ 2026-10-19 |

**Owner steps before any push can be tested:** confirm migration 135 is applied (combined SQL check in the spec, expected true, 1, true, false); Firebase project + `google-services.json`; FCM V1 key via `eas credentials`; EAS file env var `GOOGLE_SERVICES_JSON`; EAS rebuild (native module, not in Expo Go); AD_ID guard (`scripts/check-aab-ad-id.mjs`) on that build; device test as owner with a customer enquiry.

**Not verified / known gaps (unfixed on purpose, owner decides):** no push has reached a real device; a cold-start notification tap is held until the session is authenticated and is the likeliest thing to need a fix; a session ending by token expiry skips push unregister; stale `disabled_at` rows are not pruned (the app role has no DELETE).


## 44. Admin social design templates (F-number unassigned) — 🟨 T1–T5 BUILT 2026-11-04/05, NOT BROWSER/DEVICE-TESTED

**Spec:** `docs/tasks/pending/admin-social-design-templates.md` (decisions D1–D7 settled by owner). Admin builds free designs (background art + variable layers) in Admin → Social Templates → Design Library; retailers will pick one in the composer/scheduler (T4); a paid AI tier follows (T5).

| Task | State |
|---|---|
| T1 retailer templates fixes | ✅ `9a2a3bf7` |
| T2 spec validator, sharp renderer, `design_templates` (migration 152) | ✅ `845c0372`, migration applied in prod |
| T3 admin API + Design Library tab + editor + live preview + seed script | ✅ built on `feat/design-templates-t3`, tests green, not browser-tested, seed not run |
| T4 retailer picker + render at publish | ✅ `3d155ad0` (composer + scheduler slide style; multi-slot designs and per-slide headline/offer text added after, migration 153 unapplied) |
| T5 paid AI custom-prompt tier | 🟨 Built, **dark**: `POST/GET /me/ai-designs`, job on the studio queue, `ai_custom_designs`, mobile `social/ai-design.tsx`. Migrations 154–156 applied. `plan_limits` `AI_CUSTOM_TEMPLATE` set 100/200/300 (2026-11-16); Plan Features row "AI Custom Designs" still OFF until the owner toggles it. `social_templates` retired (migration 156). No real FLUX run, no device test yet |
| T6 starter pack | 🟨 Built 2026-11-05: 10 original code-drawn designs (Diwali, Navratri, Eid, Karwa Chauth, Wedding, Holi, Independence Day, Sale, Under-price 4-up collage, Visit-us card) in `apps/api/src/lib/design-seed-data.ts`, seeded as DRAFT by the owner-run script (`--apply`; dry-run only so far). Not yet in the pack: Rakhi, Limited stock, Back in stock, Look of the day, Store intro, FB 1.91:1 (no such format exists) |
| Hindi (Devanagari) font in API image | 🟨 Bundled in `apps/api/Dockerfile`, not verified on Railway |

---

**AI poster styles (2026-11-17):** Merged 2026-11-17 (PR #303); migration 164 (`design_templates.ai_prompt`) applied by owner (owner's report, date not given, not read back); nothing run against real FLUX; no device test; no browser check of the admin editor; EAS build needed. Admin sets a scene prompt + rect scrim per style; the retailer types only a headline and offer. See `docs/runbooks/ai-poster-styles-owner-steps.md`.

## 45. F-047 Scan & Sell billing screen — ✅ BUILT + MERGED 2026-11-15 (T1–T8), OWNER DEVICE-TESTED (summary only)

**Spec:** `docs/tasks/done/scan-billing-sell-screen.md` (owner decisions §10 final). Closes the "stale catalog after an in-shop sale" gap: one counter bill of several articles sold in one tap, stock decremented per size, Undo within 10 minutes, works offline.

| Area | State |
|---|---|
| Ledger | `product_sales` (migration 158) + `undone_by_staff_id` (migration 159), both applied in prod. See DATABASE.md. |
| API | `POST /v1/products/sell`, `POST /v1/products/sell/:billId/undo`; owner + staff only, delegates 403; idempotent on `client_bill_id`. See API.md. |
| Mobile | `apps/mobile/app/product/sell.tsx`, offline queue `sell-queue.json`, replay in `useSyncQueue`. |
| Review fixes | RC-164, RC-165, RC-166. |
| Device test | Owner reported all working on the new EAS build, 2026-11-15; per-step results not itemised. |
| Open, not built | Untracked one-off product double sale; stuck Redis claim has no age alert; salesperson can undo any bill; plus the residuals listed in the spec's T8 section. |
