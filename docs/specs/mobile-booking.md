# Spec HC-37: Đặt lịch trên app khách

- Module: booking · [HC-37](https://se405.atlassian.net/browse/HC-37)
- Hợp đồng gốc: [Booking API](booking.md), [Báo giá](quote.md), [Luồng nghiệp vụ](luong-nghiep-vu.md#51-đặt-lịch).

## 1. Mục tiêu và phạm vi

Khách dùng một biểu mẫu khi vào từ tab Đặt lịch, Vệ sinh hoặc Sửa chữa. Điểm vào Vệ sinh và Sửa chữa chọn sẵn nhóm tương ứng. Luồng kết thúc khi máy chủ tạo lịch chờ điều phối và trả về mã lịch. Việc phân công, danh sách lịch, báo giá tại nhà và thanh toán có luồng riêng.

## 2. Hành trình

1. Chọn nhóm và dịch vụ từ danh mục. Vệ sinh cho phép chọn dịch vụ thêm. Sửa chữa yêu cầu mức độ khẩn.
2. Chọn ngày và khung giờ theo giờ Việt Nam. Giờ bắt đầu cách hiện tại ít nhất 2 giờ và tối đa 30 ngày.
3. Chọn địa chỉ đã lưu hoặc thêm địa chỉ phục vụ bằng ghim trên bản đồ.
4. Xem tình trạng khung giờ. Khách có thể ưu tiên một kỹ thuật viên phù hợp hoặc để HomeCare gán. Việc ưu tiên còn phụ thuộc vào điều phối.
5. Xem bảng giá do máy chủ trả về, có thể áp dụng voucher. Khi sửa chữa, hiển thị ghi chú giá cuối do thợ báo tại nhà.
6. Bấm xác nhận, xem mã lịch và tổng tiền do API trả về. Nếu mạng gián đoạn khi tạo lịch, gửi lại cùng yêu cầu bằng cùng khóa.

## 3. API và dữ liệu

| Đường dẫn                                                      | Dữ liệu dùng trong app                                                        | Lỗi đáng chú ý                                                              |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `GET /services`, `GET /booking-options`, `GET /repair-options` | Dịch vụ đang bán, dịch vụ thêm, voucher, mức độ khẩn                          | `FORBIDDEN` nếu quyền không hợp lệ ở API có giới hạn vai trò                |
| `GET /addresses`, `POST /addresses`                            | Địa chỉ thuộc tài khoản đang đăng nhập, biểu mẫu dùng `addressInputSchema`    | `FORBIDDEN`, `VALIDATION_FAILED`                                            |
| `GET /technician-availability`, `GET /technicians`             | Năng lực theo khung giờ và danh sách công khai theo kỹ năng, khu vực          | `BOOKING_TIME_INVALID`, `NOT_FOUND`, `FORBIDDEN`                            |
| `POST /quotes`                                                 | `quoteRequestSchema` strict, trả bảng giá, tổng tiền và ghi chú               | `VALIDATION_FAILED`, `VOUCHER_INVALID`, `NOT_FOUND`                         |
| `POST /bookings`                                               | `createBookingRequestSchema` strict và `Idempotency-Key`, trả `BookingDetail` | `BOOKING_TIME_INVALID`, `NOT_FOUND`, `FORBIDDEN`, `IDEMPOTENCY_IN_PROGRESS` |

Dùng schema HTTP hiện có. Không thêm bảng hay migration. `booking.created` tiếp tục được ghi cùng lịch, lịch sử và audit trong transaction của Booking API.

## 4. Quy tắc chống đi vòng

- Chỉ gửi mã định danh của lựa chọn, mã voucher, thời gian và ghi chú. Mọi giá, chủ sở hữu và trạng thái do máy chủ quyết định.
- Chỉ xác nhận sau khi báo giá thành công cho lựa chọn hiện tại. Đổi ngày, giờ hoặc địa chỉ buộc chọn lại kỹ thuật viên. Lỗi mạng khi tạo giữ nguyên dữ liệu và khóa để thử lại.
- Form địa chỉ dùng chung cho Đặt lịch và Hồ sơ. Khi thêm, bản đồ mở ở địa chỉ mặc định nếu có, nếu chưa có thì mở ở trung tâm TP.HCM. Khi sửa, bản đồ mở ở ghim đã lưu.
- Khách kéo bản đồ hoặc chạm một điểm để đặt ghim, kể cả khi từ chối quyền vị trí. Quyền GPS chỉ được hỏi khi khách bấm **Dùng vị trí hiện tại**. Tọa độ được chọn trên bản đồ OpenStreetMap, không tra địa chỉ qua dịch vụ geocode.
- Khách xác nhận ghim tại cổng hoặc lối vào trước khi lưu. Dời ghim, lấy vị trí GPS hoặc sửa phần địa chỉ cần xác nhận lại. Đổi tên gợi nhớ giữ xác nhận hiện tại.
- Quyền khách hàng, sở hữu địa chỉ và khóa chống tạo trùng được xử lý ở Booking API. Năng lực khung giờ được cung cấp ở mức tổng hợp. Danh sách ưu tiên lấy từ danh bạ công khai và không tiết lộ lịch riêng từng người.

## 5. Kiểm thử

- Unit app kiểm tra cửa sổ đặt lịch và giờ Việt Nam, dữ liệu gửi lên, tái sử dụng khóa khi gửi lại.
- E2E API kiểm tra báo giá và lịch được tạo, phát lại theo khóa, địa chỉ của người khác và vai trò bị từ chối.
- Đối chiếu các thẻ dịch vụ, ngày giờ, danh sách KTV và bảng tóm tắt với `legacy/web/src/features/booking`, `cleaning`, `repair` ở kích thước điện thoại.
- `pnpm --filter @homecare/mobile lint`, `pnpm --filter @homecare/mobile typecheck`, `pnpm --filter @homecare/mobile test --runInBand`.
