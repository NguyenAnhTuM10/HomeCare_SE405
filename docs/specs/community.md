# Spec: Cộng đồng HomeCare

- Module: `community` · App: `mobile/src/features/community` · Web admin: `/admin/community`
- Hợp đồng: `packages/shared/src/community.ts` · Trạng thái: đang chạy

## 1. Mục tiêu

Một mạng xã hội về nhà cửa, nơi người với người nói chuyện: cẩm nang, khoe nhà, chuyện nhà, hỏi đáp, trước và sau. Phần lớn bài chỉ là chia sẻ. Bài gắn món đồ là một phần của bảng tin, không phải mặc định; app không chèn lời mời đặt dịch vụ vào bài.

**Chưa làm:** sửa bài, thích bình luận, nhắc tên (@).

## 2. Quy tắc

1. Bài: loại (`TIP` cẩm nang, `HOME_TOUR` khoe nhà, `DAILY` chuyện nhà, `QUESTION` hỏi đáp, `BEFORE_AFTER` trước và sau), 10–2000 ký tự, tối đa 4 ảnh, tiêu đề tới 120 ký tự (không bắt buộc, app chỉ hỏi ở cẩm nang). Bình luận tới 1000 ký tự.
2. Tác giả dùng tên tự đặt, ảnh và `publicId` từ hồ sơ mạng xã hội. Khi chưa đặt tên, khách hiện tên và chữ cái đầu của họ, KTV hiện đủ tên. Huy hiệu phản ánh vai trò lúc đăng. Phản hồi công khai giữ kín id tài khoản, email, số điện thoại và khóa ảnh.
3. Số điện thoại trong bài, bình luận và tên hiển thị bị che bằng `common/text/phone-spans.ts` (cùng lý do với TEC-3).
4. Mỗi người thích một lần, báo cáo một lần cho mỗi bài; khóa duy nhất nằm ở database.
5. Chủ bài xóa được bài và bình luận của mình. Bài đã xóa: mọi người nhận 404.
6. Kiểm duyệt tự động và của admin: mục 5. Admin ẩn hoặc hiện lại bài kèm lý do, có audit. Bài bị ẩn: chủ bài vẫn thấy và biết bị ẩn; người khác nhận 404 ở mọi đường: chi tiết, ảnh, bình luận, thích, báo cáo.
   Admin gửi kèm trạng thái đang nhìn thấy (`wasHidden`); lệch với database thì nhận 409. Admin xem được ảnh của bài đã ẩn.
7. Giới hạn mỗi người mỗi giờ: 5 bài, 30 bình luận (đếm cả bài đã xóa).
8. Trả lời bình luận: chỉ một tầng. Trả lời một câu trả lời thì vẫn nằm dưới bình luận gốc và ghi tên người được trả lời (`replyToName`). App gửi `replyTo`, server tự xác định nhánh; bình luận của bài khác hoặc đã xóa trả 404. Xóa bình luận gốc thì cả nhánh ẩn theo.
9. Bình luận gắn được một món đang bán trên Chợ để chỉ cho nhau chỗ mua; khi đó phần chữ được để trống. Món không còn hiện trả 409 `ITEM_UNAVAILABLE`. **Bình luận không tính hoa hồng**, kể cả của người làm nội dung.
10. Một bình luận báo cho tối đa hai người: người được trả lời (trong app và push) và chủ bài (chỉ trong app). Không báo cho chính người viết; chủ bài đồng thời là người được trả lời thì chỉ nhận một tin.

11. **Bài mới báo người theo dõi.** Sự kiện `community.post_published` phát đúng một lần, lúc bài lần đầu hiện với mọi người: đăng bài không bị giữ (không video hoặc video đã `READY`), worker nén xong video, hoặc admin duyệt bài đang chờ. Cột `published_at` ghi mốc này nên bài ẩn rồi hiện lại không báo nữa. Worker gửi theo lô 200 người, mỗi lô kiểm lại bài còn hiện. Người theo dõi nhận trong app, bạn bè (theo dõi nhau) nhận thêm push, tác giả không nhận. Một tác giả báo cho cùng một người tối đa 3 bài mỗi 24 giờ.

## 3. API (`/api/v1`)

