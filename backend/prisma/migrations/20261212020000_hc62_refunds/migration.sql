ALTER TABLE "refunds"
  ADD COLUMN "actor_id" UUID,
  ADD COLUMN "idempotency_key" VARCHAR(128),
  ADD COLUMN "dispute_id" UUID,
  ADD COLUMN "recover_technician" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "provider_refund_ref" TEXT,
  ADD COLUMN "voucher_code" TEXT,
  ADD COLUMN "succeeded_at" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "refunds_dispute_id_key" ON "refunds"("dispute_id");
CREATE UNIQUE INDEX "refunds_payment_id_actor_id_idempotency_key_key"
  ON "refunds"("payment_id", "actor_id", "idempotency_key");

ALTER TYPE "LedgerEntryKind" ADD VALUE 'REFUND_RECOVERY';
ALTER TABLE "technician_ledger_entries" ADD COLUMN "original_amount" INTEGER;

ALTER TABLE "vouchers" ADD COLUMN "owner_id" UUID;
CREATE INDEX "vouchers_owner_id_idx" ON "vouchers"("owner_id");
