# Spec: Tạo, xem danh sách, xem chi tiết và chuyển trạng thái booking

- Module: booking · Người phụ trách: Gói A · Ticket: HC-18, HC-33
- Liên quan: [Luồng nghiệp vụ](luong-nghiep-vu.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md), [ADR-0006](../adr/0006-transactional-outbox.md)

## 1. Mục tiêu

Chặn nhảy cóc, quay lùi hoặc mở lại booking đã kết thúc; ghi lịch sử, audit và sự kiện cùng trạng thái trong một transaction.

HC-33 cho phép khách xác nhận đặt lịch với giá từ catalog, xem lịch của mình theo id và xem danh sách theo tab "Lịch của tôi" (HC-91).

## 2. Phạm vi

HC-18 triển khai state machine và optimistic locking. HC-33 vòng 2 bổ sung HTTP tạo và xem chi tiết booking, vòng 3 bổ sung danh sách và bộ lọc theo tab.
Kiểm tra khu vực phục vụ, kiểm tra nợ (HC-106), xác minh KTV ưu tiên (HC-103), hủy/đổi lịch (HC-71) và màn hình app thuộc các lượt triển khai khác.

## 3. Luồng người dùng

Khách tạo booking ở PENDING_DISPATCH. KTV nhận, đi, đến, làm, báo xong. Hệ thống hoàn tất sau thanh toán. COMPLETED và CANCELLED là trạng thái kết thúc.

## 4. API (hợp đồng)

| Method | Path            | Vai trò    | Request                                                                                                                                                                                                                     | Response                  |
| ------ | --------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| POST   | `/bookings`     | `CUSTOMER` | Header `Idempotency-Key`. Body `createBookingRequestSchema` strict gồm `serviceId`, `addOnIds?` mặc định `[]`, `urgencyId?`, `addressId`, `scheduledStart` ISO datetime, `voucherCode?`, `preferredTechnicianId?`, `note?`. | 201 `BookingDetail`       |
| GET    | `/bookings`     | `CUSTOMER` | Query `listBookingsQuerySchema` strict gồm `tab?` mặc định `upcoming`, `limit?` số nguyên 1–50 mặc định 25, `cursor?` UUID.                                                                                                 | 200 `BookingListResponse` |
| GET    | `/bookings/:id` | `CUSTOMER` | `id` UUID trên path.                                                                                                                                                                                                        | 200 `BookingDetail`       |

`BookingDetail` gồm `id`, `code`, `status`, `paymentStatus`, `service` (`id`, `title`, `domain`), `technician` (`id`, `name` hoặc `null` khi chưa gán), `scheduledStart`, `scheduledEnd`, `addressSnapshot`, `addOns` (`addOnId`, `price`), `serviceAmount`, `platformFee`, `discount`, `total`, `voucherCode`, `note`, `createdAt`. Thời điểm trả theo ISO UTC. Tên KTV lấy qua API công khai của module identity sau khi xác nhận lịch thuộc khách; không trả email hoặc số điện thoại.

- POST trả 400 `VALIDATION_FAILED` cho body sai hoặc có trường thừa, 400 `IDEMPOTENCY_KEY_REQUIRED` cho key thiếu/sai, 400 `BOOKING_TIME_INVALID` cho giờ ngoài cửa sổ và 400 `VOUCHER_INVALID` cho voucher không hợp lệ hoặc hết lượt. Các lỗi báo giá theo [spec HC-29](quote.md). Địa chỉ vắng mặt hoặc thuộc khách khác trả 404 `NOT_FOUND`. Adapter tạm trả 503 `DEPENDENCY_UNAVAILABLE`.
- Các route trả 401 cho người chưa đăng nhập và 403 cho vai trò khác. GET `/bookings/:id` trả cùng 404 `NOT_FOUND` khi id không tồn tại hoặc booking thuộc khách khác để chống dò id.
- Key gắn với khách và scope `booking:create` trong 24 giờ theo interceptor dùng chung. Khi lần đầu hoàn tất, cùng key và cùng body phát lại 201 cùng nội dung. Đổi body hoặc gửi khi lần đầu đang chạy trả 409.

