# Spec: Cộng đồng HomeCare

- Module: `community` · App: `mobile/src/features/community` · Web admin: `/admin/community`
- Hợp đồng: `packages/shared/src/community.ts` · Trạng thái: đợt 1, 24/12/2026

## 1. Mục tiêu

Khách và KTV chia sẻ mẹo chăm nhà, hỏi đáp và ảnh trước sau. Bài có thể gắn nhóm dịch vụ để người đọc đặt lịch ngay.

**Chưa làm:** theo dõi người, gợi ý bài, thông báo, trả lời lồng nhau, sửa bài.

## 2. Quy tắc

1. Bài: loại (`TIP`, `QUESTION`, `BEFORE_AFTER`), 10–2000 ký tự, tối đa 4 ảnh. Bình luận tới 1000 ký tự.
2. Tên hiển thị: khách chỉ hiện tên và chữ cái đầu của họ; KTV hiện đủ tên kèm huy hiệu. Vai trò lấy từ token lúc đăng. Không trả id tài khoản, email, số điện thoại hay khóa ảnh.
3. Số điện thoại trong bài, bình luận và tên hiển thị bị che bằng `common/text/phone-spans.ts` (cùng lý do với TEC-3).
4. Mỗi người thích một lần, báo cáo một lần cho mỗi bài; khóa duy nhất nằm ở database.
5. Chủ bài xóa được bài và bình luận của mình. Bài đã xóa: mọi người nhận 404.
6. Admin ẩn hoặc hiện lại bài kèm lý do, có audit. Bài bị ẩn: chủ bài vẫn thấy và biết bị ẩn; người khác nhận 404 ở mọi đường: chi tiết, ảnh, bình luận, thích, báo cáo.
   Admin gửi kèm trạng thái đang nhìn thấy (`wasHidden`); lệch với database thì nhận 409. Admin xem được ảnh của bài đã ẩn.
7. Giới hạn mỗi người mỗi giờ: 5 bài, 30 bình luận (đếm cả bài đã xóa).

## 3. API (`/api/v1`)

| Method | Path                                  | Vai trò           | Ghi chú                                                       |
| ------ | ------------------------------------- | ----------------- | ------------------------------------------------------------- |
| POST   | `/community/photos`                   | Khách, KTV        | multipart `photo`; `COMMUNITY_PHOTO_INVALID`                  |
| GET    | `/community/posts`                    | Khách, KTV        | mới nhất trước, lọc `topic`, phân trang con trỏ               |
| POST   | `/community/posts`                    | Khách, KTV        | `RATE_LIMITED`, `COMMUNITY_PHOTO_INVALID`                     |
| GET    | `/community/posts/:id`                | Khách, KTV        | `NOT_FOUND`                                                   |
| DELETE | `/community/posts/:id`                | Chủ bài           | người khác 404                                                |
| GET    | `/community/posts/:id/comments`       | Khách, KTV        | cũ nhất trước                                                 |
| POST   | `/community/posts/:id/comments`       | Khách, KTV        | `RATE_LIMITED`                                                |
| DELETE | `/community/posts/:id/comments/:cid`  | Chủ bình luận     | người khác 404                                                |
| PUT    | `/community/posts/:id/like`           | Khách, KTV        | gọi lại vẫn một lượt; `DELETE` để bỏ                          |
| POST   | `/community/posts/:id/reports`        | Khách, KTV        | `COMMUNITY_REPORT_EXISTS`                                     |
| GET    | `/community/media/:postId/:photoId`   | Khách, KTV, admin | `private, no-store`                                           |
| GET    | `/admin/community/posts`              | Admin             | lọc bị báo cáo, đã ẩn, tất cả                                 |
| POST   | `/admin/community/posts/:id/moderate` | Admin             | ẩn, hiện lại hoặc bác báo cáo; xử lý xong mọi báo cáo đang mở |
