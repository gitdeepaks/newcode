-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "agent" TEXT,
ADD COLUMN     "agentModel" TEXT,
ADD COLUMN     "parentTurnId" TEXT;

-- CreateIndex
CREATE INDEX "Session_parentId_idx" ON "Session"("parentId");

-- CreateIndex
CREATE INDEX "Session_parentTurnId_idx" ON "Session"("parentTurnId");

-- Not in the schema: Prisma has no check constraints. A child session has a
-- parent, an agent, a model and a turn; any other session has at most a
-- parent (a fork).
ALTER TABLE "Session" ADD CONSTRAINT "Session_child_check" CHECK (
  ("agent" IS NULL AND "agentModel" IS NULL AND "parentTurnId" IS NULL)
  OR ("agent" IS NOT NULL AND "agentModel" IS NOT NULL AND "parentTurnId" IS NOT NULL AND "parentId" IS NOT NULL)
);
