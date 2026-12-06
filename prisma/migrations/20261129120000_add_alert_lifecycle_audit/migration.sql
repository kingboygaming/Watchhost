-- CreateEnum
CREATE TYPE "AlertLifecycleState" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'CANCELLED_BY_OWNER', 'RESOLVED');

-- CreateEnum
CREATE TYPE "AlertLifecycleAction" AS ENUM ('CREATED', 'ACKNOWLEDGED', 'CANCELLED_BY_OWNER', 'RESOLVED');

-- AlterTable
ALTER TABLE "AlertEvent"
  ADD COLUMN "lifecycleState" "AlertLifecycleState" NOT NULL DEFAULT 'OPEN',
  ADD COLUMN "lifecycleUpdatedAt" TIMESTAMP(3),
  ADD COLUMN "lifecycleActorUserId" UUID,
  ADD COLUMN "lifecycleActorRole" TEXT;

-- CreateTable
CREATE TABLE "AlertAuditLog" (
  "id" UUID NOT NULL,
  "alertId" UUID NOT NULL,
  "eventId" TEXT NOT NULL,
  "action" "AlertLifecycleAction" NOT NULL,
  "fromState" "AlertLifecycleState" NOT NULL,
  "toState" "AlertLifecycleState" NOT NULL,
  "actorUserId" UUID,
  "actorRole" TEXT,
  "idempotencyKey" TEXT,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AlertAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AlertEvent_lifecycleState_idx" ON "AlertEvent"("lifecycleState");

-- CreateIndex
CREATE UNIQUE INDEX "AlertAuditLog_alertId_action_idempotencyKey_key" ON "AlertAuditLog"("alertId", "action", "idempotencyKey");

-- CreateIndex
CREATE INDEX "AlertAuditLog_alertId_occurredAt_idx" ON "AlertAuditLog"("alertId", "occurredAt");

-- CreateIndex
CREATE INDEX "AlertAuditLog_eventId_idx" ON "AlertAuditLog"("eventId");

-- CreateIndex
CREATE INDEX "AlertAuditLog_actorUserId_idx" ON "AlertAuditLog"("actorUserId");

-- AddForeignKey
ALTER TABLE "AlertAuditLog" ADD CONSTRAINT "AlertAuditLog_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES "AlertEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
