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
  opt trả ngay
    K->>S: trả thẻ qua VNPay
  end
  S->>T: mời thợ phù hợp nhất (một người mỗi lượt)
  T->>S: nhận việc
  T->>S: bấm Đang di chuyển, app gửi GPS
  S-->>K: bản đồ và giờ dự kiến tới
  T->>S: bấm Xác nhận đã đến nơi (vào trong 100 m thì tự báo)
  T->>S: ảnh trước và sau, tích việc, báo xong
  opt chưa trả trước
    K->>S: trả thẻ qua VNPay, hoặc đưa tiền mặt cho thợ
  end
  S-->>K: hoàn tất, mời đánh giá
```

| Trạng thái         | Khách thấy               | Thợ làm được                                        |
| ------------------ | ------------------------ | --------------------------------------------------- |
| `PENDING_DISPATCH` | Đang tìm thợ             | Nhận hoặc từ chối lời mời                           |
| `ASSIGNED`         | Đã có thợ, chat được     | Bắt đầu di chuyển (trong 3 giờ trước hẹn), trả việc |
| `EN_ROUTE`         | Thợ đang tới, xem bản đồ | App tự gửi GPS                                      |
| `ARRIVED`          | Thợ đã đến               | Bắt đầu, báo khách vắng sau 15 phút                 |
| `IN_PROGRESS`      | Đang làm                 | Chụp ảnh, báo xong                                  |
| `WORK_DONE`        | Mời trả tiền             | Xác nhận đã thu tiền mặt                            |
| `COMPLETED`        | Đánh giá, khiếu nại      | Xem thu nhập                                        |
| `CANCELLED`        | Lý do và phí (nếu có)    |                                                     |

- Giá chốt lúc đặt, kể cả sửa chữa; thợ không thu thêm tại nhà. Có combo vệ sinh rẻ hơn đặt lẻ, một thợ làm một lần.
- Đặt xong chọn **Trả ngay qua app** hoặc **Trả sau**. Trả trước thì thợ không thu tiền mặt; hủy lịch thì tiền về Ví, trừ phí hủy muộn nếu có.
- Đặt trước ít nhất 2 giờ, nhiều nhất 30 ngày. Không thợ nào nhận thì admin phân công; còn 1 giờ mà chưa có ai thì hệ thống hủy miễn phí.
- Đặt bằng **trợ lý AI**: chat hoặc nói, trợ lý đưa thẻ nháp, khách bấm xác nhận mới thành lịch thật.
- Hủy muộn hoặc vắng nhà mất phí 30.000đ, trừ vào tiền trả trước hoặc ghi thành nợ; còn nợ thì chưa đặt lịch mới được.

Chi tiết: [luật nghiệp vụ](specs/luong-nghiep-vu.md), [màn khách](specs/booking-app.md), [app thợ](specs/technician-app.md), [theo dõi](specs/tracking.md), [điều phối](specs/dispatch.md).

## 3. Mua đồ trên Chợ

```mermaid
flowchart LR
  a[Chợ, bài viết, video,<br/>Trưng bày, gian hàng] --> b[Trang món]
  b --> c[Giỏ hàng]
  c --> d[Địa chỉ, phí giao,<br/>trả qua VNPay]
  d --> e[Tách đơn con<br/>theo người bán]
  e --> f[Người bán bàn giao,<br/>hàng đang giao]
  f --> g[Khách nhận hàng]
  g -->|đúng hàng| h[Hoàn tất,<br/>người bán có tiền]
  g -->|sai, lỗi, hỏng| i[Báo lỗi, trả hàng]
  h --> j[Đánh giá đơn]
