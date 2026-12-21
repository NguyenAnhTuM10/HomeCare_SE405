# Spec: Thông báo trên app — push, màn Chuông, tùy chọn (HC-93)

- Module: notifications (app) · Người phụ trách: Gói 3 · Trạng thái: **Đã triển khai** (18/12/2026), chưa thử trên máy thật
- Liên quan: HC-93; dựa trên [notifications.md](notifications.md) (HC-44, server) và [realtime-mobile.md](realtime-mobile.md) (HC-87, socket client); khung app HC-15
- Code: `mobile/src/lib/push`, `mobile/src/features/notifications`, route `mobile/src/app/(app)/customer/notifications.tsx` và `mobile/src/app/(app)/technician/notifications.tsx`; plugin `expo-notifications` trong `mobile/app.json`

## 1. Mục tiêu

Khách và KTV nhận thông báo của HomeCare trên điện thoại cả khi app đang tắt, xem lại trong màn Chuông và bấm vào thì mở đúng màn liên quan. Khách tắt được 3 loại thông báo trong Hồ sơ.

**Xong khi:** app tắt vẫn nhận push trên máy thật; tắt một tùy chọn thì không nhận loại đó.

## 2. Phạm vi

**Trong phạm vi**

- Xin quyền thông báo, lấy Expo push token, gắn token vào phiên đăng nhập (`PUT /notifications/push-token`); gỡ khi đăng xuất (`DELETE`).
- Hiện push khi app đang mở (banner) và mở màn liên quan khi bấm push, kể cả push mở app từ trạng thái tắt.
- Nút chuông có số chưa đọc; màn Thông báo: danh sách, tải thêm, kéo để tải lại, đánh dấu một/tất cả đã đọc, nhận thông báo mới qua socket.
- 3 tùy chọn trong Hồ sơ khách; báo khi máy đang chặn thông báo của app (Hồ sơ khách và KTV).

**Ngoài phạm vi**

- Thay đổi server, `packages/shared` hay hợp đồng API (HC-44 đã đủ).
- Nơi phát các thông báo còn thiếu: nhắc lịch (`booking.visit_reminder`, cần HC-86), đến hạn bảo trì (`device.maintenance_due`), tin chat mới, khiếu nại. Xem mục 8.
- Push có nút Nhận/Từ chối: làm ở HC-97, xem [technician-offer-push.md](technician-offer-push.md). Số trên icon app (badge); tùy chọn cho KTV (cả 3 tùy chọn đều là thông báo của khách).

Đường dẫn trong mô tả Jira (`mobile/app/(customer)/notifications`) là cấu trúc trước HC-15; app hiện để route trong `mobile/src/app/(app)/<customer|technician>/`.

## 3. Luồng

### 3.1 Đăng ký push

```mermaid
sequenceDiagram
  participant App
  participant OS as Android/iOS
  participant Expo
  participant API
  App->>OS: tạo kênh "default" (Android)
  App->>OS: getPermissionsAsync, hỏi quyền nếu còn được hỏi
  App->>Expo: getExpoPushTokenAsync(projectId)
  Expo-->>App: ExponentPushToken[...]
  App->>API: PUT /notifications/push-token { token }
  Note over API: gắn token với phiên (sid trong access token)
```

- Chạy khi có phiên đăng nhập (đăng nhập, hoặc mở app còn phiên): `usePushNotifications` ở root layout.
- Chưa xong (mất mạng, chưa cho quyền, chưa có `projectId`) thì thử lại mỗi lần app quay lại trước mặt. Hệ điều hành đổi token (`addPushTokenListener`) thì đăng ký lại.
- Đăng xuất: `DELETE /notifications/push-token` trước `POST /auth/logout`, vì cần access token của phiên. Lỗi vẫn đăng xuất: server không gửi tới phiên đã đăng xuất và tự xóa token của phiên đó (notifications.md mục 3).
- Android 13+ chỉ hiện hộp xin quyền khi đã có kênh, nên tạo kênh trước. Kênh tên "Thông báo", mức `HIGH`.
- Cùng lúc app tạo kênh `job-offers` ("Lời mời nhận việc", Android) và category `job_offer` với hai nút Nhận/Từ chối cho push lời mời (HC-97).

### 3.2 Nhận và bấm push

- App đang mở: hiện banner, có tiếng, không đặt badge. Chuông và màn Thông báo cập nhật qua `notification.created`.
- Bấm push (`DEFAULT_ACTION_IDENTIFIER`): `POST /notifications/:id/read` với `data.notificationId` (lỗi thì bỏ qua) rồi mở màn theo mục 4; loại không có màn thì mở màn Thông báo.
- Bấm nút Nhận/Từ chối trên push lời mời (không phải chạm thường): xem [technician-offer-push.md](technician-offer-push.md) mục 3.
- Push mở app từ trạng thái tắt: đọc `getLastNotificationResponse()` khi đã có phiên, xử lý rồi xóa (`clearLastNotificationResponse`) để đăng nhập lại không mở lại màn cũ.

