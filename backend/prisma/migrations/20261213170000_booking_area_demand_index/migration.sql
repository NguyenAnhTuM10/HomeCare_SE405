-- HC-43: truy vấn nhu cầu khu vực lọc theo trạng thái, thời gian và hộp toạ độ.
CREATE INDEX "bookings_area_demand_idx" ON "bookings"("status", "scheduled_start", "lat", "lng");