```

1. **Tìm món.** Lọc theo nhóm hàng, đồ mới hoặc đồ cũ, giá. Trang đồ mới gợi ý bản cũ cùng mẫu, trang đồ cũ gợi ý bản mới.
2. **Hỏi trước khi mua.** Đồ mới: bấm Nhắn shop, không cần kết bạn. Đồ cũ: nhắn người bán hoặc **Trả giá** (từ 50% giá đăng, tối đa 3 lần mỗi ngày cho mỗi tin). Người bán đồng ý thì giỏ hàng tự tính theo giá đó. Đồng ý giá không giữ món.
3. **Giỏ hàng** gồm được món của nhiều người bán, cả mới và cũ.
4. **Thanh toán** một lần cho cả giỏ, qua VNPay. Món được giữ 15 phút để trả; quá hạn thì nhả ra.
5. **Tách đơn con** theo từng người bán. Mỗi đơn con giao, hủy, trả hàng riêng.
6. **Nhận hàng.** Khách bấm Đã nhận đúng hàng; không bấm thì hết hạn báo lỗi đơn tự hoàn tất (đồ mới 7 ngày, đồ cũ 3 ngày).
7. **Đánh giá** từ 1 đến 5 sao sau khi hoàn tất. Điểm hiện ở sản phẩm và gian hàng.

| Khách trả            | Đồ mới                                                                         | Đồ cũ                             |
| -------------------- | ------------------------------------------------------------------------------ | --------------------------------- |
| Tiền hàng            | Giá của phân loại đã chọn                                                      | Giá đăng, hoặc giá đã được đồng ý |
| Phí giao             | 25.000đ đến 140.000đ theo nhóm hàng; món cồng kềnh giao khác quận thêm 50.000đ | Như đồ mới                        |
| Phí bảo vệ người mua | Không                                                                          | 2%, từ 3.000đ đến 100.000đ        |

**Hủy** trước khi giao: hoàn đủ vào Ví, tự động. **Trả hàng:** gửi lý do kèm ảnh, người bán có 48 giờ trả lời, không trả lời thì admin xử. Hỏng khi giao thì lên thẳng admin. Chi tiết: [market](specs/market.md) mục 6.

Vận chuyển trong bản này là **mô phỏng**; admin có nút tua nhanh khi trình bày.

## 4. Bán hàng

Vào **Tài khoản → Bán hàng**, hoặc lối tắt **Bán đồ** ở Trang chủ. Một trang gồm đơn cần xử lý, tin nhắn của khách, hàng đang bán, lịch kiểm định và tiền bán hàng.

### 4.1 Mở gian hàng để bán đồ mới

```mermaid
flowchart LR
  a[Gửi hồ sơ: tên, giới thiệu,<br/>nơi lấy hàng, nhóm hàng] --> b{Admin duyệt}
  b -->|từ chối, kèm lý do| a
  b -->|duyệt| c[Gian hàng mở]
  c --> d[Đăng sản phẩm: ảnh,<br/>phân loại, giá, tồn, hoa hồng]
  d --> e[Có đơn: đóng gói,<br/>bàn giao giao hàng]
  e --> f[Đơn hoàn tất,<br/>tiền vào Ví]
```

- Mỗi người một gian hàng và một hồ sơ chờ. Tài khoản vẫn là khách, mua đồ và đặt thợ như thường.
- Mỗi sản phẩm có một hay nhiều phân loại, mỗi phân loại có giá và tồn riêng. Tồn không bao giờ âm.
- Hoa hồng cho người giới thiệu do gian hàng đặt, từ 0 đến 20%. 0% là không cho giới thiệu.
- Admin treo gian hàng thì sản phẩm biến khỏi Chợ, bài viết và Trưng bày; đơn đã trả tiền vẫn xử lý tiếp.

### 4.2 Bán đồ cũ

Không cần mở gian hàng. Mỗi tin là một món.

| Nhóm hàng                                         | Cần gì để đăng                                            | Nhãn trên Chợ     |
| ------------------------------------------------- | --------------------------------------------------------- | ----------------- |
| Nội thất, đồ bếp, điện nhỏ, đồ vệ sinh, trang trí | Tên, tình trạng tự khai, ít nhất 3 ảnh, giá               | Người bán tự khai |
| Máy giặt, tủ lạnh, máy lạnh                       | **Phiếu kiểm định đạt** của thợ HomeCare, còn hạn 30 ngày | Kết quả kiểm định |

**Kiểm định:**

```mermaid
flowchart LR
  a[Tạo hồ sơ máy] --> b[Đặt thợ kiểm định:<br/>địa chỉ, giờ]
  b --> c[Thợ tới, điền phiếu,<br/>chụp ảnh]
  c -->|đạt| d[Trả phí, đặt giá,<br/>đăng lên Chợ]
  c -->|không đạt| e{Sửa tại chỗ?}
  e -->|duyệt báo giá| f[Sửa, kiểm lại]
  f -->|đạt| d
  e -->|từ chối| g[Không đăng được]
  f -->|vẫn không đạt| g
