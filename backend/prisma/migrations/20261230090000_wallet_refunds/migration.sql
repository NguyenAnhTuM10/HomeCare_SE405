-- Hoàn tiền vào Ví: sổ ví chỉ ghi thêm, và khoản hoàn đơn hàng chốt sẵn đường trả lúc lập.
-- Chỉ thêm bảng, thêm cột có mặc định và thêm giá trị enum nên bản đang chạy vẫn dùng được.
CREATE TYPE "WalletEntryKind" AS ENUM ('REFUND');

CREATE TABLE "wallet_entries" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "kind" "WalletEntryKind" NOT NULL,
    "amount" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "source_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wallet_entries_refund_positive" CHECK ("kind" <> 'REFUND' OR "amount" > 0)
);

CREATE UNIQUE INDEX "wallet_entries_source_key_key" ON "wallet_entries"("source_key");
CREATE INDEX "wallet_entries_owner_id_created_at_idx" ON "wallet_entries"("owner_id", "created_at");

ALTER TYPE "OrderAccount" ADD VALUE 'WALLET';

ALTER TABLE "order_refunds" ADD COLUMN "to_wallet" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "refunds" ADD COLUMN "to_wallet" BOOLEAN NOT NULL DEFAULT false;
