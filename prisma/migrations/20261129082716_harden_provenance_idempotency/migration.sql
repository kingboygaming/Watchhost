-- AlterTable
ALTER TABLE "AlertEvent" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'UNKNOWN';

-- AlterTable
ALTER TABLE "HealthRecord" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'UNKNOWN';

-- AlterTable
ALTER TABLE "MotionRecord" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'UNKNOWN';

-- CreateTable
CREATE TABLE "SyncReceipt" (
    "id" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "status" "RecordSyncStatus" NOT NULL DEFAULT 'PENDING',
    "response" JSONB,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "SyncReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SyncReceipt_deviceId_startedAt_idx" ON "SyncReceipt"("deviceId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SyncReceipt_userId_idempotencyKey_key" ON "SyncReceipt"("userId", "idempotencyKey");
