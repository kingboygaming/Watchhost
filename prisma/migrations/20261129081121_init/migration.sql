-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'CAREGIVER', 'ADMIN');

-- CreateEnum
CREATE TYPE "DeviceConnectionState" AS ENUM ('BLE_CONNECTED', 'BLE_DISCONNECTED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "CloudSyncState" AS ENUM ('CLOUD_SYNCED', 'SYNC_PENDING', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AlertType" AS ENUM ('SOS', 'FALL', 'LOW_BATTERY', 'DEVICE_ERROR');

-- CreateEnum
CREATE TYPE "AlertPriority" AS ENUM ('INFO', 'MEDIUM', 'HIGH', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "AlertDeliveryState" AS ENUM ('DETECTED', 'DEVICE_RECORDED', 'RECEIVED_BY_PHONE', 'SAVED_LOCALLY', 'PENDING_SYNC', 'SENT_TO_SERVER', 'SERVER_ACKNOWLEDGED', 'REMOTE_NOTIFICATION_CONFIRMED', 'DELIVERY_UNKNOWN', 'FAILED');

-- CreateEnum
CREATE TYPE "RecordSyncStatus" AS ENUM ('PENDING', 'SYNCED', 'FAILED');

-- CreateEnum
CREATE TYPE "MotionState" AS ENUM ('STILL', 'WALKING', 'RUNNING', 'FALL_SUSPECTED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "name" TEXT,
    "avatarUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Device" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "firmwareVersion" TEXT,
    "protocolVersion" TEXT,
    "bootId" TEXT,
    "batteryPercent" INTEGER,
    "connectionState" "DeviceConnectionState" NOT NULL DEFAULT 'UNKNOWN',
    "cloudSyncState" "CloudSyncState" NOT NULL DEFAULT 'UNKNOWN',
    "lastSeen" TIMESTAMP(3),
    "lastSync" TIMESTAMP(3),
    "pendingCount" INTEGER NOT NULL DEFAULT 0,
    "ownerUserId" UUID NOT NULL,
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthRecord" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "bootId" TEXT NOT NULL,
    "sequenceNumber" INTEGER NOT NULL,
    "heartRateBpm" INTEGER,
    "spo2Percent" INTEGER,
    "signalQuality" INTEGER NOT NULL,
    "rrIntervalMs" INTEGER,
    "isValid" BOOLEAN NOT NULL DEFAULT false,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "syncStatus" "RecordSyncStatus" NOT NULL DEFAULT 'PENDING',
    "syncAttempts" INTEGER NOT NULL DEFAULT 0,
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "HealthRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MotionRecord" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "bootId" TEXT NOT NULL,
    "sequenceNumber" INTEGER NOT NULL,
    "accelX" INTEGER NOT NULL,
    "accelY" INTEGER NOT NULL,
    "accelZ" INTEGER NOT NULL,
    "gyroX" INTEGER NOT NULL,
    "gyroY" INTEGER NOT NULL,
    "gyroZ" INTEGER NOT NULL,
    "motionState" "MotionState" NOT NULL,
    "eventFlags" INTEGER NOT NULL,
    "isFallDetected" BOOLEAN NOT NULL DEFAULT false,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "syncStatus" "RecordSyncStatus" NOT NULL DEFAULT 'PENDING',
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "MotionRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertEvent" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "bootId" TEXT NOT NULL,
    "eventSequence" INTEGER NOT NULL,
    "eventId" TEXT NOT NULL,
    "alertType" "AlertType" NOT NULL,
    "priority" "AlertPriority" NOT NULL,
    "deliveryState" "AlertDeliveryState" NOT NULL DEFAULT 'DETECTED',
    "eventTimestamp" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ackedByAppAt" TIMESTAMP(3),
    "ackedByServerAt" TIMESTAMP(3),
    "remoteNotifiedAt" TIMESTAMP(3),
    "caregiverAcknowledgedAt" TIMESTAMP(3),
    "syncStatus" "RecordSyncStatus" NOT NULL DEFAULT 'PENDING',
    "isSimulated" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AlertEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceConnection" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disconnectedAt" TIMESTAMP(3),
    "bleConnected" BOOLEAN NOT NULL DEFAULT true,
    "connectionState" "DeviceConnectionState" NOT NULL DEFAULT 'BLE_CONNECTED',

    CONSTRAINT "DeviceConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncLog" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "recordCount" INTEGER NOT NULL,
    "status" "RecordSyncStatus" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "userId" UUID,

    CONSTRAINT "SyncLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectionLog" (
    "id" UUID NOT NULL,
    "deviceId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "message" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" UUID,

    CONSTRAINT "ConnectionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Caregiver" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "caregiverUserId" UUID NOT NULL,
    "permissions" TEXT NOT NULL DEFAULT 'view',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Caregiver_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_email_idx" ON "User"("email");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE UNIQUE INDEX "Device_deviceId_key" ON "Device"("deviceId");

-- CreateIndex
CREATE INDEX "Device_deviceId_idx" ON "Device"("deviceId");

-- CreateIndex
CREATE INDEX "Device_ownerUserId_idx" ON "Device"("ownerUserId");

-- CreateIndex
CREATE INDEX "Device_connectionState_idx" ON "Device"("connectionState");

-- CreateIndex
CREATE INDEX "Device_cloudSyncState_idx" ON "Device"("cloudSyncState");

-- CreateIndex
CREATE INDEX "HealthRecord_deviceId_idx" ON "HealthRecord"("deviceId");

-- CreateIndex
CREATE INDEX "HealthRecord_bootId_idx" ON "HealthRecord"("bootId");

-- CreateIndex
CREATE INDEX "HealthRecord_sequenceNumber_idx" ON "HealthRecord"("sequenceNumber");

-- CreateIndex
CREATE INDEX "HealthRecord_syncStatus_idx" ON "HealthRecord"("syncStatus");

-- CreateIndex
CREATE INDEX "HealthRecord_recordedAt_idx" ON "HealthRecord"("recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "HealthRecord_deviceId_bootId_sequenceNumber_key" ON "HealthRecord"("deviceId", "bootId", "sequenceNumber");

-- CreateIndex
CREATE INDEX "MotionRecord_deviceId_idx" ON "MotionRecord"("deviceId");

-- CreateIndex
CREATE INDEX "MotionRecord_bootId_idx" ON "MotionRecord"("bootId");

-- CreateIndex
CREATE INDEX "MotionRecord_sequenceNumber_idx" ON "MotionRecord"("sequenceNumber");

-- CreateIndex
CREATE INDEX "MotionRecord_syncStatus_idx" ON "MotionRecord"("syncStatus");

-- CreateIndex
CREATE INDEX "MotionRecord_motionState_idx" ON "MotionRecord"("motionState");

-- CreateIndex
CREATE INDEX "MotionRecord_recordedAt_idx" ON "MotionRecord"("recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MotionRecord_deviceId_bootId_sequenceNumber_key" ON "MotionRecord"("deviceId", "bootId", "sequenceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "AlertEvent_eventId_key" ON "AlertEvent"("eventId");

-- CreateIndex
CREATE INDEX "AlertEvent_deviceId_idx" ON "AlertEvent"("deviceId");

-- CreateIndex
CREATE INDEX "AlertEvent_bootId_idx" ON "AlertEvent"("bootId");

-- CreateIndex
CREATE INDEX "AlertEvent_eventSequence_idx" ON "AlertEvent"("eventSequence");

-- CreateIndex
CREATE INDEX "AlertEvent_eventId_idx" ON "AlertEvent"("eventId");

-- CreateIndex
CREATE INDEX "AlertEvent_deliveryState_idx" ON "AlertEvent"("deliveryState");

-- CreateIndex
CREATE INDEX "AlertEvent_syncStatus_idx" ON "AlertEvent"("syncStatus");

-- CreateIndex
CREATE INDEX "AlertEvent_eventTimestamp_idx" ON "AlertEvent"("eventTimestamp");

-- CreateIndex
CREATE UNIQUE INDEX "AlertEvent_deviceId_bootId_eventSequence_key" ON "AlertEvent"("deviceId", "bootId", "eventSequence");

-- CreateIndex
CREATE INDEX "DeviceConnection_deviceId_idx" ON "DeviceConnection"("deviceId");

-- CreateIndex
CREATE INDEX "DeviceConnection_connectedAt_idx" ON "DeviceConnection"("connectedAt");

-- CreateIndex
CREATE INDEX "SyncLog_deviceId_idx" ON "SyncLog"("deviceId");

-- CreateIndex
CREATE INDEX "SyncLog_status_idx" ON "SyncLog"("status");

-- CreateIndex
CREATE INDEX "SyncLog_startedAt_idx" ON "SyncLog"("startedAt");

-- CreateIndex
CREATE INDEX "ConnectionLog_deviceId_idx" ON "ConnectionLog"("deviceId");

-- CreateIndex
CREATE INDEX "ConnectionLog_timestamp_idx" ON "ConnectionLog"("timestamp");

-- CreateIndex
CREATE INDEX "Caregiver_userId_idx" ON "Caregiver"("userId");

-- CreateIndex
CREATE INDEX "Caregiver_caregiverUserId_idx" ON "Caregiver"("caregiverUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Caregiver_userId_caregiverUserId_key" ON "Caregiver"("userId", "caregiverUserId");

-- AddForeignKey
ALTER TABLE "Device" ADD CONSTRAINT "Device_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthRecord" ADD CONSTRAINT "HealthRecord_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("deviceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MotionRecord" ADD CONSTRAINT "MotionRecord_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("deviceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AlertEvent" ADD CONSTRAINT "AlertEvent_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("deviceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceConnection" ADD CONSTRAINT "DeviceConnection_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("deviceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncLog" ADD CONSTRAINT "SyncLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncLog" ADD CONSTRAINT "SyncLog_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("deviceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionLog" ADD CONSTRAINT "ConnectionLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionLog" ADD CONSTRAINT "ConnectionLog_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("deviceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Caregiver" ADD CONSTRAINT "Caregiver_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Caregiver" ADD CONSTRAINT "Caregiver_caregiverUserId_fkey" FOREIGN KEY ("caregiverUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