### 3.3 Màn Thông báo (Chuông)

1. Khách: Tổng quan → nút chuông. KTV: Công việc → nút chuông. Số trên chuông từ `GET /notifications/unread-count`, tải lại mỗi lần màn chứa nút hiện ra hoặc socket nối lại, tăng ngay khi có `notification.created`.
2. Mở màn: gọi song song `GET /notifications?page=1&pageSize=20` và `GET /notifications/unread-count`.
3. Cuộn gần cuối: tải trang tiếp theo khi `page × pageSize < total`. Thông báo mới chen lên đầu làm trang sau lặp lại vài mục: gộp theo id.
4. Bấm một thông báo: chưa đọc thì đánh dấu trên máy và gọi `POST /notifications/:id/read` (không chờ), rồi mở màn theo mục 4.
5. **Đánh dấu đã đọc**: `POST /notifications/read-all`, thành công thì mọi mục thành đã đọc. Khóa khi không còn mục chưa đọc.
6. Socket `notification.created` khi màn đang hiện: thêm lên đầu, tăng tổng và số chưa đọc. Nối lại hoặc quay lại màn: tải lại trang đầu (sự kiện lúc mất kết nối không được gửi bù).
7. Quay lại (nút trên màn, nút Back của Android): về Tổng quan (khách) hoặc Công việc (KTV). Màn là tab ẩn nên "quay lại" theo lịch sử tab sẽ về tab đầu.

### 3.4 Tùy chọn trong Hồ sơ

- `GET /notifications/preferences` mỗi lần màn Hồ sơ hiện ra. Bấm một dòng: đổi ngay trên máy, gửi `PUT` đủ 3 cờ tính từ lần bấm gần nhất (hai lần bấm nhanh không ghi đè nhau). Lỗi: báo lỗi và tải lại giá trị trên server.
- Tắt một tùy chọn: server không gửi push và email của loại đó; thông báo vẫn có trong màn Chuông (notifications.md mục 4.2, câu 4 mục 9).
- Máy đang chặn thông báo của app: thẻ vàng "Máy đang chặn thông báo của HomeCare…" và nút **Mở cài đặt thông báo** (`Linking.openSettings()`). Kiểm tra lại khi màn hiện ra và khi app quay lại; cho quyền xong thì lần app quay lại sau đó tự đăng ký token.

## 4. Bấm vào thông báo mở màn nào

| Loại (`type`)                                                                | Khách                                                | KTV                                                                                  |
| ---------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `booking.status_changed`, `booking.visit_reminder`, `booking.quote_proposed` | Lịch của tôi, chi tiết đơn (`bookingId`)             | Chi tiết công việc (`/technician/jobs/[bookingId]`); đơn đã hủy: danh sách công việc |
| `payment.cash_collected`                                                     | Màn Thanh toán (`/customer/payment` với `bookingId`) | Không mở                                                                             |
| `device.maintenance_due`                                                     | Thiết bị (`/devices`)                                | Không mở                                                                             |
| `dispatch.offer_created`                                                     | Không mở                                             | Chi tiết công việc (`/technician/jobs/[bookingId]`)                                  |
| `account.welcome`, loại app chưa biết, thiếu `bookingId`                     | Không mở (push: mở màn Thông báo)                    | Như khách                                                                            |

Thông báo “Đã ghi nhận tiền mặt” mở hóa đơn để khách xem kết quả và báo sai thông tin qua Chat hỗ trợ nếu cần. Logic nằm trong `notification-target.ts`. Thêm loại mới (tin chat, khiếu nại) thì thêm một nhánh ở đây; push đã mang sẵn `type` và `data` của thông báo (notifications.md mục 4.5).

## 5. Hành vi theo tình huống

| Tình huống                                   | App làm gì                                                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Chạy bằng Expo Go hoặc bản web               | Không có push (Expo Go Android bỏ push từ SDK 53, web không hỗ trợ): app không gọi API push; màn Chuông và tùy chọn vẫn chạy |
| `app.json` chưa có `extra.eas.projectId`     | Không lấy được token; bản dev ghi cảnh báo `[push]` ra console                                                               |
| Người dùng từ chối quyền                     | Chỉ hỏi một lần mỗi phiên đăng nhập; Hồ sơ hiện thẻ "Máy đang chặn thông báo" (quyền `denied`) và nút mở cài đặt             |
| Lỗi khi tải danh sách lần đầu                | Thông báo lỗi và nút **Thử lại**                                                                                             |
| Lỗi khi đã có danh sách (tải thêm, đánh dấu) | Giữ danh sách, hiện dòng lỗi phía trên                                                                                       |
| Đánh dấu một mục đã đọc bị lỗi               | Vẫn mở màn liên quan; lần tải sau mục đó lại hiện chưa đọc                                                                   |
| Thông báo đến hai lần (socket rồi REST)      | Gộp theo id, đã đọc ở bản nào thì giữ đã đọc (`notification-state.ts`)                                                       |

