CREATE TYPE "TopUpStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED');
ALTER TYPE "LedgerEntryKind" ADD VALUE 'TOP_UP';

CREATE TABLE "technician_top_ups" (
  "id" UUID NOT NULL,
  "technician_id" UUID NOT NULL,
  "amount" INTEGER NOT NULL,
  "provider" TEXT NOT NULL,
  "status" "TopUpStatus" NOT NULL DEFAULT 'PENDING',
  "txn_ref" TEXT NOT NULL,
  "provider_txn_no" TEXT,
  "paid_at" TIMESTAMPTZ(3),
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "technician_top_ups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "technician_top_ups_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "technician_top_ups_txn_ref_key" ON "technician_top_ups"("txn_ref");
CREATE UNIQUE INDEX "technician_top_ups_provider_txn_no_key" ON "technician_top_ups"("provider_txn_no");
CREATE INDEX "technician_top_ups_technician_id_created_at_idx" ON "technician_top_ups"("technician_id", "created_at");
CREATE INDEX "technician_top_ups_status_expires_at_idx" ON "technician_top_ups"("status", "expires_at");

CREATE TABLE "technician_dispatch_limits" (
  "technician_id" UUID NOT NULL,
  "suspended" BOOLEAN NOT NULL DEFAULT false,
  "version" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "technician_dispatch_limits_pkey" PRIMARY KEY ("technician_id")
);
