-- Một lịch hoàn tất chỉ ghi một lần bảo trì cho mỗi thiết bị, kể cả khi sự kiện được giao lại.
-- booking_id trống (nhắc việc làm tay) không bị ràng buộc.
CREATE UNIQUE INDEX "device_maintenances_device_id_booking_id_key" ON "device_maintenances"("device_id", "booking_id");
