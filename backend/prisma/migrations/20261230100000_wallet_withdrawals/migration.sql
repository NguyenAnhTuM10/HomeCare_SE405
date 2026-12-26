-- Rút tiền từ Ví. Chỉ thêm bảng và giá trị enum nên bản đang chạy vẫn dùng được.
ALTER TYPE "WalletEntryKind" ADD VALUE 'WITHDRAWAL';
ALTER TYPE "WalletEntryKind" ADD VALUE 'WITHDRAWAL_RETURN';

-- So sánh qua text vì PostgreSQL không cho dùng giá trị enum vừa thêm trong cùng giao dịch.
ALTER TABLE "wallet_entries" ADD CONSTRAINT "wallet_entries_withdrawal_sign" CHECK (
    ("kind"::text <> 'WITHDRAWAL' OR "amount" < 0)
    AND ("kind"::text <> 'WITHDRAWAL_RETURN' OR "amount" > 0)
);

CREATE TYPE "WithdrawalStatus" AS ENUM ('PENDING', 'PAID', 'REJECTED');

CREATE TABLE "wallet_withdrawals" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "bank_code" TEXT NOT NULL,
    "account_name" TEXT NOT NULL,
    "account_number" TEXT,
    "account_last4" TEXT NOT NULL,
    "status" "WithdrawalStatus" NOT NULL DEFAULT 'PENDING',
    "claimed_by" UUID,
    "claimed_at" TIMESTAMPTZ(3),
    "reference" TEXT,
    "note" TEXT,
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_withdrawals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wallet_withdrawals_amount_positive" CHECK ("amount" > 0),
    CONSTRAINT "wallet_withdrawals_claim_pair" CHECK (("claimed_by" IS NULL) = ("claimed_at" IS NULL)),
    -- Đã trả thì phải có mã chuyển khoản; đã đóng thì không còn giữ số tài khoản đầy đủ.
    CONSTRAINT "wallet_withdrawals_paid_reference" CHECK (("status" = 'PAID') = ("reference" IS NOT NULL)),
    CONSTRAINT "wallet_withdrawals_number_erased" CHECK (("status" = 'PENDING') = ("account_number" IS NOT NULL))
);

CREATE UNIQUE INDEX "wallet_withdrawals_reference_key" ON "wallet_withdrawals"("reference");
CREATE INDEX "wallet_withdrawals_owner_id_created_at_idx" ON "wallet_withdrawals"("owner_id", "created_at");
CREATE INDEX "wallet_withdrawals_status_created_at_idx" ON "wallet_withdrawals"("status", "created_at");
-- Mỗi người một yêu cầu đang chờ, kể cả khi hai máy gửi cùng lúc.
CREATE UNIQUE INDEX "wallet_withdrawals_one_pending" ON "wallet_withdrawals"("owner_id") WHERE "status" = 'PENDING';
