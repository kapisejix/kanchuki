# R-01 — AI Studio Shoot quality (prompt + engine R&D)

> **Stage:** 1 Researching · **Owner:** product owner + team · **Started:** 2026-11-28
> **Scope approved:** 2026-11-28 (R&D Lab §3 of `README.md`). Nothing built yet.
> **Hard rule:** no `apps/mobile` change and no change to the production Studio Shoot flow until Stage 5 (owner sign-off).

## 1. Problem

The owner's verdict is that the AI Studio Shoot output (F-032) is not good enough: "the prompts are pathetic, not generating what I was thinking."

What we know from the code (`apps/api/src/lib/studio-shoot.ts`) and earlier RCs:

- **Prompt-driven engines guess the garment.** Kontext, Gemini, Flux, GPT-image and Qwen rebuild the person *and* the clothes from the prompt and the photo. Naming the garment narrows the guess but does not lock it: colour, print, embroidery and length drift.
- **Try-on engines keep the garment but have no sense of scene.** That is why the two-step pipeline exists: model reference, then try-on, then scene.
- **Multi-piece outfits break.** Dupatta, jacket and bottom get dropped or redrawn as a scarf (CatVTON multi-piece finding).
- **The prompt is a stack of clauses** (scene-only prefix + garment identity + demographic + hem landmark + style prompt). Nobody has tested which clause helps and which one fights the others.
- **Input photo type varies** (hanger, flat-lay, mannequin, worn, low light) and every type gets the same prompt.
- RC-027 (the product photo never reached the model) is fixed. RC-175 (job key ownership) is fixed.
- There is no standard test set and no scoring, so every past change was judged by eye on a few photos.

## 2. Goal & pass criteria

- **Goal:** for every published style, the output shows **the retailer's exact garment** on a believable Indian model in the right scene, good enough to post without editing.
- **Pass (per prompt version + engine):**
  - every rubric score (README §3.4) averages **≥ 4.0**, with no single item below 3 on garment fidelity;
  - **Sellable = yes on ≥ 90%** of the golden set;
  - cost per **sellable** image ≤ the budget in §6.
- **Sign-off:** the owner writes "100% satisfied" with the date in §9. Only then does Stage 5 start.

## 3. Engines to compare

All engines already exist in `STUDIO_ENGINES` (`packages/shared/src/constants/index.ts`), so no new vendor is needed to start.

| Engine id | Type | Keeps garment? | Notes |
| --- | --- | --- | --- |
| `bfl_kontext` | Prompt edit | Guess | Current default for many styles |
| `gemini_image` / `gemini_image_pro` / `nano_banana` | Prompt edit | Guess | Strong at scenes and Indian faces? To test |
| `flux2_pro` | Generate | No | Used for the model reference step |
| `gpt_image_2_low/medium/high` | Prompt edit | Guess | Quality tiers, cost rises with tier |
| `qwen_edit` | Prompt edit | Guess | Cheap; test fidelity |
| `grok_imagine` | Generate | No | Scene ideas only |
| `vton_kontext` / `vton_gemini` | Two-step: try-on + scene | **Yes** | Best bet for fidelity; check multi-piece |

Research outside the current list (Stage 1 desk work, no spend): Botika-style garment-locked pipelines, a newer open try-on model with multi-garment support, and adding a segmentation mask per piece (top / bottom / dupatta) before try-on.

## 4. Lab tool: Studio Prompt Playground

Built under `/admin/rnd/studio` (web, admin only) and `/v1/admin/rnd/*` (API). Runs go through the BullMQ queue `rnd-studio`, a separate queue so lab load never delays retailer jobs. Features are in README §3.2–§3.7. R-01 specifics:

