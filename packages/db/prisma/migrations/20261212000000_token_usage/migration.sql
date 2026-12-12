-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "totalCostUsd" DECIMAL(12,6) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "usage" JSONB;

