# Triển khai HomeCare

Staging lấy từ nhánh `dev` và production lấy từ `main`. Mỗi môi trường dùng một máy chủ, cơ sở dữ liệu và bộ secret riêng. Caddy cấp và gia hạn chứng chỉ HTTPS, chuyển yêu cầu qua Unix socket tới Nginx. Nginx phân phối yêu cầu tới các replica API. Worker, Postgres, Redis và kho ảnh nằm trong stack Compose.

[CI](../.github/workflows/ci.yml) kiểm thử và đẩy ba image lên GHCR với tag `sha-<7 ký tự>`. Khi bật triển khai, CI gọi [CD](../.github/workflows/cd.yml) ngay trong lượt chạy đó. CD SSH tới máy chủ, xác nhận commit vẫn là đầu nhánh và dùng đúng ba image đã build. Compose chờ migration hoàn tất trước khi tạo các API replica mới.

## Từ lúc viết code tới lúc lên máy chủ

```mermaid
flowchart TB
  dev[Máy của lập trình viên] -->|"nhánh feat/*, fix/*"| pr[PR vào dev]
  pr --> ci1{"CI của PR\nlint, kiểu, unit, e2e, build"}
  ci1 -->|"xanh, có người duyệt"| merge[Squash vào dev]
  merge --> ok1["Chờ duyệt: staging-build\n(trưởng nhóm bấm trên GitHub)"]
  ok1 --> ci2{"Kiểm lại đúng commit của dev"}
  ci2 --> img["Build 3 image, đẩy lên GHCR\napi, api-migrator, edge\ntag sha-xxxxxxx"]
  img --> ssh["Job deploy\nSSH vào máy chủ, kiểm vân tay máy"]

  subgraph may["Máy chủ staging, /opt/homecare"]
    direction TB
    git["git checkout đúng commit"] --> sh["infra/scripts/deploy.sh\nkiểm cấu hình, ghi .env.server"]
    sh --> pull["Tải 3 image"]
    pull --> mig["migrate: chạy migration rồi thoát"]
    mig --> up["Thay 3 API, worker, edge"]
    up --> seed["Lần đầu: nạp dữ liệu mẫu\nCó khóa AI: chỉ mục docs/policies"]
  end
  ssh --> git
  seed --> check["GitHub gọi thử từ ngoài\n/lb-health phải 200, /auth/me phải 401"]
```

| Bước                       | Thời gian đo ngày 27/12 | Hỏng thì sao                                                         |
| -------------------------- | ----------------------- | -------------------------------------------------------------------- |
| Chờ duyệt `staging-build`  | Tới khi có người bấm    | Lượt chạy sau của `dev` xếp hàng phía sau; hủy lượt cũ nếu không cần |
| Kiểm code, chạy e2e        | Khoảng 6 phút           | Dừng, máy chủ giữ bản cũ                                             |
| Build ba image (song song) | Khoảng 3 phút           | Dừng, máy chủ giữ bản cũ                                             |
| SSH và thay container      | Khoảng 2 phút           | Migration lỗi thì API mới không khởi động                            |

Vài điểm dễ nhầm:

- Máy chủ **không build code**. Nó chỉ tải image đã qua kiểm thử, nên máy nhỏ vẫn đủ.
- Merge thêm một PR trong lúc đang chờ thì lượt cũ tự dừng ở bước SSH ("The branch moved while CI was running"), vì chỉ commit mới nhất của nhánh được deploy.
- PR chỉ sửa tài liệu cũng tạo lượt deploy như mọi PR khác. Không cần thì đừng duyệt, hoặc gộp với PR sau.
- Đổi biến hoặc secret trên GitHub chưa có tác dụng cho tới lần deploy kế tiếp, và lượt chạy tạo **trước** khi đổi biến repository không thấy giá trị mới.

### Bên trong máy chủ

