# Spec: Màn đặt lịch bằng chat với trợ lý trên app (HC-58)

- Module: assistant (app) · Người phụ trách: Gói 3 · Trạng thái: **Đã triển khai** (16/12/2026)
- Liên quan: HC-58; server và hợp đồng: [assistant.md](assistant.md) (HC-53), [ADR-0010](../adr/0010-tro-ly-ai-mot-agent.md), [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 5.2 và 9. Dùng lại `components/chat` của HC-94 ([mobile-booking-chat.md](mobile-booking-chat.md)), các nút và hàm ngày giờ của màn đặt lịch HC-37 ([mobile-booking.md](mobile-booking.md)).
- Code: `mobile/src/features/assistant`, route `mobile/src/app/(app)/customer/assistant.tsx`; nút mở ở `mobile/src/features/customer/booking/index.tsx`

## 1. Mục tiêu

Khách chat bằng tiếng Việt với trợ lý để hỏi dịch vụ, xem giá, xem lịch của mình và chuẩn bị lịch nháp; xem kết quả dưới dạng **thẻ** (dịch vụ, báo giá, lịch hẹn, lịch nháp), đổi giờ ngay trên thẻ lịch nháp và bấm **Xác nhận** để đặt lịch thật.

**Xong khi:** gõ "Đặt vệ sinh máy lạnh sáng thứ 7 ở nhà" ra thẻ lịch nháp; bấm Xác nhận ra lịch thật (mã lịch hiện trên thẻ và có trong Lịch của tôi); không có đường nào tạo lịch mà không bấm nút.

## 2. Phạm vi

**Trong phạm vi**

- Một màn chat cho khách: mở lại hội thoại gần nhất, tải tin cũ hơn, gửi tin, chờ trả lời, gợi ý câu hỏi khi hội thoại trống, bắt đầu hội thoại mới.
- Bốn loại thẻ của server: `SERVICES` (bấm một dịch vụ gửi "Tôi muốn đặt dịch vụ "…"" cho trợ lý), `QUOTE`, `BOOKINGS` (bấm mở chi tiết lịch trong Lịch của tôi), `BOOKING_DRAFT`.
- Thẻ lịch nháp: dịch vụ, giờ, địa chỉ, báo giá, thời gian còn lại, **ô chọn giờ** (ngày và khung giờ như màn đặt lịch, kiểm còn kỹ thuật viên), nút **Xác nhận đặt lịch**, kết quả (mã lịch, nút Xem lịch hẹn), lỗi công nợ (nút Thanh toán công nợ).
- Nút **Trợ lý** ở đầu màn Đặt lịch để mở màn này.

**Ngoài phạm vi**

- Thay đổi server, `packages/shared` hay hợp đồng API (HC-53 đã đủ).
- Streaming câu trả lời, nhập bằng giọng nói (HC-96), màn Hỗ trợ và chuyển nhân viên (HC-95, HC-59), danh sách mọi hội thoại cũ.
- Hiển thị markdown: chữ của trợ lý là văn bản thuần (chống prompt injection, assistant.md mục 6).

Đường dẫn trong mô tả Jira (`mobile/app/(customer)/assistant`) là cấu trúc trước HC-15; app hiện để route trong `mobile/src/app/(app)/customer/`.

## 3. Luồng người dùng

```mermaid
sequenceDiagram
  actor Khách
  participant App
  participant A as /assistant/conversations
  participant T as GET /technician-availability
  participant B as POST /bookings
  Khách->>App: Đặt lịch → "Trợ lý"
  App->>A: GET ?limit=1, rồi GET /:id/messages?limit=30
  Khách->>App: "Đặt vệ sinh máy lạnh sáng thứ 7 ở nhà"
  App->>A: (POST nếu chưa có hội thoại) POST /:id/messages {text}
  A-->>App: {userMessage, reply{text, cards: [BOOKING_DRAFT]}}
  opt Đổi giờ trên thẻ
    Khách->>App: chọn ngày, khung giờ
    App->>T: serviceId, area = quận/huyện, scheduledStart
    T-->>App: available
  end
  Khách->>App: Xác nhận đặt lịch (trước expiresAt)
  App->>B: draft.request (giờ mới nếu đổi), Idempotency-Key
  B-->>App: 201 BookingDetail → thẻ hiện mã lịch
```

1. Mở màn (mỗi lần màn được hiện lại): `GET /assistant/conversations?limit=1`; có hội thoại thì tải trang tin mới nhất (30 tin). Chưa có thì hiện lời chào và 3 câu gợi ý. **Hội thoại chỉ được tạo khi gửi tin đầu tiên** (`POST /assistant/conversations`), nên mở màn rồi thoát không để lại hội thoại rỗng.
2. Gửi tin (ô soạn, câu gợi ý, hoặc bấm dịch vụ trên thẻ): tin hiện ngay ở bong bóng chờ kèm "Trợ lý đang trả lời…" (server trả lời đồng bộ, có thể tới khoảng 45 giây). Trong lúc chờ: nút gửi, câu gợi ý, nút dịch vụ và nút hội thoại mới bị khóa. Thành công: thay bong bóng chờ bằng `userMessage` và `reply`.
3. Kéo lên đầu danh sách: tải trang cũ hơn với `before` = `nextCursor`.
4. **Cuộc trò chuyện mới** (biểu tượng bút ở góc phải): xóa màn, lần gửi sau tạo hội thoại mới. Khóa khi đang chờ trả lời hoặc đang xác nhận lịch nháp.
5. Quay lại (nút trên màn, nút Back của Android): về màn Đặt lịch.

### 3.1 Thẻ lịch nháp

| Tình huống                                        | Thẻ hiện                                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Còn hạn                                           | Nhãn "Chưa đặt", "Còn N phút để xác nhận" (cập nhật mỗi 30 giây), nút Đổi giờ, nút Xác nhận đặt lịch                           |
| Đổi giờ                                           | Ô chọn ngày (hôm nay + 30 ngày) và 14 khung 07:00–20:00 giờ VN; khung dưới 2 giờ hoặc quá 30 ngày bị khóa (`booking-draft.ts`) |
| Giờ mới: đang kiểm / còn KTV / hết KTV / lỗi      | "Đang kiểm tra khung giờ…" / không thông báo, cho Xác nhận / "Không còn kỹ thuật viên phù hợp…", khóa Xác nhận / lỗi, khóa     |
| Chọn lại đúng giờ trợ lý đề xuất                  | Bỏ giờ đã đổi, không kiểm lại (trợ lý đã kiểm khi tạo nháp)                                                                    |
| Hết hạn (`expiresAt`)                             | Nhãn "Hết hạn", "Lịch nháp đã hết hạn. Nhắn trợ lý để chuẩn bị lịch mới.", không có nút                                        |
| Đã đặt                                            | Nhãn "Đã đặt", mã lịch, giờ và tổng tiền **từ `BookingDetail`** (giá chốt), nút Xem lịch hẹn                                   |
| `CUSTOMER_DEBT_OVERDUE` (409)                     | Thông báo của server và nút Thanh toán công nợ; trả xong quay lại bấm Xác nhận (cùng khóa, vì lần bị từ chối đã nhả khóa)      |
| Lỗi nghiệp vụ khác (giờ không hợp lệ, hết KTV, …) | Thông báo của server; khách đổi giờ hoặc bấm lại                                                                               |
| Mất mạng, 5xx, `IDEMPOTENCY_IN_PROGRESS`          | "Chưa nhận được xác nhận…" và nút **Thử xác nhận lại** gửi đúng body và khóa cũ (kể cả khi nháp đã hết hạn); khóa đổi giờ      |

**Body và Idempotency-Key** (`draftConfirmation` trong `assistant-state.ts`):

- Giữ giờ trợ lý đề xuất: `draft.request` nguyên vẹn, khóa `draft.id` (đúng assistant.md mục 3). Bấm lại sau khi mở lại app vẫn trả đúng lịch đã tạo (server giữ khóa 24 giờ).
- Đổi giờ: chỉ thay `scheduledStart`, khóa `<draft.id>_<epoch ms của giờ mới>`. Cùng thẻ, cùng giờ luôn cùng khóa; giờ khác có khóa khác nên server không báo `IDEMPOTENCY_KEY_REUSED`.
- Body không có trường tiền hay KTV ưu tiên; `POST /bookings` tính lại giá, kiểm khung giờ, địa chỉ của chính khách và công nợ như khi khách tự đặt.

Trạng thái của các thẻ lịch nháp giữ ở màn theo `draft.id` (danh sách có thể gỡ thẻ khi cuộn xa). Mở lại app thì trạng thái "Đã đặt" không còn (server không lưu nháp nào đã được xác nhận); bấm Xác nhận lại với cùng giờ chỉ trả lại lịch đã có.

## 4. API dùng

| Method | Path                                    | Dùng khi                         | Lỗi app xử lý riêng                                                                                                                |
| ------ | --------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/assistant/conversations?limit=1`      | Mở màn                           | –                                                                                                                                  |
| POST   | `/assistant/conversations`              | Gửi tin đầu tiên                 | –                                                                                                                                  |
| GET    | `/assistant/conversations/:id/messages` | Mở màn, tải tin cũ               | `NOT_FOUND`: bắt đầu lại như chưa có hội thoại                                                                                     |
| POST   | `/assistant/conversations/:id/messages` | Gửi tin                          | Bảng 4.1                                                                                                                           |
| GET    | `/technician-availability`              | Khách đổi giờ trên thẻ lịch nháp | `area` = quận/huyện của địa chỉ, như màn đặt lịch (`area` tối đa 120 ký tự nên không gửi cả dòng địa chỉ như trợ lý dùng ở server) |
| POST   | `/bookings`                             | Bấm Xác nhận                     | Bảng 3.1                                                                                                                           |

### 4.1 Lỗi khi gửi tin

Lượt lỗi của trợ lý không lưu tin nào (assistant.md mục 3), nên app luôn trả nội dung về ô soạn (nếu khách chưa gõ gì mới) và hiện thông báo của server.

| Lỗi                                                                                       | App làm gì                                                                                            |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ASSISTANT_UNAVAILABLE`, `ASSISTANT_NOT_CONFIGURED` (503), `RATE_LIMITED` (429), 4xx khác | Hiện thông báo ("Trợ lý đang bận, vui lòng thử lại sau", …); khách gửi lại khi muốn                   |
| `NOT_FOUND` (hội thoại không còn)                                                         | Xóa màn, lần gửi sau tạo hội thoại mới                                                                |
| Mất mạng, 5xx khác                                                                        | Tải lại danh sách để khách thấy tin đã lưu chưa, rồi báo "Kiểm tra tin đã gửi chưa trước khi gửi lại" |

## 5. Giao diện so với prototype

Prototype (`legacy/`, `frontend/src/features`) không có màn trợ lý hay chatbot, nên tiêu chí "≥90% prototype" áp dụng theo ngôn ngữ hình ảnh: màn dùng lại bong bóng và ô soạn của màn chat HC-94 (màu indigo của khách), các nút, chip ngày giờ và thông báo của màn đặt lịch HC-37, icon lucide, thẻ bo `rounded-3xl` viền `slate-200` như các panel hiện có. Ảnh màn hình kèm trong PR.

- Dòng thông tin dưới tiêu đề nói rõ: lịch chỉ được đặt khi bấm Xác nhận, và tin nhắn được gửi tới dịch vụ AI (Google Gemini), không nhập thông tin nhạy cảm (yêu cầu của assistant.md mục 6).
- Thẻ dựng từ dữ liệu của server; số tiền, giờ, trạng thái không lấy từ chữ của model.

## 6. Liên quan gói khác

- **Gói 1, màn Đặt lịch (`features/customer/booking/index.tsx`):** thêm nút **Trợ lý** ở đầu màn (một `Pressable`, không đổi luồng đặt tay). Màn Vệ sinh và Sửa chữa dùng chung màn này nên cũng có nút.
- **Dùng lại, không sửa:** `booking-controls.tsx`, `booking-draft.ts` (gói 1, HC-37), `statusLabels` của `schedule-state.ts` (gói 1, HC-91), route `/customer/schedule?bookingId=` để mở chi tiết lịch.
- **Layout tab khách:** thêm route ẩn `assistant` (như `chat/[bookingId]` của HC-94).
- **`components/chat` (gói 3, HC-94):** `ChatBubble` thêm `receipt` (tắt "Đã gửi / Đã xem" cho trợ lý), `readAt`, `masked` thành không bắt buộc; `ChatComposer` thêm `maxLength`. Màn chat khách–thợ không đổi hành vi.

## 7. Kiểm thử

- **Unit** (`mobile/src/features/assistant/assistant-state.spec.ts`): gộp và sắp xếp tin, bỏ trùng; so thời điểm `+07:00`/`Z`; ngày VN sau 17:00 UTC; giờ kết thúc giữ thời lượng; phút còn lại làm tròn lên, 0 khi hết hạn; body và khóa khi giữ giờ, chọn lại giờ cũ, đổi giờ (khóa ổn định theo giờ, đúng định dạng server, không thêm trường tiền); phân loại lỗi khi xác nhận và khi gửi tin.
- **Ca bị từ chối (IDOR, sai vai trò):** server quyết định, đã có e2e ở `backend/test/assistant.e2e-spec.ts` (HC-53): hội thoại của người khác `NOT_FOUND`, vai trò `TECHNICIAN` `FORBIDDEN`, nháp ở địa chỉ người khác bị từ chối. App chỉ có route cho khách.
- **Thủ công** (cần `AI_API_KEY` trong `backend/.env`, `pnpm dev`, `pnpm db:seed`, worker nếu muốn thấy điều phối):
  1. Đăng nhập `khang.nguyen@example.com` (mật khẩu seed), Đặt lịch → Trợ lý. Hội thoại trống: thấy gợi ý.
  2. "Vệ sinh máy lạnh giá bao nhiêu?": thẻ dịch vụ và thẻ báo giá; bấm một dịch vụ gửi tin cho trợ lý.
  3. "Đặt vệ sinh máy lạnh sáng thứ 7 ở nhà": thẻ lịch nháp; đổi giờ, thấy kiểm tra khung giờ; Xác nhận; thẻ hiện mã lịch; Xem lịch hẹn mở đúng lịch.
  4. Bấm Xác nhận hai lần thật nhanh, hoặc tắt mạng lúc bấm rồi Thử xác nhận lại: chỉ một lịch.
  5. Để nháp quá 15 phút: nhãn Hết hạn, không còn nút.
  6. Không đặt `AI_API_KEY`: gửi tin thấy "Trợ lý AI chưa được cấu hình", nội dung trở lại ô soạn.
  7. "Lịch hẹn của tôi tới đâu rồi?": thẻ lịch hẹn, bấm mở chi tiết.

DoD về zod `.strict()`, `AppException`, transaction/audit/outbox không áp dụng: ticket không thêm hợp đồng và không đổi trạng thái nghiệp vụ (lịch tạo qua `POST /bookings` có sẵn).

## 8. Quyết định

| #   | Vấn đề                                    | Quyết định                                                                                                                                    |
| --- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | "Ô chọn giờ" trong tên ticket             | Chọn giờ ngay trên thẻ lịch nháp, cùng luật với màn đặt lịch, kiểm còn KTV qua `GET /technician-availability`; không phải nhắn lại cho trợ lý |
| 2   | Idempotency-Key khi khách đổi giờ         | `<draft.id>_<epoch ms>`: ổn định theo thẻ và giờ, khác khóa của giờ đề xuất (`draft.id`)                                                      |
| 3   | Streaming (câu hỏi mở 5 của assistant.md) | Chưa làm: giữ REST đồng bộ, hiện bong bóng chờ và "Trợ lý đang trả lời…"                                                                      |
| 4   | Mở lại hội thoại cũ hay luôn mới          | Mở hội thoại cập nhật gần nhất (assistant.md mục 3 bước 1); nút Cuộc trò chuyện mới để bắt đầu lại. Hội thoại chỉ tạo khi gửi tin đầu         |
| 5   | Lối vào màn                               | Nút Trợ lý trên màn Đặt lịch (thanh tab đã đủ 5 mục; Trang chủ HC-98 vẫn là khung chờ). Lối vào "Hỗ trợ" thuộc HC-95                          |
