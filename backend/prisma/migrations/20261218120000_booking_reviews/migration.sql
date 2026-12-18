CREATE TABLE "booking_reviews" (
    "booking_id" UUID PRIMARY KEY REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "technician_id" UUID NOT NULL REFERENCES "technician_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "stars" INTEGER NOT NULL CHECK ("stars" BETWEEN 1 AND 5),
    "comment" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "booking_reviews_technician_id_idx" ON "booking_reviews"("technician_id");
