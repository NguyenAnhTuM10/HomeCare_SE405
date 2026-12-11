-- HC-57, CLAUDE.md quy tắc 7: thêm cấu hình hoa hồng mà vẫn giữ nguyên các báo giá cũ.
ALTER TYPE "CatalogSettingKey" ADD VALUE 'COMMISSION_RATE_BP';

-- ADR-0009 mục 3: chỉ tạo loại bút toán thu nhập đang dùng, HC-77 sẽ mở rộng enum sau.
CREATE TYPE "LedgerEntryKind" AS ENUM ('EARNING');
CREATE TYPE "LedgerEntryStatus" AS ENUM ('PENDING', 'AVAILABLE', 'HELD');

-- ID UUID v7 do Prisma cấp. Lưu VND nguyên và các mốc tuyệt đối để job chạy lại vẫn cùng hạn.
CREATE TABLE "technician_ledger_entries" (
    "id" UUID NOT NULL,
    "technician_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "payment_id" UUID,
    "kind" "LedgerEntryKind" NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "LedgerEntryStatus" NOT NULL DEFAULT 'PENDING',
    "available_at" TIMESTAMPTZ(3) NOT NULL,
    "released_at" TIMESTAMPTZ(3),
    "source_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "technician_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- Lưu cả khiếu nại đã xử lý để lần phát lại sự kiện mở không giữ bút toán lần thứ hai.
CREATE TABLE "technician_earning_disputes" (
    "dispute_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "technician_earning_disputes_pkey" PRIMARY KEY ("dispute_id")
);

-- [QUAN TRỌNG] Một mã nguồn cho một bút toán, kể cả khi Outbox phát lại.
CREATE UNIQUE INDEX "technician_ledger_entries_source_key_key" ON "technician_ledger_entries"("source_key");
-- Lọc số dư theo KTV/trạng thái và tìm bút toán hoặc khiếu nại theo booking.
CREATE INDEX "technician_ledger_entries_technician_id_status_idx" ON "technician_ledger_entries"("technician_id", "status");
CREATE INDEX "technician_ledger_entries_booking_id_idx" ON "technician_ledger_entries"("booking_id");
CREATE INDEX "technician_earning_disputes_booking_id_resolved_at_idx" ON "technician_earning_disputes"("booking_id", "resolved_at");

-- Giữ khóa ngoại để bút toán còn định danh KTV và không bị xóa theo hồ sơ.
ALTER TABLE "technician_ledger_entries" ADD CONSTRAINT "technician_ledger_entries_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "technician_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
