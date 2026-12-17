-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "last_serviced_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "maintenance_reminders" ADD COLUMN     "completed_at" TIMESTAMPTZ(3),
ADD COLUMN     "type" TEXT NOT NULL DEFAULT 'Bảo trì';

-- CreateTable
CREATE TABLE "device_types" (
    "type" TEXT NOT NULL,
    "domain" "ServiceDomain" NOT NULL,
    "cycle_days" INTEGER NOT NULL,
    "service_code" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "device_types_pkey" PRIMARY KEY ("type")
);

-- CreateTable
CREATE TABLE "device_maintenances" (
    "id" UUID NOT NULL,
    "device_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "performed_at" TIMESTAMPTZ(3) NOT NULL,
    "service_id" UUID,
    "booking_id" UUID,
    "reminder_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_maintenances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminder_history" (
    "id" UUID NOT NULL,
    "reminder_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "from" "ReminderStatus",
    "to" "ReminderStatus" NOT NULL,
    "booking_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reminder_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "device_maintenances_device_id_performed_at_idx" ON "device_maintenances"("device_id", "performed_at" DESC);

-- CreateIndex
CREATE INDEX "device_maintenances_user_id_performed_at_idx" ON "device_maintenances"("user_id", "performed_at");

-- CreateIndex
CREATE INDEX "reminder_history_reminder_id_created_at_idx" ON "reminder_history"("reminder_id", "created_at");

-- AddForeignKey
ALTER TABLE "device_maintenances" ADD CONSTRAINT "device_maintenances_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_maintenances" ADD CONSTRAINT "device_maintenances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminder_history" ADD CONSTRAINT "reminder_history_reminder_id_fkey" FOREIGN KEY ("reminder_id") REFERENCES "maintenance_reminders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminder_history" ADD CONSTRAINT "reminder_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
