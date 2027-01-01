# Spec: Chợ nhà cửa và mạng xã hội bán hàng

- Module: `shop`, `market`, `social`, `orders`; mở rộng `resale`, `community`, `payments`
- Hợp đồng: `packages/shared/src/{market,shop,social,orders,community,resale}.ts` · Trạng thái: đang chạy

## 1. Mục tiêu

Người dùng đăng bài hoặc video về nhà cửa, gắn món đồ, người xem mua ngay trong app, người đăng nhận hoa hồng. Chợ có hai loại hàng:

- **Đồ mới** do shop bán: gian hàng, phân loại, tồn kho, shop tự đặt hoa hồng.
- **Đồ cũ** do khách bán: mỗi tin một món. Máy giặt, tủ lạnh, máy lạnh phải có phiếu kiểm định; nhóm khác do người bán tự khai.

**Chưa làm:** gọi video, livestream, tiền mặt khi giao, voucher của shop, trả lẻ từng món trong một đơn con, tìm kiếm bằng ảnh.

## 2. Món đồ

1. Mọi nơi trỏ tới một món bằng `ItemRef`: `{ kind: 'PRODUCT', id }` là đồ mới, `{ kind: 'LISTING', id }` là đồ cũ. Người đọc luôn nhận thẻ món dựng lại lúc đọc (`MarketItemCard`), không tin tên, giá hay ảnh do app gửi lên.
2. Thẻ có `availability`: `AVAILABLE`, `HELD` (có người đang trả tiền), `SOLD` (hết hàng hoặc đã bán), `UNAVAILABLE` (ẩn, bị treo, hết hạn phiếu). `UNAVAILABLE` không trả tên, giá, ảnh.
3. Nhãn: `NEW`, `INSPECTED`, `SELF_DECLARED`. Loại hàng quyết định nhãn ở server; người bán không tự bỏ được kiểm định.
4. Trang đồ cũ có gợi ý "Mua mới từ", trang đồ mới có "Bản cũ từ", ghép theo cùng loại hàng, hãng và model đã chuẩn hóa; không có thì ẩn.

## 3. Shop bán đồ mới

1. Khách nộp hồ sơ (tên, mô tả, địa chỉ lấy hàng, ngành hàng). Admin duyệt hoặc từ chối kèm lý do. Mỗi người một shop, một hồ sơ chờ. Tài khoản vẫn là `CUSTOMER`.
2. Sản phẩm luôn có ít nhất một phân loại. Mỗi phân loại có giá và tồn. Tồn chỉ đổi bằng cộng hoặc trừ, không ghi đè; không bao giờ âm (CHECK ở database).
3. Hoa hồng 0 đến 20% do shop đặt cho từng sản phẩm, trích từ tiền của shop. 0 là không cho giới thiệu. Form đăng sản phẩm mặc định 0% và có nút "Gợi ý 10%"; TikTok Shop cũng để người bán tự đặt và chỉ gợi ý.
4. Admin treo shop: mọi sản phẩm biến khỏi chợ, bài viết và trưng bày; đơn đã trả tiền vẫn xử lý tiếp.

## 4. Mạng xã hội

1. Trang cá nhân công khai với người đã đăng nhập: tên hiển thị tự đặt, giới thiệu, ảnh, số theo dõi, bài và video, **Trưng bày**, Đang bán. Định danh là `publicId` ngẫu nhiên. Không trả id tài khoản, email, số điện thoại, địa chỉ, thiết bị.
2. Chỉ có nút Theo dõi. Theo dõi nhau là bạn bè. **Theo dõi là nhắn được**, bên kia chấp nhận thì thành bạn bè:
   - Đang theo dõi thì mở được cuộc trò chuyện; khi người kia chưa theo dõi lại, tin gửi đi là **lời mời nhắn tin**, tối đa 3 tin (`MESSAGE_REQUEST_MAX`), tin thứ 4 trả 409 `SOCIAL_REQUEST_LIMIT`. Chưa theo dõi thì 409 `SOCIAL_NOT_FRIENDS`.
   - Người nhận thấy cuộc này ở **Lời mời nhắn tin**, đọc được nhưng chưa trả lời được (409 `SOCIAL_REQUEST_PENDING`). **Chấp nhận** (`POST /social/threads/:id/accept`) là theo dõi lại người gửi; bấm "Theo dõi lại" ở trang cá nhân cũng vậy. Người gửi đã bỏ theo dõi thì lời mời hết hiệu lực (409 `CONFLICT`).
   - **Từ chối** (`POST /social/threads/:id/decline`): cuộc biến khỏi danh sách và số chưa đọc của người nhận, kể cả khi người gửi nhắn thêm; người gửi không được biết, vẫn thấy đang chờ. Người nhận theo dõi lại thì cuộc hiện lại.
   - Từng là bạn rồi thôi: người còn theo dõi gửi thì thành lời mời mới, đếm lại từ đầu; người không theo dõi chỉ đọc lịch sử.
   - Thông báo: người theo dõi mới (trong app, mỗi cặp một lần), lời mời ở tin đầu và lời mời được chấp nhận (có push).

   **Khách nhắn gian hàng thì không cần kết bạn**: mở bằng `shopId` từ trang món, trang shop hoặc đơn hàng, tin đầu kèm món đang hỏi. Cuộc này tách khỏi chat bạn bè của cùng hai người và nằm ở mục Mua bán; gian hàng bị treo thì chỉ đọc (409 `SHOP_SUSPENDED`).

   **Mã hóa đầu cuối:** cuộc riêng (gồm cả lời mời) được mã hóa trên máy, cuộc gian hàng thì không. Lời mời chưa chấp nhận thì người gửi không thấy "Đã xem". Xem [direct-e2ee](direct-e2ee.md).

