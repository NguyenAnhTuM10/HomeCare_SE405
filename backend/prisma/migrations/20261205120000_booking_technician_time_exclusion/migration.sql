CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "bookings"
ADD CONSTRAINT "bookings_technician_time_no_overlap"
EXCLUDE USING gist (
  "technician_id" WITH =,
  tstzrange("scheduled_start", "scheduled_end", '[)') WITH &&
)
WHERE (
  "technician_id" IS NOT NULL
  AND "status" IN ('ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'WORK_DONE')
);
