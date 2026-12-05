# AI calls inside request handlers (deferred)

**Status:** deferred by owner 2026-11-29. Nothing built. From bug hunt 2026-11-28, P2 #49.

## The rule it breaks

CLAUDE.md: "AI calls via BullMQ, never in request handlers." These routes call an AI provider
inline and hold the HTTP request open until it answers.

## Sites (checked on `main` 507878ab, 2026-11-29)

| Route file | Line | Call | Who waits |
|---|---|---|---|
| `apps/api/src/routes/catalog-import.ts` | 187 | `detectCropAndTag` | retailer, catalog import |
| `apps/api/src/routes/growth/growth-ai-campaign.ts` | 134 | `generateCampaignMessage` | retailer, AI campaign |
| `apps/api/src/routes/growth/growth-translate.ts` | 93, 148 | `runVisionAsk` (description, translation) | retailer |
| `apps/api/src/routes/retailers/retailers-google-business.ts` | 378 | `generateReviewReplyDraft` | retailer, GMB review reply |
| `apps/api/src/routes/public/public-stylist.ts` | 415 | `fetch(ANTHROPIC_API_URL)` | shopper, AI stylist chat |
| `apps/api/src/routes/admin/admin-photo-cleanup.ts` | 181, 255, 273, 356, 468 | photo cleanup, garment parts, studio image, A/B, image-to-video | super admin bench |

## Why deferred

Every site is a screen where the user waits for the answer. Moving one to BullMQ means a job, a
status/poll endpoint, and a polling client on web and/or mobile, per route. PR #396 (RC-219, open
at time of writing) bounds these calls with timeouts (`ssrfSafeFetch` 60 s default, Gemini 60 s),
so once merged a hung provider no longer holds a request forever.

## Options when picked up

1. Add an exception to the CLAUDE.md rule for short interactive calls (policy edit: owner).
2. Move the slow / costly ones first (image-to-video, studio image, catalog import) to BullMQ +
   polling; keep chat/translate inline.
3. Full move of all sites.

Pick by measured latency and Railway request timeouts, not by the rule alone.