3. **Trưng bày** chứa món của người khác mà mình muốn giới thiệu, tối đa 100 món, gồm cả đồ mới và đồ cũ. Món của chính mình nằm ở Đang bán.
4. Bài gắn tối đa một món. Bài video dài tối đa 60 giây, 30 MB, MP4 H.264; server bỏ metadata (có thể chứa GPS) và tạo ảnh bìa trước khi cho người khác xem. Bài có hoa hồng ghi nhãn "Quảng cáo" (mục 5).
5. Lượt xem video tính sau 3 giây, mỗi người một lượt mỗi ngày cho mỗi bài, không tính chủ bài.

## 5. Hoa hồng

Lead chốt 24/12/2026: **chỉ người làm nội dung, tức trên 50 người theo dõi** (`CREATOR_MIN_FOLLOWERS`), mới giới thiệu món và nhận hoa hồng. Khách đang mua sắm hay lướt video không thấy gì về giới thiệu và hoa hồng.

- Server kiểm ở mọi chỗ: thêm vào Trưng bày (`CREATOR_REQUIRED`), ghi lượt bấm, cờ `affiliate` của bài. App chỉ ẩn hiện theo `isCreator` của trang cá nhân.
- Khách thường vẫn gắn được món vào bài để mọi người mua, nhưng bài đó không phải liên kết có hoa hồng: lượt bấm không được ghi và không đè lên lượt bấm hợp lệ trước đó.
- Xét điều kiện lúc người mua **bấm**. Người giới thiệu tụt xuống dưới 50 sau đó vẫn nhận hoa hồng của lượt đã bấm.
- Bài có hoa hồng ghi nhãn nhỏ "Quảng cáo", vì quảng cáo phải công khai với người xem. Bài còn hưởng mức cũ sau khi shop hạ về 0% vẫn là quảng cáo.
- Trang quản lý riêng "Tiếp thị liên kết" (`GET /orders/affiliate`): lượt bấm và đơn trong 30 ngày, hoa hồng đã nhận và đang chờ, từng món đang giới thiệu, bỏ món. Người chưa đủ thấy còn thiếu bao nhiêu người theo dõi.
- Chưa chống tài khoản ảo theo dõi chéo nhau; bản thật cần xét thêm tuổi tài khoản và hoạt động.

1. Khi người mua bấm món đồ từ bài viết hoặc Trưng bày, server ghi lượt bấm kèm tỷ lệ lúc đó. Lúc đặt hàng, lượt bấm sau cùng trong 7 ngày của đúng người mua và đúng món được hưởng.
   - **Shop hạ tỷ lệ thì nội dung cũ giữ mức cũ 30 ngày.** Bài viết hoặc mục Trưng bày có trước lúc hạ vẫn được tính mức cũ cho mọi lượt bấm trong 30 ngày kể từ lúc hạ, kể cả khi shop hạ về 0%. Nội dung đăng sau lúc hạ theo mức mới. Tăng tỷ lệ có hiệu lực ngay cho tất cả. Hạ nhiều lần thì mỗi lần có hạn 30 ngày riêng, lấy mức cao nhất còn hạn.
   - **Một lượt bấm tính cho một đơn đã trả tiền.** Khách mua lại mà không bấm lại từ bài thì đơn sau không có hoa hồng, và không lùi về lượt bấm trước đó. Đơn hủy, hết hạn hoặc trả hàng thì chưa tính là đã dùng.
