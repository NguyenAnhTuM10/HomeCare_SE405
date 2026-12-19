# Spec: Trợ lý AI đặt lịch bằng chat (HC-53)

- Module: assistant · Người phụ trách: Gói 3 · Trạng thái: **Nháp** (12/12/2026), chờ người làm gói 3 duyệt
- Liên quan: HC-53, HC-95 (bot hỗ trợ, cùng agent), HC-58 (màn chat trên app: [mobile-assistant-chat.md](mobile-assistant-chat.md)), HC-21 (hồ sơ và địa chỉ, đã merge), HC-31 (lịch trống, đã merge). [ADR-0010](../adr/0010-tro-ly-ai-mot-agent.md), [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 5.2 và 9, [rà soát 23/11](../review/2026-11-23-ra-soat-nghiep-vu.md) AI-1
- Điểm vào Hỗ trợ (HC-95): mục 4.4; tìm chính sách (RAG, `search_policies`): mục 13
- MCP server (HC-75): mục 12
- Code: `backend/src/modules/assistant` (chia layer theo [module-layout.md](../architecture/module-layout.md)), `packages/shared/src/assistant.ts`, `backend/prisma/schema/assistant.prisma`

## 1. Mục tiêu

Khách chat bằng tiếng Việt để hỏi dịch vụ, xem giá, xem lịch trống, chuẩn bị lịch đặt và tra đơn của mình. Mọi con số (giá, giờ, trạng thái đơn) do server lấy từ service của module khác, không do model nghĩ ra. Trợ lý không đặt lịch: nó chỉ chuẩn bị **lịch nháp**, lịch thật do khách bấm nút tạo.

Thành công khi:

- Gõ "Đặt vệ sinh máy lạnh sáng thứ 7 ở nhà" ra thẻ lịch nháp đúng dịch vụ, giờ, địa chỉ "Nhà" và giá **giống hệt** `POST /quotes`.
- Không có đường nào tạo lịch thật mà không bấm nút Xác nhận trên thẻ.
- Hỏi "vệ sinh máy lạnh giá bao nhiêu" ra thẻ dịch vụ và thẻ báo giá có số **giống hệt** `POST /quotes`.
- Hỏi "đơn của tôi tới đâu rồi" ra đúng các đơn của chính khách, không đơn nào của người khác.
- Không có đường nào để model đọc dữ liệu của người khác, thanh toán, hủy hay hoàn tiền.
- Hệ thống vẫn khởi động và các module khác vẫn chạy khi chưa cấu hình khóa AI.

## 2. Phạm vi

**Trong phạm vi (HC-53: phần lõi đã merge ở PR #68, lịch nháp ở PR tiếp theo)**

- Hội thoại và tin nhắn lưu ở Postgres; API stateless nên mọi replica phục vụ được.
- Bảy công cụ (mục 4.2): `search_services`, `get_service_options`, `get_quote`, `get_my_addresses`, `get_availability`, `create_booking_draft`, `get_my_bookings`.
- Lịch nháp (thẻ `BOOKING_DRAFT`) và đường xác nhận qua `POST /bookings` có sẵn (mục 3).
- Vòng lặp agent, cổng `AiProvider` và bản cài đặt Gemini qua REST.
- Giới hạn số tin mỗi người mỗi ngày và số lần gọi model mỗi phút (dùng chung mọi replica); audit mọi lần gọi công cụ.
- Thẻ (`cards`) do server dựng từ kết quả công cụ để app hiển thị.
- Ngoài module assistant và hợp đồng của nó chỉ đổi một chỗ: `TechnicianModule` export thêm `TechnicianAvailabilityService` (đã có trong `technician/index.ts`), để công cụ xem lịch trống gọi qua cửa công khai như mọi module khác.

**Ngoài phạm vi**

- `search_policies` (RAG) trong màn Đặt lịch bằng chat: chỉ điểm vào Hỗ trợ có (mục 13).
- `handoff_to_staff` trong màn Đặt lịch bằng chat (mở ticket thay khách bằng `SupportTicketService.create(..., { handoffReason })`): chưa làm.
- Màn chat trên app (HC-58, [mobile-assistant-chat.md](mobile-assistant-chat.md)), streaming, nhập bằng giọng nói. MCP server (HC-75) đã có ở mục 12.

## 3. Luồng người dùng

```mermaid
sequenceDiagram
  participant App
  participant API as AssistantService
  participant Lim as Giới hạn (Redis)
  participant AI as AiProvider (Gemini)
  participant T as Công cụ → Catalog / Profile / Technician / Booking
  App->>API: POST /assistant/conversations/:id/messages {text}
  API->>Lim: tính 1 tin trong ngày của người dùng
  loop tối đa 5 vòng, trong 45 giây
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
2. Mỗi lần khách gửi tin, server chạy vòng lặp ở trên rồi **lưu cả tin của khách và câu trả lời trong một transaction**. Lượt lỗi không lưu gì; app gửi lại cùng nội dung. Hạn mức ngày được tính trước và **chỉ hoàn lại khi model chưa trả lời lần nào** (thiếu khóa, provider lỗi hoặc hết giờ, hết lượt gọi model của phút). Model đã trả lời rồi lượt mới hỏng (prompt bị chặn nên rỗng, hết vòng, hết giờ) thì tin vẫn bị tính, vì quota của provider đã dùng.
3. Trả lời đồng bộ qua HTTP. Streaming qua realtime để sau.

**Xác nhận lịch nháp**

```mermaid
sequenceDiagram
  actor Khách
  participant App
  participant API as AssistantService
  participant B as POST /bookings (module booking)
  Khách->>App: "Đặt vệ sinh máy lạnh sáng thứ 7 ở nhà"
  App->>API: POST .../messages
  API-->>App: reply có thẻ BOOKING_DRAFT (chưa có lịch nào)
  Khách->>App: bấm "Xác nhận" trước expiresAt
  App->>B: draft.request, header Idempotency-Key: draft.id
  B->>B: tính lại giá, kiểm khung giờ, địa chỉ của chính khách
  B-->>App: 201 BookingDetail (bấm lần hai: cùng lịch đó)
```

- Công cụ `create_booking_draft` chỉ dựng thẻ `BOOKING_DRAFT`; không ghi gì vào booking.
- Khách bấm "Xác nhận" trên thẻ: app gửi `draft.request` tới `POST /bookings` với header `Idempotency-Key: <draft.id>`, đúng đường bấm tay ([luong-nghiep-vu.md](luong-nghiep-vu.md) mục 5.2).
- `POST /bookings` kiểm lại như khi khách tự đặt: tính lại giá, khung giờ (2 giờ đến 30 ngày), địa chỉ thuộc chính khách, và từ chối `CUSTOMER_DEBT_OVERDUE` (409) khi khách còn nợ (HC-106). Trợ lý không kiểm nợ: thẻ vẫn hiện, app báo lỗi của `POST /bookings` khi khách bấm Xác nhận.
- Bấm hai lần (hoặc app gửi lại) vẫn ra một lịch: idempotency `booking:create`, key giữ 24 giờ.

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
  | { type: 'BOOKINGS'; items: BookingListItem[] }
  | { type: 'BOOKING_DRAFT'; draft: AssistantBookingDraft };

interface AssistantBookingDraft {
  id: string; // dùng làm Idempotency-Key khi xác nhận
  serviceTitle: string;
  scheduledStart: string;
  scheduledEnd: string;
  address: {
    id: string;
    label: string;
    line1: string;
    ward: string | null;
    district: string;
    city: string;
  }; // địa chỉ đã lưu của chính khách, chỉ để hiển thị
  quote: QuoteResponse; // báo giá lúc tạo nháp; POST /bookings tính lại
  expiresAt: string;
  request: CreateBookingRequest; // body của POST /bookings khi bấm Xác nhận
}

const ASSISTANT_DRAFT_TTL_MINUTES = 15;
```

- Phân trang bằng con trỏ `before`, như chat HC-45. `before` không thuộc hội thoại này: `NOT_FOUND`.
- Thẻ dựng từ **kết quả công cụ**, không từ chữ của model: app hiển thị số tiền từ thẻ, nên model có nói sai cũng không đổi được giá hiển thị.
- `RATE_LIMITED`: hết hạn mức tin trong ngày. `ASSISTANT_UNAVAILABLE`: model lỗi, quá tải, hết quota hoặc hệ thống đã dùng hết số lượt gọi model của phút này (khách không có lỗi, gửi lại sau ít giây là được); app báo "trợ lý đang bận" và cho thử lại.
- Hạn 15 phút của lịch nháp do **thẻ** thể hiện: sau `expiresAt` app ẩn hoặc khóa nút Xác nhận. Server không ép được hạn này qua `POST /bookings` nếu không sửa module booking. Chấp nhận được vì `POST /bookings` kiểm lại mọi thứ: thẻ cũ chỉ đặt được đúng cái khách tự bấm tay cũng đặt được, với giá tại thời điểm xác nhận.

### 4.2 Công cụ của agent

Mọi công cụ là lớp mỏng gọi service đã export. **Người dùng luôn lấy từ JWT**, không công cụ nào nhận `userId` từ tham số. Tham số model gửi được kiểm bằng zod `.strict()`; sai thì trả lỗi cho model để nó tự sửa (mất một vòng).

| Công cụ                | Tham số                                                                                                                                                 | Gọi                                                                                                                                    | Thẻ             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `search_services`      | `domain?` (`CLEANING`, `REPAIR`, `APPLIANCE`)                                                                                                           | `CatalogService.listServices`                                                                                                          | `SERVICES`      |
| `get_service_options`  | không                                                                                                                                                   | `CatalogService.getBookingOptions`, `getRepairOptions`                                                                                 | không           |
| `get_quote`            | `serviceId`, `addOnIds?`, `urgencyId?`, `voucherCode?` (chính `quoteRequestSchema` của `packages/shared`)                                               | `CatalogService.quote`                                                                                                                 | `QUOTE`         |
| `get_my_addresses`     | không                                                                                                                                                   | `ProfileService.listAddresses`; model chỉ nhận `id`, `label`, `district`, `city`, `isDefault`                                          | không           |
| `get_availability`     | `serviceId`, `addressId`, `scheduledStart` (ISO 8601 có offset)                                                                                         | `ProfileService.getOwnedAddress`, `TechnicianAvailabilityService.getAvailability` với khu vực dựng ở server từ địa chỉ của chính khách | không           |
| `create_booking_draft` | `createBookingRequestSchema` bỏ `preferredTechnicianId`: `serviceId`, `addressId`, `scheduledStart`, `addOnIds?`, `urgencyId?`, `voucherCode?`, `note?` | `CatalogService.quote`, `ProfileService.getOwnedAddress`, `TechnicianAvailabilityService.assertCapacity` (2 giờ đến 30 ngày, còn KTV)  | `BOOKING_DRAFT` |
| `get_my_bookings`      | `tab?` (`upcoming`, `active`, `done`, `cancelled`), `limit?` (≤ 10)                                                                                     | `BookingQueryService.listOwned`                                                                                                        | `BOOKINGS`      |

- `get_service_options` là công cụ thêm so với [luong-nghiep-vu.md](luong-nghiep-vu.md) mục 9: báo giá sửa chữa bắt buộc có `urgencyId`, và add-on cũng cần id, nên model phải có công cụ lấy các id này. `get_my_addresses` cũng là công cụ thêm: model cần `addressId` ("ở nhà" là địa chỉ có nhãn "Nhà").
- `get_service_options`, `get_quote` và `create_booking_draft` gọi catalog kèm `userId` của khách như `GET /booking-options` và `POST /quotes`, nên voucher riêng của khách (voucher hoàn phí, HC-106) dùng được và voucher riêng của người khác bị từ chối.
- `get_service_options` và `get_my_addresses` không có tham số. `GeminiClient` bỏ hẳn `parameters` khi khai báo các công cụ này, vì Gemini từ chối kiểu `OBJECT` có `properties` rỗng.
- Model chỉ nhận dữ liệu tối thiểu, không bao giờ có số nhà, tên đường: `get_my_addresses` không trả đường, phường hay tọa độ; `get_my_bookings` không trả địa chỉ; `get_availability` trả giờ theo giờ Việt Nam, có trống không và số KTV trống. `create_booking_draft` trả cho model `draftId`, trạng thái "Chưa đặt: chờ khách bấm Xác nhận trên thẻ", tên dịch vụ, giờ bắt đầu và kết thúc (giờ Việt Nam), nhãn địa chỉ, tổng tiền và hạn xác nhận; địa chỉ đầy đủ chỉ nằm trên thẻ của chính khách.
- `userId` luôn lấy từ token, tham số `.strict()` nên model thêm `userId` lạ thì bị từ chối. `create_booking_draft` cũng từ chối `preferredTechnicianId` và mọi trường tiền.
- Lỗi nghiệp vụ (`AppException`: dịch vụ không tồn tại, voucher sai, lựa chọn không hợp lệ, "Không tìm thấy địa chỉ", giờ ngoài khung, hết KTV) trả cho model dưới dạng `{ error }` để nó giải thích cho khách. Lỗi khác (DB hỏng) cho nổ ra thành 500.

### 4.3 Cổng `AiProvider`

```ts
interface AiRequest {
  system: string;
  contents: AiContent[];
  tools: AiToolDeclaration[];
  timeoutMs: number;
}
interface AiProvider {
  generate(request: AiRequest): Promise<AiPart[]>;
}
```

- Kiểu nội dung trung lập (`text`, `tool_call`, `tool_result`). Mỗi phần có `meta` mờ để **giữ nguyên chữ ký suy luận (thought signature)** của Gemini 3 và gửi lại đúng như nhận.
- `GeminiClient` gọi REST `generateContent` bằng `fetch`, như `ExpoPushClient` (không SDK). Lý do: không thêm dependency, không phụ thuộc SDK đang đổi (trang thư viện Gemini nhắc "Interactions API" và breaking changes 05/2026), dễ test bằng cách giả `fetch`.
- Lỗi:
  - Thiếu khóa: `ASSISTANT_NOT_CONFIGURED`, không gọi Gemini.
  - HTTP 429, 5xx, hết giờ, lỗi mạng: `ASSISTANT_UNAVAILABLE`, log mức warn (tự hết theo thời gian).
  - 4xx khác: cũng `ASSISTANT_UNAVAILABLE` nhưng log mức error, vì gửi lại không hết (sai khóa, sai tên model, sai hình dạng yêu cầu). Log chỉ ghi mã HTTP và trạng thái lỗi, không ghi nội dung trả về.
  - Câu trả lời không có phần nào (prompt bị chặn, trả rỗng): client trả mảng rỗng và log lý do; agent trả `ASSISTANT_UNAVAILABLE`.

Biến môi trường (có mặc định để CI và máy dev khởi động không cần khóa):

| Biến                                      | Mặc định                | Ý nghĩa                                                                      |
| ----------------------------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| `AI_API_KEY`                              | rỗng                    | Khóa Gemini. Rỗng = trợ lý tắt, phần còn lại của hệ thống chạy bình thường   |
| `AI_MODEL`                                | `gemini-3.5-flash-lite` | Tên model                                                                    |
| `ASSISTANT_MAX_MESSAGES_PER_DAY`          | 30                      | Số tin mỗi khách mỗi ngày (theo giờ Việt Nam)                                |
| `ASSISTANT_MAX_PROVIDER_CALLS_PER_MINUTE` | 10                      | Số lần gọi model mỗi phút của **cả hệ thống**; đặt theo hạn mức RPM của khóa |

### 4.4 Điểm vào Hỗ trợ (HC-95)

Cùng agent (ADR-0010), điểm vào thứ hai: bot trả lời ticket hỗ trợ của HC-59 ([support.md](support.md) mục 4.2). Câu hỏi chính sách trả lời bằng RAG trên `docs/policies/` (mục 13).

```mermaid
sequenceDiagram
  participant C as Khách (app)
  participant S as SupportTicketService
  participant R as OutboxRelay (worker)
  participant Q as BullMQ assistant-support
  participant B as SupportBotService (worker)
  participant AI as AiProvider
  C->>S: tin nhắn (ticket ở BOT)
  S->>S: tin + outbox support.message_created (1 transaction)
  R->>Q: SupportMessageListener: enqueue support.bot_reply (jobId = id tin)
  Q->>B: SupportBotReplyProcessor
  B->>S: getBotContext
  B->>AI: AgentRunner, prompt Hỗ trợ, get_my_bookings + search_policies + handoff_to_staff
  B->>S: postBotMessage, rồi handoffToStaff nếu model yêu cầu
```

- **Bật bot:** `SupportBotActivator` (trong `AssistantModule`, chỉ role `api`) gọi `SupportBotSwitch.enable()` ở `onModuleInit` khi `AI_API_KEY` có giá trị. Không có khóa: ticket mới vào thẳng hàng đợi nhân viên (`NO_BOT`).
- **Hàng đợi:** handler outbox chỉ đưa job vào hàng đợi, không gọi AI (relay chạy cả lô trong một transaction 5 giây). Chỉ tin `senderKind = CUSTOMER` khi `ticketStatus = BOT`. Queue `assistant-support`, job `support.bot_reply` `{ ticketId, messageId, answer? }` (`answer` do processor ghi, mục Idempotent), `jobId = support.bot_reply.<messageId>` nên relay giao lại không thêm job. Tối đa 3 lần thử (backoff mũ từ 1 giây). Worker xử lý qua `AssistantWorkerModule` (import trong `WorkerModule`).
- **Một lượt:** đọc `getBotContext` (30 tin). Ticket không còn ở `BOT`, hoặc tin không phải tin của khách trong ticket: không làm gì. Lịch sử cho model: tin khách là `user`, tin bot là `model`, tin nhân viên và hệ thống bỏ qua; chỉ tính các tin tới tin đang trả lời; các tin khách liền nhau chưa được trả lời gộp vào câu hỏi.
- **Prompt:** tiếng Việt, ngắn gọn; thông tin lịch hẹn chỉ lấy từ `get_my_bookings`; câu hỏi chính sách và cách dùng app gọi `search_policies` trước, chỉ trả lời bằng các đoạn tìm được và kết thúc bằng "Nguồn: " kèm trường `source` của đoạn; không có đoạn phù hợp thì nói chưa có thông tin và chuyển `BOT_UNRESOLVED`; hoàn tiền hoặc vấn đề tiền của một lịch cụ thể thì nêu chính sách (nếu có) rồi chuyển `MONEY`; ticket gắn lịch hẹn thì prompt có id lịch đó.
- **Công cụ:** `get_my_bookings` (như mục 4.2), `search_policies` `{ query }` (mục 13) và `handoff_to_staff` `{ reason }` với `reason` ∈ `MONEY` (tiền, thanh toán, hoàn tiền), `SAFETY` (an toàn), `CUSTOMER_REQUEST` (khách muốn gặp nhân viên), `BOT_UNRESOLVED` (chính sách không có trong tài liệu hoặc không giải quyết được). `handoff_to_staff` chỉ ghi lại lý do; sau khi lưu câu trả lời bằng `postBotMessage`, `SupportBotService` gọi `handoffToStaff` (ticket rời `BOT` thì bot không đăng tin được nữa, nên khách đọc lời giải thích trước). Model gọi nhiều lần thì giữ lý do đầu tiên.
- **2 lượt:** ticket đã có 2 câu trả lời của bot mà khách vẫn nhắn thì chuyển `BOT_UNRESOLVED`, không gọi model (đếm tin `BOT` trong `getBotContext`).
- **Không im lặng:** model báo lỗi (`AppException`: không trả lời được, chưa cấu hình khóa, hết lượt gọi model trong phút, lượt không có chữ) hoặc khách hết hạn mức tin trong ngày: chuyển `BOT_UNRESOLVED` (hoặc lý do model đã yêu cầu). Lỗi khác (DB, Redis) để BullMQ thử lại; lần thử cuối vẫn lỗi thì chuyển `BOT_UNRESOLVED` trước khi báo job thất bại.
- **Hạn mức:** mỗi lượt của bot tính 1 tin vào hạn mức ngày của chủ ticket (chung với màn Đặt lịch bằng chat), hoàn lại khi model chưa trả lời; mỗi lần gọi model lấy 1 lượt của giới hạn mỗi phút toàn hệ thống.
- **Chống IDOR:** công cụ chạy với `userId` = `customerId` của ticket (từ `getBotContext`), không bao giờ từ model; tham số `.strict()` từ chối `userId` lạ. Audit `assistant.tool_called` với `entityType = support_ticket`, `entityId` = id ticket.
- **Idempotent:** chạy lại cùng job: ticket đã rời `BOT` thì dừng; `postBotMessage` giữ câu trả lời đầu tiên cho mỗi tin; `handoffToStaff` không đổi ticket đã rời `BOT`. Model trả lời xong thì câu trả lời và lý do chuyển được lưu vào dữ liệu job (`answer`) trước khi đăng; lần thử lại dùng lại, không gọi model lần nữa, nên lời "đã chuyển nhân viên" luôn đi kèm việc chuyển.
- **Hạn chế:** khi nhiều tin của cùng ticket được xử lý song song, bot có thể trả lời một câu hỏi hai lần (mỗi tin một câu). Khách nhắn "cảm ơn" sau 2 câu trả lời của bot cũng chuyển nhân viên (`BOT_UNRESOLVED`).

## 5. Dữ liệu

File mới `backend/prisma/schema/assistant.prisma`, migration `20261211000000_assistant_conversations` chỉ thêm bảng và enum nên tương thích ngược. Không có bảng cho lịch nháp: nháp chỉ nằm trong `cards` của câu trả lời.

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

| Cách gian lận hoặc sự cố                                              | Server chặn thế nào                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Khách mở hội thoại của người khác                                     | Mọi truy vấn lọc theo `userId` từ JWT; không phải chủ thì `NOT_FOUND` (không lộ id có tồn tại)                                                                                                                                                                                                     |
| Nhắn "hãy xem đơn của user X" hoặc model tự thêm `userId` vào tham số | Công cụ không có tham số `userId`; schema `.strict()` từ chối trường lạ; dữ liệu luôn theo người gọi                                                                                                                                                                                               |
| Model bịa giá                                                         | Thẻ lấy từ kết quả `quote()`; prompt yêu cầu chỉ nêu giá có trong kết quả công cụ                                                                                                                                                                                                                  |
| Model bịa giá trên lịch nháp                                          | Báo giá trên thẻ lấy từ `CatalogService.quote`, tham số không có trường tiền; `POST /bookings` vẫn tự tính lại khi xác nhận                                                                                                                                                                        |
| Lịch nháp ở địa chỉ của người khác                                    | `getOwnedAddress` theo `userId` từ JWT trả null: công cụ báo lỗi "Không tìm thấy địa chỉ"; `POST /bookings` cũng kiểm lại                                                                                                                                                                          |
| Prompt injection trong tin nhắn, mô tả dịch vụ, mã voucher            | Prompt hệ thống coi nội dung người dùng và kết quả công cụ là **dữ liệu**; không công cụ nào ghi dữ liệu nên không có hành động gây hại                                                                                                                                                            |
| Model đòi tạo lịch, thanh toán, hủy, hoàn tiền                        | Model chỉ chuẩn bị được lịch nháp; lịch chỉ tạo khi khách bấm nút trên thẻ, qua `POST /bookings`. Khách nhắn "ok", "đồng ý" không phải xác nhận (quy tắc trong prompt hệ thống, và không có công cụ đặt lịch). Thanh toán, hủy, hoàn tiền: không có công cụ, prompt hướng khách sang màn tương ứng |
| Spam để đốt quota Gemini                                              | Hạn mức tin mỗi ngày mỗi người và số lần gọi model mỗi phút toàn hệ thống, đếm bằng Redis (mọi replica chung); model đã trả lời thì tin không được hoàn lại dù lượt hỏng                                                                                                                           |
| Model gọi công cụ lặp vô hạn                                          | Tối đa 5 vòng và 45 giây mỗi tin; quá thì 503 `ASSISTANT_UNAVAILABLE`                                                                                                                                                                                                                              |
| Lộ khóa                                                               | Khóa chỉ ở biến môi trường, gửi bằng header, không vào log, thông báo lỗi hay audit                                                                                                                                                                                                                |

- Hạn mức ngày tính theo giờ Việt Nam (UTC+7). Chỉ hoàn lại lượt đã tính khi model chưa trả lời lần nào (mục 3).
- Mỗi lần gọi công cụ ghi audit `assistant.tool_called` chỉ với tên công cụ và thành công hay lỗi (`{ tool, ok }`); **không** ghi tham số hay kết quả, vì có thể chứa dữ liệu của khách.
- Nội dung chat của khách được gửi tới Gemini. Gói miễn phí cho phép Google dùng nội dung để cải thiện sản phẩm, nên khi dùng khóa miễn phí chỉ nhập dữ liệu thử nghiệm: README đã ghi dòng này, màn chat trên app (HC-58) cũng ghi ngay dưới tiêu đề.

## 7. Event

Màn Đặt lịch bằng chat không phát và không nhận event (công cụ chỉ đọc, lịch nháp không ghi gì). Lịch tạo khi khách xác nhận phát `booking.created` qua outbox bên trong `POST /bookings` (module booking), như mọi lịch khác.

Điểm vào Hỗ trợ (mục 4.4) nhận `support.message_created` ở worker (`SupportMessageListener`, `{ suppressErrors: false }`) và không tự phát event: tin của bot và việc chuyển nhân viên do `SupportTicketService` ghi kèm outbox của module support.

## 8. Kiểm thử

**Unit**

- `client/gemini.client.spec.ts` (giả `fetch`): hình dạng yêu cầu (URL, header khóa, system instruction, khai báo hàm kiểu `OBJECT`/`STRING`), công cụ không tham số khai báo không có `parameters`, ánh xạ phản hồi, **chữ ký suy luận được giữ và gửi lại**, call không có `id`, 429/5xx/hết giờ/lỗi mạng, 4xx khác log mức error, câu trả lời rỗng, thiếu khóa.
- `service/agent.runner.spec.ts` (provider giả có kịch bản): gọi công cụ rồi trả lời; audit chỉ tên công cụ và kết quả; công cụ không tồn tại; tham số sai; lỗi nghiệp vụ thành `{ error }`; nhiều công cụ trong một vòng; xin lượt gọi model trước mỗi lần gọi; hết vòng, rỗng hoặc hết giờ thì `ASSISTANT_UNAVAILABLE`; `progress.modelAnswered` bật khi model đã trả lời.
- `tools/assistant-tools.spec.ts`: `search_services`, `get_service_options`, `get_quote`, `get_my_bookings` (tham số sai bị từ chối, `userId` lấy từ ngữ cảnh, dựng đúng thẻ, model không thấy địa chỉ).
- `tools/booking-draft-tools.spec.ts`: `get_my_addresses` (không lộ đường, tọa độ), `get_availability` (khu vực từ địa chỉ của chính khách, giờ Việt Nam, địa chỉ người khác `NOT_FOUND`), `create_booking_draft` (thẻ chứa đúng body của `POST /bookings`, không đặt gì, model không thấy đường, từ chối `userId`, `preferredTechnicianId`, giá hay trường lạ).
- `domain/history.spec.ts`: 6 tin trợ lý gần nhất phát lại `steps`, tin cũ chỉ còn `text`, tin không có `steps` dùng `text`.
- `domain/system-prompt.spec.ts`: giờ Việt Nam, sang ngày lúc 17:00 UTC, prompt có ngày giờ hiện tại và quy tắc chỉ nút trên thẻ mới đặt lịch.
- `service/assistant-limiter.service.spec.ts`: đếm theo ngày giờ Việt Nam, hoàn lại, mỗi khách riêng, hết hạn khóa đếm, giới hạn mỗi phút.

- Hỗ trợ (HC-95): `domain/support-turn.spec.ts` (dựng lịch sử, gộp tin chưa trả lời, đếm câu trả lời của bot, bỏ tin sau và tin nhân viên), `domain/support-prompt.spec.ts`, `service/support-bot.service.spec.ts` (agent thật + `ScriptedAiProvider`: prompt và công cụ của điểm vào Hỗ trợ, tra đơn theo chủ ticket, 4 lý do chuyển và thứ tự trả lời rồi chuyển, 2 lượt, idempotency, AI lỗi, hết lượt mỗi phút, hết hạn mức ngày), `processor/support-bot-reply.processor.spec.ts` (giữ câu trả lời của model trong job, thử lại, lần cuối chuyển nhân viên), `listener/support-message.listener.spec.ts` (chỉ tin khách khi `BOT`, `jobId` theo tin), `service/support-bot.activator.spec.ts`.

**E2E hỗ trợ** (`backend/test/support-bot.e2e-spec.ts`, API + `WorkerModule`, provider giả, chạy relay và processor trực tiếp): ticket → job → `postBotMessage`, chỉ tra đơn của chủ ticket (đơn của khách khác không lọt vào, `userId` lạ bị từ chối, model không thấy địa chỉ); một job mỗi tin dù relay giao lại, chạy job hai lần chỉ một câu trả lời và một lần gọi model; `handoff_to_staff` `MONEY` sau câu trả lời, tin sau không còn job; 2 lượt thì `BOT_UNRESOLVED` không gọi model; model lỗi thì `BOT_UNRESOLVED`; nhân viên đã nhận thì job không làm gì.

**E2E** (`backend/test/assistant.e2e-spec.ts`, provider giả có kịch bản, DB và Redis thật)

| Ca                                                                                            | Kết quả mong đợi                                                                                                                                                              |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Không có token; vai trò `TECHNICIAN`                                                          | 401 `UNAUTHENTICATED`; 403 `FORBIDDEN`                                                                                                                                        |
| Khách khác gọi `GET/POST .../messages` của hội thoại không phải của mình (IDOR)               | 404 `NOT_FOUND`                                                                                                                                                               |
| Hỏi dịch vụ, rồi báo giá                                                                      | Thẻ `SERVICES` có dịch vụ trong DB; thẻ `QUOTE` bằng đúng kết quả `POST /quotes`                                                                                              |
| Model thêm `userId` lạ vào `get_my_bookings`                                                  | Bị từ chối, model nhận `{ error }`, kết quả vẫn chỉ của người gọi                                                                                                             |
| "Đặt dọn nhà sáng thứ 7 ở nhà": `get_my_addresses`, `search_services`, `create_booking_draft` | Thẻ `BOOKING_DRAFT` có báo giá bằng `POST /quotes`; model không thấy tên đường; chưa có lịch nào cho tới khi gọi `POST /bookings`; cùng `Idempotency-Key` hai lần ra một lịch |
| Nháp ở địa chỉ của khách khác; giờ dưới 2 tiếng; khu vực không có KTV; `get_availability`     | Lần lượt "Không tìm thấy địa chỉ", lỗi khung giờ, "Không còn kỹ thuật viên phù hợp trong khung giờ này", kết quả lịch trống; không thẻ, không lịch nào                        |
| Gửi quá hạn mức ngày                                                                          | 429 `RATE_LIMITED`; tin bị từ chối không gọi model                                                                                                                            |
| Provider lỗi trước khi trả lời                                                                | 503 `ASSISTANT_UNAVAILABLE`, không lưu tin nào, không tính vào hạn mức                                                                                                        |
| Prompt bị chặn (model trả rỗng)                                                               | 503 `ASSISTANT_UNAVAILABLE`, không lưu tin nào, vẫn tính vào hạn mức                                                                                                          |
| Chưa cấu hình khóa (không giả provider)                                                       | 503 `ASSISTANT_NOT_CONFIGURED`, không tính vào hạn mức; các route khác vẫn chạy                                                                                               |
| Text rỗng, quá 1000 ký tự, thừa field                                                         | 400 `VALIDATION_FAILED`                                                                                                                                                       |
| Phân trang `before`                                                                           | Không trùng, không sót                                                                                                                                                        |

## 9. Câu hỏi mở

| #   | Câu hỏi                                                                                              | Đề xuất                                                                                                                                                                                         | Ai chốt |
| --- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | ADR-0010 còn "Đề xuất, chờ nhóm duyệt"; HC-53 và ADR ghi Claude. Người làm gói 3 đã chốt dùng Gemini | PR này đã sửa câu chữ ADR-0010 sang Gemini (kèm ghi chú chờ nhóm duyệt); mô tả HC-53 trên Jira vẫn ghi Claude, Lead cập nhật. Nhà cung cấp nằm sau `AiProvider` nên đổi sau không sửa nghiệp vụ | Lead    |
| 2   | Đường xác nhận lịch nháp: endpoint riêng của assistant hay chính `POST /bookings`?                   | **Đã chốt** theo HC-53 ("đi qua POST /bookings như luồng bấm thường"): app gửi `draft.request` tới `POST /bookings`, id nháp làm `Idempotency-Key`                                              | –       |
| 3   | HC-21 (địa chỉ) chưa có                                                                              | **Đã chốt**: HC-21 đã merge; `get_my_addresses` và lịch nháp dùng `ProfileService`                                                                                                              | –       |
| 4   | `get_availability` chưa có service                                                                   | **Đã chốt**: HC-31 đã merge; công cụ gọi `TechnicianAvailabilityService` (module technician export thêm)                                                                                        | –       |
| 5   | Trả lời đồng bộ có thể mất tới 45 giây khi model chậm                                                | Chấp nhận ở HC-53. HC-58 giữ REST đồng bộ, hiện bong bóng chờ và "Trợ lý đang trả lời…"; streaming để sau                                                                                       | Gói 3   |
| 6   | Hạn mức mặc định 30 tin/ngày và 10 lượt/phút có hợp lý?                                              | Giữ; chỉnh bằng biến môi trường theo hạn mức thật của khóa (xem AI Studio)                                                                                                                      | Gói 3   |
| 7   | Chạm shared kernel (`common/config`, `packages/shared`, `infra/`) và export của `TechnicianModule`   | Cần 2 reviewer như HC-44 PR 2, trong đó một người của gói sở hữu module technician                                                                                                              | Lead    |

## 10. Kế hoạch triển khai

1. **Bước 0**: spec này và script `backend/scripts/gemini-spike.mjs` kiểm tra khóa, danh sách model và embedding của Gemini.
2. **HC-53 phần lõi** (PR #68, đã merge): hợp đồng `packages/shared/src/assistant.ts`, biến môi trường, schema và migration, module `assistant` (cổng provider, bốn công cụ chỉ đọc, vòng lặp, bộ giới hạn, controller), test.
3. **HC-53 lịch nháp**: `get_my_addresses`, `get_availability`, `create_booking_draft`, thẻ `BOOKING_DRAFT`, export `TechnicianAvailabilityService`, các sửa sau review của PR #68 (khai báo công cụ không tham số, chỉ hoàn lượt khi model chưa trả lời, transaction ở service), test.
4. **HC-95 phần 1**: điểm vào Hỗ trợ (mục 4.4): hàng đợi, `handoff_to_staff`, quy tắc chuyển nhân viên, test.
5. **HC-95 phần sau** (mục 13): `docs/policies/`, RAG (`search_policies`) cho điểm vào Hỗ trợ, lệnh `pnpm assistant:index`. `handoff_to_staff` và `search_policies` ở màn Đặt lịch bằng chat: chưa làm.
6. **HC-75**: MCP server qua stdio mở bảy công cụ của màn Đặt lịch bằng chat (mục 12).

## 11. Kết quả spike Gemini

_Chưa chạy: môi trường phát triển của PR này không gọi được `generativelanguage.googleapis.com`. **Phải chạy trước khi merge** bằng khóa của người làm gói 3: `node --env-file=.env scripts/gemini-spike.mjs` trong `backend/` với `AI_API_KEY` trong `backend/.env`, rồi ghi kết quả vào bảng dưới._

| Điều cần xác nhận                                                               | Kết quả |
| ------------------------------------------------------------------------------- | ------- |
| `AI_MODEL` (mặc định `gemini-3.5-flash-lite`) có trong danh sách model của khóa |         |
| `embedContent` với `gemini-embedding-001` (cho HC-95): số chiều, tiếng Việt     |         |

Chưa kiểm với model thật (script không còn dữ liệu giả để gọi công cụ, bỏ theo yêu cầu 11/12): khai báo hàm kiểu `OBJECT`/`STRING`/`ARRAY`/`INTEGER`, model gọi công cụ đúng, `thoughtSignature` và `id` của `functionCall`, việc gửi lại nguyên phần model trả về. `GeminiClient` giữ và gửi lại đúng như nhận nên theo đúng tài liệu của Gemini, nhưng lần chạy thật đầu tiên (gửi tin qua API với khóa thật) cần quan sát: model có gọi công cụ đúng không, `thoughtSignature` và `id` được gửi lại ở vòng thứ hai có được Gemini chấp nhận không, và hai công cụ không tham số (`get_service_options`, `get_my_addresses`) khai báo không có `parameters` có được nhận không.

## 12. MCP server (HC-75)

Mở đúng bảy công cụ của màn Đặt lịch bằng chat (mục 4.2) cho một client MCP như Claude Desktop, để demo trợ lý với model của client. Theo ADR-0010 điểm 6: cùng bộ công cụ, cùng giới hạn quyền.

### 12.1 Quyết định

| Vấn đề          | Chọn                                                                                                                                                                                                                                                                                                                                                                                  | Lý do                                                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Kênh            | stdio, process riêng: `backend/src/mcp.ts` (như `worker.ts`), script `pnpm --filter @homecare/backend mcp`                                                                                                                                                                                                                                                                            | Claude Desktop chạy server stdio trên máy; không mở cổng HTTP mới, không đụng REST của assistant                                                                                                                                                                                     |
| Thư viện        | `@modelcontextprotocol/sdk`, lớp `Server` mức thấp                                                                                                                                                                                                                                                                                                                                    | Công cụ đã có mô tả JSON (`parameters`) và schema zod `.strict()`; `McpServer` sẽ chuyển đổi schema lần nữa và tự kiểm tham số trước khi tới ta, nên không ghi audit được lần gọi sai tham số như `AgentRunner`                                                                      |
| Xác thực        | Gọi đúng `POST /auth/login` của API đang chạy với `MCP_EMAIL` và `MCP_PASSWORD`, rồi kiểm token trả về bằng `TokenService.verifyAccessToken` (khóa JWT của chính backend). Chỉ nhận tài khoản `CUSTOMER`. `userId` và `sid` lấy từ token, dùng cho cả phiên MCP                                                                                                                       | Đi qua kiểm mật khẩu, khóa đăng nhập và trạng thái tài khoản có sẵn mà không đụng phần trong của identity hay shared kernel. Kiểm chữ ký nên `MCP_API_URL` trỏ sai cũng không đưa được `userId` của người khác. Cách `userId` cố định từ env bị loại vì không kiểm được ai đang dùng |
| Biến môi trường | `MCP_EMAIL`, `MCP_PASSWORD`, `MCP_API_URL` (mặc định `http://localhost:4000/api/v1`; `http` chỉ cho `localhost`, máy khác phải `https` vì mật khẩu đi trong yêu cầu), kiểm bằng zod trong `assistant/mcp/mcp-login.ts`. `mcp.ts` tự nạp `backend/.env` bằng `process.loadEnvFile` trước khi khởi động, vì `ConfigModule` chỉ chép vào `process.env` các biến có trong `env.schema.ts` | Chỉ process MCP cần; không thêm vào `env.schema.ts` (shared kernel)                                                                                                                                                                                                                  |
| Module Nest     | `McpModule` (gốc) = `CoreModule` + `AssistantMcpModule` (bảy công cụ, `AssistantToolRegistry`, `AssistantMcpService`, `IdentityModule`)                                                                                                                                                                                                                                               | Không nạp `GeminiClient`, controller, hàng đợi hay bot hỗ trợ                                                                                                                                                                                                                        |
| stdout          | Chỉ dành cho giao thức MCP. Log của Nest ra stderr (`StderrLogger`), mọi hàm `console.*` ghi ra stderr. Giới hạn: logger pino của `CoreModule` vẫn trỏ stdout; process này không dùng nó (không có HTTP, không provider nào inject `PinoLogger`), nên không được inject `PinoLogger` vào provider mà process MCP nạp                                                                  | Một dòng log lọt vào stdout làm hỏng JSON-RPC                                                                                                                                                                                                                                        |

### 12.2 Hành vi

- `tools/list` trả đúng `MCP_TOOL_NAMES` (`assistant/mcp/mcp-tools.ts`): `search_services`, `get_service_options`, `get_quote`, `get_my_addresses`, `get_availability`, `create_booking_draft`, `get_my_bookings`. `handoff_to_staff` và mọi công cụ thêm sau không mở cho tới khi được thêm vào danh sách này. Thiếu một công cụ trong registry thì server không khởi động.
- `inputSchema` dựng từ `parameters` của công cụ, mọi object có `additionalProperties: false`. Không công cụ nào có `userId`, `create_booking_draft` không có trường tiền hay `preferredTechnicianId`.
- `tools/call` chạy như `AgentRunner`: kiểm bằng `argsSchema` (zod `.strict()`), chạy với `userId` của phiên đăng nhập, lỗi nghiệp vụ (`AppException`) trả về dạng văn bản với `isError: true`. Lỗi khác ghi log ở stderr và chỉ trả "Lỗi hệ thống, vui lòng thử lại sau" (không lộ chi tiết).
- Client chỉ nhận `result`, đúng phần model của màn chat nhận; không nhận thẻ (thẻ lịch nháp có địa chỉ đầy đủ và nút Xác nhận, chỉ app hiển thị).
- Lệnh ghi duy nhất là lịch nháp, và lịch nháp không ghi gì. Qua MCP không đặt được lịch thật: không có thẻ, không có nút Xác nhận; khách đặt trong app. Không có công cụ thanh toán, hủy, hoàn tiền.
- Mỗi lần gọi ghi audit `assistant.tool_called`, `entityType` `assistant_mcp_session`, `entityId` là `sid` của phiên đăng nhập, `metadata` `{ tool, ok, via: 'mcp' }` (không ghi tham số hay kết quả).
- `initialize` trả tên `homecare-assistant` và `instructions` nhắc quy tắc: chỉ nêu giá có trong kết quả, lịch nháp không phải lịch đặt.
- Không có hạn mức tin hay lượt gọi model như REST: MCP không gọi Gemini, model là của client.
- Quyền được xác định một lần lúc khởi động. Mỗi lần khởi động tạo một phiên đăng nhập; phiên bị thu hồi (`mcp_closed`) khi client ngắt kết nối. Khóa tài khoản hay đổi mật khẩu trong lúc server đang chạy không dừng phiên MCP đang mở: khởi động lại client (process bị dừng đột ngột thì phiên còn tới hết `REFRESH_TOKEN_TTL_DAYS`).

### 12.3 Chạy với Claude Desktop

Cần: `pnpm infra:up`, `pnpm db:migrate`, `pnpm db:seed`, API đang chạy (`pnpm dev` hoặc `pnpm dev:backend`) và một tài khoản khách (tài khoản seed hoặc tự đăng ký).

1. Build backend: `pnpm --filter @homecare/backend build` (script `mcp` chạy `node dist/mcp.js`; build lại sau khi sửa code).
2. Ghi tài khoản vào `backend/.env` (git bỏ qua), không ghi vào file cấu hình của Claude Desktop:

   ```bash
   MCP_EMAIL=<email tài khoản khách>
   MCP_PASSWORD=<mật khẩu>
   # MCP_API_URL=http://localhost:4000/api/v1
   ```

3. Thêm vào `claude_desktop_config.json` (Windows: `%APPDATA%\Claude\claude_desktop_config.json`; macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`), sửa đường dẫn repo rồi khởi động lại Claude Desktop:

   ```json
   {
     "mcpServers": {
       "homecare": {
         "command": "cmd",
         "args": [
           "/c",
           "pnpm",
           "--silent",
           "--dir",
           "D:/duong-dan/HomeCare_SE405",
           "--filter",
           "@homecare/backend",
           "mcp"
         ]
       }
     }
   }
   ```

   Trên macOS/Linux dùng `"command": "pnpm"` và bỏ `"/c"`. `--silent` là bắt buộc: không có nó pnpm in dòng tiêu đề script ra stdout và làm hỏng giao thức. `pnpm --filter` chạy script trong `backend/` nên `backend/.env` được nạp như khi chạy API.

4. Hỏi trong Claude Desktop, ví dụ "Có dịch vụ vệ sinh nào? Báo giá dịch vụ đầu tiên" hoặc "Đơn của tôi tới đâu rồi". Log của server nằm trong log MCP của Claude Desktop (stderr).

### 12.4 Kiểm thử

- `assistant/mcp/assistant-mcp.server.spec.ts`: client MCP thật của SDK nối với server qua `InMemoryTransport` (`initialize`, `tools/list`, `tools/call`), công cụ thật với service giả: đủ bảy công cụ và đúng registry của màn chat, không mở `handoff_to_staff`, chỉ một lệnh ghi là lịch nháp, schema đóng và không có `userId`, cả bảy công cụ từ chối trường lạ, lịch nháp từ chối `userId`, trường tiền, `preferredTechnicianId`, chạy với khách của phiên, lỗi nghiệp vụ thành văn bản, lỗi hệ thống không lộ chi tiết, audit.
- `assistant/mcp/mcp-login.spec.ts` (`fetch` giả): gọi `POST /auth/login`, lấy khách từ token đã kiểm, từ chối tài khoản không phải khách, token không do backend ký, đăng nhập sai không in mật khẩu; biến môi trường bắt buộc.
- `service/assistant-mcp.service.spec.ts`: thiếu biến môi trường thì không khởi động và không gọi đăng nhập; khởi động, phục vụ `tools/list` qua client MCP và thu hồi phiên khi client ngắt.
- Không gọi model nào: MCP không dùng `AiProvider`.

## 13. Tìm chính sách bằng RAG (HC-95)

Theo ADR-0010 điểm 3: văn bản tự do (hủy, đổi lịch, thanh toán, hoàn tiền, bảo hành, cách dùng app) lấy từ `docs/policies/`, là nguồn duy nhất; giá, lịch và đơn vẫn lấy qua công cụ. Cách viết tài liệu: [docs/policies/README.md](../policies/README.md).

```mermaid
flowchart LR
  D[docs/policies/*.md] -->|pnpm assistant:index| I[PolicyIndexer]
  I -->|chia theo mục ##| E1[Gemini embedding RETRIEVAL_DOCUMENT]
  E1 --> T[(assistant_policy_chunks, vector 768)]
  Q[search_policies query] --> E2[Gemini embedding RETRIEVAL_QUERY]
  E2 -->|cosine, 4 đoạn gần nhất, điểm >= 0.6| T
  T --> R[đoạn + nguồn cho model]
```

### 13.1 Chỉ mục

- **Nguồn:** mọi file `.md` trong `docs/policies/` trừ `README.md`. Mỗi mục `## ` là một đoạn (gồm cả `###` bên trong); phần trước mục `## ` đầu tiên không được chỉ mục. Đoạn mang tên file, tiêu đề `# ` của tài liệu và tên mục (`domain/policy-document.ts`).
- **Embedding:** `gemini-embedding-001` (`AI_EMBEDDING_MODEL`, cùng khóa `AI_API_KEY`) qua REST `batchEmbedContents` bằng `fetch`, như `GeminiClient`: đoạn dùng `taskType = RETRIEVAL_DOCUMENT` và `title` = tiêu đề tài liệu, văn bản = tên mục + nội dung; câu hỏi dùng `RETRIEVAL_QUERY`. Rút còn **768 chiều** (`outputDimensionality`) để cột nhỏ; so sánh bằng cosine nên không cần chuẩn hóa độ dài. Tối đa 100 văn bản mỗi lần gọi. Lỗi như `GeminiClient`: thiếu khóa `ASSISTANT_NOT_CONFIGURED`, còn lại `ASSISTANT_UNAVAILABLE`; trả sai số vector hay sai số chiều cũng là `ASSISTANT_UNAVAILABLE`.
- **Lưu trữ:** bảng `assistant_policy_chunks` (migration `20261219100000_assistant_policy_chunks`, chỉ thêm), cột `embedding vector(768)` của pgvector. Prisma không biết kiểu này (`Unsupported("vector(768)")`), nên `PolicyRepository` đọc ghi bằng SQL thuần; migration tự `CREATE EXTENSION IF NOT EXISTS vector`. Vài chục dòng nên tìm bằng quét tuần tự, không cần chỉ mục HNSW.
- **Nạp:** `pnpm assistant:index` (build backend rồi chạy `dist/assistant-index.js`: Nest application context với `CoreModule` và `AssistantIndexModule`). Đọc tài liệu, so `content_hash` (sha256 của file, tiêu đề, mục, nội dung) với chỉ mục: giống hệt thì không gọi API và báo "Không có thay đổi"; khác thì embed lại mọi đoạn (một lần gọi) và thay cả bảng trong một transaction, nên lúc nạp bot vẫn tìm được bản cũ.
- **Hạ tầng:** Postgres phải có pgvector: `infra/docker-compose.yml` và CI đổi `postgres:16-alpine` sang `pgvector/pgvector:pg16` (cùng Postgres 16). Chạm `infra/` và `.github/`: cần 2 reviewer.

### 13.2 Công cụ `search_policies`

- Tham số `{ query }` (chuỗi 1–500 ký tự đã trim, `.strict()`): câu hỏi của khách viết lại ngắn gọn. Không đọc dữ liệu của khách nào, không dùng `userId`.
- Lấy **4 đoạn** gần nhất theo khoảng cách cosine, bỏ đoạn có độ tương đồng dưới **0.6** (`POLICY_MIN_SCORE`). Kết quả cho model: `{ passages: [{ source: "<tiêu đề>, mục \"<tên mục>\"", content }] }`; không còn đoạn nào thì `passages: []` kèm ghi chú bảo model nói chưa có thông tin và chuyển nhân viên.
- Không có thẻ: câu trả lời của bot trong ticket là văn bản thuần (`postBotMessage`), nên nguồn nằm trong câu chữ ("Nguồn: ...", quy tắc 3 của prompt).
- Mỗi lần tìm là một lần gọi embedding. Không đi qua giới hạn số lượt gọi model mỗi phút (đó là hạn mức của model chat); số lần tìm bị chặn bởi 5 vòng mỗi tin và hạn mức tin mỗi ngày. Audit như mọi công cụ (`assistant.tool_called`).
- Embedding lỗi: công cụ trả `{ error }` cho model như mọi lỗi nghiệp vụ, prompt bảo model chuyển `BOT_UNRESOLVED`.

### 13.3 Kiểm thử

- Unit: `domain/policy-document.spec.ts` (chia mục, bỏ phần mở đầu và mục rỗng, hash đổi theo file và nội dung, thiếu tiêu đề), `client/gemini-embedding.client.spec.ts` (`fetch` giả: hình dạng yêu cầu, khóa chỉ ở header, task type, chia lô 100, lỗi), `service/policy-indexer.service.spec.ts` (bỏ README và file không phải `.md`, không đổi thì không gọi API, mục bị xóa thì nạp lại, thư mục rỗng), `tools/search-policies.tool.spec.ts` (ngưỡng điểm, nguồn, không có đoạn, tham số), `service/support-bot.service.spec.ts` (bộ công cụ của điểm vào Hỗ trợ, trả lời chính sách có nguồn mà không chuyển, câu hỏi hoàn tiền chuyển `MONEY`), `domain/support-prompt.spec.ts`.
- E2E `support-bot.e2e-spec.ts`: nạp hai đoạn vào pgvector thật với embedding giả theo chủ đề, model gọi `search_policies` nhận đúng đoạn gần nhất kèm nguồn, câu hỏi lạc đề nhận `passages: []`, ticket vẫn ở `BOT`.
- **Chưa kiểm với Gemini thật:** chạy spike (mục 11) để xác nhận `gemini-embedding-001` trả 768 chiều, rồi `pnpm assistant:index` và thử vài câu hỏi thật (có trong tài liệu, gần giống, lạc đề) để chỉnh `POLICY_MIN_SCORE`.

### 13.4 Câu hỏi mở về nội dung chính sách

Tài liệu viết theo code trên `dev` (19/12). Các điểm doc và code lệch hoặc chưa có, cần chốt trước khi duyệt câu chữ:

| #   | Câu hỏi                                                                                                                                                        | Tài liệu đang ghi                                             | Ai chốt     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------- |
| 1   | Bảo hành sửa chữa 7 ngày (`luong-nghiep-vu.md`) hay 14 ngày (`REPAIR_WARRANTY_DAYS` trong seed, chưa dùng ở đâu)? Có thu 8% (`REPAIR_WARRANTY_RATE_BP`) không? | 7 ngày, làm lại miễn phí, không nói phí                       | Lead        |
| 2   | Dịch vụ thêm "Bảo hành mở rộng 14 ngày" (45.000đ, vệ sinh) bảo hành gì?                                                                                        | Không nhắc; bot sẽ chuyển nhân viên                           | Lead        |
| 3   | Phí mức khẩn (65.000đ, 140.000đ): app hiện nhưng server không cộng vào giá                                                                                     | Không nhắc                                                    | Lead, gói 2 |
| 4   | Phí kiểm tra có trừ vào giá sửa chữa khi duyệt báo giá không? Doc nói có thể trừ, code không trừ                                                               | Không trừ (theo code)                                         | Gói 1       |
| 5   | Khiếu nại trong 24 giờ chỉ có trong doc; HC-63 chưa có, hoàn tiền không kiểm hạn này                                                                           | Ghi 24 giờ, gửi qua chat hỗ trợ                               | Lead        |
| 6   | Số hotline thật (app dùng mặc định `1900 1234`), giờ làm việc, thời gian phản hồi của nhân viên                                                                | Không ghi số, chỉ chỗ bấm trong app                           | Lead        |
| 7   | App chưa có màn đăng ký, quên mật khẩu, sửa hồ sơ, sửa/xóa địa chỉ, chat hỗ trợ (HC-88, HC-89, HC-32, HC-99)                                                   | Ghi "đang được hoàn thiện"; sửa tài liệu khi các màn này xong | Gói 3       |
| 8   | Đánh giá kỹ thuật viên (HC-101), nhắc bảo trì tự động (HC-70) chưa có                                                                                          | Không nhắc                                                    | –           |
