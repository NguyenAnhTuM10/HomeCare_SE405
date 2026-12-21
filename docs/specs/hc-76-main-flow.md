# Spec: E2E luồng chính — đặt lịch → gán thợ → theo dõi → xác nhận → giải ngân — HC-76

- Nhóm: cả nhóm (kiểm thử, demo & báo cáo) · Trạng thái: **Đã có ca e2e tự động** (17/12/2026)
- Liên quan: HC-51 (điều phối), HC-47 (theo dõi), HC-57 (thu nhập/giải ngân), HC-36 (thanh toán),
  [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [payments.md](payments.md)
- Code: `backend/test/main-flow.e2e-spec.ts`

## 1. Mục tiêu

Một ca e2e duy nhất chạy toàn bộ luồng chính qua HTTP thật, PostgreSQL, Redis/Queue và Outbox event thật, để bắt
lỗi nối các module (booking → dispatch → technician/tracking → payments → earnings).

Theo ADR-0009, "giữ tiền" nghĩa là **khoản thu nhập của KTV vào sổ ở trạng thái `PENDING` (chờ 24 giờ)** chứ không
phải authorize/capture ở cổng thanh toán. Khách trả sau khi công việc hoàn tất.

## 2. Luồng được kiểm

| Bước | Việc                                                                               | Kiểm chứng trong test                                                                                                                            |
| ---- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | Khách đặt lịch (`POST /bookings`, có `Idempotency-Key`)                            | 201, `PENDING_DISPATCH`, `UNPAID`, tổng `T = G + F`                                                                                              |
| 2    | Worker phát `booking.created` → `DispatchHandler`                                  | Có `dispatch_offers` `PENDING` đúng KTV (online, đúng kỹ năng/khu vực), chưa hết hạn                                                             |
| 3    | KTV nhận offer → `ASSIGNED`, rồi `EN_ROUTE`                                        | 200 đúng trạng thái, offer `ACCEPTED`                                                                                                            |
| 4    | KTV gửi GPS (`POST /technician/jobs/:id/location`)                                 | 201, `location_pings` lưu đúng toạ độ/accuracy; khách xem chi tiết thấy KTV + `EN_ROUTE`                                                         |
| 5    | `ARRIVED` (báo đến thủ công vì GPS yếu), `IN_PROGRESS`, gửi ảnh trước/sau, báo cáo | `WORK_DONE`, có `job_reports`, history `ARRIVED` có `manualArrival: true`                                                                        |
| 6    | Khách thanh toán qua cổng giả lập (`POST /payments` + IPN hợp lệ)                  | Payment `SUCCEEDED`, booking `COMPLETED` + `PAID`                                                                                                |
| 7    | Worker xử lý `payment.succeeded`                                                   | Sổ KTV có bút toán `EARNING` `PENDING` (đang giữ), `availableAt` ≈ +24 giờ                                                                       |
| 8    | Khách xác nhận hài lòng (`POST /payments/earnings/confirm-satisfaction`)           | Bút toán `AVAILABLE`, có `releasedAt`, audit + outbox `ledger.earning_released`                                                                  |
| 9    | KTV đọc sổ (`GET /payments/earnings/me`)                                           | `totals.available` gồm khoản vừa giải ngân                                                                                                       |
| 10   | Timeline cuối                                                                      | History đúng thứ tự `PENDING_DISPATCH → ASSIGNED → EN_ROUTE → ARRIVED → IN_PROGRESS → WORK_DONE → COMPLETED`; booking `COMPLETED/PAID`, đúng KTV |

Ca phụ kiểm IDOR/vai trò: khách khác xác nhận hài lòng lịch người khác → 404; khách gọi `/payments/earnings/me` → 403.

## 3. Cách chạy

```bash
pnpm infra:up
pnpm test:e2e -- main-flow
```

- Cần đủ Postgres, Redis, MinIO (ảnh báo cáo) và Mailpit (khởi động AppModule) như toàn bộ bộ e2e hiện tại.
- Test tự dựng worker-lite gồm `CoreModule`, `PaymentsWorkerModule` và `DispatchHandler`; phát event đã commit qua
  `EventEmitter2` đúng như `OutboxRelay` làm, để không phụ thuộc thời gian poll.

## 4. Ghi chú

- Ca này bổ sung cho các e2e chuyên sâu từng module (`booking`, `technician`, `payments`, `realtime`), không thay thế.
- Nếu đổi tên/sự kiện outbox hoặc payload giữa các module, ca này sẽ đỏ ngay vì đi qua đúng hợp đồng event.
- **Đã chạy (17/12/2026):** `pnpm test:e2e` — 25 bộ, 301 ca qua (gồm `main-flow`; `main-flow` riêng 2 ca chính + phụ).
