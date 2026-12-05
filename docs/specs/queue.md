# Spec: Hàng đợi job dùng chung — BullMQ trên Redis (HC-86)

- Module: `infra/queue` (shared kernel) · Người phụ trách: Lead · Trạng thái: **Nháp**
- **Shared kernel: thay đổi cần 2 reviewer** (`backend/src/infra/queue`, `common/core.module.ts`, `worker.module.ts`).
- Liên quan: nền cho HC-36 (giao dịch hết hạn 15 phút), HC-56 (offer hết hạn), HC-57 (tự xác nhận sau 24 giờ), HC-63 (SLA khiếu nại), HC-70 (nhắc bảo trì định kỳ); [ADR-0006](../adr/0006-transactional-outbox.md)
- Code: `backend/src/infra/queue`, ví dụ `backend/src/modules/queue-demo`, test `backend/test/queue.e2e-spec.ts`

## 1. Mục tiêu

Module nghiệp vụ chỉ cần khai báo **queue** và **processor** của mình; kết nối Redis, retry, validate payload, log, metric và việc "chỉ worker mới chạy job" do kernel lo.

**Xong khi:** có helper tạo queue + processor có retry; job chạy lại không tạo kết quả trùng; ví dụ `demo.ping` chạy trong `pnpm stack:up` (3 replica API) mà chỉ worker xử lý job.

## 2. Thành phần

| Thành phần                               | Vai trò                                                                                                                                         |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `QueueModule.forRoot()`                  | Đã nằm trong `CoreModule` (cả `api` và `worker`). Tạo kết nối ioredis riêng cho BullMQ (`maxRetriesPerRequest: null`), đóng khi tắt app.        |
| `QueueModule.registerQueue({ name })`    | Đăng ký một `Queue` (phía producer). Inject bằng `@InjectQueue(name)`. Mặc định: `attempts = QUEUE_DEFAULT_ATTEMPTS` (5), backoff mũ từ 1 giây. |
| `defineJob({ queueName, name, schema })` | Hợp đồng của một loại job, dùng chung cho producer và processor.                                                                                |
| `enqueue(queue, job, data, { jobId })`   | Validate `data` bằng zod rồi thêm job. **`jobId` bắt buộc.**                                                                                    |
| `IdempotentProcessor<TSchema>`           | Template method: validate payload, log, metric; lỗi ném lại để BullMQ retry. Lớp con chỉ viết `handle`.                                         |
| `WorkerHost`                             | Tìm mọi provider kế thừa `IdempotentProcessor` và chạy `Worker` cho mỗi cái, **chỉ khi `APP_ROLE=worker`**.                                     |

Biến môi trường (`env.schema.ts`): `QUEUE_PREFIX` (mặc định `homecare`, tiền tố khóa Redis), `QUEUE_DEFAULT_ATTEMPTS` (mặc định 5). Không có secret mới; dùng `REDIS_URL` sẵn có. `/health/ready` có thêm chỉ báo `queue`.

## 3. Cách module nghiệp vụ dùng (ví dụ HC-36: hết hạn giao dịch)

```ts
// payments/payment-expire.job.ts
export const PAYMENT_QUEUE = 'payments';
export const PAYMENT_EXPIRE = defineJob({
  queueName: PAYMENT_QUEUE,
  name: 'payment.expire',
  schema: z.object({ paymentId: z.uuid() }).strict(),
});

// payments/payment-expire.processor.ts  (provider của PaymentsModule)
@Injectable()
export class PaymentExpireProcessor extends IdempotentProcessor<typeof PAYMENT_EXPIRE.schema> {
  readonly queueName = PAYMENT_QUEUE;
  readonly schema = PAYMENT_EXPIRE.schema;

  constructor(private readonly payments: PaymentsService) {
    super();
  }

  protected async handle({ paymentId }: { paymentId: string }): Promise<void> {
    // Idempotent: chỉ đổi PENDING -> EXPIRED, nếu đã khác thì không làm gì.
    await this.payments.expireIfPending(paymentId);
  }
}

// payments/payments.module.ts
@Module({
  imports: [QueueModule.registerQueue({ name: PAYMENT_QUEUE })],
  providers: [PaymentsService, PaymentExpireProcessor],
})
export class PaymentsModule {}

// payments.service.ts: lúc tạo giao dịch (API hoặc worker đều enqueue được)
await enqueue(
  this.queue, // @InjectQueue(PAYMENT_QUEUE) private readonly queue: Queue
  PAYMENT_EXPIRE,
  { paymentId },
  { jobId: jobIdOf('payment.expire', paymentId), delay: 15 * 60_000 },
);
```

