# Luồng app hiện tại

Cập nhật 27/12/2026, theo bản đang chạy trên staging. File này kể app hoạt động thế nào từ phía người dùng; luật chi tiết nằm ở các spec được dẫn.

Khách và kỹ thuật viên (thợ) dùng chung một app Expo, vào khu vực nào tùy vai trò. Quản trị viên dùng web; đăng nhập tài khoản quản trị trên app sẽ bị từ chối.

## 1. Bản đồ màn hình

| Khách, thanh dưới | Có gì                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| Trang chủ         | Việc của nhà mình, tám lối tắt, video, đồ cho ngôi nhà, mẹo, gợi ý dịch vụ kèm lý do, máy cần để ý |
| Lịch              | Lịch sắp tới, đang làm, đã xong, đã hủy                                                            |
| Cộng đồng         | Bài viết, ảnh, video, tin nhắn, trang cá nhân                                                      |
| Chợ               | Đồ mới của gian hàng, đồ cũ, giỏ hàng, đơn mua, trang Bán hàng                                     |
| Tài khoản         | Bán hàng, đơn mua, Ví, tiếp thị liên kết, địa chỉ, thiết bị, chat hỗ trợ, khiếu nại, cài đặt       |

| Thợ, thanh dưới | Có gì                                                |
| --------------- | ---------------------------------------------------- |
| Tổng quan       | Bật tắt nhận việc, việc hôm nay, thu nhập            |
| Công việc       | Lời mời còn hạn, việc đang làm, chi tiết và thao tác |
| Vị trí          | Trạng thái gửi GPS, điểm hẹn, chỉ đường              |
| Báo cáo         | Chụp ảnh trước và sau, tích việc, báo xong           |
| Hồ sơ           | Thông tin, khu vực, Cộng đồng, bảo mật               |

Màn để xem (gian hàng, đơn mua, trang Bán hàng, Ví, trang cá nhân) vẫn giữ thanh dưới dù mở sâu mấy lớp. Chi tiết món, giỏ hàng, chat và form thì ẩn vì cần chỗ cho nút riêng.

## 2. Đặt thợ

```mermaid
sequenceDiagram
  actor K as Khách
  participant S as Server
  actor T as Thợ
  K->>S: chọn dịch vụ, giờ, địa chỉ, xem báo giá, xác nhận
  S->>T: mời thợ phù hợp nhất (một người mỗi lượt)
  T->>S: nhận việc
  T->>S: bấm Đang di chuyển, app gửi GPS
  S-->>K: bản đồ và giờ dự kiến tới
  S-->>K: vào trong 100 m thì tự báo đã đến
  opt sửa chữa
    T->>K: báo giá tại nhà
    K->>S: duyệt hoặc từ chối
  end
  T->>S: ảnh trước và sau, tích việc, báo xong
  K->>S: trả thẻ qua VNPay, hoặc đưa tiền mặt cho thợ
  S-->>K: hoàn tất, mời đánh giá
```

| Trạng thái         | Khách thấy               | Thợ làm được                                            |
| ------------------ | ------------------------ | ------------------------------------------------------- |
| `PENDING_DISPATCH` | Đang tìm thợ             | Nhận hoặc từ chối lời mời                               |
| `ASSIGNED`         | Đã có thợ, chat được     | Bắt đầu di chuyển (trong 3 giờ trước hẹn), trả việc     |
| `EN_ROUTE`         | Thợ đang tới, xem bản đồ | App tự gửi GPS                                          |
| `ARRIVED`          | Thợ đã đến               | Báo giá (sửa chữa), bắt đầu, báo khách vắng sau 15 phút |
| `IN_PROGRESS`      | Đang làm                 | Báo giá phát sinh, chụp ảnh, báo xong                   |
| `WORK_DONE`        | Mời trả tiền             | Xác nhận đã thu tiền mặt                                |
| `COMPLETED`        | Đánh giá, khiếu nại      | Xem thu nhập                                            |
| `CANCELLED`        | Lý do và phí (nếu có)    |                                                         |

- Đặt trước ít nhất 2 giờ, nhiều nhất 30 ngày. Không thợ nào nhận thì admin phân công; còn 1 giờ mà chưa có ai thì hệ thống hủy miễn phí.
- Đặt bằng **trợ lý AI**: chat hoặc nói, trợ lý đưa thẻ nháp, khách bấm xác nhận mới thành lịch thật.
- Hủy muộn hoặc vắng nhà mất phí 30.000đ, ghi thành nợ; còn nợ thì chưa đặt lịch mới được.

Chi tiết: [luật nghiệp vụ](specs/luong-nghiep-vu.md), [màn khách](specs/booking-app.md), [app thợ](specs/technician-app.md), [theo dõi](specs/tracking.md), [điều phối](specs/dispatch.md).

## 3. Mua đồ trên Chợ

1. Tìm món, thêm vào giỏ. Giỏ có thể gồm món của nhiều người bán.
2. Đặt hàng: món được giữ 15 phút để trả qua VNPay, **một lần cho cả giỏ**.
3. Trả xong, giỏ tách thành đơn con theo từng người bán. Mỗi đơn con giao, hủy, trả hàng riêng.
4. Người bán bàn giao cho đơn vị giao hàng. Khách nhận, bấm xác nhận; không bấm thì hết hạn báo lỗi sẽ tự hoàn tất (đồ mới 7 ngày, đồ cũ 3 ngày).
5. Hoàn tất thì người bán, người giới thiệu mới có tiền. Trước đó HomeCare giữ.

