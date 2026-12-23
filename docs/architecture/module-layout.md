# Cách đặt file trong một module backend

> Áp dụng cho **module mới** và module đã chuyển (`catalog`, `booking`, `resale`). Module cũ (`identity`, `realtime`) giữ nguyên cho đến khi chủ module muốn chuyển. Không bắt ai sửa code đang chạy.

Mỗi module trong `backend/src/modules/<tên>/` chia thư mục theo layer, giống Spring Boot. Đối chiếu từng khái niệm với Spring và một luồng mẫu từ request tới DB: [`java-nest.md`](java-nest.md). **Chỉ tạo thư mục khi có file.** File test `*.spec.ts` đặt cạnh file nó test.

```
modules/booking/
├── booking.module.ts      khai báo module (giống @Configuration)
├── index.ts               cửa công khai: module khác CHỈ import từ đây
├── controller/            HTTP (giống @RestController)
├── dto/                   vỏ createZodDto(schema ở packages/shared)
├── service/               use case (giống @Service + @Transactional)
├── domain/                quy tắc nghiệp vụ thuần: bảng trạng thái, policy
├── repository/            truy vấn DB (giống @Repository)
├── mapper/                row DB → response
├── client/                gọi module khác qua index.ts của nó, hoặc dịch vụ bên ngoài (giống Feign client)
├── tools/                 (chỉ module assistant) công cụ của agent AI
├── listener/              nghe sự kiện outbox, chạy ở worker (giống @EventListener)
└── processor/             job nền BullMQ, chạy ở worker (giống @Scheduled/@Async)
```

## Mỗi layer làm gì

| Layer         | Được làm                                                                                                                           | Không được làm                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `controller/` | Đọc request, khai báo quyền, lấy người gọi bằng `@CurrentUser()`, gọi **một** hàm service                                          | Gọi Prisma/repository, viết `if` nghiệp vụ |
| `service/`    | Mở `prisma.$transaction`, gọi `domain/` kiểm tra, gọi `repository/` lưu, ghi audit + outbox                                        | Viết câu truy vấn Prisma                   |
| `domain/`     | Hàm thuần: bảng chuyển trạng thái, điều kiện, tính toán. Unit test không cần DB                                                    | Import `@nestjs/*`, Prisma, Redis          |
| `repository/` | Câu truy vấn Prisma; mọi hàm nhận `tx?: DbClient` cuối cùng                                                                        | Ném lỗi nghiệp vụ, biết về HTTP            |
| `mapper/`     | Chuyển row thành object trả cho app                                                                                                | Truy vấn, quyết định nghiệp vụ             |
| `client/`     | Gọi service của module khác qua `index.ts`; khi module kia chưa có thì làm port + adapter tạm; gọi API bên ngoài (ví dụ Expo Push) | Đọc bảng của module khác                   |
| `tools/`      | Chỉ ở assistant: công cụ của agent, lớp mỏng, kiểm tham số bằng zod `.strict()`, gọi module khác qua `index.ts`, dựng thẻ          | Ghi dữ liệu, nhận `userId` từ model        |

Luồng gọi một chiều: `controller → service → (domain, repository, client) → Prisma`.

## Transaction

Trong `service/` của `booking`, `catalog` và `resale`, `pnpm lint` dùng ESLint để chặn các lệnh như `tx.booking.update()`, `prisma.booking.findUnique()` và `this.prisma.repairQuote.findFirst()`. Chuyển truy vấn bảng vào `repository/`, giữ `$transaction` ở service. Luật bỏ qua `*.spec.ts` và `*.test.ts`.

ESLint chỉ kiểm tra cú pháp và tên biến. Khi review vẫn cần kiểm tra biến đặt tên khác như `db`, truy cập bằng `tx['booking']`, biểu thức `(tx ?? this.prisma)` và SQL thô.

Nest không có `@Transactional`. Service mở transaction và truyền `tx` xuống:

```ts
// service/booking.service.ts
return this.prisma.$transaction(async (tx) => {
  const booking = await this.bookings.findOwnedById(id, user.id, tx);
  if (!booking) throw AppException.notFound('Không tìm thấy lịch đặt');
  assertTransition(booking, 'CANCELLED', actor, ctx); // domain/
  await this.bookings.updateStatusIfVersion(id, booking.version, 'CANCELLED', tx); // repository/
  await this.audit.record({ action: 'booking.cancelled', entityType: 'booking', entityId: id }, tx);
  await this.outbox.enqueue(tx, {
    type: 'booking.status_changed',
    aggregateType: 'booking',
    aggregateId: id,
    payload,
  });
});
```

## Bảo mật: bắt buộc cho mọi route

1. **Mỗi route khai báo đúng một quyền**: `@Public()` (không cần đăng nhập — phải thêm vào danh sách `PUBLIC_ROUTES`), `@Authenticated()` (mọi vai trò đã đăng nhập) hoặc `@Roles('CUSTOMER' | 'TECHNICIAN' | 'ADMIN')`. Thiếu khai báo → server trả 403 và test kiểm kê route báo đỏ.
2. **Dữ liệu thuộc người dùng chỉ đọc qua hàm có chủ sở hữu**: `repository.findOwnedById(id, userId)`. Không phải của mình → **404** (không phải 403), để không dò được id. Mỗi route có id cần một e2e "người khác truy cập → 404".
3. **POST tạo tiền** (đặt lịch, tạo thanh toán) gắn `@Idempotent('<scope>')`: client gửi header `Idempotency-Key`; gửi lại cùng key thì nhận lại kết quả cũ, không tạo bản ghi thứ hai.
4. Client chỉ gửi id; giá, trạng thái, chủ sở hữu do server quyết định. Input qua zod `.strict()`.

## Design pattern

Dùng design pattern GoF thì gắn comment `// [GoF: <Tên>] <một câu vì sao>` ngay tại chỗ và thêm một dòng vào bảng trong [`design-patterns.md`](design-patterns.md) trong cùng PR. Tìm lại bằng `grep -rn "\[GoF:" backend/src`.

## Thêm một module mới

1. Tạo thư mục theo cây trên (chỉ thư mục cần dùng), `<tên>.module.ts`, `index.ts`.
2. Schema Prisma ở `backend/prisma/schema/<tên>.prisma`; zod + kiểu dữ liệu ở `packages/shared/src/<tên>.ts`.
3. Thêm module vào `app.module.ts` (và `worker.module.ts` nếu có `listener/` hoặc `processor/`).
4. e2e ở `backend/test/<tên>.e2e-spec.ts`, có ca 401/403/404 (người khác).

Ví dụ đầy đủ: `modules/catalog` (controller → service → repository + mapper + policy).
