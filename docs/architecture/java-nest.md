# Đọc backend HomeCare khi đã biết Java Spring

Backend chia tầng như Spring Boot. Trang này chỉ ra tên gọi tương ứng, đường đi của một request, và những chỗ NestJS **khác** Spring. Quy ước đặt file: [`module-layout.md`](module-layout.md).

## 1. Bảng đối chiếu

| Spring                                  | NestJS ở dự án này                                          | Xem ví dụ                                                                                            |
| --------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `@RestController`, `@PostMapping`       | `@Controller`, `@Post`                                      | [`resale-chat.controller.ts`](../../backend/src/modules/resale/controller/resale-chat.controller.ts) |
| `@Service`                              | `@Injectable()` trong `service/`                            | [`resale-offer.service.ts`](../../backend/src/modules/resale/service/resale-offer.service.ts)        |
| `@Repository`, JPA                      | `@Injectable()` trong `repository/`, dùng Prisma            | [`resale-chat.repository.ts`](../../backend/src/modules/resale/repository/resale-chat.repository.ts) |
| Lớp chuyển Entity → DTO                 | hàm thường trong `mapper/`                                  | [`resale-chat.mapper.ts`](../../backend/src/modules/resale/mapper/resale-chat.mapper.ts)             |
| Inject qua constructor                  | giống hệt: `constructor(private readonly offers: …Service)` | mọi class ở trên                                                                                     |
| `@Configuration`, danh sách bean        | `@Module({ providers, controllers, imports, exports })`     | [`resale.module.ts`](../../backend/src/modules/resale/resale.module.ts)                              |
| Inject theo interface                   | inject theo **token** (class hoặc `Symbol` với `@Inject`)   | [`owned-address.port.ts`](../../backend/src/modules/booking/client/owned-address.port.ts)            |
| Spring Security filter, `@PreAuthorize` | guard toàn cục, `@Roles('CUSTOMER')`                        | [`app.module.ts`](../../backend/src/app.module.ts)                                                   |
| `@Valid` với Bean Validation            | pipe zod, DTO sinh từ schema ở `packages/shared`            | [`resale-chat.dto.ts`](../../backend/src/modules/resale/dto/resale-chat.dto.ts)                      |
| `@ControllerAdvice`                     | một exception filter cho cả server                          | [`all-exceptions.filter.ts`](../../backend/src/common/http/all-exceptions.filter.ts)                 |
| AOP `@Around`                           | interceptor                                                 | [`idempotency.interceptor.ts`](../../backend/src/common/http/idempotency/idempotency.interceptor.ts) |
| `@Transactional`                        | **không có**; service tự mở `$transaction` và truyền `tx`   | [`resale-offer.service.ts`](../../backend/src/modules/resale/service/resale-offer.service.ts)        |
| `@TransactionalEventListener`           | bảng outbox + `@OnEvent` chạy ở worker                      | [`offer-events.listener.ts`](../../backend/src/modules/resale/listener/offer-events.listener.ts)     |

## 2. Luồng mẫu: người bán đồng ý giá

`POST /api/v1/resale/offers/:id/accept`. Chọn luồng này vì đi qua đủ các tầng.

```mermaid
sequenceDiagram
  autonumber
  participant App as App người bán
  participant Pipe as Guard và pipe
  participant C as ResaleChatController.accept
  participant S as ResaleOfferService.answer
  participant R as Repository
  participant DB as PostgreSQL
  participant W as Worker: OfferEventsListener
  App->>Pipe: POST kèm access token
  Pipe->>C: đã đăng nhập, đúng vai trò, id là UUID
  C->>S: answer(user.id, offerId, true)
  S->>DB: mở giao dịch, có biến tx
  S->>R: khóa người dùng, khóa tin, đọc lại đề nghị (đều truyền tx)
  Note over S: assertAnswerable: luật ở domain/, sai thì ném AppException
  S->>R: ghi ACCEPTED và một dòng outbox (cùng tx)
  Note over S: toOffer (mapper) chạy trong giao dịch
  S->>DB: commit
  S-->>App: trả DTO → 200
  W->>DB: đọc outbox sau commit
  W-->>App: socket báo cho người mua và người bán
```

| Bước       | Dữ liệu ở dạng gì                          | Nằm ở đâu                                       |
| ---------- | ------------------------------------------ | ----------------------------------------------- |
| Vào        | chuỗi `id` trên URL, token ở header        | guard gắn `req.user`, `@CurrentUser()` lấy ra   |
| Controller | `user.id`, `offerId`                       | chỉ chuyển tiếp, không có `if`                  |
| Service    | hàng DB `ResaleOffer`                      | quyết định nghiệp vụ, mở giao dịch              |
| Domain     | vài trường cần cho luật                    | hàm thuần `assertAnswerable`, test không cần DB |
| Repository | câu truy vấn Prisma                        | không ném lỗi nghiệp vụ                         |
| Mapper     | hàng DB → `ResaleOffer` của hợp đồng chung | `toOffer`, bỏ mã người dùng của bên kia         |
| Ra         | JSON, hoặc `{ code, message }` khi lỗi     | filter toàn cục đổi mọi lỗi về một dạng         |

Khi sai: không phải đề nghị của mình → 404; người bán bị khóa mục đồ cũ → 403; tin đã ẩn, đổi giá hoặc đề nghị đã trả lời → 409 `RESALE_OFFER_INVALID`. Service chỉ `throw`, không nơi nào tự viết response lỗi.

Trả lời HTTP và tin socket cùng phát sinh sau commit, **không bảo đảm** cái nào tới trước.

## 3. Chỗ người biết Java hay hiểu sai

1. **Giao dịch không tự lan truyền.** Spring gắn giao dịch vào luồng chạy, hàm con tự tham gia. Ở đây hàm con chỉ tham gia khi được truyền `tx`. Quên truyền là câu lệnh chạy trên kết nối khác, ngoài giao dịch, và không thấy dữ liệu chưa commit.
2. **`@Injectable()` chưa đủ.** Nest không quét package. Class phải có tên trong `providers` của module, và module khác muốn dùng thì phải nằm trong `exports`.
3. **Interface biến mất khi chạy.** TypeScript xóa interface lúc biên dịch nên không inject theo interface được, phải dùng token.
4. **Singleton, và chỉ có một luồng.** Provider mặc định là singleton như Spring. Node xử lý nhiều request xen kẽ trên một luồng, nên không được cất người dùng hay `tx` vào field của class.
5. **Tự gọi hàm trong cùng class không có bẫy.** Spring gọi `this.method()` thì bỏ qua proxy, `@Transactional` mất tác dụng. Ở đây không có proxy, chỉ cần truyền `tx`.
6. **Guard chạy trước pipe.** Chưa đăng nhập thì nhận 401 dù dữ liệu gửi lên cũng sai.
7. **API và worker là hai tiến trình.** Listener và processor chỉ chạy ở worker, có bộ provider riêng (`ResaleWorkerModule`). Sự kiện có thể giao lại nên listener phải chạy lặp được mà không sai.

## 4. Muốn lần theo một API bất kỳ

1. Tìm đường dẫn trong `controller/`; dòng "Đường đi" ở đầu file cho biết service nhận việc.
2. Mở hàm service: phần trong `$transaction` là những gì được ghi cùng lúc.
3. Luật nằm ở `domain/`, câu truy vấn ở `repository/`, dạng dữ liệu trả về ở `mapper/`.
4. Có `outbox.enqueue(...)` thì tìm tên sự kiện trong `listener/` để biết việc gì xảy ra tiếp theo.
