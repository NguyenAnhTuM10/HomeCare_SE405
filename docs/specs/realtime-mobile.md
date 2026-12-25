# Spec: Socket client dùng chung trên app mobile (HC-87)

- Module: realtime (app) · Người phụ trách: Gói 3 · Trạng thái: **Nháp**
- Liên quan: HC-87; dựa trên [realtime.md](realtime.md) (HC-24, phía server); dùng cho HC-49, HC-93, HC-94, HC-99
- Code: `mobile/src/lib/realtime`, `mobile/src/lib/api-client.ts` (`getAccessToken`), `mobile/src/app/_layout.tsx`

## 1. Mục tiêu

Một kết nối Socket.IO dùng chung cho cả app, để màn theo dõi thợ, chat khách–thợ, chat hỗ trợ và thông báo in-app không phải tự viết kết nối riêng.

**Xong khi:** hook `useRealtime(event, handler)` dùng được ở mọi màn; tắt mạng rồi bật lại vẫn nhận tiếp sự kiện.

## 2. Phạm vi

- **Trong phạm vi:** kết nối, xác thực, tự nối lại, theo dõi phòng `booking` / `ticket`, báo màn tải lại dữ liệu sau khi nối lại, bật/tắt theo đăng nhập và trạng thái app.
- **Ngoài phạm vi:** màn hình (HC-49, HC-93, HC-94, HC-99); gửi vị trí của KTV (HC-47, HC-49); thông báo đẩy khi app đóng (`expo-notifications`, HC-93); thay đổi server.

## 3. Cách dùng

```tsx
import { ServerEvent, type ChatMessage } from '@homecare/shared';
import { useRealtime, useRealtimeReconnect, useWatch } from '@/lib/realtime';

useWatch('booking', bookingId); // vào phòng booking:{id}, tự vào lại sau khi nối lại
useRealtime(ServerEvent.CHAT_MESSAGE_CREATED, (message: ChatMessage) => append(message));
useRealtimeReconnect(() => void reload()); // tải lại qua REST: sự kiện lúc mất kết nối không được gửi bù
```

- `useRealtimeConnection(signedIn)` gắn một lần ở `RootNavigator` (`app/_layout.tsx`); màn hình không cần gọi.
- Tên sự kiện lấy từ `ServerEvent` trong `packages/shared`. Kiểu payload do màn khai báo ở handler.
- `realtime` (đối tượng dùng chung) có `on`, `watch`, `onReconnect` cho code ngoài React.
- `useRealtimeServedBy()` (thêm ở HC-94) trả tên replica đang giữ socket, lấy từ `realtime.ready.servedBy`; `null` khi chưa nối hoặc đã ngắt. Chỉ dùng để hiện trong bản dev khi kiểm tra chạy chéo replica.

## 4. Hành vi

| Tình huống                                                                                                                        | Client làm gì                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Đăng nhập xong, app ở foreground                                                                                                  | Nối tới `<origin của API>/realtime`, chỉ `transports: ['websocket']`, `auth.token` = access token hiện tại (đọc lại ở mỗi lần nối)      |
| Đăng xuất (hoặc refresh token bị từ chối)                                                                                         | Ngắt kết nối, hủy lần thử lại đang chờ                                                                                                  |
| App vào background                                                                                                                | Ngắt kết nối (iOS cũng tự cắt socket khi app ở nền)                                                                                     |
| App quay lại foreground                                                                                                           | Nối lại; màn đang mở nhận `useRealtimeReconnect`                                                                                        |
| Mất mạng, server khởi động lại (lỗi transport)                                                                                    | `socket.io-client` tự thử lại với backoff của thư viện                                                                                  |
| Server ngắt lúc access token hết hạn (`disconnect` với lý do `io server disconnect`), hoặc handshake bị từ chối `UNAUTHENTICATED` | `refreshSession()` rồi nối lại ngay; nếu refresh làm mất phiên thì dừng                                                                 |
| Handshake bị từ chối `INTERNAL`, `RATE_LIMITED`                                                                                   | Nối lại sau 1 s, 2 s, 4 s, … tối đa 30 s; về lại 1 s sau khi nối được                                                                   |
| Nối lại thành công                                                                                                                | Gửi lại `booking.watch` / `ticket.watch` cho mọi phòng đang theo dõi, rồi gọi các listener `onReconnect` (không gọi ở lần nối đầu tiên) |
| `*.watch` bị từ chối (`NOT_FOUND`, `RATE_LIMITED`, …)                                                                             | Ghi `console.warn`; màn vẫn có dữ liệu REST                                                                                             |

- Nhiều màn cùng theo dõi một phòng được đếm số lần: phòng chỉ bị bỏ khi màn cuối cùng rời đi. Hợp đồng không có sự kiện "bỏ theo dõi", nên socket vẫn ở trong phòng đến lần ngắt kết nối kế tiếp; handler lọc theo `bookingId` / `ticketId` nếu cần.
- ID phòng được chuyển về chữ thường trước khi gửi, như `roomId` ở server.
- Không ghi token vào log.

## 5. Dependency

`socket.io-client` `^4.8.4` (cùng bản với dev dependency của backend). Thư viện chỉ có JavaScript, không cần dev build mới, chạy được cả trên Expo Go.

## 6. Kiểm thử

- **Unit** (`mobile/src/lib/realtime/realtime-client.spec.ts`, jest môi trường node, socket giả): URL và transport; đọc token mới ở mỗi lần nối; `UNAUTHENTICATED` → refresh rồi nối lại; refresh làm mất phiên thì dừng; backoff `INTERNAL` / `RATE_LIMITED` và đặt lại sau khi nối được; lỗi transport để thư viện tự xử lý; `stop()` hủy lần thử lại; vào lại phòng và gọi `onReconnect` sau khi nối lại; phòng theo dõi trước khi nối; đếm số màn theo dõi; `*.watch` bị từ chối; hủy đăng ký sự kiện.
- **Ca bị từ chối (IDOR, sai vai trò):** server quyết định và đã có e2e ở `backend/test/realtime.e2e-spec.ts` (HC-24); client chỉ ghi nhận ack lỗi (có unit test).
- **Thủ công trên máy thật** (tiêu chí "Xong khi"): đăng nhập, mở màn có `useRealtime`, tắt Wi-Fi/4G vài giây rồi bật lại, gửi sự kiện từ phía server (ví dụ tạo thông báo hoặc gửi tin nhắn chat): app vẫn nhận được.

DoD về zod `.strict()`, `AppException`, transaction/audit/outbox và ảnh so sánh màn hình không áp dụng: ticket không thêm hợp đồng mới, không đổi trạng thái nghiệp vụ, không có màn hình.

## 7. Câu hỏi mở

| #   | Câu hỏi                                                                                  | Đề xuất                                                                                 | Ai chốt |
| --- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------- |
| 1   | Ngắt socket khi app vào background?                                                      | Có (đang làm vậy): đỡ pin, iOS cũng tự cắt; thông báo lúc app ở nền đi qua push (HC-93) | Lead    |
| 2   | Có cần kiểu payload cho từng `ServerEvent` trong `packages/shared` (map sự kiện → kiểu)? | Để sau, khi có 2–3 màn dùng; hiện màn tự khai báo kiểu ở handler                        | Gói 3   |
