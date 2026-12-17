CREATE TYPE "CustomerDebtKind" AS ENUM ('UNPAID_SERVICE', 'LATE_CANCELLATION');
CREATE TYPE "CustomerDebtStatus" AS ENUM ('OPEN', 'PAID');

CREATE TABLE "customer_debts" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "technician_id" UUID,
    "kind" "CustomerDebtKind" NOT NULL,
    "amount" INTEGER NOT NULL,
    "technician_share" INTEGER NOT NULL DEFAULT 0,
    "status" "CustomerDebtStatus" NOT NULL DEFAULT 'OPEN',
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "customer_debts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "customer_debts_positive_amount" CHECK ("amount" > 0),
    CONSTRAINT "customer_debts_share_range" CHECK ("technician_share" >= 0 AND "technician_share" <= "amount")
);

CREATE UNIQUE INDEX "customer_debts_booking_id_kind_key" ON "customer_debts"("booking_id", "kind");
CREATE INDEX "customer_debts_customer_id_status_idx" ON "customer_debts"("customer_id", "status");

ALTER TABLE "payments" ADD COLUMN "debt_id" UUID;
CREATE INDEX "payments_debt_id_idx" ON "payments"("debt_id");
ALTER TABLE "payments" ADD CONSTRAINT "payments_debt_id_fkey" FOREIGN KEY ("debt_id") REFERENCES "customer_debts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
