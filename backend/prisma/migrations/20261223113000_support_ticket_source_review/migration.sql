-- HC-124: booking whose review opened the ticket. Unique, so a redelivered event cannot open a second ticket;
-- null for every other ticket (Postgres allows many nulls in a unique index).
-- AlterTable
ALTER TABLE "support_tickets" ADD COLUMN "source_review_booking_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_source_review_booking_id_key" ON "support_tickets"("source_review_booking_id");