| Method | Path                                                  | Vai trò           | Ghi chú                                                                                 |
| ------ | ----------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------- |
| POST   | `/community/photos`                                   | Khách, KTV        | multipart `photo`; `COMMUNITY_PHOTO_INVALID`                                            |
| GET    | `/community/posts`                                    | Khách, KTV        | mới nhất trước, lọc `topic`, `category`, `kind`, `author` và `feed`, phân trang con trỏ |
| POST   | `/community/posts`                                    | Khách, KTV        | `RATE_LIMITED`, `COMMUNITY_PHOTO_INVALID`                                               |
| GET    | `/community/posts/:id`                                | Khách, KTV        | `NOT_FOUND`                                                                             |
| DELETE | `/community/posts/:id`                                | Chủ bài           | người khác 404                                                                          |
| GET    | `/community/posts/:id/comments`                       | Khách, KTV        | cũ nhất trước, danh sách phẳng có `parentId`                                            |
| POST   | `/community/posts/:id/comments`                       | Khách, KTV        | `body`, `replyTo`, `item`; `RATE_LIMITED`, `ITEM_UNAVAILABLE`                           |
| DELETE | `/community/posts/:id/comments/:cid`                  | Chủ bình luận     | người khác 404                                                                          |
| PUT    | `/community/posts/:id/like`                           | Khách, KTV        | gọi lại vẫn một lượt; `DELETE` để bỏ                                                    |
| POST   | `/community/posts/:id/reports`                        | Khách, KTV        | `COMMUNITY_REPORT_EXISTS`                                                               |
| GET    | `/community/media/:postId/:photoId`                   | Khách, KTV, admin | `private, max-age=3600`, `Vary: Authorization`                                          |
| POST   | `/community/posts/:id/comments/:cid/reports`          | Khách, KTV        | `COMMUNITY_COMMENT_REPORT_EXISTS`                                                       |
| GET    | `/admin/community/posts`, `/admin/community/comments` | Admin             | lọc chờ duyệt, bị báo cáo, đã ẩn, tất cả                                                |
| POST   | `/admin/community/comments/:id/moderate`              | Admin             | như bài viết                                                                            |
| POST   | `/admin/community/posts/:id/moderate`                 | Admin             | ẩn, hiện lại hoặc bác báo cáo; xử lý xong mọi báo cáo đang mở                           |

## 4. Video và món đồ

- Bài nhận một `item` và chọn ảnh hoặc video. Thẻ món dựng lại theo người đọc. `affiliate` đúng khi tác giả gắn món của người khác. `relation` cho biết quan hệ của người đọc với tác giả. `feed=FOLLOWING` lấy bài của những người tài khoản đang theo dõi, kết hợp được với `author` và `kind`.
- `POST /community/videos` nhận multipart trường `video`, tối đa 30 MiB, trả `videoId` và trạng thái. File được ghi ra đĩa tạm trước khi chuyển vào kho. Chủ video hỏi `GET /community/videos/:id` để biết trạng thái và lý do lỗi.
- Worker kiểm tra video tối đa 60 giây, chuyển sang MP4 H.264/AAC tối đa 720p, bỏ metadata, bật faststart, tạo ảnh bìa JPEG và xóa bản gốc. Máy chạy worker cần có `ffprobe` và `ffmpeg` trong PATH.
- **App đăng video ở nền:** bấm Đăng là rời màn được ngay. Hàng đợi (`mobile/src/features/community/post-queue.ts`) lần lượt tải lên, tạo bài, chờ server nén xong rồi báo. Mỗi bước xong là lưu xuống máy theo từng tài khoản: mất mạng hoặc tắt hẳn app thì lần mở sau làm tiếp, không tải lại từ đầu, không đăng trùng.
- Chủ bài có thể đăng khi video đang xử lý. Người khác chỉ thấy bài video ở trạng thái `READY`. Link phát và ảnh bìa ký trong một giờ. API kiểm lại bài chưa ẩn hoặc xóa trong mỗi lần đọc. API phát hỗ trợ HTTP byte range.
- App gọi `POST /community/posts/:id/views` sau ba giây xem video, và thêm một lần khi rời video để báo `watchedSeconds` (0 tới 600, thân tùy chọn). Máy chủ tự tính phần trăm đã xem, giữ mức lớn nhất trong ngày. Máy chủ đếm mỗi người mỗi bài tối đa một lượt trong ngày theo giờ Việt Nam và bỏ qua lượt của chủ bài.

