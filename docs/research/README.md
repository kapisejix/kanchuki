# Kanchuki Research & Development (R&D)

> **Status:** 📝 Requirements only — nothing built. Created 2026-11-28. R&D Lab scope (§3) **approved by owner 2026-11-28**.
> **Owner:** product owner + team. **Approval needed** before any code (see CLAUDE.md).

This folder is the home for work that must be **researched and proven before it ships**. One main file (this one) lists every topic. When a topic becomes "hot", it gets its own file (`R-0X-<slug>.md`) using the template at the bottom, and only after it passes lab testing does it move to a normal spec in `docs/tasks/pending/` and then to the build.

---

## 1. Why this exists

- **AI Studio Shoot (F-032) quality is not acceptable.** The prompts do not produce what the owner pictures: garment identity drifts (colour, print, dupatta, length), scenes look generic, and models look off. Tuning has so far happened in code + device builds, which is slow and costly.
- There are more ideas (from the 2026-11-28 AI-tools research, and the owner's own list) that need **research → test → proof** before anyone touches the retailer app.
- We need **one place in the Admin dashboard** where the owner and team can experiment, compare, score and approve results **without affecting retailers**.

## 2. Ground rules (non-negotiable)

1. **No mobile changes** (`apps/mobile`) for any R&D topic until it reaches **Stage 5 — Signed off** (§4) with a 100% owner-satisfied result.
2. **No retailer-facing web change** either (`apps/web` customer/retailer pages). R&D lives only under `apps/web/src/app/admin/rnd/*` + admin API routes.
3. **Production Studio Shoot stays as it is** while R&D runs. A lab result changes production only through the "Promote" step (§3.6), which needs owner approval.
4. **AI calls go through BullMQ**, never inside a request handler (CLAUDE.md rule).
5. **Cost guard:** every lab run is logged in `ai-usage` under a separate **R&D bucket** (not any retailer's quota), with a daily ₹ cap set in Admin. Batch/compare runs show their estimated cost **before** they start. (RunPod/fal cycles burn money fast, so no blind retries.)
6. **Test photos:** owner/team uploads or `DUMMY-` products only. **No real shopper photos.** Follow `docs/SECURITY.md` for anything with a person in it; lab outputs are private (signed URLs), never on a public CDN path.
7. **Never fake results.** Empty bench = empty table. Every score is a human score or a named metric.

## 3. R&D Wing in Admin — requirements

New admin section: **Admin → R&D Lab** (`/admin/rnd`). Admin/owner roles only; staff can get access by invite (reuse the existing ADMIN role tiers).

Reuse what already exists, don't rebuild:

| Existing piece | Path | Reuse for |
| --- | --- | --- |
| Photo cleanup test page | `apps/web/src/app/admin/photo-cleanup-test/` | Pattern for an admin-only test page |
| Studio styles admin (DB style catalog) | `apps/web/src/app/admin/studio-styles/`, `apps/api/src/routes/admin/admin-studio-styles.ts` | Source of the current production prompts |
| Studio pipeline | `apps/api/src/lib/studio-shoot.ts`, `apps/api/src/jobs/studio-shoot.ts` | Engine runner (two-step, demographic clause, garment identity clause, hem landmark) |
| Providers | `apps/api/src/lib/fal-client.ts`, `gemini-image.ts`, BFL key | Engines to compare |
| Bench scripts + catalogs | `scripts/save-bench.mjs`, `docs/ai-studio/*` | Offline bench history, cost comparison |
| AI usage + provider registry | `admin/ai-usage`, `admin/ai-providers` (F-023) | Cost logging, engine on/off |

### 3.1 Lab Home (`/admin/rnd`)
- List of all R&D topics from §5 with stage badge (Idea / Researching / Lab testing / Signed off / Spec'd / Built), owner, last run date, total ₹ spent.
- Today's R&D spend vs daily cap.

### 3.2 Studio Prompt Playground (first and most important tool — topic R-01)
- **Inputs:** pick a test product (or upload a garment photo), demographic, style from the catalog **or** a free-text prompt (admin only; still passes `isUnsafePromptText`).
- **Prompt editor** shows the **fully assembled prompt** exactly as production would send it (scene-only prefix + garment identity clause + demographic + hem landmark). Each block is editable and can be switched on/off, so we can see which block hurts or helps.
- **Engine picker:** run the same input on 1–4 engines at once (e.g. FLUX Kontext, Gemini image, FLUX Pro two-step, garment-conditioned try-on). Shows estimated ₹ before Run.
- **Parameters:** aspect ratio, seed (fixed seed for fair A/B), number of variants, guidance/strength where the engine has it.
- **Output:** side-by-side grid with the input photo pinned next to each result; zoom; pipeline stages visible (model reference → final), like the existing `stages` array.

### 3.3 Prompt versions
- Every prompt edit saves as a **version** (`v1, v2…`) linked to a style slug, with a note "what changed / why".
- Diff view between two versions.
- One click "re-run this version on the standard test set" (§3.5).

### 3.4 Scoring
Each output gets scored by a human (owner/team) on a fixed rubric, 1–5:

| Criterion | What it checks |
| --- | --- |
| Garment fidelity | Same colour, print, embroidery, fabric, cut — not redesigned |
| Garment completeness | Dupatta / jacket / bottom present and worn right (multi-piece) |
| Length & fit | Hem where it should be, no shortening/lengthening |
| Model realism | Face, hands, body, skin tone natural; demographic right |
| Scene quality | Background matches the style, lighting believable, Indian context right |
| Sellability | "Would I post this to my customers?" yes/no |

- **Pass rule:** a prompt version passes only when **every criterion ≥ 4** and Sellability = yes on **≥ 90% of the test set**. Owner sign-off is still required for 100% satisfaction.
- Comments + "thumbs down reason" tags (wrong colour, extra person, bad hands…) so failures can be counted.

### 3.5 Standard test set ("golden set")
- A fixed list of 20–30 garments covering every category/demographic: saree, lehenga, suit + dupatta, kurti, co-ord, men's kurta, sherwani, shirt, kids, teen, flat-lay, hanger, mannequin, low-light phone photo.
- Every candidate prompt version runs on the whole set, so results are comparable across versions and engines.
- Owner can add/remove items; set changes are versioned too.

### 3.6 Promote to production (gate)
- Only a version that passed §3.4 can be promoted.
- Promote = writes that prompt into the production studio style catalog (`admin-studio-styles`). The old version is kept for one-click rollback.
- Mobile code does **not** change for prompt-only improvements (prompts are DB-driven). Mobile changes only if the topic needs new UI, and only after Stage 5.

### 3.7 Run history & cost
- Every run stored: input, assembled prompt, version, engine, params, seed, outputs, scores, ₹ cost, duration, who ran it.
- Filters by topic, engine, version, score. Export CSV for review meetings.

### 3.8 Other lab tools (added when their topic turns hot)
- Visual search tester (R-02), tagging attribute tester (R-03), etc. Each gets its own tab under `/admin/rnd` only once its topic file exists.

### 3.9 Data (needs DATABASE.md review + approval before any migration)
Rough shape only — the final schema goes in the R-01 topic file:
- `rnd_topics` (id, code, title, stage, owner, notes)
- `rnd_prompt_versions` (id, topic_id, style_slug, version, prompt_blocks jsonb, note, created_by)
- `rnd_test_items` (id, set_version, product_id or image_key, category, demographic)
- `rnd_runs` (id, version_id, engine, params jsonb, seed, input_key, output_keys, cost_inr, status, created_by)
- `rnd_scores` (id, run_id, scorer, criteria jsonb, sellable bool, reason_tags, comment)
- All tables admin-only with RLS on (Kanchuki RLS convention).

## 4. Topic lifecycle

| Stage | Name | Exit condition |
| --- | --- | --- |
| 0 | Idea | Listed in §5 |
| 1 | Researching | Topic file `R-0X-*.md` written: problem, options, vendors, cost, risks |
| 2 | Lab built | Admin-only tool for this topic works under `/admin/rnd` |
| 3 | Lab testing | Runs on golden set, scored |
| 4 | Pass | Rubric pass rule met (§3.4) |
| 5 | Signed off | Owner says 100% satisfied, in writing in the topic file |
| 6 | Spec'd | Normal spec in `docs/tasks/pending/` + PRO-REQUIREMENTS row |
| 7 | Built | Shipped to production/mobile, logged in `docs/BUILD-LOG.md` |

Mobile work is allowed only from Stage 6 on.

## 5. Topic register

From the 2026-11-28 AI-tools research (The New Black, Botika, Vue.ai, Syte, True Fit, Nextail, Adobe, Heuritech…) and the owner's input.

| Code | Topic | Inspired by | Why for Kanchuki | Priority | Stage |
| --- | --- | --- | --- | --- | --- |
| **R-01** | **AI Studio Shoot quality — prompt + engine R&D** → [`R-01-studio-shoot-quality.md`](R-01-studio-shoot-quality.md) | Botika, The New Black | Current output not acceptable; the core paid AI feature | 🔥 P0 | 1 Researching |
| R-02 | Search by image ("shop the look", similar items) | Syte | Shopper sends Insta screenshot → similar items in shop; pgvector already in place, add image embeddings | P1 | 0 Idea |
| R-03 | Richer auto-tags (neckline, sleeve, work type, border, pattern) | Vue.ai | Sharper filters + search; prompt/schema change in tagging | P1 | 0 Idea |
| R-04 | Studio output per channel (IG square, story, WhatsApp preview) + one tap into collection | Adobe Firefly, The New Black | Less manual work for retailer after a shoot | P2 | 0 Idea |
| R-05 | Slow-seller + reorder nudges | Nextail | Daily reason to open the app; uses stock + enquiry data | P2 | 0 Idea |
| R-06 | "Usual size" from purchase history | True Fit | Extends B2 usual size (PR #372); no ML needed | P3 | 0 Idea |
| R-07 | City/area trend roll-up across shops | Heuritech, WGSN | Own data nobody else has; ties to Manufacturer role, post-MVP | P3 | 0 Idea |
| R-08 | Multiple body types / skin tones per product | Botika | More inclusive model photos; extends demographic swap (#54) | P2 | 0 Idea |
| R-09 | _Owner topic — to be added_ | | | | |
| R-10 | _Owner topic — to be added_ | | | | |

**Out of scope** (brand/manufacturer tools, not for retailers): Raspberry AI, Cala, Style3D, Browzwear, Designovel, full WGSN/Heuritech subscriptions, Midjourney (inspiration only).

## 6. R-01 starting notes (AI Studio Shoot)

To be expanded into `R-01-studio-shoot-quality.md` when research starts.

- **Known root causes so far:** the product photo once never reached the model (RC-027, fixed); multi-piece garments (dupatta/jacket) are not handled (see the CatVTON multi-piece finding); prompt-driven engines (Kontext/Gemini/Flux) only *guess* the garment, while try-on engines keep the garment but know nothing about scenes. That is why the two-step pipeline exists.
- **Questions for research:**
  1. Which engine wins on garment fidelity for Indian ethnic wear on the golden set? (Kontext vs Gemini vs two-step vs try-on + scene.)
  2. Are the prompts too long / conflicting? Test each prompt block on/off (§3.2).
  3. Does each input photo type (hanger, flat-lay, mannequin, worn) need its own prompt?
  4. Do fixed seeds + reference model photos make results steady?
  5. Is cost per *good* image (not per image) acceptable for Starter ₹4,999?
- **Owner's expectation:** for each style, collect 3–5 reference images of "what I was thinking" and add them to the topic file. Scoring compares against them.

## 7. Topic file template

Copy into `docs/research/R-0X-<slug>.md`:

```markdown
# R-0X — <Topic title>

> Stage: 1 Researching · Owner: <name> · Started: <date>

## Problem
What is wrong / missing today, with evidence (screenshots, run ids).

## Goal & pass criteria
What "100% satisfied" looks like, measurable.

## Options researched
| Option | Vendor/model | Cost (₹) | Pros | Cons | Source |

## Lab plan
Tool needed under /admin/rnd, test set, rubric, budget cap.

## Results
Run ids, scores, winners. No fake numbers.

## Decision & sign-off
Owner decision + date. Then link to the spec in docs/tasks/pending/.
```

## 8. Next steps

1. Owner adds own topics as R-09, R-10… in §5.
2. Owner approves §3 (R&D Lab) scope → write `R-01-studio-shoot-quality.md` with the final schema + golden set list.
3. Build only the R&D Lab (admin + API + jobs), no mobile changes.
4. Run R-01 until it passes, sign off, then promote prompts.
