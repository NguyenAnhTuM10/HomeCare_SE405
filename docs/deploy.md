# Triển khai HomeCare

Staging lấy từ nhánh `dev` và production lấy từ `main`. Mỗi môi trường dùng một máy chủ, cơ sở dữ liệu và bộ secret riêng. Caddy cấp và gia hạn chứng chỉ HTTPS, chuyển yêu cầu qua Unix socket tới Nginx. Nginx phân phối yêu cầu tới các replica API. Worker, Postgres, Redis và kho ảnh nằm trong stack Compose.

[CI](../.github/workflows/ci.yml) kiểm thử và đẩy ba image lên GHCR với tag `sha-<7 ký tự>`. Khi bật triển khai, CI gọi [CD](../.github/workflows/cd.yml) ngay trong lượt chạy đó. CD SSH tới máy chủ, xác nhận commit vẫn là đầu nhánh và dùng đúng ba image đã build. Compose chờ migration hoàn tất trước khi tạo các API replica mới.

## Chuẩn bị staging

1. Cấp máy chủ Linux có Bash, Git, Docker Engine và Docker Compose v2.24.4 trở lên. Tạo tài khoản SSH chuyên dùng, cấp quyền Docker và cho phép đọc repo. Clone repo vào `/opt/homecare` dưới tài khoản này. Nếu repo riêng tư, dùng deploy key chỉ đọc.
2. Trỏ bản ghi DNS `A` hoặc `AAAA` của tên miền staging về IP máy chủ. Mở TCP 80 và 443 để cấp chứng chỉ và phục vụ HTTPS. Cho GitHub Actions kết nối SSH vào máy chủ. Nếu dùng HTTP/3, mở thêm UDP 443. Giữ bản ghi ở chế độ DNS-only nếu dùng Cloudflare.
3. Tạo cặp khóa riêng cho GitHub Actions đăng nhập SSH. Đưa khóa công khai vào `authorized_keys` của tài khoản deploy. Lấy SHA256 fingerprint của khóa máy chủ qua phiên quản trị đã xác thực và đối chiếu với khóa mà SSH action sẽ sử dụng.
4. Chuẩn bị SMTP thật và một địa chỉ người gửi đã xác thực. Triển khai [cổng thanh toán thử](../payment-sandbox/README.md) tại một URL HTTPS có thể mở từ điện thoại. Đặt `SANDBOX_IPN_URL=https://<DOMAIN>/api/v1/payments/vnpay/ipn` và dùng cùng mã merchant, khóa ký với API staging.

## Cấu hình GitHub

Trong **Settings → Environments → staging**, giữ chính sách chỉ cho phép nhánh `dev`. Điền các giá trị sau cho môi trường này. Production dùng các giá trị riêng và được duyệt theo quy định của môi trường `production`.

| Secrets                  | Giá trị                                                                |
| ------------------------ | ---------------------------------------------------------------------- |
| `SSH_HOST`               | Tên máy hoặc địa chỉ IP                                                |
| `SSH_USER`               | Tài khoản deploy                                                       |
| `SSH_PRIVATE_KEY`        | Khóa riêng của GitHub Actions                                          |
| `SSH_HOST_FINGERPRINT`   | Fingerprint máy chủ đã đối chiếu, dạng `SHA256:…`                      |
| `JWT_ACCESS_SECRET`      | Khóa riêng cho môi trường, tối thiểu 32 ký tự                          |
| `POSTGRES_PASSWORD`      | Ít nhất 32 ký tự hex, ví dụ sinh bằng `openssl rand -hex 32`           |
| `MINIO_ROOT_PASSWORD`    | Mật khẩu kho ảnh                                                       |
| `GRAFANA_ADMIN_PASSWORD` | Mật khẩu Grafana                                                       |
| `VNPAY_HASH_SECRET`      | Khóa ký của cổng đang chọn (xem `VNPAY_PROVIDER`)                      |
| `EXPO_ACCESS_TOKEN`      | Token Expo dùng để worker gửi push khi bật enhanced push security      |
| `SMTP_URL`               | URL đăng nhập dịch vụ SMTP, percent-encode phần mật khẩu               |
| `SEED_PASSWORD`          | Chỉ staging: mật khẩu chung của tài khoản mẫu, từ 8 ký tự có chữ và số |
| `AI_API_KEY`             | Tùy chọn: khóa Gemini của trợ lý AI. Để trống thì trợ lý tắt           |

