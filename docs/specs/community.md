# Spec: Cộng đồng HomeCare

- Module: `community` · App: `mobile/src/features/community` · Web admin: `/admin/community`
- Hợp đồng: `packages/shared/src/community.ts` · Trạng thái: đang chạy

## 1. Mục tiêu

Một mạng xã hội về nhà cửa, nơi người với người nói chuyện: cẩm nang, khoe nhà, chuyện nhà, hỏi đáp, trước và sau. Phần lớn bài chỉ là chia sẻ. Bài gắn món đồ là một phần của bảng tin, không phải mặc định; app không chèn lời mời đặt dịch vụ vào bài.

**Chưa làm:** gợi ý bài, sửa bài, thích bình luận, nhắc tên (@).

## 2. Quy tắc

1. Bài: loại (`TIP` cẩm nang, `HOME_TOUR` khoe nhà, `DAILY` chuyện nhà, `QUESTION` hỏi đáp, `BEFORE_AFTER` trước và sau), 10–2000 ký tự, tối đa 4 ảnh, tiêu đề tới 120 ký tự (không bắt buộc, app chỉ hỏi ở cẩm nang). Bình luận tới 1000 ký tự.
2. Tác giả dùng tên tự đặt, ảnh và `publicId` từ hồ sơ mạng xã hội. Khi chưa đặt tên, khách hiện tên và chữ cái đầu của họ, KTV hiện đủ tên. Huy hiệu phản ánh vai trò lúc đăng. Phản hồi công khai giữ kín id tài khoản, email, số điện thoại và khóa ảnh.
3. Số điện thoại trong bài, bình luận và tên hiển thị bị che bằng `common/text/phone-spans.ts` (cùng lý do với TEC-3).
4. Mỗi người thích một lần, báo cáo một lần cho mỗi bài; khóa duy nhất nằm ở database.
5. Chủ bài xóa được bài và bình luận của mình. Bài đã xóa: mọi người nhận 404.
6. Admin ẩn hoặc hiện lại bài kèm lý do, có audit. Bài bị ẩn: chủ bài vẫn thấy và biết bị ẩn; người khác nhận 404 ở mọi đường: chi tiết, ảnh, bình luận, thích, báo cáo.
   Admin gửi kèm trạng thái đang nhìn thấy (`wasHidden`); lệch với database thì nhận 409. Admin xem được ảnh của bài đã ẩn.
7. Giới hạn mỗi người mỗi giờ: 5 bài, 30 bình luận (đếm cả bài đã xóa).
8. Trả lời bình luận: chỉ một tầng. Trả lời một câu trả lời thì vẫn nằm dưới bình luận gốc và ghi tên người được trả lời (`replyToName`). App gửi `replyTo`, server tự xác định nhánh; bình luận của bài khác hoặc đã xóa trả 404. Xóa bình luận gốc thì cả nhánh ẩn theo.
9. Bình luận gắn được một món đang bán trên Chợ để chỉ cho nhau chỗ mua; khi đó phần chữ được để trống. Món không còn hiện trả 409 `ITEM_UNAVAILABLE`. **Bình luận không tính hoa hồng**, kể cả của người làm nội dung.
10. Một bình luận báo cho tối đa hai người: người được trả lời (trong app và push) và chủ bài (chỉ trong app). Không báo cho chính người viết; chủ bài đồng thời là người được trả lời thì chỉ nhận một tin.

## 3. API (`/api/v1`)

| Method | Path                                  | Vai trò           | Ghi chú                                                                     |
| ------ | ------------------------------------- | ----------------- | --------------------------------------------------------------------------- |
| POST   | `/community/photos`                   | Khách, KTV        | multipart `photo`; `COMMUNITY_PHOTO_INVALID`                                |
| GET    | `/community/posts`                    | Khách, KTV        | mới nhất trước, lọc `topic`, `kind`, `author` và `feed`, phân trang con trỏ |
| POST   | `/community/posts`                    | Khách, KTV        | `RATE_LIMITED`, `COMMUNITY_PHOTO_INVALID`                                   |
| GET    | `/community/posts/:id`                | Khách, KTV        | `NOT_FOUND`                                                                 |
| DELETE | `/community/posts/:id`                | Chủ bài           | người khác 404                                                              |
| GET    | `/community/posts/:id/comments`       | Khách, KTV        | cũ nhất trước, danh sách phẳng có `parentId`                                |
| POST   | `/community/posts/:id/comments`       | Khách, KTV        | `body`, `replyTo`, `item`; `RATE_LIMITED`, `ITEM_UNAVAILABLE`               |
| DELETE | `/community/posts/:id/comments/:cid`  | Chủ bình luận     | người khác 404                                                              |
| PUT    | `/community/posts/:id/like`           | Khách, KTV        | gọi lại vẫn một lượt; `DELETE` để bỏ                                        |
| POST   | `/community/posts/:id/reports`        | Khách, KTV        | `COMMUNITY_REPORT_EXISTS`                                                   |
| GET    | `/community/media/:postId/:photoId`   | Khách, KTV, admin | `private, max-age=3600`, `Vary: Authorization`                              |
| GET    | `/admin/community/posts`              | Admin             | lọc bị báo cáo, đã ẩn, tất cả                                               |
| POST   | `/admin/community/posts/:id/moderate` | Admin             | ẩn, hiện lại hoặc bác báo cáo; xử lý xong mọi báo cáo đang mở               |

## 4. Video và món đồ

- Bài nhận một `item` và chọn ảnh hoặc video. Thẻ món dựng lại theo người đọc. `affiliate` đúng khi tác giả gắn món của người khác. `relation` cho biết quan hệ của người đọc với tác giả. `feed=FOLLOWING` lấy bài của những người tài khoản đang theo dõi, kết hợp được với `author` và `kind`.
- `POST /community/videos` nhận multipart trường `video`, tối đa 30 MiB, trả `videoId` và trạng thái. File được ghi ra đĩa tạm trước khi chuyển vào kho. Chủ video hỏi `GET /community/videos/:id` để biết trạng thái và lý do lỗi.
- Worker kiểm tra video tối đa 60 giây, chuyển sang MP4 H.264/AAC tối đa 720p, bỏ metadata, bật faststart, tạo ảnh bìa JPEG và xóa bản gốc. Máy chạy worker cần có `ffprobe` và `ffmpeg` trong PATH.
- **App đăng video ở nền:** bấm Đăng là rời màn được ngay. Hàng đợi (`mobile/src/features/community/post-queue.ts`) lần lượt tải lên, tạo bài, chờ server nén xong rồi báo. Mỗi bước xong là lưu xuống máy theo từng tài khoản: mất mạng hoặc tắt hẳn app thì lần mở sau làm tiếp, không tải lại từ đầu, không đăng trùng.
- Chủ bài có thể đăng khi video đang xử lý. Người khác chỉ thấy bài video ở trạng thái `READY`. Link phát và ảnh bìa ký trong một giờ. API kiểm lại bài chưa ẩn hoặc xóa trong mỗi lần đọc. API phát hỗ trợ HTTP byte range.
- App gọi `POST /community/posts/:id/views` sau ba giây xem video. Máy chủ đếm mỗi người mỗi bài tối đa một lượt trong ngày theo giờ Việt Nam và bỏ qua lượt của chủ bài.