Hủy trước khi giao: hoàn đủ, tự động. Hàng sai, giả, lỗi: gửi yêu cầu trả kèm ảnh, người bán có 48 giờ trả lời rồi tới admin. Chi tiết: [market](specs/market.md) mục 6.

Vận chuyển trong bản này là **mô phỏng**; admin có nút tua nhanh khi trình bày.

## 4. Bán hàng

Vào **Tài khoản → Bán hàng**.

- **Đồ mới:** nộp hồ sơ mở gian hàng, admin duyệt, rồi đăng sản phẩm, đặt tồn kho và hoa hồng.
- **Đồ cũ, nhóm tự khai** (nội thất, đồ bếp, đồ điện nhỏ…): chụp ảnh, tự khai tình trạng, đăng ngay.
- **Máy giặt, tủ lạnh, máy lạnh cũ:** phải có thợ HomeCare kiểm định.

```mermaid
flowchart LR
  a[Tạo hồ sơ máy] --> b[Đặt thợ kiểm định]
  b --> c[Thợ tới, điền phiếu]
  c -->|đạt| d[Trả phí, đặt giá, đăng lên Chợ]
  c -->|không đạt| e{Sửa tại chỗ?}
  e -->|duyệt báo giá| f[Sửa, kiểm lại]
  f -->|đạt| d
  e -->|từ chối| g[Không đăng được]
  f -->|vẫn không đạt| g
```

Lịch kiểm định đi đúng luồng đặt thợ ở mục 2. Chi tiết: [resale](specs/resale.md).

## 5. Tiền

| Việc                       | Tiền đi đâu                                                                    |
| -------------------------- | ------------------------------------------------------------------------------ |
| Trả thẻ cho thợ            | Thu nhập của thợ chờ 24 giờ, hoặc tới khi khách bấm hài lòng                   |
| Trả tiền mặt cho thợ       | Thợ giữ tiền, app ghi thợ nợ hoa hồng; nợ quá 300.000đ thì tạm ngưng nhận việc |
| Mua đồ                     | HomeCare giữ tới khi đơn hoàn tất, thu phí sàn 3%                              |
| Hoàn tiền, đã trả thẻ      | Vào **Ví** của khách ngay khi được duyệt                                       |
| Hoàn tiền, đã trả tiền mặt | Mã ưu đãi                                                                      |
| Rút tiền từ Ví             | Nhập lại mật khẩu, admin chuyển khoản ngoài hệ thống và nhập mã giao dịch      |

Giải thích đầy đủ kèm bút toán: [kiến trúc thanh toán](architecture/payments.md).

## 6. Cộng đồng và tiếp thị liên kết

Đăng cẩm nang, khoe nhà, chuyện nhà, hỏi đáp, ảnh trước và sau, video. Theo dõi, bình luận, nhắn tin. Người có trên 50 người theo dõi được gắn món của người khác vào bài để nhận hoa hồng khi đơn hoàn tất. Chi tiết: [community](specs/community.md), [market](specs/market.md) mục 4 và 5.

## 7. Khi có vấn đề

- **Chat với thợ** mở từ lúc có thợ nhận. Số điện thoại hai bên không bao giờ hiện.
- **Chat hỗ trợ:** bot trả lời trước theo tài liệu chính sách, chuyện tiền thì chuyển cho nhân viên.
- **Khiếu nại** trong 24 giờ sau khi hoàn tất, kèm ảnh. Admin chọn hoàn tiền, làm lại hoặc tặng mã. Sửa chữa được làm lại miễn phí trong 7 ngày.
- Đánh giá từ 2 sao trở xuống tự mở một yêu cầu hỗ trợ cho nhân viên.

## 8. Web quản trị

| Mục                           | Làm gì                                                              |
| ----------------------------- | ------------------------------------------------------------------- |
| Dashboard                     | Chỉ số vận hành và tài chính theo khoảng ngày                       |
| Người dùng                    | Tìm, khóa, mở khóa tài khoản                                        |
| Kỹ thuật viên                 | Tạo tài khoản thợ, duyệt đơn xin làm thợ                            |
| Điều phối                     | Phân công tay khi không thợ nào nhận                                |
| Bản đồ realtime, bản đồ nhiệt | Vị trí thợ đang làm; nhu cầu theo khu vực và giờ                    |
| Đối soát thanh toán           | Giao dịch, IPN, hoàn tiền, sổ thợ, chi trả tuần, **duyệt rút tiền** |
| Hỗ trợ                        | Yêu cầu hỗ trợ, khiếu nại                                           |
| Đồ cũ, Chợ, Cộng đồng         | Duyệt gian hàng, treo tin, xử lý báo cáo, đơn hàng                  |
| Nhật ký kiểm toán             | Ai làm gì, lúc nào, lý do                                           |

Chi tiết: [admin](specs/admin.md).

## 9. Trình bày bằng hai điện thoại

Một máy khách, một máy thợ, bấm "Trình bày tại đây" trên cả hai: [demo-place](specs/demo-place.md).

## 10. Chưa có

Lưu thẻ để trả một chạm, quét tem QR bằng app (API đã có), dùng số dư Ví để mua hàng, gọi thoại trong app, trang web đặt lại mật khẩu, hoàn tiền thẳng về thẻ.
