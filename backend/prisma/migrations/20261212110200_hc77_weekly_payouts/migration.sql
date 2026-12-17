-- Chi trả tổng sổ của một KTV, không gắn với một booking.
ALTER TYPE "LedgerEntryKind" ADD VALUE 'PAYOUT';
ALTER TABLE "technician_ledger_entries" ALTER COLUMN "booking_id" DROP NOT NULL;
