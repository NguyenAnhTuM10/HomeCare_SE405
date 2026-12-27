# ADR-0011: Sàn đồ cũ là module riêng, lịch kiểm định là một booking

- Trạng thái: Đã áp dụng. **Điểm 7 đã được thay từ 24/12/2026:** đồ cũ bán qua giỏ hàng, HomeCare giữ tiền tới khi đơn hoàn tất ([market.md](../specs/market.md) mục 6)
- Ngày: 2026-12-22
- Liên quan: [Spec sàn đồ cũ](../specs/resale.md), [Luồng nghiệp vụ](../specs/luong-nghiep-vu.md) mục 3, 4, 5.8; ADR-0001, ADR-0006, ADR-0009; HC-132 đến HC-137

## Bối cảnh

Khách muốn bán lại thiết bị gia dụng cho khách khác theo cách Chợ Tốt, nhưng máy phải được KTV HomeCare kiểm định đạt thì mới được đăng. Việc kiểm định cần điều phối, theo dõi, ảnh hiện trường, thanh toán và sổ cái, tức là mọi thứ một lịch hẹn đã có. Phần còn lại (hồ sơ máy, phiếu, tin đăng) chưa thuộc module nào.

## Quyết định

1. **Module mới `resale`** sở hữu hồ sơ máy, phiếu kiểm định và trạng thái tin. Hai trạng thái tách nhau: booking theo bảng của `booking`, tin theo bảng của `resale`.
2. **Lịch kiểm định là một booking** thuộc nhóm dịch vụ mới `INSPECTION`. Không viết lại điều phối, thanh toán hay sổ cái. Dịch vụ này bị ẩn khỏi danh sách và báo giá công khai; chỉ `resale` đặt được, nên không có lịch kiểm định nào thiếu hồ sơ máy.
3. **Đặt lịch và tạo phiếu trong một transaction** qua lệnh công khai `BookingInspectionService.create(..., tx)`, dùng lại toàn bộ kiểm tra nợ, khung giờ, địa chỉ và giá của lịch thường.
4. **Chiều phụ thuộc một hướng:** `resale` → `booking`, `catalog`, `identity`; `technician` → `resale` để hỏi "đã nộp phiếu chưa" trước khi báo xong. Chiều ngược lại đi bằng sự kiện: `resale` nghe `booking.status_changed` để phát hành phiếu, `dispute.opened` và `dispute.resolved` để treo và gỡ treo tin, `refund.succeeded` để vô hiệu phiếu khi phí đã hoàn hết.
5. **Server chấm phiếu.** KTV chỉ trả lời từng mục, kết luận do hàm thuần `gradeInspection` tính.
6. **Phí đăng tin nằm trong hóa đơn kiểm định**, cộng vào phí sàn `F` khi máy đạt. Người bán trả một lần, thu nhập KTV không đổi.
7. **HomeCare không giữ tiền mua máy** và không ghi nhận giao dịch giữa hai khách. Giá bán chỉ là nội dung tin đăng, không đi vào `payments`.

## Phương án đã loại

| Phương án                                      | Vì sao không chọn                                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Đưa hồ sơ máy và tin đăng vào `booking`        | `booking` phình thêm một vòng đời không liên quan tới lịch hẹn                            |
| Viết luồng kiểm định riêng, không dùng booking | Phải làm lại điều phối, thanh toán, sổ cái và khiếu nại                                   |
| Dùng nhóm `APPLIANCE` có sẵn                   | Nhóm này bắt buộc có báo giá được duyệt mới bắt đầu làm, và sẽ lộ dịch vụ ra màn đặt lịch |
| `booking` gọi thẳng `resale` khi lịch hoàn tất | Tạo vòng phụ thuộc giữa hai module                                                        |

## Hệ quả

- (+) Ba nhóm dịch vụ cũ không đổi hành vi; bộ e2e cũ chạy lại không sửa kỳ vọng.
- (+) Mọi quy tắc tiền và khiếu nại của lịch hẹn áp dụng luôn cho kiểm định.
- (−) Phiếu phát hành sau khi worker nhận sự kiện, nên có độ trễ ngắn giữa lúc trả tiền và lúc đăng được tin.
- (−) App bản cũ không đọc được giá trị `INSPECTION`; phải cập nhật app cùng lúc với API.
- (−) KTV vừa kiểm vừa được trả tiền kiểm nên vẫn có thể chấm sai; giảm rủi ro bằng ảnh nhãn máy bắt buộc, chỉ nhận KTV có kỹ năng `INSPECTION` và không cho chọn thợ quen.