- Thứ tự giống server: mới nhất trước theo `(createdAt, id)`. Giờ hiển thị theo giờ Việt Nam: "08:05" nếu là hôm nay, "08:05 · 17/12/2026" nếu khác ngày.
- Tiêu đề và nội dung hiển thị dạng văn bản thuần.

## 6. Giao diện so với prototype

- **Chuông:** prototype có nút chuông ở đầu mọi trang (`legacy/web/src/customer/App.jsx`), bấm mở bảng "Thông báo" với dòng "{n} cập nhật từ hệ thống", nút "Đánh dấu đã đọc", mỗi mục có chấm màu, nhãn nhỏ viết hoa, tiêu đề, mô tả, và dòng "Hiện chưa có thông báo mới." khi trống. App giữ đúng các phần đó, mở thành màn riêng vì màn điện thoại không đủ chỗ cho bảng thả xuống. Khác prototype:
  - Nhãn nhỏ kèm giờ; mục chưa đọc có nền xanh nhạt và tiêu đề đậm hơn (prototype không lưu trạng thái đọc từng mục).
  - Mở màn không tự đánh dấu tất cả đã đọc (prototype làm vậy): người dùng đánh dấu bằng nút hoặc khi bấm từng mục.
  - Nút chuông chỉ ở Tổng quan (khách) và Công việc (KTV), là màn đầu của mỗi phía; app không có thanh đầu trang chung.
  - Màu chấm: lịch hẹn `sky` (đơn hủy `rose`), nhắc lịch và bảo trì `amber`, báo giá `emerald`, tài khoản `slate`, cùng bộ màu của prototype.
- **Tùy chọn:** thẻ "Thông báo" như `Panel` trong `legacy/web/src/features/profile/ProfileApp.jsx`: icon chuông, 3 dòng có ô đánh dấu màu `cyan-600`, viền `slate-200`, nền `slate-50`, đúng chữ và thứ tự. Vỏ thẻ bo góc như các thẻ khác của màn Hồ sơ app.
- Ảnh chụp bản web (chạy một lần với API giả, không nằm trong repo) kèm trong PR; ảnh máy thật bổ sung sau khi có development build.

## 7. Cấu hình build (làm một lần, không nằm trong code)

Push chỉ chạy trên development build trở lên (`pnpm --filter @homecare/mobile build:android`, profile `development`):

1. `npx eas-cli@28.2.0 init` trong `mobile/` để có `extra.eas.projectId` trong `app.json` (commit thay đổi đó).
2. Android: tạo project Firebase, thêm app `com.homecare.app`, tải `google-services.json` vào `mobile/`, khai báo `"android": { "googleServicesFile": "./google-services.json" }`; tải khóa service account FCM V1 lên EAS (`eas credentials`). Xem https://docs.expo.dev/push-notifications/fcm-credentials/.
3. iOS: EAS tự tạo khóa APNs khi build nếu tài khoản Apple Developer cho phép.
4. Build lại development build sau khi thêm `expo-notifications` (module native mới).

Plugin `expo-notifications` trong `app.json` đặt icon thông báo Android (`assets/android-icon-monochrome.png`) và màu `#0284c7`.

## 8. Liên quan gói khác

- **Sửa màn của gói khác (mỗi màn một dòng):** nút chuông ở `features/customer/home/index.tsx` (gói 4) và `features/technician/jobs/index.tsx` (gói 2); thẻ tùy chọn ở `features/customer/profile/index.tsx` (HC-32, gói 4); thẻ "Máy đang chặn thông báo" ở `features/technician/profile/index.tsx` (HC-90, gói 2). `auth/auth-context.tsx` (HC-15, gói 4) gỡ push token trước khi đăng xuất. Hai layout tab thêm route ẩn `notifications`.
- **Nơi phát thông báo:** server tạo thông báo từ `identity.user_registered`, `booking.status_changed` và `booking.quote_proposed` (báo giá sửa chữa, HC-102). Hai loại tắt được còn lại chưa có nơi phát; đề xuất nơi gọi `NotificationsService.send(...)`:
  - Đến hạn bảo trì (profile/devices, gói 4): `device.maintenance_due` `{ deviceId, deviceName }`.
  - Nhắc lịch (HC-86): `booking.visit_reminder` `{ bookingId, scheduledAt }`.
