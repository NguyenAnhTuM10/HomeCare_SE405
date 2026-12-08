ALTER TABLE "booking_status_history"
ADD COLUMN "manual_arrival_approved_at" TIMESTAMPTZ(3);

CREATE INDEX "booking_history_actor_arrival_idx"
ON "booking_status_history"("actor_id", "actor_role", "to", "created_at");

CREATE INDEX "booking_history_arrival_review_idx"
ON "booking_status_history"("actor_role", "to", "manual_arrival_approved_at", "created_at");