2. Không tính khi người giới thiệu là người mua hoặc người bán, hoặc đang bị khóa.
3. Đồ mới: tỷ lệ shop đặt, trích từ tiền shop. Đồ cũ: 1% giá hàng, trích từ phí sàn 3%. Tính trên tiền hàng thực trả của từng dòng, làm tròn xuống. Số tiền chốt lúc đặt hàng.
4. Đơn trả tiền xong: hoa hồng `PENDING`. Đơn con hoàn tất: `AVAILABLE`. Hủy hoặc hoàn: `CANCELLED`. Mỗi dòng hàng tối đa một khoản hoa hồng.

**Chủ món nhìn thấy gì.** Bài của người khác có gắn món của tôi hiện nhãn "Bài này có món của bạn". Bấm vào thì trang món giống hệt người mua thấy, không có nút mua, thêm phần "Người đang giới thiệu món này": `GET /orders/affiliate/promoters?kind=&id=` trả từng người với bài mới nhất, lượt bấm, số đơn và hoa hồng đã trả trong 30 ngày, tối đa 20 người. Không phải chủ món thì nhận 404. Chủ gian hàng nhắn được người đăng bài (`POST /social/threads` với `postId`) dù chưa kết bạn; cuộc này đi qua gian hàng, nằm ở mục Mua bán.

**So với TikTok Shop Việt Nam** (tra 25/12/2026, trang chính thức `seller-vn.tiktok.com`):

| Luật           | TikTok Shop                                                        | HomeCare                                                    |
| -------------- | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| Tỷ lệ hoa hồng | Người bán tự đặt, hệ thống gợi ý; không có mức cố định             | Giống; nút gợi ý 10%                                        |
| Hạ tỷ lệ       | Món đã ở Trưng bày hoặc đã gắn vào video giữ mức cũ 30 ngày        | Giống; TikTok không nói rõ khi hạ về 0, mình vẫn giữ mức cũ |
| Tính công      | 7 ngày, lượt bấm cuối; mua lại mà không bấm lại thì không có       | Giống                                                       |
| Điều kiện      | Từ 1.000 người theo dõi, đủ 18 tuổi                                | Trên 50 người theo dõi, cho vừa quy mô đồ án                |
| Nhận tiền      | Sau khi đơn quyết toán; hoàn hàng thì không có                     | Giống: sau khi hết hạn báo lỗi hoặc khách xác nhận          |
| Phí sàn        | Khoảng 14% tùy ngành hàng, thêm 6% phí giao dịch và 3.000đ mỗi đơn | 3%, một mức cho dễ hiểu                                     |

## 6. Đơn hàng và tiền

1. Một giỏ có nhiều người bán, trả một lần. Giỏ tách thành đơn con theo (người bán, loại hàng). Hoàn và trả theo cả đơn con.
2. Đặt hàng giữ món 15 phút. Đồ cũ khóa tin; đồ mới trừ tồn ngay bằng câu lệnh có điều kiện. Hết hạn hoặc hủy thì trả lại đúng một lần. Tiền về sau khi hết giữ: ghi nhận rồi tự hoàn đủ, không giành lại món.
3. Phí: người mua đồ cũ trả phí bảo vệ 2% giá món (3.000đ đến 100.000đ mỗi đơn con). Người bán trả phí sàn 3% khi đơn con hoàn tất.
4. Phí giao theo loại hàng: máy giặt 120.000đ, tủ lạnh 140.000đ, máy lạnh 100.000đ, nội thất 120.000đ (cồng kềnh, khác quận thêm 50.000đ); đồ bếp và đồ điện nhỏ 50.000đ; đồ vệ sinh và trang trí 25.000đ. Đơn con chỉ có đồ không cồng kềnh lấy mức cao nhất; mỗi món cồng kềnh cộng riêng.
5. Trạng thái đơn con: `PENDING_PAYMENT` → `AWAITING_PICKUP` → `SHIPPING` → `DELIVERED` → `COMPLETED`; rẽ `CANCELLED`, `RETURNED`.
6. Báo lỗi hoặc trả hàng: đồ cũ trong 3 ngày, đồ mới trong 7 ngày kể từ lúc giao. Có yêu cầu đang mở thì tiền bị khóa. Người bán trả lời trong 48 giờ, im lặng thì admin xử. Riêng "hỏng khi giao" lên thẳng admin, vì hãng và sàn trả tiền đền: để người bán tự đồng ý thì hai tài khoản có thể thông đồng.