- **Development build cũ sẽ lỗi khi mở** sau khi kéo nhánh này (module native mới `expo-notifications`): mọi người cần build lại.

## 9. Kiểm thử

- **Unit** (`mobile/src/features/notifications/*.spec.ts`): gộp và sắp xếp danh sách, bỏ trùng, giữ đã đọc; đánh dấu một/tất cả giữ `readAt` cũ; nhãn và màu theo loại; giờ Việt Nam hôm nay/khác ngày; số "9+"; màn mở ra theo vai trò, loại và trạng thái; đọc `notificationId`, `type` từ `data` của push. `mobile/src/lib/push/offer-action.spec.ts` (HC-97): đọc nút Nhận/Từ chối từ listener và task nền, gọi đúng API, kết quả theo lỗi 409/403/mạng.
- **Bản web với API giả (Playwright, chạy tay một lần, không có trong repo):** chuông hiện số chưa đọc; danh sách, giờ khác ngày; đánh dấu tất cả; bấm mục báo giá mở chi tiết đơn và gọi `read`; bảo trì mở Thiết bị; bấm tùy chọn gửi đủ 3 cờ; lỗi tải và **Thử lại**; đăng xuất trên web không gọi `push-token`; KTV: chuông ở Công việc, danh sách trống, quay lại về Công việc.
- **Ca bị từ chối (IDOR, sai vai trò):** server quyết định, đã có e2e ở `backend/test/notifications.e2e-spec.ts` (HC-44): đọc thông báo của người khác trả 404, body thừa field trả 400, push token theo phiên.
- **Thủ công trên máy thật** (tiêu chí "Xong khi"), sau khi làm mục 7:
  1. `pnpm infra:up`, `pnpm dev`, chạy worker (`cd backend`, `APP_ROLE=worker node dist/worker.js`): không có worker thì không có push.
  2. Cài development build, đăng nhập khách `khang.nguyen@example.com`, cho phép thông báo. Kiểm tra bảng `push_tokens` có token của phiên.
  3. Tắt hẳn app. KTV `TECH-088` (bật nhận việc) nhận đơn của khách → máy khách nhận push "Đã có kỹ thuật viên". Bấm push: app mở chi tiết đơn, thông báo thành đã đọc.
  4. App đang mở: banner hiện, số trên chuông tăng.
  5. Đăng xuất: token của phiên bị xóa; tạo sự kiện mới thì máy không nhận push.
  6. Tắt "Báo giá sau khi kiểm tra", rồi KTV gửi báo giá tại chỗ (HC-102/HC-104): "Có báo giá mới" chỉ có trong màn Chuông, không có push. Bật lại thì có push.

DoD về zod `.strict()`, `AppException`, transaction/audit/outbox không áp dụng: ticket không thêm hợp đồng và không đổi trạng thái nghiệp vụ.

## 10. Quyết định

| #   | Vấn đề                                                                 | Quyết định                                                                                                                                                                                              |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Xin quyền lúc nào                                                      | Ngay khi có phiên đăng nhập (ticket: "sau khi đăng nhập"). Không có màn giải thích trước khi hỏi                                                                                                        |
| 2   | Lấy token loại nào                                                     | Expo push token (`getExpoPushTokenAsync`), vì server gửi qua Expo Push API. Câu 14 của notifications.md (kiểm tra định dạng token ở server): chưa thêm, app luôn gửi đúng dạng `ExponentPushToken[...]` |
| 3   | App đang mở có hiện banner không                                       | Có, kèm tiếng; chuông và danh sách cập nhật qua socket                                                                                                                                                  |
| 4   | Mở màn Chuông có tự đánh dấu tất cả đã đọc như prototype không         | Không, để giữ trạng thái đọc từng mục; có nút "Đánh dấu đã đọc"                                                                                                                                         |
| 5   | Chuông đặt ở đâu                                                       | Màn đầu của mỗi phía (Tổng quan khách, Công việc KTV)                                                                                                                                                   |
| 6   | KTV có tùy chọn không                                                  | Không: 3 tùy chọn đều là thông báo của khách. KTV chỉ có thẻ báo khi máy chặn thông báo                                                                                                                 |
| 7   | Tin chat mới, khiếu nại ("mở đúng màn ... chat, khiếu nại" trong Jira) | Chưa có loại thông báo nào cho hai việc này ở server (HC-45 không gửi push khi có tin, HC-63 chưa làm). App bỏ qua loại chưa biết; thêm nhánh ở mục 4 khi có                                            |