```

- Lịch kiểm định đi đúng luồng đặt thợ ở mục 2, từ điều phối tới trả tiền. Chỉ thợ có kỹ năng kiểm định mới được mời.
- Thợ trả lời từng mục, **server tự kết luận** đạt hay không, thợ không tự chọn kết quả.
- Phí kiểm định thu cả khi máy không đạt. Phí đăng tin chỉ thu khi máy đạt, tiền sửa chỉ thu khi sửa xong mà đạt.
- Người mua xem được phiếu. Đổi loại, hãng, model hoặc ảnh máy thì phiếu mất hiệu lực, phải kiểm lại.

Chi tiết: [resale](specs/resale.md).

## 5. Tiền

| Việc                       | Tiền đi đâu                                                                    |
| -------------------------- | ------------------------------------------------------------------------------ |
| Trả thẻ cho thợ            | Thu nhập của thợ chờ 24 giờ, hoặc tới khi khách bấm hài lòng                   |
| Trả tiền mặt cho thợ       | Thợ giữ tiền, app ghi thợ nợ hoa hồng; nợ quá 300.000đ thì tạm ngưng nhận việc |
| Mua đồ                     | HomeCare giữ tới khi đơn hoàn tất, rồi chuyển vào Ví người bán, trừ phí sàn 3% |
| Có người giới thiệu        | Đồ mới: trích từ tiền gian hàng. Đồ cũ: 1%, trích từ phí sàn                   |
| Hoàn tiền, đã trả thẻ      | Vào **Ví** của khách ngay khi được duyệt                                       |
| Hoàn tiền, đã trả tiền mặt | Mã ưu đãi                                                                      |
| Rút tiền từ Ví             | Nhập lại mật khẩu, admin chuyển khoản ngoài hệ thống và nhập mã giao dịch      |

Giải thích đầy đủ kèm bút toán: [kiến trúc thanh toán](architecture/payments.md).

## 6. Cộng đồng và tiếp thị liên kết

### 6.1 Bài viết và video

- Năm chủ đề: cẩm nang, khoe nhà, chuyện nhà, hỏi đáp, trước và sau. Bài có tối đa 4 ảnh, hoặc một video, hoặc chỉ chữ.
- **Video** quay ngay trong app hoặc chọn sẵn, tối đa 60 giây, 30 MB. Bấm Đăng là dùng app tiếp, video tự tải lên ở nền và báo khi xong. Server nén, bỏ thông tin vị trí và tạo ảnh bìa rồi mới cho người khác xem.
- Thả tim, bình luận, trả lời bình luận, chia sẻ, báo cáo. Số điện thoại trong bài và bình luận bị che. Admin ẩn được bài vi phạm.
- Khách và thợ đều đăng được. Trang cá nhân có bài viết, **Trưng bày** và **Đang bán**.

### 6.2 Gắn món để người xem mua ngay

Khi đăng bài hoặc video, bấm **Gắn món đồ** và chọn một món trên Chợ hoặc món mình đang bán. Người xem bấm vào món là tới trang món rồi thêm vào giỏ. Bình luận cũng gắn được món để chỉ chỗ mua, nhưng không tính hoa hồng.

### 6.3 Nhận hoa hồng

```mermaid
flowchart LR
  a[Trên 50 người theo dõi] --> b[Gắn món vào bài, video<br/>hoặc thêm vào Trưng bày]
  b --> c[Người xem bấm món,<br/>server ghi lượt bấm]
  c -->|mua trong 7 ngày| d[Hoa hồng chờ]
  d -->|đơn hoàn tất| e[Vào Ví]
  d -->|hủy, trả hàng| f[Không có hoa hồng]