- **Prompt blocks** come from the same builder functions production uses (`garmentIdentityClause`, `hemLandmarkClause`, demographic map, scene prefix, style prompt). The lab calls them with a block on/off mask and an override text per block. **Production code stays unchanged.** The builders get one optional `overrides` argument that defaults to today's behaviour.
- **Matrix run:** pick versions × engines × golden-set items. The screen shows the run count and estimated ₹ and needs a confirm. It is blocked if the run would cross the daily cap.
- **Reference images:** each style can hold 3–5 owner "this is what I want" images, shown next to every output while scoring.
- **Promote:** copies `prompt` (and `engine` if changed) into `studio_styles` for that slug, after a confirm. It stores the previous value in `rnd_promotions` for rollback.

## 5. Golden set (v1)

26 items. Owner/team photos or `DUMMY-` products only, with no shopper photos. Source images come from `docs/ai-studio/effect-photos/products/` (23 items exist) plus 3 to shoot.

| # | Garment | Audience | Photo type | Hard part |
| --- | --- | --- | --- | --- |
| 1 | Silk saree, heavy zari border | Women | Folded flat-lay | Drape + border fidelity |
| 2 | Printed cotton saree | Women | Hanger | Print repeat |
| 3 | Bridal lehenga, 3 pieces | Women | Mannequin | Multi-piece, embroidery |
| 4 | Party lehenga, net dupatta | Women | Hanger | Sheer dupatta |
| 5 | Anarkali suit + dupatta | Women | Hanger | Length (floor) |
| 6 | Straight kurta set, 3 pieces | Women | Flat-lay | Bottom + dupatta present |
| 7 | Short kurti, bold print | Women | Worn (selfie mirror) | Remove original person |
| 8 | Chikankari kurti, white | Women | Low-light phone | White-on-white detail |
| 9 | Co-ord set | Women | Flat-lay | Two pieces match |
| 10 | Western dress, solid | Women | Hanger | Colour exact |
| 11 | Gown, sequins | Women | Mannequin | Sparkle realism |
| 12 | Men's kurta pyjama | Men | Hanger | Proportions |
| 13 | Sherwani + stole | Men | Mannequin | Multi-piece |
| 14 | Nehru jacket over kurta | Men | Flat-lay | Layering |
| 15 | Formal shirt, checks | Men | Folded | Check pattern alignment |
| 16 | Jeans | Men | Flat-lay | Bottom-only item |
| 17 | T-shirt, logo print | Men | Hanger | Text/logo not altered |
| 18 | Teen girl lehenga | Teen girl | Hanger | Age right |
| 19 | Teen boy kurta | Teen boy | Flat-lay | Age right |
| 20 | Kids frock | Kids girl | Flat-lay | Child model safety + scale |
| 21 | Kids ethnic set | Kids boy | Hanger | Scale |
| 22 | Dupatta only | Women | Spread flat | Accessory-only item |
| 23 | Blouse only | Women | Hanger | Partial outfit |
| 24 | Winter shawl | Unisex | Folded | Texture |
| 25 | Plus-size kurta | Women | Hanger | Body type |
| 26 | Dark saree on dark background | Women | Low contrast | Edge detection |

Run every published style on the items it applies to (by audience), not all 26 × all styles. Start with the **5 most-used styles** (top `usage_count`) to keep spend down.

## 6. Budget

- **Daily R&D cap:** owner sets it in Admin. The suggested start is ₹1,500/day.
- **Phase A (engine shoot-out):** 5 styles × ~10 applicable items × 6 engines × 1 seed is about 300 images. Estimated cost and per-engine prices go here once the lab shows them. No numbers are guessed in advance.
- **Cost per sellable image** = total ₹ ÷ sellable outputs. Target: fits inside the Starter ₹4,999 plan's Studio quota with margin. Check against `plan_pricing` before sign-off.

## 7. Data model (proposed, Prisma; migration `175_rnd_lab`, owner applies)

Follows `docs/DATABASE.md` principles: `created_at`/`updated_at` everywhere, RLS on every table, admin-only access, no retailer FK.