Sau đó thêm `PaymentsModule` vào `imports` của `WorkerModule` (đã có trong `AppModule` vì có API). Không cần đăng ký processor ở đâu khác: `WorkerHost` tự tìm.

Nếu enqueue nằm trong một giao dịch DB thì vẫn theo ADR-0006: ghi sự kiện outbox trong transaction, rồi handler của outbox mới gọi `enqueue` (hoặc enqueue sau khi commit). Không enqueue trước khi commit, vì job có thể chạy trước khi dữ liệu tồn tại.

## 4. Quy ước

- **`jobId` xác định.** Dựng từ khóa nghiệp vụ bằng `jobIdOf('payment.expire', paymentId)`. Thêm job trùng `jobId` là no-op nên gọi `enqueue` hai lần an toàn. BullMQ cấm `jobId` là số nguyên và có dấu `:` (trừ đúng 3 phần), nên `jobIdOf` nối bằng `.` và từ chối `:`. Job xong được giữ 24 giờ (thất bại 7 ngày) để lần enqueue muộn vẫn bị bỏ qua; sau đó cùng `jobId` có thể được thêm lại, vì vậy **không dựa vào `jobId` làm lớp bảo vệ duy nhất**.
- **`handle` phải idempotent.** BullMQ giao job ít nhất một lần (worker sập sau khi làm xong nhưng trước khi ack thì job chạy lại). Kiểm tra trạng thái nghiệp vụ trước khi làm ("chỉ hết hạn nếu còn PENDING"), tốt nhất trong cùng transaction với thay đổi. Đổi trạng thái vẫn theo `<module>.state.ts`, ghi audit và outbox như quy tắc 5 trong `CLAUDE.md`.
- **Retry.** Lỗi ném ra từ `handle` được thử lại theo `attempts`/`backoff` của queue (mặc định 5 lần, mũ từ 1 giây); override bằng `defaultJobOptions` ở `registerQueue` hoặc theo từng job ở `enqueue`. Payload sai schema ném `UnrecoverableError`: fail ngay, không retry. Lỗi nghiệp vụ không cần thử lại thì tự ném `UnrecoverableError` từ `handle`.
- **Chỉ worker xử lý.** Ở role `api` không có `Worker` nào, chỉ có `Queue` để enqueue; số replica API không ảnh hưởng số lần job chạy. Nhiều replica worker thì BullMQ chia job, mỗi job một nơi tại một thời điểm.
- **Một processor cho mỗi queue**, `concurrency` mặc định 5 (ghi đè bằng `readonly concurrency`).
- **Quan sát.** Log có `jobId`, `job`, `attempt`. Metric Prometheus `queue_jobs_total{queue,job,outcome}` (`completed | failed | invalid`) và `queue_job_duration_seconds{queue,job}`, scrape ở `/metrics` như các metric khác.
- Tên queue không chứa `:`. Mỗi queue đặt tên theo module sở hữu (`payments`, `dispatch`...).
- Ngoài phạm vi: Bull Board/UI, chuyển `OutboxRelay` sang BullMQ, processor nghiệp vụ thật (thuộc từng ticket HC-36/56/57/63/70).

## 5. Ví dụ và cách kiểm tra

`modules/queue-demo`: queue `demo`, job `demo.ping`, `DemoPingProcessor` ghi log, endpoint `POST /api/v1/admin/queue/demo-ping` (`@Roles('ADMIN')`, trả `202 { jobId }`). Body `{ "key": "<chuỗi bất kỳ>", "message"?: "..." }`, cùng `key` chỉ tạo một job.

Kiểm trong stack 3 replica API:

1. `pnpm stack:up`, đăng nhập tài khoản admin (seed) để lấy access token.
2. Gọi `POST http://localhost:8080/api/v1/admin/queue/demo-ping` với `Authorization: Bearer <token>` và body `{"key":"k1"}` nhiều lần (qua Nginx, các replica API khác nhau trả lời).
3. `docker compose logs worker` có đúng **một** dòng `demo.ping handled` cho `key` đó; log các container `api` không có dòng nào như vậy.
4. Metric: `queue_jobs_total{queue="demo",outcome="completed"}` tăng ở worker, không tăng ở API.

Test tự động: `pnpm test:e2e` (`backend/test/queue.e2e-spec.ts`, cần Redis): role `api` không có worker; retry rồi thành công; enqueue trùng `jobId` chỉ chạy một lần; payload sai schema fail ngay không retry; job lỗi không làm sập worker; endpoint 401/403/202.