### Danh sách "Lịch của tôi"

| `tab`       | Nhãn     | Trạng thái booking                                | Thứ tự theo `scheduledStart`, rồi `id` |
| ----------- | -------- | ------------------------------------------------- | -------------------------------------- |
| `upcoming`  | Sắp tới  | `PENDING_DISPATCH`, `ASSIGNED`                    | Tăng dần, giờ hẹn sớm nhất trước       |
| `active`    | Đang làm | `EN_ROUTE`, `ARRIVED`, `IN_PROGRESS`, `WORK_DONE` | Tăng dần, giờ hẹn sớm nhất trước       |
| `done`      | Đã xong  | `COMPLETED`                                       | Giảm dần, giờ hẹn gần đây nhất trước   |
| `cancelled` | Đã hủy   | `CANCELLED`                                       | Giảm dần, giờ hẹn gần đây nhất trước   |

Tab được xác định theo trạng thái trong [luồng nghiệp vụ, mục 4](luong-nghiep-vu.md#4-trạng-thái-booking). `WORK_DONE` còn chờ thanh toán theo ADR-0009 nên vẫn xuất hiện ở `active`.

`BookingListResponse` gồm `items` và `nextCursor`. Mỗi mục có `id`, `code`, `status`, `paymentStatus`, `service` (`id`, `title`, `domain`), `scheduledStart`, `scheduledEnd`, `address` (`label`, `line1`), `total`, `createdAt`. Thời điểm trả theo ISO UTC. `address.label` và `address.line1` có thể là `null` nếu snapshot đặt lịch thiếu dữ liệu.

Trang đầu bỏ `cursor`. Khi còn lịch để đọc, `nextCursor` là `id` của mục cuối trang. Gửi lại giá trị này với cùng `tab` để lấy các mục sau cặp (`scheduledStart`, `id`). `id` giữ thứ tự ổn định khi hai lịch trùng giờ. Khi hết lịch, `nextCursor` là `null`.

API chỉ tìm cursor trong tập lịch thuộc khách đang đăng nhập và thuộc tab yêu cầu. Cursor không tồn tại, thuộc khách khác hoặc không còn trong tab đều trả 400 `VALIDATION_FAILED` với thông báo "Vị trí phân trang không hợp lệ". Khi cursor mất hiệu lực do lịch đổi tab, app có thể tải lại trang đầu. Query sai kiểu, ngoài giới hạn hoặc có tham số thừa cũng trả 400 `VALIDATION_FAILED`.

### Chuyển trạng thái nội bộ

Module khác import `BookingTransitionService` và kiểu từ `index.ts` của booking rồi gọi:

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

HC-33 dùng schema hiện tại. Mã đặt lịch có dạng `HC-YYMMDD-XXXXXXXXXXXX`, ngày theo UTC và hậu tố base32 ngẫu nhiên 60 bit. Ràng buộc `UNIQUE` của PostgreSQL bảo vệ tính duy nhất. `addressSnapshot` và tọa độ lấy từ port `OwnedAddressPort`. Dòng add-on giữ giá chốt. `subtotal` lưu `G` từ báo giá, `addOnTotal` tách riêng để đối chiếu các dòng đã nằm trong `G`.

Migration 20261205100000_booking_state_machine thay enum BookingStatus: PENDING_PAYMENT/CONFIRMED_CASH/PAID → PENDING_DISPATCH; EXPIRED → CANCELLED, áp dụng cả lịch sử. Thêm paymentStatus (UNPAID mặc định), cancelReasonCode, preferredTechnicianId, deviceId; paymentMethod nullable. Hai UUID mới không có FK sang module khác.

History dùng BookingActorKind để lưu SYSTEM và metadata JSON cho manualArrival. Audit giữ actorRole null với SYSTEM, lưu vai trò đầy đủ trong metadata. PaymentStatus cũ không được suy diễn từ enum booking: dữ liệu cũ nhận UNPAID theo default yêu cầu.

Migration thay enum không tương thích với phiên bản ứng dụng cũ; cần triển khai đồng bộ schema và ứng dụng, ngừng writer cũ.

## 6. Quy tắc nghiệp vụ & chống bypass

- Mục 3 và 5.1 của [luồng nghiệp vụ](luong-nghiep-vu.md) quy định server gọi lại `CatalogService.quote` để chốt `T = G + F − D`. `scheduledStart` cách thời điểm xử lý từ 2 giờ đến 30 ngày, tính cả hai mốc. `scheduledEnd` bằng giờ bắt đầu cộng `durationMin` từ catalog trong cùng lần báo giá.
- Theo ADR-0009, booking bắt đầu ở `PENDING_DISPATCH`, thanh toán `UNPAID`, `paymentMethod` để trống cho đến khi cần thu tiền. `customerId` lấy từ JWT. `note` được trim và dài tối đa 500 ký tự. `voucherCode` được trim và dài 1–50 ký tự.
- Theo BKG-2, việc giữ lượt dùng một `UPDATE` có điều kiện theo thời gian và lượt còn lại trong cùng transaction với booking, snapshot add-on, lịch sử `null → PENDING_DISPATCH` của khách, audit và outbox. Khi hai yêu cầu tranh lượt cuối, chỉ một yêu cầu giữ được. Lỗi ghi về sau hoàn tác lượt đã giữ.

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

`booking.created` qua transactional outbox chứa `bookingId`, `customerId`, `serviceId`, `scheduledStart`, `scheduledEnd`, `preferredTechnicianId` (có thể `null`). Payload qua schema zod strict trong `packages/shared`. Dispatch và notifications có thể dùng event này sau commit.

booking.status_changed qua outbox: bookingId, from, to, actorId nullable, actorRole, version mới, technicianId nullable, customerId, reasonCode tùy chọn khi hủy. Schema zod strict trong packages/shared. History/audit/outbox cùng transaction; không publish trực tiếp. Chưa có listener; consumer tương lai phải idempotent theo event hoặc booking/version.

## 8. Kiểm thử

- Unit: toàn bộ 8×8×4 trường hợp từ bảng kỳ vọng độc lập, biên giờ hẹn, guard thiếu, sở hữu, báo tay.
- E2E: DB thật, history/audit/outbox, tranh chấp version, rollback caller, dữ liệu legacy migration.
- HC-33: unit kiểm hai biên giờ và thời lượng. E2E kiểm giá từ `/quotes`, chống sửa giá, phát lại key, quyền và IDOR, giữ lượt đồng thời, rollback và adapter địa chỉ thật (trả 404 với id không thuộc khách).
- HC-33 vòng 3: unit kiểm một lần đọc trang và một lần tra catalog theo lô. E2E kiểm đủ trạng thái, thứ tự, cursor khi trùng giờ, quyền truy cập, IDOR và query sai.
- Lệnh: pnpm lint, pnpm typecheck, pnpm test, pnpm test:e2e.

## 9. Câu hỏi mở

- ~~HC-21 nối `OwnedAddressPort` với `ProfileService.getOwnedAddress`~~ — đã nối (xem [profile.md](profile.md)); `ProfileAddressAdapter` chỉ trả địa chỉ thuộc khách, id khác 404.
- HC-31 sẽ cung cấp kiểm tra năng lực phục vụ (BKG-4). Cần tích hợp trước khi áp dụng giới hạn số booking cùng khung giờ.
- BKG-2 còn quy tắc giới hạn voucher theo từng khách và trả lượt khi hủy. Vòng này giữ lượt theo giới hạn tổng của voucher theo phạm vi đã duyệt.

AC3 ghi 9×9 nhưng bảng trạng thái mới có 8 giá trị. Test phủ đúng toàn bộ enum mới (256 tổ hợp). Quy tắc APPLIANCE cần được chốt nếu muốn mở rộng ngoài diễn giải thận trọng hiện tại.
