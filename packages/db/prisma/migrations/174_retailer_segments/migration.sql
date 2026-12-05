-- Store audience picked at onboarding: Women / Men / Kids, any combination.
-- Additive only: existing retailers get an empty array. Reuses the existing
-- "ProductSegment" enum (LADIES / MEN / KIDS); no new type.
ALTER TABLE "retailers" ADD COLUMN "segments" "ProductSegment"[] NOT NULL DEFAULT ARRAY[]::"ProductSegment"[];