| Lý do trả     | Người mua được hoàn       | Ai chịu phần còn lại                                                              |
| ------------- | ------------------------- | --------------------------------------------------------------------------------- |
| Sai, giả, lỗi | Mọi khoản đã trả          | Người bán: phí giao hai chiều                                                     |
| Hỏng khi giao | Mọi khoản đã trả          | Đồ cũ: quỹ bảo vệ, thiếu thì sàn bù. Đồ mới: sàn. Người bán được hãng đền giá món |
| Đổi ý         | Tiền hàng trừ phí giao về | Người mua. Cần người bán đồng ý                                                   |

7. Ví dụ đồ mới 2.490.000đ, giao 50.000đ, hoa hồng 8%: người mua trả 2.540.000đ; shop nhận 2.216.100đ; người giới thiệu 199.200đ; sàn 74.700đ; hãng 50.000đ.
8. Ví dụ đồ cũ 3.500.000đ, giao 120.000đ, có người giới thiệu: người mua trả 3.690.000đ; người bán 3.395.000đ; người giới thiệu 35.000đ; sàn 70.000đ; quỹ 70.000đ; hãng 120.000đ.
9. Mỗi lần đổi trạng thái: khóa đơn con, ghi lịch sử, audit, outbox và bút toán trong một transaction. Bút toán có khóa duy nhất theo sự kiện, tổng nợ bằng tổng có.
10. Tiền bán và hoa hồng nằm ở Ví trong app, rút về ngân hàng theo [wallet.md](wallet.md) mục 3.

### Quy ước tính và quyền

- Phí tính theo đơn con, làm tròn xuống. Giỏ trộn: cộng phí mọi món cồng kềnh, thêm mức cao nhất của các món còn lại.
- Thời hạn giữ thuộc về cả giỏ; từ lúc trả tiền xong, mọi hạn thuộc về từng đơn con.
- Đơn con hoàn tất khi người mua xác nhận đã nhận đúng, hoặc hết hạn báo lỗi mà không có yêu cầu đang mở. Phí sàn, tiền người bán và hoa hồng chỉ ghi vào số dư lúc này.
- Đổi ý: không hoàn phí giao đi và phí bảo vệ. Số hoàn không âm.
- Khoản người bán phải chịu trừ vào số dư, được phép âm. Số dư âm thì không đăng thêm món mới; tiền bán sau bù vào trước. Đơn bán báo trước số phí khi có yêu cầu trả hàng; lúc trừ có thông báo `order.return_charged`; đầu màn Ví hiện "Bạn đang nợ HomeCare" kèm lý do thay cho số âm.
- Lượt bấm sau cùng không hợp lệ thì không tính hoa hồng, không lùi về lượt trước đó.
- Hủy đồ cũ khi chưa giao: tin trở lại chợ và phiếu kiểm giữ nguyên, vì máy chưa rời tay người bán. Trả hàng sau khi giao: tin ẩn và phiếu kiểm hết hiệu lực.
- Máy thuộc nhóm phải kiểm định không đổi được sang nhóm tự khai.
- Cổng từ chối hoàn tiền: khoản hoàn ở `FAILED`, admin bấm hoàn lại với cùng mã yêu cầu nên cổng không chi hai lần.
- Kỹ thuật viên giới thiệu món và xem ví như khách, chưa mua bán bằng tài khoản kỹ thuật viên.
- Câu chữ với khách: nói "HomeCare giữ tiền", không nói "sàn". Trước nút thanh toán luôn có ba bước giải thích tiền đi đâu và khi nào người bán nhận được.
- Bản web của app mở cổng thanh toán ở cửa sổ riêng. App hỏi server mỗi 1,5 giây, có kết quả thì tự đóng cửa sổ và mở trang đơn (`mobile/src/lib/open-payment.ts`). Trên điện thoại, trang kết quả tự mở lại app bằng liên kết `homecare://`.
- Ảnh món trong đơn đọc theo quyền của đơn, kể cả khi tin đã ẩn.
- Người mua xem đơn của mình; người bán chỉ xem đơn con của mình, thấy tên và địa chỉ nhận từ lúc đơn đã trả tiền; người giới thiệu chỉ thấy số tiền và tên món. Người khác nhận 404.
- Ngày tính lượt xem và mọi mốc theo ngày dùng giờ Việt Nam.

## 7. Tua nhanh khi demo

Admin kéo hạn của đúng một đơn con về hiện tại rồi chạy chính service xử lý hạn; hoặc đẩy vận đơn giả lập sang chặng kế tiếp. Có audit. Chỉ bật bằng `DEMO_TOOLS=true` ở máy dev hoặc server có `DEPLOY_ENV=staging`; production, server quên đặt `DEPLOY_ENV`, hoặc cổng thu tiền thật thì từ chối khởi động (sandbox của VNPay thì được, vì chỉ có thẻ thử).

