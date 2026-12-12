-- Bổ sung loại bút toán trước migration ghi dữ liệu với enum mới.
ALTER TYPE "LedgerEntryKind" ADD VALUE 'CASH_SETTLEMENT';
ALTER TYPE "LedgerEntryKind" ADD VALUE 'CANCELLATION_FEE';