| Variables            | Giá trị                                                          |
| -------------------- | ---------------------------------------------------------------- |
| `DOMAIN`             | Tên miền staging, chỉ hostname                                   |
| `ACME_EMAIL`         | Email dùng khi đăng ký ACME                                      |
| `MINIO_ROOT_USER`    | Tài khoản kho ảnh                                                |
| `VNPAY_PROVIDER`     | `mock-vnpay` (mặc định khi bỏ trống) hoặc `vnpay`                |
| `VNPAY_TMN_CODE`     | Mã merchant của cổng đang chọn                                   |
| `VNPAY_PAYMENT_URL`  | URL của cổng đang chọn, kết thúc bằng `/paymentv2/vpcpay.html`   |
| `VNPAY_RETURN_URL`   | URL HTTPS nhận người dùng sau thanh toán                         |
| `PASSWORD_RESET_URL` | URL HTTPS của trang nhận token đặt lại mật khẩu                  |
| `MAIL_FROM`          | Địa chỉ gửi đã xác thực, ví dụ `HomeCare <no-reply@example.com>` |
| `DEMO_TOOLS`         | Chỉ staging: `true` để bật tua nhanh khi trình bày               |
| `SEED_SAMPLE_DATA`   | Chỉ staging: `true` để nạp dữ liệu mẫu ở lần deploy đầu          |

Các giá trị ghi vào file Compose trên máy chủ phải nằm trên một dòng và không chứa dấu nháy đơn. Sau khi chuẩn bị xong máy chủ và môi trường, đặt biến **repository** `STAGING_HTTPS_DEPLOY_ENABLED=true`. Giữ biến cũ `STAGING_DEPLOY_ENABLED` ở trạng thái tắt để workflow trên `main` trước bản phát hành không chạy song song. Biến bật production là `DEPLOY_ENABLED`.

### Staging và production khác nhau ở đâu

Hai nơi chạy cùng một image và cùng `NODE_ENV=production`, nên mức bảo mật như nhau. CD đặt `DEPLOY_ENV` theo nhánh (`dev` là `staging`, `main` là `production`), và biến này quyết định đồ demo có được phép hay không.

|                                   | Staging                                    | Production                                          |
| --------------------------------- | ------------------------------------------ | --------------------------------------------------- |
| Tua nhanh khi demo (`DEMO_TOOLS`) | Bật tắt bằng biến                          | Luôn tắt                                            |
| Dữ liệu mẫu (`SEED_SAMPLE_DATA`)  | Nạp một lần, các lần deploy sau giữ nguyên | Không bao giờ nạp                                   |
| Dữ liệu ban đầu                   | Tài khoản mẫu, shop, bài viết, lịch mẫu    | Một admin và danh mục dịch vụ (`pnpm db:bootstrap`) |

Production bị chặn ở ba lớp: `deploy.sh` dừng trước khi đổi container, API và worker từ chối khởi động, script seed từ chối ghi. Server quên đặt `DEPLOY_ENV` được coi như production. Trên GitHub, chỉ điền ba biến demo trong environment `staging`.

Khi có `AI_API_KEY`, mỗi lần deploy chỉ mục lại `docs/policies/` cho bot hỗ trợ; tài liệu không đổi thì bỏ qua. Bước này lỗi chỉ hiện cảnh báo, không làm hỏng lần deploy.

Lần nạp mẫu ghi dấu `database.sample_data_loaded` vào audit log. Muốn nạp lại từ đầu thì tạo database mới; không chạy `pnpm db:seed` trên staging đang dùng, vì lệnh đó dựng lại địa chỉ, thiết bị và lịch của tài khoản mẫu.

### Chọn cổng thanh toán