## 8. Dành cho bạn (gợi ý theo từng người)

`GET /market/for-you` xếp món riêng cho người đang đăng nhập. Chợ mở ra là danh sách này, trang chủ lấy 8 món đầu. Khi tìm chữ, lọc giá hoặc chọn cách xếp khác thì app dùng danh sách chung.

**Tín hiệu** (bảng `market_signals`, mỗi người, mỗi món hoặc bài, mỗi loại một dòng): tìm chữ hoặc mở một nhóm hàng 0,5 điểm (ghi vào ba món đầu), mở trang món 1, thích bài 2, bình luận 2, thêm giỏ 4, mua 5, xem từ 80% một video nói về loại hàng đó thêm 2, bấm "Không quan tâm" trừ 3. Đọc, thích, bình luận **bài viết** ở Cộng đồng cũng tính cho loại hàng mà bài nói tới. Lặp lại tính tối đa 3 lần, giảm một nửa sau mỗi 14 ngày, quá 90 ngày thì xóa. Loại hàng và giá do server lấy. Ghi hỏng thì chỉ ghi log, không ảnh hưởng việc mua.

| Phần điểm                                 | Tối đa | Cách tính                                                                                             |
| ----------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| **Cùng loại món trong giỏ** (nồi với nồi) | 100    | Đọc loại món từ tên (`common/market/item-type.ts`). Cả nhóm lên đầu, món thêm giỏ sau cùng đứng trước |
| Cùng loại món vừa xem, thích              | 40     | Như trên, với 10 món gần nhất                                                                         |
| Cùng nhóm hàng ("đồ bếp")                 | 5      | Cố ý thấp để gợi ý không bị rộng; nhóm hàng của món trong giỏ thì không cộng                          |
| Đúng tầm giá                              | 15     | So với món cùng loại trong giỏ hoặc vừa xem, lệch 4 lần thì hết                                       |
| Người bán đang theo dõi                   | 15     | Có hoặc không                                                                                         |
| Cùng quận                                 | 10     | Theo địa chỉ mặc định                                                                                 |
| Bán chạy                                  | 10     | Thang log, đủ điểm ở 2.000 món đã bán                                                                 |
| Mới đăng                                  | 10     | Giảm một nửa sau mỗi 14 ngày                                                                          |

1. Người mới chưa có tín hiệu vẫn có danh sách: bán chạy, mới đăng, gần nhà, người đang theo dõi.
2. Mỗi món kèm lý do là phần góp nhiều điểm nhất, ví dụ "Giống Nồi gang tráng men 24 cm".
3. **Có món trong giỏ** (3 ngày, chưa mua): các món cùng loại đứng đầu hết, món đã trong giỏ thì không mời lại; bỏ khỏi giỏ là thôi. **Phần còn lại trộn cho đa dạng:** trong 4 món liền nhau tối đa 2 món cùng loại; cứ 5 món có 1 món ngoài sở thích.
4. Đã mua máy giặt, tủ lạnh, máy lạnh thì thôi gợi ý loại đó. Món đã mua không hiện lại; xem từ 3 lần mà chưa mua thì trừ 10 điểm.
5. `POST /market/items/:kind/:id/dismiss` ("Không quan tâm"; app hiện không có nút trên ô món) làm món đó thôi hiện và cả loại hàng bớt điểm. Không gợi ý món của chính mình, món hết hàng hoặc đang có người giữ.
6. Thứ tự được chụp vào Redis 15 phút để cuộn trang không lặp, không nhảy; bản chụp chỉ có mã món. Giá và tình trạng luôn đọc lại.

**Giới hạn:** ứng viên là 100 món mới nhất của mỗi nguồn, cộng 30 món mỗi nguồn cho 3 loại được quan tâm nhất. Chưa lọc cộng tác ("người giống bạn cũng mua") vì cần nhiều người dùng mới có nghĩa.

**Xem món khác.** `GET /market/items/:kind/:id/related` trả tối đa 10 món đang mua được, đúng loại món (nồi với nồi), không còn cái nào mới lấy cả nhóm hàng, bỏ món của mình và chính món đó; tên giống nhất đứng trước, rồi giá gần nhất, rồi bán chạy (ứng viên: 40 món mới nhất mỗi nguồn). App hiện dải này ở trang bài có gắn món ("Xem món khác", chỉ khách) và ở giỏ hàng ("Có thể bạn cũng thích", theo món mới thêm nhất); rỗng hoặc lỗi thì ẩn.