```

- Chưa đủ 50 người theo dõi vẫn gắn được món, chỉ là không có hoa hồng. Bài có hoa hồng hiện nhãn **Quảng cáo**.
- Mua của chính mình, hoặc giới thiệu món mình bán, không được tính.
- Gian hàng hạ tỷ lệ thì bài đăng trước đó giữ mức cũ thêm 30 ngày.
- Theo dõi lượt bấm, số đơn, hoa hồng ở **Tài khoản → Tiếp thị liên kết**. Gian hàng cũng thấy ai đang giới thiệu món của mình.

### 6.4 Nhắn tin

**Hộp thư** có hai mục: **Bạn bè** (theo dõi một người là nhắn được, tối đa 3 tin cho tới khi người kia chấp nhận; lời mời nhận được nằm ở đầu danh sách, chấp nhận thì hai bên theo dõi nhau, từ chối thì cuộc biến mất mà người gửi không biết) và **Mua bán** (hỏi gian hàng, hỏi người bán đồ cũ, trả giá). Chat với thợ nằm riêng trong từng lịch hẹn.

### 6.5 Kiểm duyệt và gợi ý

- Bài và bình luận vi phạm rõ thì bị từ chối ngay, kèm lý do. Nội dung đáng ngờ được giữ lại, chỉ người viết thấy, tới khi admin duyệt. Đủ 3 người báo cáo thì tự tạm ẩn. Người viết luôn nhận thông báo kết quả.
- Admin xử lý ở **Cộng đồng**, hai mục Bài viết và Bình luận, mở ra là hàng chờ duyệt.
- Nhắc tên nền tảng khác (Shopee, Zalo, Facebook…) bị từ chối.
- **Cộng đồng → Dành cho bạn** đưa bài gắn món đang nằm trong giỏ (và món cùng loại) lên trước, rồi tới chủ đề quan tâm, bạn bè và người đang theo dõi; bài bán hàng rải đều. Muốn bỏ một bài thì bấm Chia sẻ rồi **Không quan tâm**. Mục Bài viết lọc được theo loại đồ; bài có gắn món và giỏ hàng có dải gợi ý món cùng loại.
- **Chợ** và trang chủ xếp món riêng cho từng người theo những gì họ xem, thích, thêm giỏ, mua, theo dõi và nơi ở; mỗi món ghi rõ vì sao được gợi ý.

Chi tiết: [community](specs/community.md) mục 5, [market](specs/market.md) mục 4, 5 và 8.

## 7. Khi có vấn đề

- **Chat với thợ** mở từ lúc có thợ nhận. Số điện thoại hai bên không bao giờ hiện.
- **Chat hỗ trợ:** bot trả lời trước theo tài liệu chính sách, chuyện tiền thì chuyển cho nhân viên.
- **Khiếu nại** trong 24 giờ sau khi hoàn tất, kèm ảnh. Admin chọn hoàn tiền, làm lại hoặc tặng mã. Sửa chữa được làm lại miễn phí trong 7 ngày.
- Đánh giá từ 2 sao trở xuống tự mở một yêu cầu hỗ trợ cho nhân viên.

## 8. Thiết bị, gợi ý và thông báo

- **Thiết bị:** lưu máy trong nhà, xem điểm sức khỏe, đặt nhắc bảo trì. Tới hạn thì hệ thống tự nhắc; đặt thợ cho máy đó xong thì tự ghi vào lịch sử bảo trì.
- **Gợi ý dịch vụ** ở Trang chủ, luôn kèm lý do: máy tới hạn bảo trì, dịch vụ hay đặt, khu vực đang đặt nhiều, thời tiết (từ 33°C thì vệ sinh máy lạnh, mưa thì kiểm tra rò rỉ), có thợ gần.
- **Thông báo** trong app và đẩy ra điện thoại: lịch hẹn đổi trạng thái, có báo giá, có đơn mới, hàng tới, tiền về Ví, hoa hồng, yêu cầu trả hàng, trả giá, trả lời bình luận, rút tiền, người theo dõi mới (chỉ trong app), lời mời nhắn tin và lời mời được chấp nhận.

Chi tiết: [devices](specs/devices.md), [recommendation](specs/recommendation.md), [notifications](specs/notifications.md).

## 9. Web quản trị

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

## 10. Trình bày bằng hai điện thoại

Một máy khách, một máy thợ, bấm "Trình bày tại đây" trên cả hai: [demo-place](specs/demo-place.md).

## 11. Chưa có

Lưu thẻ để trả một chạm, quét tem QR bằng app (API đã có), dùng số dư Ví để mua hàng, gọi thoại hoặc gọi video trong app, trang web đặt lại mật khẩu, hoàn tiền thẳng về thẻ.

Trên Chợ và Cộng đồng: trả tiền mặt khi nhận hàng, mã giảm giá riêng của gian hàng, trả lẻ từng món trong một đơn, phát trực tiếp, tìm bằng ảnh, sửa bài đã đăng.
