/**
 * Nạp trước mọi import khác của `worker.ts`: cấu hình được đọc ngay lúc import WorkerModule, nên vai trò phải có sẵn.
 * `backend/.env` ghi APP_ROLE=api cho API; thiếu dòng này thì worker vẫn chạy nhưng bỏ qua mọi hàng đợi (lời mời hết
 * hạn, hủy đơn không có thợ, xử lý video).
 */
process.env.APP_ROLE = 'worker';
