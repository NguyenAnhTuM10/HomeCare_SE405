# HC-117 · Đặt lịch → điều phối

**20 VU hoàn thành 180/180 luồng. 50 VU hoàn thành 240/450 luồng và vi phạm ngưỡng không lỗi cả ba vòng.** Ngày 21/12/2026, Docker Desktop, image build từ `46e013f` kèm thay đổi HC-117, k6 1.2.3.

|  VU | Lượt | p50 toàn luồng (ms) | p95 toàn luồng (ms) |              Lỗi |
| --: | ---: | ------------------: | ------------------: | ---------------: |
|  20 |  180 |               1.513 |            1.863,35 |       0/180 (0%) |
|  50 |  450 |             1.712,5 |            5.997,75 | 210/450 (46,67%) |

Mỗi cột độ trễ là **trung vị của ba phân vị tương ứng** theo vòng. Chỉ các luồng thành công có mẫu độ trễ. Tỷ lệ lỗi tính trên tổng số lượt. Ở 50 VU, gần một nửa số lượt bị loại khỏi phân vị nên cần đọc p95 cùng tỷ lệ lỗi.

## Từng vòng

Các cột thời gian tính bằng ms. Mở liên kết ở cột VU để xem JSON k6.

| Vòng |                       VU | Tạo đơn p50 | Tạo đơn p95 | Toàn luồng p50 | Toàn luồng p95 |    Lỗi |
| ---: | -----------------------: | ----------: | ----------: | -------------: | -------------: | -----: |
|    1 | [20](dispatch-20-1.json) |      519,62 |    2.060,52 |        1.932,5 |       3.272,95 |   0/60 |
|    1 | [50](dispatch-50-1.json) |      599,52 |    5.888,06 |        1.712,5 |       7.473,80 | 66/150 |
|    2 | [20](dispatch-20-2.json) |      260,27 |      534,57 |        1.238,5 |       1.826,80 |   0/60 |
|    2 | [50](dispatch-50-2.json) |      418,04 |    2.235,65 |          1.527 |       2.792,30 | 52/150 |
|    3 | [20](dispatch-20-3.json) |      359,51 |      510,27 |          1.513 |       1.863,35 |   0/60 |
|    3 | [50](dispatch-50-3.json) |    1.163,61 |    5.364,42 |        2.345,5 |       5.997,75 | 92/150 |

```mermaid
xychart-beta
    title "p95 toàn luồng theo thứ tự chạy"
    x-axis ["20 VU · 1", "50 VU · 1", "20 VU · 2", "50 VU · 2", "20 VU · 3", "50 VU · 3"]
    y-axis "ms" 0 --> 8000
    bar [3273, 7474, 1827, 2792, 1863, 5998]
```

## Đối chiếu lỗi

[Prometheus](http.json) ghi nhận 422 phản hồi 201 và 201 phản hồi 500 khi POST đặt lịch. Tổng này thấp hơn 630 lần thử của k6 bảy lượt. Có 420 luồng xác nhận được lời mời. Chưa đủ dữ liệu ghép từng request để kết luận nguyên nhân phần chênh lệch.

Log mức error của POST đặt lịch có 76 lỗi chờ mở giao dịch, 124 lỗi giao dịch hết hạn và 4 lỗi đọc `id` từ `null`. Đây là số bản ghi log. Cần đối chiếu request ID và thời gian chờ kết nối, khóa DB trước khi điều chỉnh Prisma. Worker vẫn được scrape trong lúc API báo lỗi.

## Phương pháp

Ba replica API (0,5 CPU và 384 MB mỗi replica), một worker, PostgreSQL và Redis. Ba vòng 20 rồi 50 VU, nghỉ 12 giây giữa các lượt. Mỗi VU chạy ba lần liên tiếp với tài khoản khách seed chung và khóa idempotency riêng. Dữ liệu tích lũy làm danh sách điều phối dài dần. Gọi trực tiếp DNS `api`, tắt throttle API, không qua Nginx. Đây là tải ngắn trên một máy.

Tạo đơn đo HTTP POST thành công. Toàn luồng đo từ trước POST đến khi GET `/admin/dispatch` thấy lời mời PENDING đúng ID, trước khi thợ nhận đơn. Kiểm tra mỗi 500 ms nên có cả độ trễ thăm dò. Lỗi gồm phản hồi sai, ngoại lệ hoặc không xác nhận được trong 30 giây. Đăng nhập và job kiểm tra nằm ngoài phép đo.

Hai kết quả thử trước bằng image HC-68 ([20 VU](dispatch-20.json), [50 VU](dispatch-50.json)) dùng cấu hình khác và được loại khỏi bảng trên.

## Grafana

[Truy vấn dashboard](grafana.json) ghi nhận worker UP, 12 job kiểm tra `demo.ping` hoàn thành và p95 handler ước lượng 9,5 ms. Mỗi lượt gửi một job trước và một job sau tải. Lời mời đầu tiên do outbox xử lý. Job hết hạn lời mời được hẹn sau 10 phút. p95 handler dùng histogram trong 5 phút, có thể trống khi không có job chạy.

Prometheus scrape `worker:9101/metrics` mỗi 10 giây. Nhãn job BullMQ thành `exported_job` vì Prometheus dùng `job` cho tên scrape. Ảnh vòng 3 dùng giờ UTC và mở rộng cửa sổ quanh lượt đo để thấy các mẫu liền kề. Bộ đếm tích lũy từ khi khởi động.

### 20 VU

![Grafana vòng 3 ở 20 VU](20.png)

### 50 VU

![Grafana vòng 3 ở 50 VU](50.png)

## Chạy lại

Chạy từ gốc repo với Docker Compose ≥ 2.24.4, Node 22 và cổng 3001, 9090 còn trống. Dành riêng project hc117bench với volume mới vì seed ghi dữ liệu thử và runner đặt các thợ online.

```sh
dc() { docker compose -p hc117bench -f infra/docker-compose.yml -f infra/docker-compose.stack.yml -f tests/load/hc117.yml --profile stack --profile observability "$@"; }
dc build migrate api
dc up -d --no-build --wait worker grafana
dc run --rm --no-deps -T -e SEED_PASSWORD=Homecare@123 migrate pnpm db:seed
node tests/load/run-dispatch.mjs
# Sau khi xem Grafana
dc down
```

Runner ghi sáu JSON vào `hc117-results/` và trả mã khác 0 nếu có lỗi hoặc thiếu lượt. Xem [dashboard](http://localhost:3001/d/hc117-worker) trước khi dừng stack. Lệnh down giữ volume.
