# Sổ tay design pattern (GoF) của HomeCare

Mục đích: tổng hợp các design pattern đã áp dụng trong project để làm báo cáo và trả lời khi bảo vệ.
Chỉ ghi pattern có bằng chứng trong code; mỗi dòng trỏ tới file:dòng cụ thể (số dòng tính tại thời điểm viết, nếu file đổi thì cập nhật lại).

Tìm trong code các chỗ đã gắn thẻ:

```bash
grep -rn "\[GoF:" backend/src
```

Lưu ý: thẻ `[GoF: ...]` hiện chỉ gắn trong code gói 1 (catalog/booking/infra queue). Các pattern nằm ở module gói khác hoặc shared kernel (`common/`, `app.module.ts`) chỉ được liệt kê ở đây, chưa gắn thẻ trong code (chủ sở hữu từng gói tự gắn nếu muốn).

## 1. Pattern GoF đang dùng

| Pattern | Nhóm GoF | File:dòng | Dùng để làm gì | Vì sao chọn | Ticket |
|---|---|---|---|---|---|
| Strategy | Behavioral | [`quote.calculator.ts:132-143`](../../backend/src/modules/catalog/domain/quote.calculator.ts#L132-L143) (`serviceAmountStrategies`; strategy: [`cleaningServiceAmount:85`](../../backend/src/modules/catalog/domain/quote.calculator.ts#L85), [`repairServiceAmount:114`](../../backend/src/modules/catalog/domain/quote.calculator.ts#L114); context: [`computeQuote:194`](../../backend/src/modules/catalog/domain/quote.calculator.ts#L194)) | Mỗi nhóm dịch vụ một hàm tính tiền dịch vụ G (map nhóm -> hàm) | Thêm nhóm dịch vụ chỉ thêm một hàm và một dòng map, không sửa `computeQuote` | HC-29 (gói 1) |
| Template Method | Behavioral | [`idempotent-processor.ts:23-41`](../../backend/src/infra/queue/idempotent-processor.ts#L23-L41) (khung `process`:41, bước abstract `handle`:38) | Khung xử lý job cố định (validate, chạy, log/metric, ném lỗi để retry), lớp con chỉ viết `handle` | Mọi job giống nhau ở phần xung quanh, lớp con không thể quên validate hay đo metric | HC-86 (gói 1) |
| Facade | Structural | [`catalog/index.ts:8-12`](../../backend/src/modules/catalog/index.ts#L8-L12) cùng `CatalogService` | Module khác chỉ gọi catalog qua một cửa (`CatalogService`), không biết repository/domain/mapper bên trong | Giữ ranh giới module (luật 1 trong CLAUDE.md, ESLint kiểm tra) và một công thức báo giá cho mọi kênh | gói 1 (HC-29) |
| Observer | Behavioral | Bên phát: [`outbox.relay.ts:60`](../../backend/src/common/outbox/outbox.relay.ts#L60) (`emitAsync`). Bên nghe, ví dụ: [`technician-dispatch-events.handler.ts:19`](../../backend/src/modules/technician/technician-dispatch-events.handler.ts#L19) và `:24` (`@OnEvent`) | Phát sự kiện nghiệp vụ, các module quan tâm tự đăng ký nghe | Bên phát không biết bên nghe nên các module không phụ thuộc trực tiếp nhau | shared kernel / gói 2 |
| Adapter | Structural | [`redis-io.adapter.ts:32`](../../backend/src/modules/realtime/redis-io.adapter.ts#L32) (`RedisIoAdapter extends IoAdapter`) | Nối Socket.IO với Redis pub/sub để phòng (room) dùng chung giữa các replica API | Giữ API replica stateless (luật 6 trong CLAUDE.md) mà không sửa gateway | gói 3 |
| Chain of Responsibility | Behavioral | [`app.module.ts:54-56`](../../backend/src/app.module.ts#L54-L56) (`APP_GUARD`: Throttler -> JwtAuth -> Roles) | Mỗi guard làm một việc theo thứ tự, guard nào chặn thì request dừng tại đó | Tách rate limit, xác thực, phân quyền thành các mắt xích độc lập (luật 3 trong CLAUDE.md) | shared kernel |
| Proxy (gần với) | Structural | [`idempotency.interceptor.ts:46`](../../backend/src/common/http/idempotency/idempotency.interceptor.ts#L46) (nhánh replay:111) | Bọc handler của route `@Idempotent`: gửi lại cùng `Idempotency-Key` thì trả kết quả cũ, không chạy handler lần nữa | Không tạo bản ghi/tiền hai lần. Ghi "gần với" vì đây là interceptor của Nest chứ không phải lớp proxy cùng interface với đối tượng thật | shared kernel |

## 2. Pattern KHÔNG thuộc GoF (kiến trúc / enterprise)

| Pattern | File | Dùng để làm gì | Vì sao chọn | Ticket |
|---|---|---|---|---|
| Repository | [`catalog.repository.ts`](../../backend/src/modules/catalog/repository/catalog.repository.ts), [`booking.repository.ts`](../../backend/src/modules/booking/repository/booking.repository.ts) | Nơi DUY NHẤT dùng `PrismaService` của module | Tách truy vấn khỏi nghiệp vụ, dễ test, không query bảng module khác | HC-29, HC-18 |
| DTO | [`catalog.dto.ts`](../../backend/src/modules/catalog/dto/catalog.dto.ts) (`createZodDto`) | Kiểu dữ liệu vào/ra của HTTP, sinh từ schema zod trong `packages/shared` | Một nguồn schema cho server và app, `.strict()` chặn trường lạ | HC-29 |
| Mapper | [`catalog.mapper.ts`](../../backend/src/modules/catalog/mapper/catalog.mapper.ts) | Đổi dòng DB sang response, hàm thuần | Response không lộ cấu trúc DB, test không cần DB | HC-29 |
| Policy | [`catalog.policy.ts`](../../backend/src/modules/catalog/domain/catalog.policy.ts) | Luật nghiệp vụ thuần (ví dụ `isVoucherRedeemable`) | Một luật một chỗ, tái sử dụng ở `quote.calculator.ts` | HC-29 |
| Transactional Outbox | [`outbox.service.ts`](../../backend/src/common/outbox/outbox.service.ts), [`outbox.relay.ts`](../../backend/src/common/outbox/outbox.relay.ts) | Ghi sự kiện cùng transaction với thay đổi dữ liệu, relay phát sau | Không mất/không phát nhầm sự kiện (luật 5 trong CLAUDE.md) | shared kernel |
| Pure domain function | [`quote.calculator.ts`](../../backend/src/modules/catalog/domain/quote.calculator.ts) | Công thức báo giá thuần, không DB, không Nest, `now` truyền vào | Unit test không cần framework, cùng input cùng kết quả | HC-29 |
| State machine dạng bảng | [`booking.state.ts:148`](../../backend/src/modules/booking/domain/booking.state.ts#L148) (`transitionRules`), [`assertTransition:242`](../../backend/src/modules/booking/domain/booking.state.ts#L242) | Luật chuyển trạng thái booking là dữ liệu (mảng) + hàm guard | KHÔNG phải GoF State (GoF State là mỗi trạng thái một class). Chọn bảng vì luật nằm một chỗ, đối chiếu spec dễ, unit test duyệt cả bảng | HC-18 |

## 3. 16 pattern GoF chưa dùng

Ghi nhận để khi bảo vệ trả lời được "vì sao không dùng" hoặc "dùng nhầm tên".

**Creational (5):** Abstract Factory, Builder, Factory Method, Prototype, Singleton.
- Singleton: provider Nest mặc định chỉ có một instance do DI container quản lý. Đây KHÔNG phải GoF Singleton tự cài (không có lớp tự giữ instance tĩnh), nên không tính.
- Abstract Factory, Builder, Factory Method, Prototype: chưa có chỗ nào cần.

**Structural (4):** Bridge, Composite, Decorator, Flyweight.
- Decorator: `@Public()`, `@Roles()` là decorator của TypeScript (gắn metadata cho route), KHÔNG phải GoF Decorator (bọc đối tượng cùng interface để thêm hành vi).
- Bridge, Composite, Flyweight: chưa có chỗ nào cần.

**Behavioral (7):** Command, Interpreter, Iterator, Mediator, Memento, State, Visitor.
- State: chưa dùng. State machine của booking là dạng bảng luật, xem mục 2.
- Command, Interpreter, Iterator, Mediator, Memento, Visitor: chưa có chỗ nào cần.

## 4. Quy ước

- Khi dùng một pattern GoF, gắn ngay tại chỗ comment `// [GoF: <Tên>] <một câu vì sao>`, và thêm một dòng vào bảng mục 1 trong cùng PR.
- Pattern không thuộc GoF thì thêm vào bảng mục 2, không dùng thẻ `[GoF: ...]`.
- Chỉ ghi khi bằng chứng trong code khớp với định nghĩa pattern; nếu chỉ "gần với" thì ghi rõ như dòng Proxy ở trên.
