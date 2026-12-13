-- AlterTable
ALTER TABLE "UsageRecord" ADD COLUMN     "reportedAt" TIMESTAMP(3);

-- Polar already has what fully charged turns used.
UPDATE "UsageRecord"
SET "reportedAt" = CURRENT_TIMESTAMP
FROM "Turn"
WHERE "UsageRecord"."turnId" = "Turn"."id"
  AND "Turn"."credits" = "Turn"."chargedCredits";
