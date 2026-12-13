BEGIN;

ALTER TABLE "booking_status_history"
ADD COLUMN "manual_arrival_approved_at" TIMESTAMPTZ(3);

-- Giữ quyền xử lý khách vắng mặt cho các lượt báo đến đã ghi trước migration.
UPDATE "booking_status_history"
SET "manual_arrival_approved_at" = CURRENT_TIMESTAMP
WHERE "from" = 'EN_ROUTE' AND "to" = 'ARRIVED' AND "actor_role" = 'TECHNICIAN';

CREATE INDEX "booking_history_actor_arrival_idx"
ON "booking_status_history"("actor_id", "actor_role", "to", "created_at");

CREATE INDEX "booking_history_arrival_review_idx"
ON "booking_status_history"("actor_role", "to", "manual_arrival_approved_at", "created_at");

COMMIT;