```prisma
enum RndStage {
  IDEA
  RESEARCHING
  LAB_BUILT
  LAB_TESTING
  PASSED
  SIGNED_OFF
  SPECCED
  BUILT
}

enum RndRunStatus {
  QUEUED
  RUNNING
  DONE
  FAILED
  BLOCKED_BY_CAP
}

model RndTopic {
  id            String   @id @default(uuid())
  code          String   @unique            // "R-01"
  title         String
  stage         RndStage @default(IDEA)
  owner         String?
  notes         String?
  signed_off_by String?
  signed_off_at DateTime?
  created_at    DateTime @default(now())
  updated_at    DateTime @updatedAt
  versions      RndPromptVersion[]
  @@map("rnd_topics")
}

model RndPromptVersion {
  id            String   @id @default(uuid())
  topic_id      String
  style_slug    String                     // == studio_styles.slug (no FK, style may be renamed)
  version       Int                        // 1, 2, 3… per style_slug
  prompt_blocks Json                       // { scene_prefix:{on,text}, garment_identity:{on,text}, demographic:{on,text}, hem:{on}, style:{text} }
  engine        String?                    // one of STUDIO_ENGINES
  note          String?                    // what changed / why
  created_by    String
  created_at    DateTime @default(now())
  updated_at    DateTime @updatedAt
  topic         RndTopic @relation(fields: [topic_id], references: [id])
  runs          RndRun[]
  @@unique([style_slug, version])
  @@map("rnd_prompt_versions")
}

model RndTestItem {
  id          String   @id @default(uuid())
  set_version Int                          // golden set version
  label       String                       // "Silk saree, heavy zari border"
  image_key   String                       // private R2 key under rnd/golden/
  category    String
  demographic String                       // PRODUCT_DEMOGRAPHICS value
  photo_type  String                       // hanger | flat_lay | mannequin | worn | folded
  active      Boolean  @default(true)
  created_at  DateTime @default(now())
  updated_at  DateTime @updatedAt
  @@index([set_version, active])
  @@map("rnd_test_items")
}

model RndRun {
  id           String       @id @default(uuid())
  batch_id     String                      // groups one matrix run
  version_id   String
  test_item_id String?
  engine       String
  params       Json                        // aspect_ratio, seed, variants, strength…
  input_key    String
  output_keys  String[]                    // private R2 keys under rnd/out/
  stages       Json?                       // pipeline stage labels + keys
  cost_inr     Decimal?     @db.Decimal(10, 2)
  duration_ms  Int?
  status       RndRunStatus @default(QUEUED)
  error        String?
  created_by   String
  created_at   DateTime     @default(now())
  updated_at   DateTime     @updatedAt
  version      RndPromptVersion @relation(fields: [version_id], references: [id])
  scores       RndScore[]
  @@index([batch_id])
  @@index([version_id, status])
  @@map("rnd_runs")
}

model RndScore {
  id          String   @id @default(uuid())
  run_id      String
  scorer      String
  criteria    Json                         // { fidelity, completeness, length, realism, scene } 1–5
  sellable    Boolean
  reason_tags String[]                     // wrong_colour, extra_person, bad_hands, dupatta_missing…
  comment     String?
  created_at  DateTime @default(now())
  updated_at  DateTime @updatedAt
  run         RndRun   @relation(fields: [run_id], references: [id])
  @@unique([run_id, scorer])
  @@map("rnd_scores")
}

model RndPromotion {
  id              String   @id @default(uuid())
  version_id      String
  style_slug      String
  previous_prompt String                   // for rollback
  previous_engine String?
  promoted_by     String
  rolled_back_at  DateTime?
  created_at      DateTime @default(now())
  updated_at      DateTime @updatedAt
  @@map("rnd_promotions")
}
```

- **RLS:** `ENABLE ROW LEVEL SECURITY` on all six tables with no public policy. Only the API service role reads/writes them, behind the admin route guard.
- **Storage:** lab images live under the private R2 prefix `rnd/`, served by short-lived signed URLs, never on the public CDN. They are excluded from the hourly `uploads/pending/` sweep but get their own 90-day lifecycle (owner configures it).
- **Cost logging:** each run writes one `ai-usage` row with source `RND` and no `retailer_id`, so it never touches any retailer quota. The daily cap is checked at enqueue time.

## 8. Build plan (after this file is approved — admin + API only)