## 5. Kiểm duyệt nội dung

Ba lớp, dùng chung cho bài viết và bình luận: bộ lọc lúc gửi, báo cáo của người dùng, quyết định của admin.

| Lớp         | Khi nào                                                                                                                                                             | Kết quả                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Từ chối     | Chửi tục và chửi cha mẹ nặng, mời gọi tình dục, cờ bạc online, rao bán hàng cấm, bẫy lừa đảo, **nhắc tên nền tảng khác** (Shopee, Zalo, Facebook, TikTok, Chợ Tốt…) | 422 `CONTENT_BLOCKED` kèm lý do, không lưu            |
| Chờ duyệt   | Lời xúc phạm còn tùy ngữ cảnh ("làm ăn láo", "thằng ngu", "kệ mẹ mày"), liên kết hoặc rủ giao dịch ngoài app, spam, gửi lặp, tài khoản tái phạm                     | Lưu nhưng chỉ người viết thấy, vào hàng chờ của admin |
| Tự tạm ẩn   | 3 người khác nhau báo cáo (`COMMUNITY_REPORTS_TO_HOLD`)                                                                                                             | Như chờ duyệt, báo cho tác giả                        |
| Admin quyết | Duyệt, từ chối, ẩn, hiện lại, bác báo cáo                                                                                                                           | Bắt buộc ghi lý do, có audit, tác giả nhận thông báo  |

1. Bộ lọc (`backend/src/common/text/content-check.ts`) giữ nguyên dấu tiếng Việt khi so, nên "lớn", "buổi", "gỗ óc chó" không bị chặn nhầm. Nó nhận ra chữ chen dấu ("l.ồ.n"), viết rời ("đ ị t"), kéo dài ("vclll") và ký tự ẩn. Câu gõ không dấu ("to cha nha may", "lam an lao") có danh sách riêng, chỉ gồm cụm không trùng nghĩa khác khi mất dấu.
2. **Gửi lặp:** cùng một đoạn từ 20 ký tự gửi lần thứ ba trong một giờ. **Tái phạm:** bị admin ẩn từ 3 nội dung trong 30 ngày thì mọi bài mới đều phải chờ duyệt.
3. Trạng thái suy ra từ hai cột: `hidden_at` trống là đang hiện; có `hidden_at` mà `hidden_by` trống là chờ duyệt; có cả hai là admin đã ẩn. Mọi đường đọc chỉ lọc `hidden_at` nên bài chờ duyệt được giấu đúng như bài bị ẩn.
4. Admin đã quyết định một lần (`reviewed_at`) thì báo cáo thêm chỉ vào hàng chờ, không tự ẩn nữa, để một nhóm không thể hùa nhau dìm bài hợp lệ.
5. Bình luận chờ duyệt chưa báo cho ai và chưa tính vào số bình luận; được duyệt lần đầu thì mới báo cho người được trả lời và chủ bài. Bình luận gốc bị ẩn thì nhánh trả lời ẩn theo.
6. Admin gửi kèm trạng thái đang thấy (`wasHidden`, `wasPending`); lệch thì 409. Tác giả không bao giờ biết ai đã báo cáo.
7. Sản phẩm của shop, tin đồ cũ, tên hiển thị và lời giới thiệu cũng qua bộ lọc nhưng chỉ có mức từ chối, vì các chỗ này không có hàng chờ.

**Giới hạn:** bộ lọc chỉ đọc chữ. Ảnh, video và cách nói bóng gió dựa vào báo cáo của người dùng và admin. Danh sách từ nằm trong code, đổi thì phải triển khai lại.

## 6. Bảng tin "Dành cho bạn"

`GET /community/posts?feed=FOR_YOU` xếp riêng cho người xem, dùng cho cả Video, Bài viết và trang chủ. `feed=FOLLOWING` và trang của một người vẫn theo thời gian. Toàn bộ là luật chấm điểm, không dùng AI (`backend/src/modules/community/domain/feed-policy.ts`).

