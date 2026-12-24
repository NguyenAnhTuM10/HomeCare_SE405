# Spec: Sàn đồ cũ có kiểm định (resale)

- Module: `resale` (mới), thêm nhỏ vào `catalog`, `booking`, `technician` · Người phụ trách: **chưa chốt** (câu hỏi 1) · Trạng thái: **Đã duyệt 22/12/2026**
- Liên quan: [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 3, 4, 5.6; [queue.md](queue.md); ADR-0005, ADR-0006. [ADR-0011](../adr/0011-san-do-cu-co-kiem-dinh.md).
- Đối chiếu với `origin/dev` tại `643d0ab` (22/12/2026).

## 1. Mục tiêu

Khách của HomeCare bán lại thiết bị gia dụng đang dùng cho khách khác, **theo cách Chợ Tốt đang làm**: đăng tin, gọi, nhắn, trả giá, hai bên tự hẹn và tự trả tiền. HomeCare khác Chợ Tốt đúng hai điểm:

1. **Máy phải được KTV HomeCare kiểm định đạt thì mới được đăng.** Tin luôn kèm phiếu kiểm định.
2. **HomeCare thu phí KTV:** phí kiểm định, và tiền sửa nếu sửa đạt. Ngoài ra có **phí đăng tin nhỏ**, như Chợ Tốt. Không thu gì trên giá bán máy.

Thành công khi:

- Không tin nào lên sàn mà thiếu phiếu kiểm định còn hạn.
- Người mua đọc phiếu là biết tình trạng máy, không phải tin lời người bán.
- Luồng của ba nhóm dịch vụ hiện có (vệ sinh, sửa chữa, thiết bị) không đổi.

## 2. Phạm vi

**Trong phạm vi**

- Nhóm dịch vụ mới `INSPECTION`, giá cố định, do người bán đặt và trả phí.
- Phiếu kiểm định có cấu trúc, hệ thống tự kết luận, có hạn.
- Sửa cho đạt chuẩn ngay trong lượt kiểm định, theo báo giá người bán duyệt.
- Trang đồ cũ, chi tiết máy kèm phiếu, ẩn và hiện tin, đánh dấu đã bán.
- Gọi, chat, trả giá.
- Báo cáo tin, admin treo tin và khóa người gian lận.

**Ngoài phạm vi**

- Đặt mua, giữ chỗ, đặt cọc, giao hàng, thu hộ, trả hàng, hoàn tiền, hoa hồng trên giá bán. Chợ Tốt cũng không làm những việc này.
- Đấu giá, AI, giỏ hàng, gian hàng, đẩy tin, tin ưu tiên.
- Quét tem QR thiết bị (đã bỏ).
- Tải ảnh hóa đơn, ảnh phiếu bảo hành (chỉ khai thông tin và để KTV đối chiếu, mục 6.3).

**Để sau:** lưu tin, đánh giá hai chiều, tỷ lệ phản hồi, số máy đã bán, tìm kiếm không dấu, xác thực danh tính (eKYC).

**Loại máy ở bản đầu:** máy giặt và tủ lạnh.

**Đã chốt với chủ đề tài (22/12/2026)**

- Học theo Chợ Tốt; chỉ thêm kiểm định bắt buộc và phí KTV.
- Có phí đăng tin, mức nhỏ.
- Người bán trả phí kiểm định, kể cả khi máy không đạt.
- Máy có lỗi hoạt động hoặc mất an toàn không được đăng. Máy chạy tốt mà xước, móp vỏ thì được đăng, vết xước hiện rõ trên tin.
- Máy không đạt thì có thể sửa cho đạt chuẩn và trả thêm tiền sửa. Sửa mà vẫn không đạt thì **không thu tiền sửa** và không được đăng.
- Phiếu có hạn 30 ngày.
- Số điện thoại người bán hiện trên tin. Có chat và trả giá.

## 3. Phương án đã cân nhắc

| Phương án                               | Được                                                        | Mất                                                                | Kết luận                 |
| --------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------ |
| **Giống Chợ Tốt, thêm kiểm định**       | Người dùng đã quen; dồn sức vào phần khác biệt là kiểm định | Không biết chắc máy đã bán cho ai, bao nhiêu                       | **Đã chọn (22/12/2026)** |
| Thêm nút Đặt mua để khóa máy            | Người mua chắc chắn giữ được máy                            | Phải thêm đơn, hạn giờ, hủy, phạt; người ta vẫn gọi nhau mua ngoài | Không làm                |
| Giao hàng, thu hộ COD hoặc sàn giữ tiền | Người mua ở xa mua được                                     | Phải trả lời ai chịu phí khi giao hỏng, trả hàng, giữ tiền         | Không làm                |

## 4. Luồng người dùng

### 4.1 Kiểm định và đăng bán

1. Người bán tạo hồ sơ máy: loại, hãng, model, năm mua (không bắt buộc), thông tin bảo hành và hóa đơn, mô tả tùy chọn tới 1000 ký tự, 1–6 ảnh chụp mới hoặc chọn sẵn. Có thể lấy sẵn tên, hãng, model từ danh sách thiết bị của mình.
2. Người bán chọn địa chỉ đang để máy và giờ, đặt kiểm định. Hệ thống tạo một booking `INSPECTION`: điều phối, theo dõi, thanh toán như hiện nay. Chuyển máy đi nơi khác trước khi bán thì phải kiểm định lại.
3. KTV đến, bấm bắt đầu, điền phiếu (mục 6.2), chụp ảnh trước và sau như mọi job, rồi báo xong.
4. Người bán trả phí kiểm định; máy đạt thì hóa đơn có thêm phí đăng tin. Booking `COMPLETED` thì phiếu được phát hành.
5. Máy đạt: người bán đặt giá, xem lại số điện thoại sẽ hiện trên tin (số của tài khoản), xác nhận máy vẫn như lúc kiểm định và bấm đăng. Máy không đạt: không đăng được, phí kiểm định vẫn phải trả vì KTV đã làm việc.

**Nếu máy không đạt,** KTV có thể báo giá sửa ngay tại chỗ, trước khi báo xong việc:

1. KTV chọn hạng mục sửa và nhập giá trong khung, kèm ảnh.
2. Người bán xem và bấm **Duyệt** hoặc **Từ chối** trên app.
3. Duyệt: KTV sửa, rồi **kiểm tra lại toàn bộ mục an toàn và vận hành**. Đạt thì phiếu ghi "Đã sửa trước khi đăng" và được đăng. Vẫn không đạt thì không được đăng và **không thu tiền sửa**.
4. Từ chối, hoặc không sửa được tại chỗ: phiếu giữ kết quả không đạt. Người bán có thể đặt dịch vụ sửa chữa riêng rồi đặt kiểm định lại.
5. Người bán trả một lần khi xong: phí kiểm định, cộng tiền sửa và phí đăng tin **chỉ khi máy đã đạt**.

### 4.2 Người mua liên hệ

1. Người mua mở tin: ảnh, giá, phường/quận, phiếu kiểm định, thông tin máy, lúc đăng.
2. **Gọi:** bấm vào là thấy đủ số và gọi được luôn. Trước khi bấm, số chỉ hiện một phần.
3. **Nhắn tin:** gõ ngay trên tin hoặc chọn câu hỏi nhanh. Khung chat ghim thẻ máy và giá ở đầu.
4. **Trả giá:** nhập giá hoặc chọn nhanh giảm 5%, 10%, 15%, kèm một câu ngắn. Đề nghị hiện thành thẻ trong chat, người bán bấm Đồng ý, Từ chối, hoặc nhắn lại.

### 4.3 Hai bên tự giao dịch

1. Hai bên tự hẹn giờ, địa điểm, tự lo chở máy.
2. Người mua so serial với phiếu, cắm điện chạy thử, thấy đúng thì trả tiền trực tiếp cho người bán. App nhắc: "Đừng chuyển tiền trước khi xem máy".
3. Bán xong, người bán bấm **Đã bán** để ẩn tin. Chưa bán nữa thì bấm **Ẩn tin**, sau này hiện lại được.
4. Máy không đúng phiếu thì người mua không trả tiền và **báo cáo tin** kèm ảnh.

## 5. Trạng thái tin đăng (`ResaleListing`)

Tin có hai cột tách biệt: `status` (vòng đời, bảng dưới) và `suspended` (admin treo vì nghi vấn). Tin chỉ hiện với người mua khi `PUBLISHED`, không bị treo và phiếu còn hiệu lực (chưa hết hạn **và** chưa bị vô hiệu).

| Từ                                    | Đến          | Ai        | Điều kiện                                                                                                                     |
| ------------------------------------- | ------------ | --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| —                                     | `DRAFT`      | Người bán | Đủ thông tin và ít nhất 1 ảnh                                                                                                 |
| `DRAFT`, `READY`, `BLOCKED`, `HIDDEN` | `INSPECTING` | Người bán | Tạo được booking kiểm định trong cùng transaction                                                                             |
| `INSPECTING`                          | `DRAFT`      | Hệ thống  | Booking của lượt kiểm định **hiện tại** `CANCELLED`                                                                           |
| `INSPECTING`                          | `READY`      | Hệ thống  | Booking hiện tại `COMPLETED` và `PAID`, phiếu cho phép đăng                                                                   |
| `INSPECTING`                          | `BLOCKED`    | Hệ thống  | Booking hiện tại `COMPLETED` và `PAID`, phiếu `FAILED` hoặc `INCONCLUSIVE`                                                    |
| `READY`, `BLOCKED`, `HIDDEN`          | `DRAFT`      | Người bán | Sửa loại, hãng, model hoặc ảnh máy: phiếu bị vô hiệu ngay trong transaction đó                                                |
| `READY`, `HIDDEN`                     | `PUBLISHED`  | Người bán | Phiếu còn hiệu lực, giá hợp lệ, tài khoản có số điện thoại, không bị treo hay khóa, không có tin `PUBLISHED` khác cùng serial |
| `PUBLISHED`                           | `HIDDEN`     | Người bán | Lý do `SOLD` (đã bán) hoặc `PAUSED` (tạm ẩn)                                                                                  |
| `PUBLISHED`                           | `HIDDEN`     | Hệ thống  | Phiếu hết hạn, bị vô hiệu (`EXPIRED`), hoặc người bán bị khóa (`BLOCKED`)                                                     |

- Tin ẩn vì đã bán vẫn hiện lại được nếu phiếu còn hiệu lực, vì có thể người mua đổi ý. Giống nút "Hiện tin" của Chợ Tốt.
- Sửa giá được khi `READY`, `PUBLISHED`, `HIDDEN`. Muốn sửa thông tin máy khi đang hiện thì phải ẩn tin trước.
- Sửa năm mua, bảo hành hay hóa đơn sau kiểm định thì phiếu vẫn còn, nhưng nhãn "KTV đã đối chiếu" trở về "Người bán cung cấp".
- `SOLD` là lời khai của người bán. HomeCare không biết bán cho ai và bao nhiêu tiền.

## 6. Quy tắc nghiệp vụ và chống bypass

### 6.1 Nhóm dịch vụ `INSPECTION`

- Thêm giá trị vào enum `ServiceDomain`. Ba nhóm cũ giữ nguyên hành vi.
- Giá `G` = `basePrice` của dịch vụ, `T = G + F − D` như hiện tại. Từ chối `urgencyId` và add-on. Hoa hồng và sổ cái KTV không đổi.
- Bắt đầu làm không cần báo giá, giống vệ sinh. Nhóm lạ vẫn bị từ chối.
- `IN_PROGRESS → WORK_DONE` cần thêm phiếu đã nộp, bên cạnh ảnh trước/sau.
- Chỉ đặt được từ màn đồ cũ. `POST /bookings`, báo giá công khai và trợ lý AI từ chối nhóm này; danh sách, chi tiết dịch vụ và gợi ý trang chủ không trả nó. Nhờ vậy không có booking kiểm định nào thiếu hồ sơ máy.
- Không cho chọn thợ quen, để giảm khả năng thông đồng. Chỉ KTV có kỹ năng `INSPECTION` nhận được offer.
- Khiếu nại phí kiểm định trong 24 giờ như dịch vụ khác. Không có "làm lại" miễn phí: server từ chối loại `WARRANTY_REDO` và kết quả `REDO` cho nhóm này; admin hoàn phí hoặc từ chối. Khi lịch kiểm định bị khiếu nại, tin bị treo trong lúc xử lý (không đăng được, `RESALE_SUSPENDED`); xử lý xong thì gỡ treo. Phiếu chỉ bị vô hiệu khi admin đã **hoàn hết** số khách trả cho lịch đó, cộng dồn mọi lần hoàn; hoàn một phần thì phiếu vẫn dùng được (chốt 22/12/2026). Khiếu nại không có loại riêng cho "phiếu sai", nên mọi khiếu nại của lịch kiểm định đều theo luật này.

### 6.2 Phiếu kiểm định

| Nhóm (tiền tố mã mục) | Nội dung                                                                        |
| --------------------- | ------------------------------------------------------------------------------- |
| `identity.`           | Đọc được serial, hãng và model trên nhãn khớp với hồ sơ                         |
| `safety.`             | Rò điện, dây và phích cắm, rò nước hoặc rò gas                                  |
| `operation.`          | Máy giặt: cấp nước, giặt, vắt, xả. Tủ lạnh: ngăn mát, ngăn đá, máy nén, ron cửa |
| `condition.`          | Vết móp, rỉ sét, bộ phận đã thay                                                |
| `papers.`             | Bảo hành và hóa đơn có khớp model, serial không. **Không** ảnh hưởng xếp loại   |

- Danh mục mục kiểm dùng mẫu checklist có phiên bản (HC-121), mỗi loại máy một dịch vụ kiểm định. Mẫu chỉ có mã, nhãn và cờ bắt buộc, nên nhóm được suy ra từ tiền tố của mã.
- Mọi mục, trừ `papers.`, đều là mục bắt buộc trong mẫu, nên KTV không thể bỏ qua phần ngoại hình mà vẫn ra `GOOD`. Có test chặn mẫu khai sai.
- `NOT_TESTED` phải ghi lý do: nhà không có điện hoặc nước, hay KTV không kiểm được. Lỗi do KTV thì người bán khiếu nại và admin hoàn phí kiểm định.
- KTV trả lời **đúng một lần cho mỗi mục** của phiên bản đã chốt lúc đặt: `OK`, `DEFECT` (bắt buộc mô tả) hoặc `NOT_TESTED`. Thiếu hoặc thừa mục thì từ chối.
- Kết luận do **server tính** từ câu trả lời từng mục, KTV không bấm chọn kết luận. Xét từ trên xuống, khớp dòng nào lấy dòng đó:

| Kết luận       | Điều kiện                                                                                                          | Được đăng                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `INCONCLUSIVE` | Có `DEFECT` hoặc `NOT_TESTED` ở `identity.`                                                                        | Không, và không được báo giá sửa   |
| `FAILED`       | Có `DEFECT` ở `safety.` hoặc `operation.`, **kể cả khi còn mục chưa thử được** vì máy rò điện hoặc không lên nguồn | **Không**, có thể sửa rồi kiểm lại |
| `INCONCLUSIVE` | Không thấy lỗi nào ở trên nhưng còn mục bắt buộc `NOT_TESTED`                                                      | Không, và không được báo giá sửa   |
| `FAIR`         | Máy chạy tốt, chỉ có `DEFECT` ở `condition.` (vết xước, móp)                                                       | Có, hiện vết xước trên tin         |
| `GOOD`         | Còn lại                                                                                                            | Có                                 |

Nhóm `papers.` không tham gia vào bất kỳ dòng nào của bảng này.

- Lượt kiểm định được tạo **cùng transaction** với booking và chụp lại hồ sơ máy cùng ảnh lúc đó. Phiếu gắn với bản chụp này, không gắn với hồ sơ có thể sửa.
- Chỉ KTV được gán nộp được, khi booking đang `IN_PROGRESS`. Mỗi lần nộp là cố định; chỉ có lần hai khi báo giá sửa đã được duyệt.
- Sự kiện booking của một lượt kiểm định cũ không được tác động tới lượt mới.
- Hạn **30 ngày** từ lần nộp cuối cùng, kiểm tra trong từng request. Hạn tin đi theo hạn phiếu, không gia hạn được; hết hạn thì tin ẩn và phải kiểm định lại.
- Mỗi serial (chuẩn hóa chữ hoa, bỏ khoảng trắng) chỉ có một tin `PUBLISHED` trong cùng loại máy và hãng.

#### Sửa cho đạt chuẩn

Dùng lại báo giá tại chỗ của dịch vụ sửa chữa (`RepairQuoteService`, mục 5.5 của luồng nghiệp vụ), mở thêm cho nhóm `INSPECTION`. Luật của nhóm sửa chữa giữ nguyên.

| Quy tắc              | Nội dung                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Khi nào báo giá được | Booking `INSPECTION` đang `IN_PROGRESS`, đã nộp kết quả lần một và kết luận là `FAILED`. KTV chỉ nhận sửa khi có sẵn linh kiện và kịp giờ hẹn kế tiếp; không thì bấm "Không sửa được tại chỗ". Dịch vụ kiểm định đặt thời lượng 120 phút để có chỗ cho bước sửa                                                                             |
| Số lần               | Mỗi lượt kiểm định chỉ **một** báo giá, dù được duyệt hay từ chối. Server từ chối báo giá thứ hai, vì mỗi lần duyệt đều cộng thêm tiền                                                                                                                                                                                                      |
| Hạn trả lời          | 15 phút. Quá hạn thì job tự chuyển thành từ chối, để KTV báo xong được. Bấm duyệt muộn bị từ chối, kiểm tra dưới khóa booking                                                                                                                                                                                                               |
| Giá                  | Hạng mục và khung giá từ danh mục sửa chữa, server kiểm tra. Thêm hạng mục có tiền tố `washer.` và `fridge.`; chỉ nhận hạng mục đúng loại máy đang kiểm                                                                                                                                                                                     |
| Tiền                 | Duyệt thì `G` = phí kiểm định + tiền sửa, `T = G + F − D`. Kiểm lại đạt thì KTV hưởng `E` trên cả `G` theo công thức hiện tại                                                                                                                                                                                                               |
| Sau khi duyệt        | Bắt buộc nộp kết quả lần hai: trả lời lại **mọi** mục `safety.` và `operation.`, kèm ảnh. Server ghép với các mục còn lại của lần một rồi chạy lại **cả** bảng kết luận, nên vết xước và nhận dạng máy không bị mất                                                                                                                         |
| Báo xong việc        | Bị chặn khi báo giá đang chờ, hoặc đã duyệt mà chưa nộp kết quả lần hai gắn với đúng báo giá đó                                                                                                                                                                                                                                             |
| Vẫn không đạt        | Kết luận sau kiểm lại không phải `FAIR` hoặc `GOOD` thì không được đăng và **không thu tiền sửa**: ngay trong transaction nộp kết quả lần hai, server trừ đúng số tiền của báo giá khỏi `G` và `T`, ghi lịch sử và audit. Lúc này chưa ai trả tiền nên không phải hoàn tiền. KTV chỉ hưởng `E` trên phí kiểm định và chịu chi phí linh kiện |
| Người mua thấy gì    | Kết quả sau cùng và dòng "Đã sửa trước khi đăng" kèm hạng mục, ngày sửa. Không hiện số tiền sửa                                                                                                                                                                                                                                             |

- Server chỉ cấp khóa ảnh kiểm lại cho KTV được gán khi lịch đang `IN_PROGRESS`, phiếu đầu `FAILED`, chưa kiểm lại và báo giá đã duyệt, chưa bị hủy. Khi nộp, chưa duyệt thì trả `409 BOOKING_GUARD_FAILED` trước lỗi ảnh. Ảnh tải trước duyệt phải tải lại, kể cả ảnh chưa dùng làm nhãn. Khóa chứng minh thời điểm cấp sau duyệt, không chứng minh thời điểm chụp.
- Kết quả và ảnh lần một không bị ghi đè, để admin đối chiếu khi có khiếu nại. Ảnh phiếu lưu riêng, không phụ thuộc `version` của booking.
- KTV được gán đọc được cả hai lần. Người bán xem kết luận cuối cùng và thông tin sửa, kể cả khi sửa xong vẫn không đạt. Ảnh kiểm lại chỉ cấp cho người bán, KTV được gán và admin.
- Nộp kết quả, báo giá, duyệt, kiểm lại và báo xong việc đều khóa dòng booking trước, nên không chen ngang nhau được.
- Báo giá và duyệt làm tăng `version` của booking, khiến ảnh trước/sau đã tải lên hết hiệu lực. App giữ ảnh trên máy và chỉ tải lên ở bước báo xong việc.
- **Xung đột lợi ích:** KTV vừa chấm, vừa sửa, vừa chấm lại nên có thể báo lỗi khống để bán dịch vụ sửa. Cách giảm: ảnh lỗi trước và sau khi sửa là bắt buộc, giá trong khung, người bán có quyền từ chối, sửa không đạt thì không được tiền sửa, và admin xem được tỷ lệ báo hỏng, tỷ lệ sửa xong là đạt của từng KTV. Vì sửa không đạt thì mất tiền linh kiện, KTV cũng có thể **chấm đạt khống**; ảnh kiểm lại và hai tỷ lệ trên dùng để phát hiện việc này.
- Màn duyệt báo giá phải ghi rõ điều này trước khi người bán bấm: tiền sửa trong lượt kiểm định **không** kèm bảo hành làm lại 7 ngày của dịch vụ sửa chữa (câu hỏi 4).

### 6.3 Minh chứng của người bán

Người bán khai: còn bảo hành đến ngày nào, có hóa đơn không, mua năm nào. App ghi rõ một trong hai nhãn: **"Người bán cung cấp"** hoặc **"KTV đã đối chiếu"**. Nhãn thứ hai chỉ có nghĩa là giấy tờ khớp với máy, không khẳng định giấy tờ là thật.

Bản đầu không nhận ảnh hóa đơn vì hóa đơn chứa tên, số điện thoại và địa chỉ.

### 6.4 Giá và tiền

**Các khoản HomeCare thu**

| Khoản                   | Mức          | Khi nào                           | Thuộc về              |
| ----------------------- | ------------ | --------------------------------- | --------------------- |
| Phí kiểm định           | 150.000đ     | Luôn thu, kể cả khi máy không đạt | KTV 80%, HomeCare 20% |
| Phí dịch vụ `F` hiện có | 15.000đ      | Như mọi lịch hẹn                  | HomeCare              |
| Tiền sửa                | Theo báo giá | Chỉ khi sửa đạt                   | KTV 80%, HomeCare 20% |
| **Phí đăng tin**        | **10.000đ**  | Chỉ khi máy đạt                   | HomeCare              |

- Phí đăng tin nằm **chung hóa đơn kiểm định**, trả một lần. Khi kết luận cuối cùng là `FAIR` hoặc `GOOD`, server cộng phí này vào `platformFee` và `total` của booking, trong cùng transaction nộp kết quả, trước khi KTV báo xong. Mỗi booking chỉ cộng một lần.
- Vì phí nằm ở `F` chứ không ở `G`, thu nhập KTV và công thức `T = G + F − D` không đổi; voucher không giảm phí này.
- Mức phí là khóa cấu hình mới `RESALE_LISTING_FEE`, không viết cứng trong code. App báo trước ngay lúc đặt kiểm định: "Phí đăng tin 10.000đ, chỉ thu khi máy đạt".
- Một lần trả dùng cho cả hạn phiếu: ẩn, hiện lại, sửa giá đều không tốn thêm. Kiểm định lại thì trả lại.

- Giá bán là nội dung tin đăng, do người bán nhập: số nguyên VND, từ 100.000đ đến 50.000.000đ. Giá này **không** đi vào `payments`, sổ cái KTV hay hoa hồng. Đây là cách hiểu quy tắc 2 của `CLAUDE.md`: client không gửi số tiền mà sàn tính hoặc thu.
- HomeCare không lưu số tài khoản và không ghi nhận khoản tiền hai bên trả nhau.
- Trang tin ghi: "HomeCare kiểm định máy và kết nối hai bên. Hai bên tự hẹn và tự trả tiền. Hãy chạy thử máy trước khi trả tiền."

### 6.5 Dữ liệu cá nhân

| Dữ liệu                             | Ai thấy                                                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| Phường/quận, tên hiển thị người bán | Khách đã đăng nhập                                                                           |
| Số điện thoại người bán             | Khách đã đăng nhập, khi bấm Gọi trên một tin đang hiện                                       |
| 5 ký tự cuối của serial             | Khách đã đăng nhập, đủ để so với nhãn máy khi gặp                                            |
| Serial đầy đủ, ảnh nhãn máy         | Người bán, KTV được gán, admin                                                               |
| Địa chỉ đầy đủ                      | Người bán, admin, KTV được gán (qua lịch kiểm định như hiện nay). Người bán tự cho người mua |
| Nội dung chat                       | Hai bên của cuộc trò chuyện; admin không đọc                                                 |

- Số hiện trên tin là **số của tài khoản người bán**, không cho nhập số khác, để không ai đăng số người khác nhằm quấy rối. Số này chưa được xác minh bằng OTP.
- Lấy số qua một lời gọi riêng, phải đăng nhập, mỗi người tối đa 30 tin mỗi ngày, để không ai quét số hàng loạt.
- Người mua không thấy ghi chú của KTV ở mục nhận dạng và giấy tờ; ghi chú ở mục khác được che serial và số điện thoại. Hệ thống không nhận ra được địa chỉ viết trong ghi chú. Người bán sửa năm mua, bảo hành hay hóa đơn sau kiểm định thì kết quả đối chiếu giấy tờ cũ cũng không hiện cho người mua nữa.
- Ghi chú công khai và lý do kiểm duyệt trong audit được bỏ ký tự vô hình, chuẩn hóa Unicode (NFKC) và che số điện thoại cùng serial của phiếu hiện tại nếu có. Khi xử lý báo cáo, audit che thêm serial của phiếu được báo cáo. Bản gốc được giữ trong dữ liệu nghiệp vụ.
- Người bán tự gõ số điện thoại hay serial vào hãng, tên máy thì để nguyên, vì đó là lựa chọn của họ và chat đồ cũ cũng không che số (chốt 23/12).
- Khi dò số điện thoại, thà che nhầm còn hơn lộ số. Thử mọi cụm bắt đầu bằng 0 hoặc 8 và gộp các vùng che giao nhau, kể cả khi vùng đó chứa ngày hoặc số đo. Với phiếu kiểm định, giữ vùng ngày đủ hai chữ số cho ngày và tháng, năm 19xx hoặc 20xx, nếu ngay sau ngày là giờ hợp lệ dạng `h:mm`.
- Quy tắc "không bao giờ hiện số" (TEC-3) là của khách và KTV, **giữ nguyên**; mục đồ cũ là giữa hai khách.
- Không ghi địa chỉ, số điện thoại, serial đầy đủ vào log, audit hay payload outbox.
- Ảnh chỉ đọc qua API có đăng nhập, xử lý lại bằng `sharp` để bỏ metadata (theo HC-115). Khóa ảnh do server đặt theo chủ sở hữu, không nhận ảnh của người khác.
- Cùng API tải ảnh kiểm định, server tự chọn thư mục `resale/inspections/{bookingId}/` cho ảnh nhãn và thư mục con `recheck/{quoteId}/` cho ảnh kiểm lại. Quyền đọc dựa trên khóa đã lưu trong phiếu nên ảnh cũ vẫn đọc được.
- Ảnh người bán tự chụp có thể lộ serial hoặc đồ đạc trong nhà. App nhắc trước khi đăng, admin treo được tin; hệ thống không tự che.

### 6.6 Trách nhiệm và báo cáo tin

- HomeCare chịu trách nhiệm về **phiếu kiểm định**: ghi đúng tình trạng máy lúc KTV kiểm. HomeCare không tham gia việc giao máy, trả tiền và không nhận trả hàng.
- Khách đã đăng nhập báo cáo được một tin, mỗi người một lần cho mỗi tin. Lý do: máy không đúng phiếu, lừa đảo, tin trùng, đã bán rồi, không liên lạc được. Lý do "máy không đúng phiếu" phải kèm ít nhất một ảnh.
- Báo cáo **không** tự treo tin, vì ai cũng báo được. Admin đối chiếu với phiếu, serial và ảnh của KTV rồi bác, treo tin, hoặc vô hiệu phiếu.
- Người bán tráo máy hoặc lừa đảo thì bị khóa mục đồ cũ: mọi tin bị ẩn, không đăng, không mở chat, không nhắn, không gửi hay trả lời đề nghị giá được. KTV chấm sai thì xử lý theo khiếu nại phí kiểm định và hoàn phí cho người bán.

### 6.7 Đồng thời

- Mọi lần đổi trạng thái tin, đổi giá, đồng ý giá khóa dòng tin trước rồi mới kiểm tra điều kiện.
- Khi sửa hồ sơ, nộp phiếu hoặc kiểm lại, server xét quyền và trạng thái trước khi kiểm ảnh. Chỉ hỏi kho ngoài giao dịch nếu cần. Sau đó khóa lại tin hoặc lịch, kiểm lại quyền, trạng thái và thay đổi thực tế trước khi trả lỗi ảnh hoặc ghi. Khi kiểm lại phải đối chiếu đúng báo giá đã duyệt và chưa bị hủy dưới khóa lịch trước khi tính tiền.
- Partial unique index chặn hai tin cùng serial cùng hiện.
- Trong giao dịch ghi, server kiểm khóa tài khoản trước khóa mục đồ cũ sau khi xin khóa người thao tác, còn khi KTV nộp phiếu hoặc kiểm lại thì kiểm khóa tài khoản dưới khóa lịch.
- Đặt kiểm định và trả giá dùng `Idempotency-Key`.

### 6.8 Chat

- Chỉ người mua mở được cuộc trò chuyện, khi tin đang hiện. Mỗi cặp (tin, người mua) có đúng một cuộc trò chuyện.
- Tin bị ẩn thì hai bên **vẫn nhắn tiếp được** trong cuộc trò chuyện cũ, để hẹn giao hoặc hỏi sau khi mua. Tin bị treo hoặc một bên bị khóa thì chỉ xem lại.
- Mọi truy vấn, con trỏ phân trang, dấu đã đọc và người nhận sự kiện đều lọc theo hai bên của cuộc trò chuyện.
- Chat đồ cũ **không** che số điện thoại hay link, vì số đã hiện trên tin. Chat giữa khách và KTV vẫn che như cũ.
- Có sẵn vài câu hỏi nhanh, ví dụ "Máy còn không bạn?", "Mình qua xem lúc nào được?".
- Tin nhắn tối đa 1000 ký tự, không gửi ảnh. App gửi kèm `clientMessageId` để bấm gửi lại khi mạng yếu không tạo tin trùng. Phát sự kiện sau khi commit; phát lỗi chỉ ghi log, app tải lại bằng REST.

### 6.9 Trả giá

| Từ                    | Đến                    | Ai                  | Điều kiện                                                                                                          |
| --------------------- | ---------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| —                     | `PENDING`              | Người mua           | Tin đang hiện; giá từ **50%** tới dưới 100% giá đăng và không dưới 100.000đ; tối đa 3 lần trong 24 giờ cho mỗi tin |
| `PENDING`             | `ACCEPTED`, `DECLINED` | Người bán           | Tin đang hiện, giá đăng chưa đổi                                                                                   |
| `PENDING`, `ACCEPTED` | `CLOSED`               | Người mua, hệ thống | Người mua gửi đề nghị mới; hoặc tin đổi giá, bị ẩn, bị treo                                                        |

- Mỗi người mua chỉ có một đề nghị `PENDING` hoặc `ACCEPTED` cho mỗi tin. Đề nghị không có hạn giờ riêng, tin ẩn thì đóng theo.
- **Đồng ý giá chỉ là lời hẹn giữa hai người.** Nó không giữ máy, không bắt ai phải mua hay bán, và không đi vào `payments` hay sổ cái. App ghi rõ: "Hãy hẹn gặp để xem máy".
- Sàn 50% và các mức giảm nhanh lấy theo Chợ Tốt. Cách người bán bấm Đồng ý, Từ chối là nhóm tự thiết kế, vì chưa thấy Chợ Tốt công bố phần này.
- Câu kèm theo tối đa 50 ký tự.

## 7. API (hợp đồng)

Mọi route dưới `/api/v1`. Sai chủ sở hữu trả 404 giống không tồn tại.

| Method | Path                                                             | Vai trò              | Ghi chú                                                                                        | Lỗi (`code`)                                                                                                                                     |
| ------ | ---------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/resale/options`                                                | CUSTOMER             | Phí kiểm định, phí dịch vụ, phí đăng tin và thời lượng theo loại máy, để app báo trước khi đặt | —                                                                                                                                                |
| POST   | `/resale/photos`                                                 | CUSTOMER             | Tải ảnh máy                                                                                    | `VALIDATION_FAILED`                                                                                                                              |
| POST   | `/resale/my/listings`                                            | CUSTOMER             | Tạo hồ sơ máy                                                                                  | `VALIDATION_FAILED`                                                                                                                              |
| GET    | `/resale/my/listings`, `/resale/my/listings/:id`                 | CUSTOMER             | Tin của tôi                                                                                    | `NOT_FOUND`                                                                                                                                      |
| PATCH  | `/resale/my/listings/:id`                                        | CUSTOMER             | Sửa hồ sơ hoặc giá                                                                             | `RESALE_INVALID_TRANSITION`                                                                                                                      |
| POST   | `/resale/my/listings/:id/inspections`                            | CUSTOMER             | `{ addressId, scheduledStart, voucherCode? }`, `Idempotency-Key`. App chưa có ô nhập voucher   | Lỗi của `POST /bookings`, `RESALE_INVALID_TRANSITION`                                                                                            |
| POST   | `/resale/my/listings/:id/publish`, `/hide`                       | CUSTOMER             | `publish`: `{ askingPrice }`, dùng cả khi hiện lại; `hide`: `{ reason: SOLD hoặc PAUSED }`     | `RESALE_REPORT_EXPIRED`, `RESALE_SERIAL_IN_USE`, `RESALE_SUSPENDED`, `RESALE_BLOCKED_USER`, `RESALE_PHONE_REQUIRED`, `RESALE_INVALID_TRANSITION` |
| GET    | `/resale/media/:kind/:id/:photoId`                               | Đã đăng nhập         | Đọc ảnh, quyền theo mục 6.5                                                                    | `NOT_FOUND`                                                                                                                                      |
| GET    | `/resale/inspections/:bookingId`                                 | TECHNICIAN           | Hồ sơ máy và mẫu phiếu cho KTV được gán                                                        | `NOT_FOUND`                                                                                                                                      |
| POST   | `/resale/inspections/:bookingId/photos`, `/report`               | TECHNICIAN           | Ảnh nhãn máy; nộp phiếu                                                                        | `RESALE_REPORT_EXISTS`, `BOOKING_INVALID_TRANSITION`                                                                                             |
| POST   | `/resale/inspections/:bookingId/recheck`                         | TECHNICIAN           | Nộp kết quả lần hai sau khi sửa                                                                | `RESALE_REPORT_EXISTS`, `BOOKING_GUARD_FAILED`                                                                                                   |
| POST   | `/bookings/:id/quotes`, `/bookings/:id/quotes/:quoteId/decision` | TECHNICIAN, CUSTOMER | **Có sẵn**, mở thêm cho `INSPECTION`                                                           | `BOOKING_GUARD_FAILED`                                                                                                                           |
| GET    | `/resale/listings`, `/resale/listings/:id`                       | CUSTOMER             | Trang đồ cũ; lọc loại, xếp loại, giá, quận; phân trang con trỏ                                 | `NOT_FOUND`                                                                                                                                      |
| POST   | `/resale/listings/:id/thread`                                    | CUSTOMER             | Mở hoặc lấy lại cuộc trò chuyện của mình                                                       | `RESALE_OWN_LISTING`, `NOT_FOUND`                                                                                                                |
| GET    | `/resale/threads`, `/resale/threads/:id/messages`                | CUSTOMER             | Danh sách và lịch sử, phân trang con trỏ                                                       | `NOT_FOUND`                                                                                                                                      |
| POST   | `/resale/threads/:id/messages`, `/read`                          | CUSTOMER             | `{ clientMessageId, body }`, `{ upToMessageId }`                                               | `CHAT_READ_ONLY`                                                                                                                                 |
| POST   | `/resale/listings/:id/offers`                                    | CUSTOMER             | `{ amount, message }`, `Idempotency-Key`                                                       | `RESALE_OFFER_TOO_LOW`, `RESALE_OFFER_LIMIT`, `RESALE_OWN_LISTING`                                                                               |
| POST   | `/resale/offers/:id/accept`, `/decline`                          | CUSTOMER             | Chỉ người bán                                                                                  | `RESALE_OFFER_INVALID`                                                                                                                           |
| POST   | `/resale/listings/:id/reports`                                   | CUSTOMER             | Báo cáo tin: `{ reason, description, photoKeys? }`                                             | `CONFLICT`, `VALIDATION_FAILED`                                                                                                                  |
| POST   | `/resale/listings/:id/phone`                                     | CUSTOMER             | Lấy số người bán khi bấm Gọi; đếm theo người, không ghi số vào log                             | `NOT_FOUND`, `RATE_LIMITED`                                                                                                                      |
| GET    | `/admin/resale/listings`, `/admin/resale/reports`                | ADMIN                | Lọc theo trạng thái                                                                            | —                                                                                                                                                |
| GET    | `/admin/resale/listings/:id`, `/admin/resale/reports/:id`        | ADMIN                | Chi tiết tin và báo cáo, gồm phiếu tại thời điểm báo cáo                                       | `NOT_FOUND`                                                                                                                                      |
| GET    | `/resale/media/report/:reportId/:photoId`                        | ADMIN                | Ảnh bằng chứng của báo cáo                                                                     | `NOT_FOUND`                                                                                                                                      |
| POST   | `/admin/resale/listings/:id/suspend`, `/restore`                 | ADMIN                | `{ reason }`; `restore` thêm `invalidateReport`                                                | `RESALE_INVALID_TRANSITION`                                                                                                                      |
| POST   | `/admin/resale/reports/:id/resolve`                              | ADMIN                | `{ outcome, invalidateReport, reason }`                                                        | `RESALE_INVALID_TRANSITION`                                                                                                                      |
| POST   | `/admin/resale/users/:id/block`, `/unblock`                      | ADMIN                | Khóa mục đồ cũ: `{ reason }`                                                                   | `NOT_FOUND`                                                                                                                                      |
| GET    | `/admin/resale/technician-stats`                                 | ADMIN                | Tỷ lệ báo hỏng và sửa xong là đạt của từng KTV                                                 | —                                                                                                                                                |

## 8. Dữ liệu

File mới `backend/prisma/schema/resale.prisma`. Chỉ thêm bảng, enum và một giá trị enum, tương thích ngược. Giá trị enum mới nằm ở migration riêng vì Postgres không cho dùng ngay trong cùng transaction.

| Bảng                     | Cột chính                                                                                                                                                                                                                                   | Ràng buộc                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `resale_listings`        | seller_id, category, brand, model, purchase_year, warranty_until, has_invoice, photo_keys, asking_price, published_at, status, hidden_reason, suspended, suspend_reason, current_inspection_id, serial_key, version                         | duy nhất (category, brand, serial_key) khi `PUBLISHED`                                           |
| `resale_inspections`     | listing_id, booking_id, technician_id, item_snapshot, address_snapshot, checklist_template_id, results, recheck_results, repair_quote_id, rechecked_at, serial, label_photo_key, grade, submitted_at, issued_at, expires_at, invalidated_at | booking_id duy nhất; các cột kết quả để trống tới khi KTV nộp                                    |
| `resale_listing_history` | listing_id, from, to, actor_id, reason, created_at                                                                                                                                                                                          | chỉ thêm                                                                                         |
| `resale_reports`         | listing_id, inspection_id, reporter_id, reason, description, photo_keys, status, resolved_by, resolution, created_at                                                                                                                        | (listing_id, reporter_id) duy nhất                                                               |
| `resale_user_blocks`     | user_id, reason, blocked_by, created_at, lifted_at                                                                                                                                                                                          | duy nhất (user_id) khi chưa gỡ                                                                   |
| `resale_threads`         | listing_id, buyer_id, seller_id, last_message_at                                                                                                                                                                                            | (listing_id, buyer_id) duy nhất; index (buyer_id, last_message_at), (seller_id, last_message_at) |
| `resale_messages`        | thread_id, sender_id, client_message_id, body, offer_id khi là thẻ trả giá, read_at, created_at                                                                                                                                             | (thread_id, sender_id, client_message_id) duy nhất; index (thread_id, created_at, id)            |
| `resale_offers`          | thread_id, listing_id, buyer_id, amount, listing_price, message, status, responded_at, created_at                                                                                                                                           | duy nhất (listing_id, buyer_id) khi `PENDING` hoặc `ACCEPTED`; index (listing_id, status)        |

Id module khác lưu dạng id thường, không khai báo relation.

Chi tiết khi làm đợt 1: `serial_key` gồm cả hãng và serial đã chuẩn hóa, nên "LG" và "lg " là một, và đăng tin mới sẽ tự ẩn tin cũ của cùng máy nếu phiếu cũ đã hết hạn; `resale_inspections.listing_fee` ghi phí đăng tin đã cộng để không cộng hai lần; `resale_listings` có `warranty_verified`, `invoice_verified` cho nhãn ở mục 6.3; `address_snapshot` chỉ có phường, quận, thành phố vì địa chỉ đầy đủ đã nằm ở booking. `resale_inspections.dispute_id`, `dispute_open` ghi khiếu nại mới nhất. Cột admin treo tin và kết quả lần hai thêm ở đợt dùng tới.

## 9. Vị trí trong code

- **`backend/src/modules/resale`**: theo skill `nest-module`.
- **`booking`**: tách phần thân của `BookingCommandService.create` thành hàm nhận `tx`, vì hàm hiện tại tự mở transaction và chưa được export. Lệnh công khai mới `BookingInspectionService.create(..., tx)` dùng lại toàn bộ kiểm tra nợ, khung giờ, địa chỉ, giá và outbox.
- **Chiều phụ thuộc:** `resale` → `booking`, `catalog`, `profile`. `technician` → `resale` để hỏi "đã nộp phiếu chưa" trong transaction báo xong việc. `resale` không import `technician`. Đồ thị hiện đã có vòng `booking` ↔ `profile` (dùng `forwardRef`), nên cần một test khởi động được cả role `api` lẫn `worker`.
- **Chat:** bảng riêng vì `chat_messages` gắn chặt với booking và KTV. `resale` không import `support`. Phát tin bằng `RealtimeEmitterModule`, dùng được ở cả hai role.
- **Worker:** thêm `ResaleWorkerModule` vào `worker.module.ts`. Listener dùng `suppressErrors: false` để outbox gửi lại khi lỗi.

**Các chỗ phải xử lý khi thêm `INSPECTION`**

| Nơi                         | Việc                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enum                        | Prisma, `packages/shared/src/enums.ts`, ba danh sách viết cứng trong `packages/shared/src/technician.ts`                                                                                                                                                                                                                                                                                                                                                                        |
| `catalog`                   | Cách tính giá; khóa cấu hình `RESALE_LISTING_FEE`; ẩn khỏi danh sách, chi tiết và báo giá công khai, giữ một đường báo giá nội bộ                                                                                                                                                                                                                                                                                                                                               |
| `booking`                   | `requireQuoteDecision`; điều kiện đã nộp phiếu; `RepairQuoteService` (tải ảnh, báo giá, duyệt), `BookingQueryService.onsite` và chỗ chặn báo giá đang chờ khi đổi trạng thái nhận thêm `INSPECTION`; thêm lệnh cộng phí đăng tin khi máy đạt; thêm lệnh bỏ tiền của báo giá đã duyệt (nhận `tx`, chỉ dùng cho kiểm lại không đạt, chạy một lần); tách "có thể có báo giá" khỏi "phải có báo giá mới được bắt đầu"; giữ nguyên lối tắt `finish-inspection` chỉ dành cho sửa chữa |
| `technician`                | `technician.mapper.ts`; trả nhóm dịch vụ trong chi tiết job để app biết mở phiếu; chặn báo cáo khi chưa có phiếu; `onsite` đang chỉ xét sửa chữa                                                                                                                                                                                                                                                                                                                                |
| `support`, web khiếu nại    | Ẩn và từ chối `WARRANTY_REDO`, `REDO`                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `assistant`                 | `search_services`, `get_quote`, `get_availability`, `create_booking_draft`, `get_my_bookings`                                                                                                                                                                                                                                                                                                                                                                                   |
| `recommendation`, `profile` | Không gợi ý, không tạo nhắc bảo trì cho nhóm này                                                                                                                                                                                                                                                                                                                                                                                                                                |
| App                         | Nhãn nhóm; nhánh "đặt lại" đang mặc định về vệ sinh; `job-action.ts` của KTV và thẻ báo giá ở `schedule/index.tsx` của khách đang chỉ xét sửa chữa                                                                                                                                                                                                                                                                                                                              |
| Seed                        | Dịch vụ, mẫu checklist, kỹ năng KTV; không đưa vào lịch sử giả lập                                                                                                                                                                                                                                                                                                                                                                                                              |

Triển khai code đọc được giá trị mới trước, rồi mới seed dịch vụ kiểm định.

## 10. Event và job

| Sự kiện (outbox)                                         | Ai nghe                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `booking.status_changed`                                 | `resale` (đã có sẵn sự kiện): phát hành phiếu hoặc trả tin về `DRAFT`                                   |
| `booking.quote_proposed`                                 | `resale`: hẹn job hết hạn nếu booking có phiếu kiểm định                                                |
| `dispute.opened`, `dispute.resolved`, `refund.succeeded` | `resale` (sự kiện có sẵn của `support` và `payments`): treo tin, gỡ treo, vô hiệu phiếu khi đã hoàn hết |
| `resale.offer_created`, `resale.offer_answered`          | `notifications`                                                                                         |
| `resale.offers_closed`                                   | `resale` (đọc lại đề nghị và phát trạng thái cho hai bên sau commit)                                    |
| `identity.user_locked`                                   | `resale` (ẩn tin đang đăng với lý do `BLOCKED` và đóng đề nghị)                                         |
| `resale.listing_expired`, `resale.listing_suspended`     | `notifications` (báo người bán)                                                                         |

Treo tin vì khiếu nại, vô hiệu phiếu vì hoàn hết tiền và ẩn tin vì khóa tài khoản đều đi qua sự kiện, nên có hiệu lực trễ một nhịp outbox (khoảng một giây) so với lệnh gốc. Chấp nhận độ trễ này để các module không gọi thẳng vào nhau.

| Job (BullMQ)                 | Khi nào                 | Chạy lại                                      |
| ---------------------------- | ----------------------- | --------------------------------------------- |
| `resale.repair-quote-expire` | 15 phút sau khi báo giá | Chỉ tác động nếu báo giá vẫn đang chờ         |
| `resale.report-expire`       | Hẹn theo hạn phiếu      | Chỉ ẩn tin nếu phiếu đó vẫn là phiếu hiện tại |

Chat thêm hai sự kiện vào hợp đồng realtime: `resale.message_created`, `resale.offer_updated`.

## 11. Màn hình

- **App khách:** tab "Đồ cũ" riêng trên thanh tab (lead chốt 24/12/2026) và lối tắt ở Tổng quan; danh sách và bộ lọc; chi tiết kèm phiếu, ô nhắn nhanh, mục trả giá, thanh Gọi và Chat cố định ở dưới; danh sách chat; khung chat ghim thẻ máy; tin của tôi; tạo hồ sơ và đặt kiểm định.
- **App KTV:** phiếu kiểm định trong chi tiết job `INSPECTION`; khi không đạt có nút báo giá sửa (dùng lại màn báo giá) và phiếu kiểm tra lại.
- **Web admin:** một trang gồm hai bảng, tin đăng (treo, bỏ treo) và báo cáo cần xử lý (bác, treo tin, vô hiệu phiếu, khóa hoặc mở khóa người dùng).

Các màn này không có trong prototype, nên dùng lại màu, thẻ và chữ của app hiện tại.

## 12. Tiêu chí nghiệm thu

| #    | Tiêu chí                                                                                                                                                                                                                                        | Cách kiểm                          |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| AC1  | Test booking, thanh toán, hủy, bảo hành hiện có vẫn qua mà không phải sửa kỳ vọng                                                                                                                                                               | Chạy toàn bộ unit và e2e           |
| AC2  | Booking `INSPECTION` đi hết từ đặt đến `COMPLETED`. Máy đạt: tổng có phí đăng tin, cộng đúng một lần kể cả khi nộp lại; máy không đạt: không có. Thu nhập KTV không gồm phí này, trả qua cổng và tiền mặt đều đúng                              | E2E                                |
| AC3  | `POST /bookings`, báo giá công khai và trợ lý từ chối dịch vụ kiểm định; danh sách dịch vụ không trả nhóm này                                                                                                                                   | E2E                                |
| AC4  | KTV không báo xong được khi chưa nộp phiếu; KTV khác không đọc, không nộp được                                                                                                                                                                  | E2E                                |
| AC5  | Server tính đúng bốn kết luận; máy lỗi vận hành, lỗi an toàn, chưa đủ căn cứ hoặc thiếu mục đều không đăng được                                                                                                                                 | Unit theo bảng 6.2, e2e            |
| AC6  | Không đăng và không hiện tin khi thiếu phiếu, phiếu chưa trả phí hoặc quá 30 ngày, kể cả khi job hết hạn chưa chạy                                                                                                                              | E2E                                |
| AC7  | Sửa loại, hãng, model hoặc ảnh sau kiểm định làm phiếu vô hiệu, sửa năm mua hay giấy tờ thì không; không sửa được khi đang kiểm định; hai tin cùng serial không cùng `PUBLISHED`, kể cả khi bấm đăng cùng lúc                                   | E2E đồng thời                      |
| AC8  | Hai khách đi hết luồng: đăng tin, gọi, nhắn, trả giá, người bán đồng ý rồi bấm Đã bán, tin biến khỏi trang đồ cũ                                                                                                                                | E2E và chạy trên app               |
| AC9  | Khách đăng nhập lấy được số khi tin đang hiện; quá 30 tin mỗi ngày, hoặc tin ẩn hay bị treo thì không; người chưa đăng nhập không lấy được                                                                                                      | E2E                                |
| AC10 | Ẩn rồi hiện lại được khi phiếu còn hạn; tin ẩn không mở được chat mới nhưng cuộc trò chuyện cũ vẫn nhắn được                                                                                                                                    | E2E                                |
| AC11 | Chat đồ cũ không che nội dung; chat khách và KTV vẫn che như cũ; người thứ ba nhận 404; hai người mua không thấy chat của nhau; gửi lại cùng `clientMessageId` không tạo tin trùng                                                              | E2E                                |
| AC12 | Trả giá: dưới 50% bị từ chối; quá 3 lần trong 24 giờ bị từ chối; đề nghị mới thay đề nghị cũ; chỉ người bán trả lời được                                                                                                                        | E2E                                |
| AC13 | Người bán đồng ý đúng lúc tin đổi giá hoặc bị ẩn: không có đề nghị nào được đồng ý theo giá cũ                                                                                                                                                  | E2E đồng thời                      |
| AC14 | Địa chỉ và serial đầy đủ không lộ cho người mua; số điện thoại, địa chỉ, serial không có trong log, audit, outbox                                                                                                                               | E2E kiểm response và nội dung bảng |
| AC15 | Máy không đạt, người bán duyệt sửa, kiểm lại đạt: tổng tiền gồm tiền sửa và phí đăng tin, thu nhập KTV gồm tiền sửa, phiếu ghi đã sửa, đăng được                                                                                                | E2E và chạy trên app               |
| AC16 | Từ chối sửa, hoặc sửa xong vẫn không đạt: không đăng được, tổng tiền trở về đúng phí kiểm định ban đầu, KTV chỉ hưởng trên phí kiểm định                                                                                                        | E2E                                |
| AC17 | Không báo giá được khi máy đạt, chưa nộp kết quả, không xác định được máy, hoặc lần thứ hai; giá ngoài khung hay sai loại máy bị từ chối; không báo xong được khi báo giá đang chờ hoặc chưa kiểm lại; quá 15 phút không trả lời thì tự từ chối | E2E                                |
| AC18 | Máy rò điện, chưa thử được vận hành: kết luận `FAILED`, báo giá sửa được, kiểm lại phải thử đủ mọi mục                                                                                                                                          | Unit, e2e                          |
| AC19 | Báo cáo tin: mỗi người một lần; báo "không đúng phiếu" phải có ảnh; báo cáo không tự treo tin                                                                                                                                                   | E2E                                |
| AC20 | Admin treo tin, vô hiệu phiếu, khóa người dùng: tin biến khỏi trang ngay và không tự đăng lại được; người bị khóa không đăng được, và không nhắn hay trả giá được nếu đã có đợt 3A                                                              | E2E và chạy trên web admin         |

## 13. Thứ tự làm

| Đợt | Nội dung                                      | Xong khi                        |
| --- | --------------------------------------------- | ------------------------------- |
| 1   | Nhóm `INSPECTION`, hồ sơ máy, phiếu kiểm định | AC1–AC5, AC7                    |
| 2   | Trang đồ cũ, chi tiết, gọi, ẩn và hiện tin    | AC6, AC9, AC10 (phần tin), AC14 |
| 3A  | Chat và trả giá                               | AC8, AC10–AC13                  |
| 3B  | Sửa cho đạt chuẩn trong lượt kiểm định        | AC15–AC18                       |
| 3C  | Báo cáo tin, trang admin                      | AC19, AC20                      |

Hết đợt 2 là đã demo được từ kiểm định tới lúc người mua gọi cho người bán. Đợt 3A, 3B, 3C độc lập nên làm song song được, và bỏ đợt nào cũng không hỏng đợt trước.

Mốc đề xuất: tối 23/12 staging chạy và có 2 người rảnh thì mới bắt đầu; tối 24/12 xong đợt 1; tối 26/12 chạy hết luồng trên staging; 27/12 chỉ kiểm thử. Lỡ mốc nào thì dừng ở đợt đã xong. Bản này nhỏ hơn các bản Codex từng ước tính (11–15 ngày công cho bản có đặt mua, chưa gồm chat và bước sửa), nhưng chưa được ước tính lại.

## 14. Giới hạn cần nói rõ khi bảo vệ

- Phiếu ghi nhận tình trạng tại thời điểm kiểm định, không bảo hành cho máy.
- Máy vẫn ở nhà người bán và có thể vẫn được dùng trong 30 ngày sau kiểm định. Hệ thống chỉ dựa vào lời xác nhận của người bán khi đăng tin.
- So serial giúp phát hiện tráo máy, không ngăn được việc tráo linh kiện bên trong.
- Giống Chợ Tốt, sàn không giữ máy cho ai, không theo dõi việc giao máy và trả tiền, nên không bảo vệ được người chuyển tiền trước khi xem máy.
- Máy giá quá thấp thì không đáng kiểm định: phí 175.000đ khi máy đạt có thể cao hơn tiền bán. App hiện phí này trước khi đặt lịch.
- Vận hành thật cần xác thực danh tính người bán, kiểm duyệt tin và tư vấn pháp lý theo Luật Thương mại điện tử 2025.

## 15. Câu hỏi mở

| #   | Câu hỏi                                                                      | Đề xuất                                                                                                     | Ai chốt      |
| --- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------ |
| 1   | Gói nào sở hữu module `resale`?                                              | Gói 1, vì gắn với booking; gói 2 làm màn phiếu của KTV                                                      | Bạn, cả nhóm |
| 2   | Phí kiểm định và phí đăng tin bao nhiêu?                                     | Kiểm định 150.000đ, đăng tin 10.000đ, cộng phí dịch vụ 15.000đ hiện có; voucher dùng được cho phí kiểm định | Bạn          |
| 3   | Tìm kiếm tiếng Việt không dấu và gõ sai có làm không?                        | Để sau bản đầu, vì cần thêm extension cho Postgres                                                          | Bạn          |
| 4   | Tiền sửa trong lượt kiểm định có bảo hành 7 ngày như dịch vụ sửa chữa không? | Bản đầu không; ai cần bảo hành thì đặt dịch vụ sửa chữa riêng                                               | Bạn          |