1. Migration `175_rnd_lab` + Prisma models + RLS (owner applies). Update `docs/DATABASE.md`.
2. Prompt builders get an optional `overrides` arg (no behaviour change, pinned by a test).
3. API `/v1/admin/rnd/*`: topics, versions, test items, matrix run (enqueue + estimate), runs list, scores, promote/rollback. Admin route guard + tests.
4. BullMQ worker `rnd-studio`, which reuses `runTwoStepStudio` and the engine clients. Cap check at enqueue.
5. Web `/admin/rnd` (home) + `/admin/rnd/studio` (playground, grid, scoring, history, CSV).
6. Load the golden set v1 and the reference images.
7. Phase A shoot-out → Phase B prompt-block ablation on the winning engines → Phase C per-photo-type prompts → pass check → owner sign-off.

The checks before every push (GitHub Actions is blocked): `tsc`, `biome`, the API + web tests.

### 8.1 Build hold + pre-build notes (2026-11-28)

**Owner rule (2026-11-28): no R&D code until the owner finalizes this spec.** Everything below is design notes only. A trial step-2 edit was made and reverted the same day; nothing is committed.

Step 1 (migration `175_rnd_lab`), notes for when the build starts:
- Number 175 is next free on `main` (2026-12-05; 173 + 174 taken since this spec was drafted). Check again before writing it.
- **RLS correction to §7:** the API connects as `kanchuki_app`, not as a BYPASSRLS service role. ENABLE with no policy would make the API see 0 rows (RC-030). Use the house pattern from migrations 166/171: a `backend_roles_full_access` policy `FOR ALL TO kanchuki_app, kanchuki_purge`, then ENABLE. Skip with a WARNING if the roles are missing. Still no public/anon policy.
- Grants come from ALTER DEFAULT PRIVILEGES (SELECT/INSERT/UPDATE, no DELETE, RC-049). Lab tables are not business tables: no `prevent_hard_delete` trigger, not in `BUSINESS_MODELS`.
- The ids in §7 use `uuid()`. The rest of the schema uses `cuid()`. Decide which before building.
- The header needs: not applied by the agent, owner applies, a rollback block (`DROP TABLE` × 6 + `DROP TYPE` × 2), idempotent `IF NOT EXISTS`.
- Add a `docs/DATABASE.md` section at the end, same format as the 166/171 sections.

Step 2 (prompt `overrides`), design found by tracing the code:
- One place covers every caller: `buildStudioPromptContext()` in `apps/api/src/lib/studio-shoot.ts`. Single-shot, the bench A/B and `generateStudioImage` all go through it, and `buildStudioPrompt()` (used by `admin-photo-cleanup.ts`) wraps it. Add one optional `overrides?: StudioPromptOverrides` there and pass it through `buildStudioPrompt`.
- Shape = §7 `prompt_blocks`: `scene_prefix {on,text}` (SCENE_GUARD / PLACEMENT_GUARD), `garment_identity {on,text}`, `demographic {on,text}` (off = no person sentence + no person swap; text = replaces the person), `hem {on}`, `style {text}`. `on: false` drops the block; `text` replaces it with control characters stripped.
- Keep the final template literal as it is. A dropped block leaves a double space, which is harmless. Collapsing spaces would change the default output, because the colour clause starts with a space.
- **Gap for step 4:** the two-step pipeline (`runTwoStepStudio`) hardcodes `SCENE_GUARD` in its step-2 scene prompt. A `scene_prefix` override would not reach the `vton_*` engines unless it is passed through there too.
- Pin test: assert `buildStudioPrompt(opts)` against a literal captured BEFORE the change (MODEL tab, product with name/category/subtype/colour/fabric/`length_cm` 130), and the same with `overrides: {}`.

## 9. Results & sign-off

_Empty until the lab runs. No fake numbers._

| Phase | Batch id | Winner (version + engine) | Avg scores | Sellable % | ₹ / sellable |
| --- | --- | --- | --- | --- | --- |

**Owner sign-off:** _not yet_
