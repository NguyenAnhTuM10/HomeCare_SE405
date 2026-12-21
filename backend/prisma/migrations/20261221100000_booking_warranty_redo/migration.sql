-- HC-118, mục 5.8: thêm liên kết ca làm lại, giữ nguyên dữ liệu của các ca hiện có.
ALTER TABLE "bookings"
  ADD COLUMN "parent_booking_id" UUID,
  ADD COLUMN "source_dispute_id" UUID;

-- Một ca làm lại cho mỗi khiếu nại. Support sở hữu khiếu nại nên không đặt khóa ngoại sang module đó.
CREATE UNIQUE INDEX "bookings_source_dispute_id_key" ON "bookings"("source_dispute_id");
CREATE INDEX "bookings_parent_booking_id_idx" ON "bookings"("parent_booking_id");

-- Giữ ca gốc để đối chiếu lịch sử bảo hành.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_parent_booking_id_fkey"
  FOREIGN KEY ("parent_booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
