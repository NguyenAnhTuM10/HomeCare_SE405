# HC-68 · Đo tải qua Nginx khi tăng số replica API

## Kết quả

Nginx chia đều 5.402 GET thành công qua ba lượt. Với 3 và 5 replica, chênh lệch giữa replica nhận nhiều nhất và ít nhất lần lượt là 3 và 2 request. Cả ba lượt đều đạt ngưỡng, không có lỗi hoặc lượt bị bỏ.

| Replica | GET hợp lệ | GET theo từng replica       | p50 (ms) | p95 (ms) | Max (ms) | Bằng chứng                      |
| ------: | ---------: | --------------------------- | -------: | -------: | -------: | ------------------------------- |
|       1 |      1.801 | 1.801                       |     4,27 |    11,73 | 1.112,35 | [k6](1.json) · [Grafana](1.png) |
|       3 |      1.801 | 602 / 600 / 599             |     4,96 |    10,88 |   198,38 | [k6](3.json) · [Grafana](3.png) |
|       5 |      1.800 | 360 / 360 / 361 / 360 / 359 |     4,65 |    11,48 |   101,27 | [k6](5.json) · [Grafana](5.png) |

Tải ổn định trên mỗi replica giảm từ khoảng 20 xuống 6,7 rồi 4 GET/giây. p95 chênh dưới 1 ms giữa các lượt. Lượt 1 replica có ít nhất một phản hồi trên 1 giây dù p95 đạt ngưỡng. Mỗi mức chỉ chạy một lần với cùng tải mục tiêu, nên chưa thể kết luận về công suất tối đa hay nguyên nhân của các đỉnh trễ.

Số GET theo thứ tự `ids` trong JSON k6. Grafana nhận diện replica theo IP nội bộ. Các đường gần trùng nhau khi tải ổn định, xem cột **Last** trên biểu đồ đầu tiên.

### 1 replica

![Grafana với 1 replica](1.png)

### 3 replica

![Grafana với 3 replica](3.png)

### 5 replica

![Grafana với 5 replica](5.png)

## Phương pháp

Ngày 21/12/2026, mã nguồn `46e013f`, Docker Desktop trên cùng một máy. Mỗi replica giới hạn 0,5 CPU và 384 MB, dùng chung PostgreSQL và Redis. Nginx 1.29 dùng cấu hình của dự án, chọn upstream theo `least_conn` và cập nhật DNS khi scale. Stack chỉ chạy các dịch vụ cần cho phép đo.

k6 1.2.3 đăng nhập một lần mỗi lượt bằng tài khoản seed rồi gửi 20 lượt GET `/api/v1/auth/me` mỗi giây trong 90 giây, cấp sẵn 20 VU. API chạy với `NODE_ENV=test` và `THROTTLE_DISABLED=true` trong project Docker riêng vì giới hạn mặc định 120 request/phút/IP sẽ làm sai lệch phép đo từ một nguồn. Nginx vẫn giới hạn 30 request/giây/IP.

- `me_latency` đo thời gian gửi, chờ và nhận phản hồi GET ở k6, loại trừ đăng nhập. Ngưỡng p95 dưới 300 ms.
- `me_errors` tính phản hồi khác 200 hoặc thiếu/sai `X-Served-By`. Ngưỡng dưới 1%. Mỗi replica phải phục vụ ít nhất một GET hợp lệ và k6 không được bỏ lượt.
- Prometheus thu thập mỗi 10 giây. Grafana dùng cửa sổ trượt 30 giây, ước lượng p95 từ histogram phía API. Đầu biểu đồ có thể thiếu mẫu hoặc còn ảnh hưởng của lượt trước. Dùng số k6 để so sánh toàn lượt.

## Chạy lại

Từ thư mục gốc, dùng Node.js 22 và Docker Compose v2.24.4 trở lên. Để trống cổng 3001 và 9090. Dành riêng project `hc68` cho dữ liệu thử vì script chạy migration và seed lại tài khoản.

```sh
docker build -f backend/Dockerfile --target migrator -t hc68-migrate .
docker build -f backend/Dockerfile --target runtime -t hc68-api .
node tests/load/run-scale.mjs
```

Script chờ API healthy và đủ target Prometheus trước mỗi lượt. Mở URL `dashboard` trong từng tệp `hc68-results/{1,3,5}.json` khi stack còn chạy để chụp đúng khoảng thời gian. Các URL trỏ tới Grafana cục bộ. Script trả mã khác 0 nếu vi phạm ngưỡng.

Sau khi lưu ảnh, dừng riêng stack thử nghiệm và giữ volume dữ liệu.

```sh
docker compose -p hc68 -f infra/docker-compose.yml -f infra/docker-compose.stack.yml -f tests/load/hc68.yml --profile stack --profile observability down
```