```mermaid
flowchart LR
  net([Internet]) -->|"80, 443"| caddy["caddy\nHTTPS, tự gia hạn chứng chỉ"]
  caddy -->|"Unix socket"| edge["edge (Nginx)\nchia tải, giới hạn tốc độ,\ntrang admin"]
  edge --> a1[api 1] & a2[api 2] & a3[api 3]
  a1 & a2 & a3 --> pg[(postgres)] & rd[(redis)] & s3[(minio\nảnh, video)]
  w["worker\ngửi sự kiện, hẹn giờ, đối soát"] --> pg & rd & s3
  w --> ngoai([Email, Expo Push])
```

Chỉ Caddy mở cổng ra ngoài. Postgres, Redis và MinIO chỉ nghe trong mạng nội bộ của Docker.

### Staging hiện tại

Chạy từ 26/12/2026 tại `https://homecare-demo.duckdns.org`: một máy AWS EC2 `c7i-flex.large` (2 vCPU, 4 GB RAM, thêm 2 GB swap, ổ 30 GB) ở Mumbai, IP tĩnh, tên miền DuckDNS. Cổng thanh toán là sandbox chính thức của VNPay. Lúc chạy bình thường dùng khoảng 1,4 GB RAM.

Chọn một máy chạy Docker Compose thay vì ECS hay Kubernetes vì đủ cho buổi trình bày, rẻ, và giống hệt `pnpm stack:up` trên máy dev. Đổi lại, máy đó hỏng thì cả hệ thống dừng: ba API chỉ giúp thay phiên bản và chia tải, không chống được hỏng máy.

## Chuẩn bị staging

