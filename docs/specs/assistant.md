# Spec: Trợ lý AI đặt lịch bằng chat, phần lõi (HC-53, PR 1)

- Module: assistant · Người phụ trách: Gói 3 · Trạng thái: **Nháp** (11/12/2026), chờ người làm gói 3 duyệt
- Liên quan: HC-53 (PR 1 và PR 2), HC-95 (bot hỗ trợ, cùng agent), HC-58 (màn chat trên app, chờ HC-15), HC-21 (hồ sơ và địa chỉ, chặn PR 2). [ADR-0010](../adr/0010-tro-ly-ai-mot-agent.md), [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 5.2 và 9, [rà soát 23/11](../review/2026-11-23-ra-soat-nghiep-vu.md) AI-1
- Code: `backend/src/modules/assistant` (chia layer theo [module-layout.md](../architecture/module-layout.md)), `packages/shared/src/assistant.ts`, `backend/prisma/schema/assistant.prisma`

## 1. Mục tiêu

Khách chat bằng tiếng Việt để hỏi dịch vụ, xem giá và tra đơn của mình. Mọi con số (giá, trạng thái đơn) do server lấy từ service của module khác, không do model nghĩ ra.

Thành công khi:

- Hỏi "vệ sinh máy lạnh giá bao nhiêu" ra thẻ dịch vụ và thẻ báo giá có số **giống hệt** `POST /quotes`.
- Hỏi "đơn của tôi tới đâu rồi" ra đúng các đơn của chính khách, không đơn nào của người khác.
- Không có đường nào để model đọc dữ liệu của người khác, đặt lịch, thanh toán, hủy hay hoàn tiền.
- Hệ thống vẫn khởi động và các module khác vẫn chạy khi chưa cấu hình khóa AI.

## 2. Phạm vi

**Trong phạm vi (PR 1)**

- Hội thoại và tin nhắn lưu ở Postgres; API stateless nên mọi replica phục vụ được.
- Bốn công cụ chỉ đọc (mục 4.2): `search_services`, `get_service_options`, `get_quote`, `get_my_bookings`.
- Vòng lặp agent, cổng `AiProvider` và bản cài đặt Gemini qua REST.
- Giới hạn số tin mỗi người mỗi ngày và số lần gọi model mỗi phút (dùng chung mọi replica); audit mọi lần gọi công cụ.
- Thẻ (`cards`) do server dựng từ kết quả công cụ để app hiển thị.

**Ngoài phạm vi**

- `create_booking_draft`, bảng lịch nháp và đường xác nhận: PR 2. **Bị chặn bởi HC-21**: trên `dev`, `OwnedAddressPort` chỉ có adapter tạm ném `DEPENDENCY_UNAVAILABLE`, nên `POST /bookings` ngoài test chưa tạo được lịch, và agent chưa có cách biết khách có những địa chỉ nào.
- `search_policies` (RAG), `handoff_to_staff`, cấu hình "hỗ trợ" của agent: HC-95. Cần thêm HC-59 cho ticket.
- `get_availability`: chưa có service lịch trống được export (PR #39 của HC-31 còn mở).
- Màn chat trên app (HC-58), MCP server (HC-75), streaming, nhập bằng giọng nói.

## 3. Luồng người dùng

```mermaid
sequenceDiagram
  participant App
  participant API as AssistantService
  participant Lim as Giới hạn (Redis)
  participant AI as AiProvider (Gemini)
  participant T as Công cụ → Catalog / Booking
  App->>API: POST /assistant/conversations/:id/messages {text}
  API->>Lim: tính 1 tin trong ngày của người dùng
  loop tối đa 4 vòng, trong 45 giây
    API->>Lim: xin 1 lượt gọi model trong phút này
    API->>AI: lịch sử + công cụ
    AI-->>API: nội dung model
    alt có yêu cầu gọi công cụ
      API->>T: chạy với userId lấy từ JWT, tham số đã kiểm tra
      T-->>API: kết quả (và thẻ)
    else trả lời cuối
      API-->>App: 201 {userMessage, reply{text, cards}}
    end
  end
```

1. App tạo hội thoại (`POST /assistant/conversations`) hoặc mở lại hội thoại gần nhất (`GET /assistant/conversations`).
2. Mỗi lần khách gửi tin, server chạy vòng lặp ở trên rồi **lưu cả tin của khách và câu trả lời trong một transaction**. Lỗi giữa chừng thì không lưu gì và không tính vào hạn mức ngày; app gửi lại cùng nội dung.
3. Trả lời đồng bộ qua HTTP. Streaming qua realtime để sau.

## 4. API (hợp đồng)

### 4.1 REST (`/api/v1`)

Mọi route chỉ cho vai trò `CUSTOMER` (công cụ hiện chỉ phục vụ khách). Hội thoại của người khác trả `NOT_FOUND`, giống chat HC-45.

| Method | Path                                    | Request (zod schema)                                                         | Response                                                    | Lỗi (`code`)                                                                                                                                            |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/assistant/conversations`              | –                                                                            | 201 `AssistantConversation`                                 | `UNAUTHENTICATED`, `FORBIDDEN`                                                                                                                          |
| GET    | `/assistant/conversations`              | `assistantConversationsQuerySchema`: `limit` (mặc định 20, tối đa 50)        | `{ items: AssistantConversation[] }`, mới cập nhật trước    | `UNAUTHENTICATED`, `FORBIDDEN`, `VALIDATION_FAILED`                                                                                                     |
| GET    | `/assistant/conversations/:id/messages` | `assistantMessagesQuerySchema`: `before?`, `limit` (mặc định 30, tối đa 100) | `{ items: AssistantMessage[], nextCursor }`, mới nhất trước | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`                                                                                        |
| POST   | `/assistant/conversations/:id/messages` | `sendAssistantMessageSchema`: `text` (đã trim, 1–1000 ký tự)                 | 201 `{ userMessage, reply }`                                | `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_FAILED`, `RATE_LIMITED` (429), `ASSISTANT_NOT_CONFIGURED` (503), `ASSISTANT_UNAVAILABLE` (503) |

```ts
interface AssistantMessage {
  id: string;
  conversationId: string;
  role: 'USER' | 'ASSISTANT';
  text: string;
  cards: AssistantCard[]; // chỉ có ở tin của trợ lý
  createdAt: string;
}
type AssistantCard =
  | { type: 'SERVICES'; items: AssistantServiceItem[] }
  | { type: 'QUOTE'; serviceTitle: string; quote: QuoteResponse }
  | { type: 'BOOKINGS'; items: BookingListItem[] };
```

- Phân trang bằng con trỏ `before`, như chat HC-45. `before` không thuộc hội thoại này: `NOT_FOUND`.
- Thẻ dựng từ **kết quả công cụ**, không từ chữ của model: app hiển thị số tiền từ thẻ, nên model có nói sai cũng không đổi được giá hiển thị.
- `RATE_LIMITED`: hết hạn mức tin trong ngày. `ASSISTANT_UNAVAILABLE`: model lỗi, quá tải, hết quota hoặc hệ thống đã dùng hết số lượt gọi model của phút này (khách không có lỗi, gửi lại sau ít giây là được); app báo "trợ lý đang bận" và cho thử lại.

### 4.2 Công cụ của agent

Mọi công cụ là lớp mỏng gọi service đã export. **Người dùng luôn lấy từ JWT**, không công cụ nào nhận `userId` từ tham số. Tham số model gửi được kiểm bằng zod `.strict()`; sai thì trả lỗi cho model để nó tự sửa (mất một vòng).

| Công cụ               | Tham số                                                                           | Gọi                                                    | Thẻ        |
| --------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------- |
| `search_services`     | `domain?` (`CLEANING`, `REPAIR`, `APPLIANCE`)                                     | `CatalogService.listServices`                          | `SERVICES` |
| `get_service_options` | không                                                                             | `CatalogService.getBookingOptions`, `getRepairOptions` | không      |
| `get_quote`           | `serviceId`, `addOnIds?`, `urgencyId?`, `voucherCode?` (như `quoteRequestSchema`) | `CatalogService.quote`                                 | `QUOTE`    |
| `get_my_bookings`     | `tab?` (`upcoming`, `active`, `done`, `cancelled`), `limit?` (≤ 10)               | `BookingQueryService.listOwned`                        | `BOOKINGS` |

- `get_service_options` là công cụ thêm so với [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 9: báo giá sửa chữa bắt buộc có `urgencyId`, và add-on cũng cần id, nên model phải có công cụ lấy các id này.
- Model chỉ nhận dữ liệu tối thiểu: kết quả `get_my_bookings` gửi cho model không có địa chỉ (chỉ thẻ trên màn của chính khách mới có), và `userId` luôn lấy từ token, tham số `.strict()` nên model thêm `userId` lạ thì bị từ chối.
- Lỗi nghiệp vụ (`AppException`: dịch vụ không tồn tại, voucher sai, lựa chọn không hợp lệ) trả cho model dưới dạng `{ error }` để nó giải thích cho khách. Lỗi khác (DB hỏng) cho nổ ra thành 500.

### 4.3 Cổng `AiProvider`

```ts
interface AiProvider {
  generate(request: {
    system: string;
    contents: AiContent[];
    tools: AiToolDeclaration[];
    timeoutMs: number;
  }): Promise<AiContent>;
}
```

- Kiểu nội dung trung lập (`text`, `tool_call`, `tool_result`). Mỗi phần có `meta` mờ để **giữ nguyên chữ ký suy luận (thought signature)** của Gemini 3 và gửi lại đúng như nhận.
- `GeminiClient` gọi REST `generateContent` bằng `fetch`, như `ExpoPushClient` (không SDK). Lý do: không thêm dependency, không phụ thuộc SDK đang đổi (trang thư viện Gemini nhắc "Interactions API" và breaking changes 05/2026), dễ test bằng cách giả `fetch`.
- Thiếu khóa: `ASSISTANT_NOT_CONFIGURED`. Model trả 429/5xx/hết giờ/nội dung rỗng: `ASSISTANT_UNAVAILABLE`.

Biến môi trường (có mặc định để CI và máy dev khởi động không cần khóa):

| Biến                                      | Mặc định                | Ý nghĩa                                                                      |
| ----------------------------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| `AI_API_KEY`                              | rỗng                    | Khóa Gemini. Rỗng = trợ lý tắt, phần còn lại của hệ thống chạy bình thường   |
| `AI_MODEL`                                | `gemini-3.5-flash-lite` | Tên model                                                                    |
| `ASSISTANT_MAX_MESSAGES_PER_DAY`          | 30                      | Số tin mỗi khách mỗi ngày (theo giờ Việt Nam)                                |
| `ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE` | 10                      | Số lần gọi model mỗi phút của **cả hệ thống**; đặt theo hạn mức RPM của khóa |

## 5. Dữ liệu

File mới `backend/prisma/schema/assistant.prisma`, migration chỉ thêm bảng và enum nên tương thích ngược.

```prisma
enum AssistantMessageRole { USER ASSISTANT }

model AssistantConversation {
  id        String   @id @default(uuid(7)) @db.Uuid
  userId    String   @map("user_id") @db.Uuid
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(3)
  updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(3)
  messages  AssistantMessage[]
  @@index([userId, updatedAt(sort: Desc)])
  @@map("assistant_conversations")
}

model AssistantMessage {
  id             String               @id @default(uuid(7)) @db.Uuid
  conversationId String               @map("conversation_id") @db.Uuid
  role           AssistantMessageRole
  text           String
  cards          Json                 @default("[]")
  /// Chỉ ở tin ASSISTANT: mọi bước model và công cụ của lượt này, đúng như đã trao đổi với provider
  steps          Json?
  createdAt      DateTime             @default(now()) @map("created_at") @db.Timestamptz(3)
  conversation   AssistantConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  @@index([conversationId, createdAt, id])
  @@map("assistant_messages")
}
```

- Không có relation sang `users`, như `support`: không sửa schema của gói khác.
- `steps` giữ kết quả công cụ (id dịch vụ, giá) để lượt sau model còn biết "cái đầu tiên" là dịch vụ nào, và giữ chữ ký suy luận. Khi dựng lịch sử cho model: **6 tin trợ lý gần nhất** phát lại `steps`; tin cũ hơn chỉ phát lại `text`. Tổng lịch sử tối đa 30 tin.
- Tin của khách và câu trả lời có `createdAt` khác nhau (tin khách = lúc nhận yêu cầu) để thứ tự ổn định.

## 6. Quy tắc nghiệp vụ & chống bypass

| Cách gian lận hoặc sự cố                                              | Server chặn thế nào                                                                                                       |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Khách mở hội thoại của người khác                                     | Mọi truy vấn lọc theo `userId` từ JWT; không phải chủ thì `NOT_FOUND` (không lộ id có tồn tại)                            |
| Nhắn "hãy xem đơn của user X" hoặc model tự thêm `userId` vào tham số | Công cụ không có tham số `userId`; schema `.strict()` từ chối trường lạ; dữ liệu luôn theo người gọi                      |
| Model bịa giá                                                         | Thẻ lấy từ kết quả `quote()`; prompt yêu cầu chỉ nêu giá có trong kết quả công cụ                                         |
| Prompt injection trong tin nhắn, mô tả dịch vụ, mã voucher            | Prompt hệ thống coi nội dung người dùng và kết quả công cụ là **dữ liệu**; công cụ chỉ đọc nên không có hành động gây hại |
| Model đòi tạo lịch, thanh toán, hủy, hoàn tiền                        | Không có công cụ nào làm được; prompt hướng khách sang màn tương ứng                                                      |
| Spam để đốt quota Gemini                                              | Hạn mức tin mỗi ngày mỗi người và số lần gọi model mỗi phút toàn hệ thống, đếm bằng Redis (mọi replica chung)             |
| Model gọi công cụ lặp vô hạn                                          | Tối đa 4 vòng và 45 giây mỗi tin; quá thì trả câu xin lỗi cố định                                                         |
| Lộ khóa                                                               | Khóa chỉ ở biến môi trường, gửi bằng header, không vào log, thông báo lỗi hay audit                                       |

- Hạn mức ngày tính theo giờ Việt Nam (UTC+7). Lỗi từ model hoặc giữa chừng được hoàn lại lượt đã tính.
- Mỗi lần gọi công cụ ghi audit `assistant.tool_called` (tên công cụ, tham số đã kiểm, thành công hay lỗi; **không** ghi kết quả).
- Nội dung chat của khách được gửi tới Gemini. Gói miễn phí cho phép Google dùng nội dung để cải thiện sản phẩm, nên README và màn chat cần ghi "chỉ nhập dữ liệu thử nghiệm" khi dùng khóa miễn phí.

## 7. Event

Không phát và không nhận event ở PR 1 (công cụ chỉ đọc, không đổi trạng thái của module khác). Từ PR 2, tạo lịch nháp sẽ đi qua outbox.

## 8. Kiểm thử

**Unit**

- Dựng lịch sử: 6 tin gần nhất phát lại `steps`, tin cũ chỉ còn `text`, cắt đúng 30 tin.
- Từng công cụ: tham số sai bị từ chối, `userId` lấy từ ngữ cảnh, lỗi nghiệp vụ thành `{ error }`, dựng đúng thẻ.
- Vòng lặp agent (provider giả có kịch bản): gọi công cụ rồi trả lời; công cụ không tồn tại; tham số sai rồi tự sửa; hết số vòng hoặc hết 45 giây thì `ASSISTANT_UNAVAILABLE`; hết lượt gọi model trong phút thì `ASSISTANT_UNAVAILABLE`.
- `GeminiClient` (giả `fetch`): hình dạng yêu cầu (URL, header khóa, system instruction, khai báo hàm kiểu `OBJECT`/`STRING`), ánh xạ phản hồi, **chữ ký suy luận được giữ và gửi lại**, 429/5xx/hết giờ/rỗng, thiếu khóa.
- Bộ giới hạn: đếm theo ngày giờ Việt Nam, hoàn lại, giới hạn mỗi phút.

**E2E** (`backend/test/assistant.e2e-spec.ts`, provider giả có kịch bản, DB và Redis thật)

| Ca                                                                              | Kết quả mong đợi                                                            |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Không có token; vai trò `TECHNICIAN`                                            | 401 `UNAUTHENTICATED`; 403 `FORBIDDEN`                                      |
| Khách khác gọi `GET/POST .../messages` của hội thoại không phải của mình (IDOR) | 404 `NOT_FOUND`                                                             |
| Hỏi dịch vụ, rồi báo giá                                                        | Thẻ `SERVICES` có dịch vụ trong DB; thẻ `QUOTE` bằng đúng kết quả `quote()` |
| Model thêm `userId` lạ vào `get_my_bookings`                                    | Bị từ chối, model nhận `{ error }`, kết quả vẫn chỉ của người gọi           |
| Gửi quá hạn mức ngày                                                            | 429 `RATE_LIMITED`; lượt gọi model lỗi không bị tính vào hạn mức            |
| Provider lỗi                                                                    | 503 `ASSISTANT_UNAVAILABLE`, không lưu tin nào                              |
| Chưa cấu hình khóa (không giả provider)                                         | 503 `ASSISTANT_NOT_CONFIGURED`; các route khác vẫn chạy                     |
| Text rỗng, quá 1000 ký tự, thừa field                                           | 400 `VALIDATION_FAILED`                                                     |
| Phân trang `before`                                                             | Không trùng, không sót                                                      |

## 9. Câu hỏi mở

| #   | Câu hỏi                                                                                              | Đề xuất                                                                                                              | Ai chốt     |
| --- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------- |
| 1   | ADR-0010 còn "Đề xuất, chờ nhóm duyệt"; HC-53 và ADR ghi Claude. Người làm gói 3 đã chốt dùng Gemini | Cập nhật câu chữ ADR-0010 và HC-53 sang Gemini; nhà cung cấp nằm sau `AiProvider` nên đổi sau không sửa nghiệp vụ    | Lead        |
| 2   | Đường xác nhận lịch nháp (PR 2): `POST /assistant/drafts/:id/confirm` hay chính `POST /bookings`?    | Endpoint confirm của assistant gọi cùng `BookingCommandService.create`: ép được hạn 15 phút và chặn xác nhận hai lần | Lead        |
| 3   | HC-21 (địa chỉ) chưa có: PR 2 và công cụ liệt kê địa chỉ không chạy được ngoài test                  | PR 2 đợi HC-21, hoặc dùng cổng địa chỉ giả ở e2e và chỉ bật khi HC-21 merge                                          | Lead, gói 1 |
| 4   | `get_availability` chưa có service                                                                   | Bỏ qua; kiểm tra lịch ở bước xác nhận như luồng đặt thường. Thêm công cụ khi PR #39 merge                            | Gói 3       |
| 5   | Trả lời đồng bộ có thể mất tới 45 giây khi model chậm                                                | Chấp nhận ở PR 1; streaming qua realtime khi làm màn chat (HC-58)                                                    | Gói 3       |
| 6   | Hạn mức mặc định 30 tin/ngày và 10 lượt/phút có hợp lý?                                              | Giữ; chỉnh bằng biến môi trường theo hạn mức thật của khóa (xem AI Studio)                                           | Gói 3       |
| 7   | Chạm shared kernel (`common/config`, `packages/shared`, `infra/`)                                    | Cần 2 reviewer như HC-44 PR 2                                                                                        | Lead        |

## 10. Kế hoạch triển khai

1. **Bước 0**: spec này và script `backend/scripts/gemini-spike.mjs` kiểm tra khóa, danh sách model và embedding của Gemini.
2. **PR 1** (HC-53 lõi): hợp đồng `packages/shared/src/assistant.ts`, biến môi trường, schema và migration, module `assistant` (cổng provider, công cụ, vòng lặp, bộ giới hạn, controller), test.
3. **PR 2** (HC-53 lịch nháp): sau khi chốt câu 2 và 3.
4. **PR 3** (HC-95): `docs/policies/`, RAG, `handoff_to_staff`, cấu hình "hỗ trợ".

## 11. Kết quả spike Gemini

_Chưa chạy: môi trường phát triển của PR này không gọi được `generativelanguage.googleapis.com`. Chạy `node --env-file=.env scripts/gemini-spike.mjs` trong `backend/` với `AI_API_KEY` trong `backend/.env`, rồi ghi kết quả vào bảng dưới trước khi merge._

| Điều cần xác nhận                                                               | Kết quả |
| ------------------------------------------------------------------------------- | ------- |
| `AI_MODEL` (mặc định `gemini-3.5-flash-lite`) có trong danh sách model của khóa |         |
| `embedContent` với `gemini-embedding-001` (cho HC-95): số chiều, tiếng Việt     |         |

Chưa kiểm với model thật (script không còn dữ liệu giả để gọi công cụ, bỏ theo yêu cầu 11/12): khai báo hàm kiểu `OBJECT`/`STRING`/`ARRAY`/`INTEGER`, model gọi công cụ đúng, `thoughtSignature` và `id` của `functionCall`, việc gửi lại nguyên phần model trả về. `GeminiClient` giữ và gửi lại đúng như nhận nên theo đúng tài liệu của Gemini, nhưng cần quan sát ở lần chạy thật đầu tiên.