Mỗi môi trường chạy một cổng tại một thời điểm (xem [hợp đồng thanh toán, mục 14](specs/payments.md#14-hai-cổng-thanh-toán-hc-125)).

- **Cổng thử (`mock-vnpay`)**: `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` trùng `SANDBOX_TMN_CODE`, `SANDBOX_HASH_SECRET`; `VNPAY_PAYMENT_URL` trỏ tới `payment-sandbox` đã triển khai.
- **Sandbox chính thức của VNPay (`vnpay`)**: dùng mã merchant và khóa VNPay cấp khi đăng ký tài khoản sandbox, đặt `VNPAY_PAYMENT_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html`, và đăng ký IPN URL `https://<DOMAIN>/api/v1/payments/vnpay/ipn` với VNPay cho mã merchant đó. IPN phải truy cập được qua HTTPS từ Internet; đặt `VNPAY_RETURN_URL=https://<DOMAIN>/api/v1/payments/vnpay/return` cho cả API và worker. Trình duyệt có thể đóng sớm và QueryDR có thể trả 99 không ký, nên vẫn cần IPN.

Worker mặc định quét mỗi 60000 ms, nhưng hỏi lại cùng một giao dịch cách nhau ít nhất 5 phút. Nếu chạy worker trực tiếp, có thể đặt `PAYMENT_RECONCILE_INTERVAL_MS` từ 5000 ms. Quy trình CD hiện dùng mặc định vì chưa truyền biến này vào container.

API và worker gọi `querydr` và `refund` từ trong container. Mặc định dùng máy chủ của `VNPAY_PAYMENT_URL`; nếu địa chỉ đó chỉ mở được từ trình duyệt (ví dụ cổng mock chạy trên máy host), đặt `VNPAY_REFUND_URL`, chẳng hạn `http://host.docker.internal:4100/merchant_webapi/api/transaction`.

Đổi cổng lúc không còn giao dịch đang chờ (tối đa 15 phút) và không còn khoản hoàn `PENDING`. Không quay lui về bản trước HC-127 khi còn khoản hoàn VNPay `PENDING`: bản cũ coi mọi lần hoàn là bị từ chối và nhả hạn mức. Khoản thu qua cổng mock trước HC-127 không có trong kho giao dịch mới nên không hoàn được; đây là dữ liệu thử, chạy lại seed nếu cần.

## Kiểm thử sau triển khai

1. Merge vào `dev` và kiểm tra CI chạy tiếp job deploy. Có thể chạy lại từ **Actions → CI → Run workflow**, chọn nhánh `dev` và bật tùy chọn `deploy`.
2. Mở `https://<DOMAIN>/lb-health` và xác nhận HTTP 200 qua HTTPS. Gọi `https://<DOMAIN>/api/v1/auth/me` khi chưa đăng nhập và xác nhận HTTP 401.
3. Đặt `EXPO_PUBLIC_API_URL=https://<DOMAIN>/api/v1` trước khi khởi động Expo hoặc tạo bản build mobile. Thử đăng nhập tài khoản staging trên điện thoại qua mạng ngoài Wi-Fi nội bộ.
4. Áp dụng migration `20261222140000_payment_reconciliation` trước khi cập nhật API và worker. Kiểm tra log worker có dòng `Kết quả đối soát giao dịch` (chỉ số `payment_reconcile_total` nằm ở tiến trình worker, chờ HC-117 mở cổng số liệu) và danh sách `GET /api/v1/payments/mismatches` bằng tài khoản admin. Chạy một checkout thử từ điện thoại và xác nhận giao dịch đã cập nhật qua IPN. Thử gửi email thật và thông báo Expo trên điện thoại bằng tài khoản staging của nhóm.

## Vận hành

CD lưu cấu hình Compose vào file `infra/.env.server` sau khi các container sẵn sàng. File có quyền 600 và được Git bỏ qua. Trên máy chủ, dùng các lệnh sau:

```bash
cd /opt/homecare
alias hc='docker compose --env-file infra/.env.server -f infra/docker-compose.yml -f infra/docker-compose.stack.yml -f infra/docker-compose.prod.yml --profile stack'
hc ps
hc logs --tail 50 api worker caddy
```

Staging nạp dữ liệu mẫu bằng tay (khi không bật `SEED_SAMPLE_DATA`):

```bash
hc run --rm --no-deps -e SEED_PASSWORD='<mật khẩu mẫu>' migrate pnpm db:sample
```

Production mới dựng chưa có tài khoản nào. Tạo admin đầu tiên và danh mục dịch vụ bằng lệnh sau, chạy một lần ([chi tiết](specs/db-bootstrap.md)):

```bash
hc run --rm --no-deps -e BOOTSTRAP_ADMIN_EMAIL=admin@example.com \
  -e BOOTSTRAP_ADMIN_PASSWORD='<ít nhất 12 ký tự, có chữ và số>' migrate pnpm db:bootstrap
```

Giữ volume `caddydata` để tái sử dụng chứng chỉ TLS. Khi đổi mật khẩu Postgres, cập nhật mật khẩu trong cơ sở dữ liệu trước khi đổi secret và chạy lại CD.

**Lần đầu triển khai hoàn thủ công hai bước (HC-127):** bản cũ không biết khoản nào đang có người nhận xử lý và không ghi giờ gửi lệnh hoàn. Khi bản cũ và bản mới cùng chạy, một khoản có thể đi cả hai đường. Trong lúc thay phiên bản, admin không hoàn tiền và không giải quyết khiếu nại bằng hoàn tiền. Khi mọi replica đã là bản mới, chờ thêm một phút rồi mới dùng lại. Các lần triển khai sau không cần bước này.

API replica sẽ khởi động lại khi image thay đổi. Giữ migration tương thích với bản đang chạy và sao lưu dữ liệu trước các migration cần phục hồi. Để quay lui phiên bản ứng dụng, revert thay đổi qua PR trên nhánh môi trường rồi chạy pipeline bình thường.