| Phần điểm                           | Tối đa | Lý do hiện trên bài            |
| ----------------------------------- | ------ | ------------------------------ |
| Gắn đúng món đang trong giỏ         | 60     | Món trong giỏ của bạn          |
| Gắn món cùng loại với món trong giỏ | 35     | Vì bạn vừa thêm đồ bếp vào giỏ |
| Chủ đề đồ đạc đang quan tâm         | 50     | Vì bạn quan tâm đồ bếp         |
| Bạn bè (theo dõi nhau)              | 28     | Bạn bè của bạn                 |
| Người mình theo dõi                 | 20     | Không ghi                      |
| Được người mình theo dõi thích      | 14     | Người bạn theo dõi đã thích    |
| Hay thích, bình luận bài người này  | 12     | Không ghi                      |
| Loại bài hay đọc                    | 8      | Không ghi                      |
| Tỷ lệ xem hết video (từ 3 người)    | 10     | Không ghi                      |
| Nhiều tim, bình luận                | 14     | Không ghi                      |
| Mới đăng, giảm một nửa sau 48 giờ   | 16     | Không ghi                      |

Lead chốt: **sở thích đứng trên bạn bè**. Loại nào được quan tâm từ một phần năm loại đứng đầu trở lên đều tính là sở thích, được 38 tới 50 điểm. Các điểm quan hệ (bạn bè, đang theo dõi, người quen đã thích, hay tương tác) chỉ lấy mức cao nhất, không cộng dồn.

**Giỏ hàng** là tín hiệu mạnh nhất: món thêm giỏ trong 3 ngày qua mà chưa mua và chưa bấm "Không quan tâm" (tối đa 10 món mới nhất). Điểm giỏ cộng thêm trên các phần khác, bài đó không bị trừ "quảng cáo lạ" nhưng đã xem vẫn bị trừ.

**Xếp loại bài.** Lúc đăng, server ghi `category`: loại của món gắn kèm, không có thì đoán từ chữ; bài cũ chưa có thì tính lúc đọc. `?category=` lọc được mọi `feed`; riêng `ALL`, `FOLLOWING` và trang của một người chỉ khớp bài đã ghi loại. Mục Bài viết của app lọc bằng hàng chip: Tất cả, Đồ bếp, Vệ sinh, Trang trí, Nội thất, Đồ điện nhỏ, Máy giặt, Tủ lạnh, Máy lạnh.

1. **Chủ đề quan tâm dùng chung với Chợ.** Bài gắn món thì lấy loại của món, bài thường thì đoán từ chữ (`common/market/category-words.ts`). Xem, thích, bình luận bài về bếp thì Chợ đưa đồ bếp lên, và ngược lại. Video từ 5 giây mà xem dưới 20% thì chưa tính là quan tâm; xem từ 80% thì tính nặng gấp đôi.
2. **Đã xem thì lùi lại** (trừ 45 điểm): video xem đủ 3 giây, bài đã mở đọc, đã thích hoặc bình luận. Kéo làm mới là thấy bài khác.
3. **Bài bán hàng rải đều:** hai bài đầu không phải bài bán; bốn bài liền nhau tối đa một bài bán; qua bốn bài thường thì tới bài bán hợp người xem nhất. Bài theo giỏ được đứng từ vị trí thứ hai và cứ ba bài một bài. Còn bài thường thì hai bài bán không đứng liền nhau; hết bài thường thì bài bán dư ra bị bỏ, trừ bài theo giỏ khi danh sách chưa tới 10 bài. Hàng không liên quan sở thích bị trừ 20 điểm.
4. **Trộn:** ba bài liền nhau không trùng tác giả; bốn bài liền nhau tối đa hai bài của người quen và hai bài cùng loại hàng; cứ năm bài có một bài ngoài vòng quen thuộc.
5. **Không quan tâm** (dòng cuối trong bảng Chia sẻ, chỉ với bài người khác ở "Dành cho bạn"; `POST /community/posts/:id/dismiss`): bài biến mất, người đăng trừ 25 điểm, loại hàng đó cũng bớt điểm.
6. Bài mình vừa đăng ghim đầu trong một giờ. Bài ẩn hoặc chờ duyệt không bao giờ vào danh sách của người khác.
7. App giữ nguyên danh sách khi quay lại từ bài chi tiết (tối đa 10 phút), chỉ cập nhật đúng bài vừa mở.

**Giới hạn:** ứng viên là 200 bài mới nhất, cộng 60 bài mới nhất của người đang theo dõi.