1. Cấp máy chủ Linux có Bash, Git, Docker Engine và Docker Compose v2.24.4 trở lên. Tạo tài khoản SSH chuyên dùng, cấp quyền Docker và cho phép đọc repo. Clone repo vào `/opt/homecare` dưới tài khoản này. Nếu repo riêng tư, dùng deploy key chỉ đọc.
2. Trỏ bản ghi DNS `A` hoặc `AAAA` của tên miền staging về IP máy chủ. Mở TCP 80 và 443 để cấp chứng chỉ và phục vụ HTTPS. Cho GitHub Actions kết nối SSH vào máy chủ. Nếu dùng HTTP/3, mở thêm UDP 443. Giữ bản ghi ở chế độ DNS-only nếu dùng Cloudflare.
3. Tạo cặp khóa riêng cho GitHub Actions đăng nhập SSH. Đưa khóa công khai vào `authorized_keys` của tài khoản deploy. Lấy SHA256 fingerprint của khóa máy chủ qua phiên quản trị đã xác thực và đối chiếu với khóa mà SSH action sẽ sử dụng.
4. Chuẩn bị SMTP thật và một địa chỉ người gửi đã xác thực. Nếu dùng sandbox chính thức của VNPay thì chỉ cần mã merchant và khóa ký (xem [Chọn cổng thanh toán](#chọn-cổng-thanh-toán)). Nếu dùng cổng của nhóm, triển khai [cổng thanh toán thử](../payment-sandbox/README.md) tại một URL HTTPS có thể mở từ điện thoại, đặt `SANDBOX_IPN_URL=https://<DOMAIN>/api/v1/payments/vnpay/ipn` và dùng cùng mã merchant, khóa ký với API staging.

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

### Tắt và bật máy chủ

Tắt khi không dùng để tiết kiệm: **AWS Console → EC2 → Instances → chọn máy → Instance state → Stop instance**. Bật lại bằng **Start instance**, chờ 2 tới 3 phút.

- Chọn **Stop**, không bao giờ chọn **Terminate** (xóa máy). Không dùng **Force stop** trừ khi Stop thường bị treo.
- Dữ liệu, chứng chỉ và IP tĩnh giữ nguyên. Container tự chạy lại khi máy lên (`restart: unless-stopped`).
- Máy đang tắt vẫn tốn một ít tiền ổ đĩa và IP tĩnh.
- Đừng tắt khi đang deploy. Đừng duyệt deploy khi máy đang tắt, vì bước SSH sẽ lỗi.

Nếu máy bị ngắt đột ngột (Force stop, mất điện), Nginx có thể không lên vì file socket cũ còn sót; log của `edge` báo `still could not bind()`. Xóa file đó rồi chạy lại:

```bash
hc stop edge
hc run --rm --no-deps --entrypoint rm edge -f /run/homecare/edge.sock
hc up -d --no-build edge
```

### Dọn ổ đĩa

Mỗi lần deploy để lại khoảng 3 đến 4 GB image cũ. Xem bằng `df -h /`; quá 80% thì xóa các image không còn container nào dùng (dữ liệu nằm ở volume, không bị đụng tới):

```bash
docker image prune -a
```

### IPN của VNPay

Địa chỉ IPN không nằm trong code mà gắn với mã merchant lúc đăng ký sandbox. Đổi tên miền thì phải đăng ký lại với `https://<DOMAIN>/api/v1/payments/vnpay/ipn`, rồi cập nhật `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` trong environment và deploy lại.

Trên staging hiện tại IPN **chưa** trỏ về tên miền mới, và máy chủ không kết nối được tới `sandbox.vnpayment.vn` nên đối soát cũng không chạy. Kết quả thanh toán chỉ về qua trang quay lại, vì vậy khi trình bày phải chờ trang tự quay về rồi mới đóng trình duyệt.

### Lưu ý khác

Giữ volume `caddydata` để tái sử dụng chứng chỉ TLS. Khi đổi mật khẩu Postgres, cập nhật mật khẩu trong cơ sở dữ liệu trước khi đổi secret và chạy lại CD.

**Lần đầu triển khai hoàn thủ công hai bước (HC-127):** bản cũ không biết khoản nào đang có người nhận xử lý và không ghi giờ gửi lệnh hoàn. Khi bản cũ và bản mới cùng chạy, một khoản có thể đi cả hai đường. Trong lúc thay phiên bản, admin không hoàn tiền và không giải quyết khiếu nại bằng hoàn tiền. Khi mọi replica đã là bản mới, chờ thêm một phút rồi mới dùng lại. Các lần triển khai sau không cần bước này.

API replica sẽ khởi động lại khi image thay đổi. Giữ migration tương thích với bản đang chạy và sao lưu dữ liệu trước các migration cần phục hồi. Để quay lui phiên bản ứng dụng, revert thay đổi qua PR trên nhánh môi trường rồi chạy pipeline bình thường.

## Bản app Android (APK)

APK build trên máy chủ của Expo (EAS), không liên quan tới CI:

```bash
cd mobile
npx eas-cli build --platform android --profile preview
```

- Địa chỉ server được đóng cứng vào app lúc build, lấy từ `EXPO_PUBLIC_API_URL` của profile `preview` trong `mobile/eas.json`. Đổi tên miền thì phải build lại.
- App kiểm dữ liệu trả về theo đúng `packages/shared`. Khi một PR đổi hợp đồng API, app cũ có thể báo lỗi ở màn đó, nên **deploy và build APK từ cùng một commit**.
- Build từ bản clone sạch của `dev`, để không lẫn code chưa commit.
- Tài khoản Expo cần có quyền trong team sở hữu dự án (`owner` trong `mobile/app.json`).

## Lỗi đã gặp khi dựng staging

| Hiện tượng                                       | Nguyên nhân                                    | Cách xử lý                                                                |
| ------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------- |
| Job deploy bị bỏ qua dù đã bật biến              | Biến repository đặt sau khi lượt chạy được tạo | Tạo lượt mới: **Actions → CI → Run workflow**                             |
| SSH báo sai vân tay máy chủ                      | Action dùng khóa ECDSA, không phải ED25519     | Lấy vân tay từ `/etc/ssh/ssh_host_ecdsa_key.pub`                          |
| AWS từ chối tạo máy ở Singapore                  | Chính sách của tài khoản chỉ mở một vùng       | Dùng Mumbai (`ap-south-1`)                                                |
| APK lỗi khi đóng gói: không tìm thấy gói `babel` | pnpm giấu các gói phụ thuộc gián tiếp          | Đã sửa bằng `publicHoistPattern: ['*babel*']` trong `pnpm-workspace.yaml` |
| Trợ lý AI không trả lời                          | Chưa có `AI_API_KEY` trong environment         | Thêm secret rồi deploy lại                                                |
