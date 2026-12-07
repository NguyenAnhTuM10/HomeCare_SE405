# Spec: Chuyển trạng thái booking

- Module: booking · Người phụ trách: Gói A · Trạng thái: Đã triển khai HC-18
- Liên quan: [Luồng nghiệp vụ](luong-nghiep-vu.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [ADR-0006](../adr/0006-transactional-outbox.md)

## 1. Mục tiêu

Chặn nhảy cóc, quay lùi hoặc mở lại booking đã kết thúc; ghi lịch sử, audit và sự kiện cùng trạng thái trong một transaction.

## 2. Phạm vi

Trong phạm vi: state machine, optimistic locking, migration, hợp đồng sự kiện và service nội bộ.
Ngoài phạm vi: HTTP (HC-33), listener thanh toán (HC-36), xác thực báo giá/ảnh, điều phối và phí hủy.

## 3. Luồng người dùng

Khách tạo booking ở PENDING_DISPATCH. KTV nhận, đi, đến, làm, báo xong. Hệ thống hoàn tất sau thanh toán. COMPLETED và CANCELLED là trạng thái kết thúc.

## 4. API (hợp đồng)

Chưa mở HTTP endpoint. Module khác import BookingTransitionService và kiểu từ index.ts của booking rồi gọi:

```ts
await transitions.transition(
  bookingId,
  'COMPLETED',
  { kind: 'SYSTEM' },
  { paymentConfirmed: true },
  tx,
);
```

Actor lấy từ danh tính đã xác thực; SYSTEM chỉ dành cho tác vụ nội bộ. Context do service server tạo, không bind từ request. Khi có tx, lỗi phải được truyền ra để caller rollback; khi không có tx, service tự mở transaction. expectedVersion tùy chọn giúp caller từ chối dữ liệu cũ; updateMany luôn kiểm tra version đọc trong transaction.

### Truy vấn cho module khác

Technician availability (HC-31) import `BookingQueryService` từ `modules/booking/index.ts` để lấy danh sách KTV đang bận theo hợp đồng HC-33 vòng 1.

```ts
findTechnicianIdsWithOverlappingBookings(
  technicianIds: string[],
  scheduledStart: Date,
  scheduledEnd: Date,
  tx?: DbClient,
): Promise<string[]>
```

Kết quả gồm các ID duy nhất trong danh sách ứng viên có booking ở trạng thái `ASSIGNED`, `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS` hoặc `WORK_DONE`. Hai khung giờ nửa mở `[bắt đầu, kết thúc)` giao nhau khi giờ bắt đầu của booking nhỏ hơn giờ kết thúc cần kiểm và giờ kết thúc của booking lớn hơn giờ bắt đầu cần kiểm. Hai lịch chỉ chạm mốc giờ có thể đặt nối tiếp nhau. [Luồng nghiệp vụ, mục 4 và 5.3 (BKG-4)](luong-nghiep-vu.md)

Danh sách ứng viên rỗng trả `[]` ngay. Khi có ứng viên, giờ kết thúc phải sau giờ bắt đầu, nếu sai trả `AppException` 400 với mã `VALIDATION_FAILED`.

## 5. Dữ liệu

Migration 20261205100000_booking_state_machine thay enum BookingStatus: PENDING_PAYMENT/CONFIRMED_CASH/PAID → PENDING_DISPATCH; EXPIRED → CANCELLED, áp dụng cả lịch sử. Thêm paymentStatus (UNPAID mặc định), cancelReasonCode, preferredTechnicianId, deviceId; paymentMethod nullable. Hai UUID mới không có FK sang module khác.

History dùng BookingActorKind để lưu SYSTEM và metadata JSON cho manualArrival. Audit giữ actorRole null với SYSTEM, lưu vai trò đầy đủ trong metadata. PaymentStatus cũ không được suy diễn từ enum booking: dữ liệu cũ nhận UNPAID theo default yêu cầu.

Migration thay enum không tương thích với phiên bản ứng dụng cũ; cần triển khai đồng bộ schema và ứng dụng, ngừng writer cũ.

## 6. Quy tắc nghiệp vụ & chống bypass

| Từ                                            | Đến              | Ai                   | Guard                                                                  |
| --------------------------------------------- | ---------------- | -------------------- | ---------------------------------------------------------------------- |
| PENDING_DISPATCH                              | ASSIGNED         | KTV, admin           | technicianId đích; dispatchSuspended phải false; KTV chỉ nhận cho mình |
| ASSIGNED                                      | PENDING_DISPATCH | KTV                  | reason không trắng; xóa technicianId                                   |
| ASSIGNED                                      | EN_ROUTE         | KTV                  | now ≥ scheduledStart − 3 giờ; cho phép khởi hành muộn                  |
| EN_ROUTE                                      | ARRIVED          | SYSTEM, KTV          | KTV phải manualArrival=true; ghi metadata                              |
| ARRIVED                                       | IN_PROGRESS      | KTV                  | serviceDomain=CLEANING hoặc quoteDecided=true; thiếu domain bị chặn    |
| IN_PROGRESS                                   | WORK_DONE        | KTV                  | photosComplete=true                                                    |
| WORK_DONE                                     | COMPLETED        | SYSTEM               | paymentConfirmed=true do payment xác thực; đặt PAID                    |
| PENDING_DISPATCH, ASSIGNED, EN_ROUTE, ARRIVED | CANCELLED        | Khách, admin, SYSTEM | cancelReasonCode bắt buộc                                              |
| ARRIVED                                       | CANCELLED        | KTV                  | cancelReasonCode=CUSTOMER_NO_SHOW                                      |

Khách phải sở hữu customerId; KTV phải khớp technicianId, ngoại trừ tự nhận offer. Các dữ kiện báo giá, ảnh và thanh toán được module sở hữu xác minh trước khi gọi. APPLIANCE được xử lý thận trọng như sửa chữa: cần quyết định báo giá. Chờ 15 phút và liên hệ khách thuộc luồng xác minh khách vắng, chưa triển khai ở HC-18.

Mã lỗi: BOOKING_INVALID_TRANSITION (cặp trạng thái không tồn tại), BOOKING_TRANSITION_FORBIDDEN (vai trò, sở hữu, báo đến tay không hợp lệ), BOOKING_REASON_REQUIRED (thiếu lý do), BOOKING_GUARD_FAILED (thiếu điều kiện), BOOKING_VERSION_CONFLICT (409, version đã đổi), NOT_FOUND (booking không tồn tại). Thứ tự kiểm tra: expectedVersion nếu có, cặp trạng thái, vai trò/sở hữu, guard.

## 7. Event

booking.status_changed qua outbox: bookingId, from, to, actorId nullable, actorRole, version mới, technicianId nullable, customerId, reasonCode tùy chọn khi hủy. Schema zod strict trong packages/shared. History/audit/outbox cùng transaction; không publish trực tiếp. Chưa có listener; consumer tương lai phải idempotent theo event hoặc booking/version.

## 8. Kiểm thử

- Unit: toàn bộ 8×8×4 trường hợp từ bảng kỳ vọng độc lập, biên giờ hẹn, guard thiếu, sở hữu, báo tay.
- E2E: DB thật, history/audit/outbox, tranh chấp version, rollback caller, dữ liệu legacy migration.
- Lệnh: pnpm lint, pnpm typecheck, pnpm test, pnpm test:e2e.

## 9. Câu hỏi mở

AC3 ghi 9×9 nhưng bảng trạng thái mới có 8 giá trị. Test phủ đúng toàn bộ enum mới (256 tổ hợp). Quy tắc APPLIANCE cần được chốt nếu muốn mở rộng ngoài diễn giải thận trọng hiện tại.
