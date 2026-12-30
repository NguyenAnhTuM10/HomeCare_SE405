# HomeCare — nền tảng dịch vụ chăm sóc nhà

[![CI](https://github.com/NguyenAnhTuM10/HomeCare_SE405/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/NguyenAnhTuM10/HomeCare_SE405/actions/workflows/ci.yml)

Đồ án SE405, nhóm 4 người. Khách đặt thợ vệ sinh, sửa chữa, bảo trì thiết bị trong nhà, mua bán đồ gia dụng mới và cũ. HomeCare đứng giữa để điều phối thợ, giữ tiền và giải quyết khiếu nại.

- **Khách và kỹ thuật viên** dùng chung một app điện thoại (Expo).
- **Quản trị viên** dùng web.

|               | Ở đâu                                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| Web quản trị  | <https://homecare-demo.duckdns.org>, chạy trên AWS. Máy thường tắt khi không trình bày, không mở được là do đang tắt |
| App Android   | File APK build từ repo này, gọi thẳng server trên ([cách build](#build-apk-cho-android))                             |
| Chạy trên máy | [Chạy lần đầu](#chạy-trên-máy), vài lệnh                                                                             |

**Mục lục:** [Làm được gì](#làm-được-gì) · [Kiến trúc](#kiến-trúc) · [Chạy trên máy](#chạy-trên-máy) · [Chạy app điện thoại](#chạy-app-điện-thoại) · [Build APK](#build-apk-cho-android) · [Deploy lên AWS](#deploy-lên-aws) · [Cấu trúc repo](#cấu-trúc-repo) · [Kiểm tra chất lượng](#kiểm-tra-chất-lượng) · [Tài liệu](#tài-liệu)

## Làm được gì

**Khách hàng (app)**

- Đặt lịch vệ sinh, sửa chữa: chọn dịch vụ, giờ, thợ, mã ưu đãi. Giá do server tính.
- Đặt lịch bằng cách chat hoặc nói với **trợ lý AI**; thao tác dính tới tiền luôn do khách tự bấm xác nhận.
- Xem thợ di chuyển trên bản đồ kèm giờ dự kiến tới. Thợ vào trong 100 m thì app tự báo đã đến.
- Sửa chữa giá cố định, biết trước khi đặt. Bảo hành 7 ngày. Vệ sinh có combo rẻ hơn đặt lẻ.
- **Trả ngay hoặc trả sau** khi việc xong: thẻ qua VNPay hoặc tiền mặt cho thợ. Hủy lịch đã trả thì tiền về Ví.
- Mở khiếu nại kèm ảnh. Tiền hoàn vào **Ví trong app**, rút được về ngân hàng.
- Quản lý thiết bị trong nhà, nhắc bảo trì, gợi ý theo thời tiết, vị trí và lịch sử.
- **Chợ:** mua đồ mới của các gian hàng, mua bán đồ cũ đã được thợ HomeCare kiểm định. Trả một lần cho nhiều người bán, tiền được giữ tới khi nhận hàng.
- **Cộng đồng:** đăng bài, ảnh, video, theo dõi, nhắn tin, gắn món đồ để nhận hoa hồng.
- Đăng nhập bằng vân tay hoặc Face ID.

**Kỹ thuật viên (app)**

- Nộp đơn xin làm thợ, admin duyệt trong web.
- Nhận hoặc từ chối việc trong thời hạn; không ai nhận thì hệ thống tự chuyển cho thợ kế tiếp.
- Chia sẻ GPS khi đang di chuyển, kể cả khi tắt màn hình. GPS giả bị đánh dấu.
- Chụp ảnh trước và sau, tích danh sách việc, báo xong, ghi nhận tiền mặt.
- Mất sóng vẫn bấm được "đang di chuyển", "đã đến", "bắt đầu làm"; có mạng lại thì tự gửi.
- Xem thu nhập, nợ hoa hồng, nạp tiền trả nợ.

**Quản trị viên (web)**

- Tổng quan, bản đồ realtime, điều phối, bản đồ nhiệt nhu cầu.
- Người dùng, kỹ thuật viên, đơn xin làm thợ.
- Đối soát thanh toán, hoàn tiền, duyệt rút tiền.
- Hỗ trợ và khiếu nại, đồ cũ, chợ, cộng đồng, nhật ký thao tác.

**Chưa có:** lưu thẻ để trả một chạm, quét tem QR trên thiết bị bằng app, dùng số dư Ví để mua hàng, gọi thoại trong app.

### Chủ đề seminar thể hiện ở đâu

| Chủ đề                         | Trong dự án                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------- |
| Load balancer                  | 3 API sau Nginx, realtime chạy chéo máy qua Redis                                                   |
| Authentication & Authorization | JWT, refresh token xoay vòng, phân quyền 3 vai trò, vân tay / Face ID                               |
| WebSocket / Realtime           | Theo dõi thợ, chat, thông báo                                                                       |
| Location-based Services        | GPS chạy nền, vùng 100 m quanh nhà, điều phối theo khoảng cách, gợi ý theo khu vực                  |
| Mobile Payment & Fintech       | VNPay sandbox, sổ cái, giữ tiền rồi giải ngân, Ví và rút tiền                                       |
| ChatBot / AI                   | Trợ lý đặt lịch, bot hỗ trợ trả lời theo tài liệu, máy chủ MCP cho Claude Desktop                   |
| QR code                        | Mã định danh thiết bị và lịch sử bảo trì ở API ([spec](docs/specs/device-qr.md)); VietQR ở cổng thử |

## Kiến trúc

```mermaid
flowchart LR
  app[App khách và thợ\nExpo] --> caddy
  web[Web quản trị\nReact] --> caddy
  subgraph server["Máy chủ (Docker Compose)"]
    caddy[Caddy\nHTTPS] --> nginx[Nginx\nchia tải]
    nginx --> api["API NestJS × 3"]
    api --> pg[(PostgreSQL)]
    api --> redis[(Redis)]
    api --> minio[(MinIO\nảnh, video)]
    worker[Worker\nsự kiện, hẹn giờ] --> pg & redis & minio
  end
  api <--> vnpay[VNPay sandbox]
  worker --> ngoai[Email, Expo Push]
  api --> ai[Gemini]
```

| Phần           | Công nghệ                                                                         |
| -------------- | --------------------------------------------------------------------------------- |
| Backend        | NestJS 11 (modular monolith), Prisma 7, PostgreSQL 16, Redis 7, BullMQ, Socket.IO |
| App điện thoại | Expo SDK 58, React Native, Expo Router, NativeWind                                |
| Web            | React 19, Vite, Tailwind 3.4, TanStack Query                                      |
| Dùng chung     | `packages/shared`: hợp đồng dữ liệu giữa server và client, viết bằng zod          |
| Hạ tầng        | Docker Compose, Nginx, Caddy, GitHub Actions, GHCR, AWS EC2, Prometheus, Grafana  |

Vì sao chọn như vậy: [thiết kế hệ thống](docs/architecture/system-design.md) và [các quyết định kiến trúc](docs/adr). Tiền đi đâu từ lúc khách trả tới lúc hoàn và rút: [kiến trúc thanh toán](docs/architecture/payments.md).

## Chạy trên máy

Cần có **Node.js 24** (tối thiểu 22.12), **pnpm 10** (`corepack enable`) và **Docker Desktop** đang mở. Đăng video trong Cộng đồng cần thêm `ffmpeg`.

```bash
pnpm install
pnpm infra:up                     # Postgres, Redis, Mailpit, MinIO
cp .env.example backend/.env      # PowerShell: Copy-Item .env.example backend/.env
pnpm db:migrate
pnpm db:seed                      # tài khoản mẫu
pnpm db:demo                      # đơn ở từng chặng, gian hàng, bài viết mẫu
pnpm dev                          # API + worker + web
```

Lần sau chỉ cần `pnpm infra:up` rồi `pnpm dev`.

| Mở                    | Địa chỉ                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| Web quản trị          | <http://127.0.0.1:3020>                                                               |
| API và Swagger        | <http://localhost:4000/api/docs>                                                      |
| Hộp thư thử (Mailpit) | <http://localhost:8025>                                                               |
| Kho ảnh (MinIO)       | <http://localhost:9001>, tài khoản theo `S3_ACCESS_KEY`, `S3_SECRET_KEY` trong `.env` |

### Tài khoản mẫu

Mật khẩu chung là `SEED_PASSWORD` trong `backend/.env`, mặc định `Homecare@123`. **Staging dùng mật khẩu khác**, không ghi trong repo.

| Vai trò                   | Đăng nhập bằng                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| Quản trị (web)            | `admin@homecare.test`                                                                    |
| Khách hàng (app)          | `khang.nguyen@example.com`, `linh.tran@example.com`                                      |
| Kỹ thuật viên (app)       | `TECH-088`, `TECH-018`, `TECH-027`, `TECH-041`                                           |
| Chủ gian hàng (app)       | `shop.nhasach@homecare.test`, `shop.bepxinh@homecare.test`, `shop.namphat@homecare.test` |
| Người mua, người đăng bài | `anh.tuan@homecare.test`, `gia.han@homecare.test`                                        |

Hai dòng cuối chỉ có sau khi chạy `pnpm db:demo`. Mọi thông tin cá nhân trong dữ liệu mẫu đều là giả.

### Bật thêm khi cần

**Thanh toán thẻ.** Mặc định dùng cổng thử của nhóm. Tạo `payment-sandbox/.env` với một dòng `SANDBOX_HASH_SECRET=dev-local-vnpay-secret` (trùng `VNPAY_HASH_SECRET` trong `backend/.env`), rồi mở thêm một terminal:

```bash
pnpm sandbox:dev                  # http://127.0.0.1:4100
```

Muốn dùng VNPay sandbox thật thì xem [chọn cổng thanh toán](docs/deploy.md#chọn-cổng-thanh-toán).

**Trợ lý AI.** Tạo khóa Gemini tại <https://aistudio.google.com/apikey>, điền `AI_API_KEY` trong `backend/.env`, rồi chạy `pnpm assistant:index` một lần để bot đọc `docs/policies/`. Để trống thì trợ lý tắt, phần còn lại vẫn chạy. Với khóa miễn phí, Google có thể dùng nội dung chat để cải thiện sản phẩm, nên chỉ nhập dữ liệu thử.

**Chạy giống production** (Nginx, 3 API, worker):

```bash
pnpm stack:up                     # http://localhost:8080
pnpm obs:up                       # Prometheus :9090, Grafana :3001
```

Header `x-served-by` trong mỗi phản hồi cho biết API nào đã xử lý.

### Hay gặp

- **Đơn đứng mãi ở "Đang điều phối":** worker chưa chạy (`pnpm dev` đã gồm worker; `pnpm dev:backend` thì không), hoặc lúc đặt không có thợ nào bật nhận việc.
- **Đơn mẫu bị quá giờ:** chạy lại `pnpm db:demo`, lệnh này dời giờ về hiện tại.
- **Cổng 5432, 6379 hoặc 9000 đã bị chiếm:** tắt Postgres, Redis hoặc MinIO khác trên máy.

## Chạy app điện thoại

App cần API đang chạy (`pnpm dev`), điện thoại và máy tính **cùng Wi-Fi**. App tự tìm địa chỉ máy tính và gọi cổng 4000.

```bash
pnpm --filter @homecare/mobile build:android   # lần đầu: APK bản phát triển cho Android (cần đăng nhập Expo như mục dưới)
pnpm --filter @homecare/mobile start           # những lần sau: nạp code, sửa là thấy ngay
pnpm --filter @homecare/mobile start:go        # iPhone: quét mã QR bằng Expo Go
```

Khác Wi-Fi hoặc cần HTTPS thì dùng [tunnel](scripts/tunnel/README.md). Thanh toán thẻ trên điện thoại thật với cổng thử cũng cần tunnel, vì điện thoại không mở được `127.0.0.1` của máy tính. Chi tiết về app: [mobile/README.md](mobile/README.md).

## Build APK cho Android

APK bản trình bày **chứa sẵn code và gọi thẳng server AWS**, cài xong là dùng, không cần máy tính. Build trên máy chủ của Expo (EAS):

```bash
cd mobile
npx eas-cli@28.2.0 login                                          # tài khoản có quyền trong team baonguyenthucs-team
npx eas-cli@28.2.0 build --platform android --profile preview     # xong sẽ in link tải APK
```

| Profile trong `mobile/eas.json` | Dùng để                               | Gọi server nào                      |
| ------------------------------- | ------------------------------------- | ----------------------------------- |
| `development`                   | Lập trình, nạp code từ máy tính       | Máy tính cùng Wi-Fi                 |
| `preview`                       | **Trình bày, đưa người khác cài thử** | `https://homecare-demo.duckdns.org` |

Cần nhớ:

- **App và server phải cùng phiên bản.** Khi `packages/shared` đổi, deploy server và build lại APK từ cùng một commit.
- Địa chỉ server bị đóng cứng lúc build. Đổi tên miền thì sửa `EXPO_PUBLIC_API_URL` trong `eas.json` và build lại.
- Build từ bản clone sạch của `dev` để không lẫn code chưa commit.
- Link tải chỉ sống 14 ngày.

## Deploy lên AWS

Staging chạy tại **<https://homecare-demo.duckdns.org>**: một máy EC2 `c7i-flex.large` (2 vCPU, 4 GB RAM) ở Mumbai, IP tĩnh, tên miền DuckDNS, chứng chỉ HTTPS do Caddy tự xin và gia hạn.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 340}}}%%
flowchart TB
  subgraph gh["GitHub"]
    pr["PR vào dev<br/>CI: lint, kiểu, unit, e2e, build"] -->|"xanh, squash merge"| duyet["Nhánh dev<br/>chờ trưởng nhóm duyệt staging-build"]
    duyet --> test["Kiểm tra lại<br/>lint, kiểu, unit, e2e, build"]
    duyet --> mobile["Kiểm tra app<br/>lint, kiểu"]
    test --> image["Build 3 image<br/>api, api-migrator, edge"]
    image -->|push| ghcr[("GHCR<br/>tag sha-xxxxxxx")]
    image --> cd["Job deploy<br/>secret từ environment staging"]
    mobile --> cd
  end

  subgraph aws["AWS EC2"]
    script["deploy.sh<br/>kiểm cấu hình, tải image"] --> mig["migrate<br/>cập nhật database"]
    mig --> app["Thay container<br/>API × 3, worker, edge (Nginx)"]
    caddy["Caddy<br/>HTTPS"] --> app
    app --> data[("PostgreSQL, Redis, MinIO")]
  end

  ghcr -->|pull| script
  cd -->|SSH| script
  cd -.->|"gọi thử sau deploy"| caddy
```

1. Merge PR vào `dev`.
2. Vào **Actions**, mở lượt CI mới nhất, bấm **Review deployments → staging-build → Approve**.
3. Chờ khoảng 11 phút. Hỏng ở bước kiểm tra hoặc build thì server vẫn giữ bản cũ.

Mật khẩu và khóa nằm trong GitHub Environments, không nằm trong repo. `main` dành cho production, đã có sẵn quy trình nhưng chưa bật.

**[docs/deploy.md](docs/deploy.md)** có đủ: dựng máy từ đầu, danh sách biến và secret, tắt bật máy cho đỡ tốn, dọn ổ đĩa, các lỗi đã gặp.

## Cấu trúc repo

```
HomeCare_SE405/
├─ backend/              API và worker (NestJS)
│  ├─ src/modules/         nghiệp vụ, mỗi module một thư mục
│  ├─ src/common, infra/   phần dùng chung: cấu hình, log, lỗi, audit, outbox, queue, Redis, mail, ảnh
│  ├─ prisma/schema/       database, mỗi module một file
│  └─ test/                test e2e
├─ mobile/               app cho khách và thợ (Expo)
│  ├─ src/app/             đường dẫn màn hình
│  └─ src/features/        code từng màn
├─ frontend/             web quản trị (React), màn hình ở src/pages/admin
├─ packages/shared/      hợp đồng dữ liệu, mã lỗi, sự kiện
├─ payment-sandbox/      cổng thanh toán thử kiểu VNPay
├─ infra/                Docker Compose, Nginx, Caddy, Prometheus, Grafana, script deploy
├─ tests/load/           đo tải bằng k6
├─ docs/                 thiết kế, ADR, spec, chính sách cho bot hỗ trợ
├─ .github/              CI/CD
└─ legacy/               bản prototype cũ, chỉ giữ làm mẫu giao diện, không chạy
```

Màn khách và thợ trong `frontend/src/features` là bản cũ đã đóng băng, dùng dữ liệu giả, chỉ giữ để đối chiếu giao diện.

| Nhóm module trong `backend/src/modules` | Gồm                                                         |
| --------------------------------------- | ----------------------------------------------------------- |
| Đặt lịch                                | `catalog`, `booking`, `dispatch`, `technician`, `tracking`  |
| Tiền                                    | `payments`, `customer-debts`, `wallet`, `orders`            |
| Chợ và cộng đồng                        | `shop`, `market`, `resale`, `community`, `social`, `people` |
| Giao tiếp                               | `realtime`, `notifications`, `support`, `assistant`         |
| Tài khoản và gợi ý                      | `identity`, `profile`, `recommendation`                     |
| Vận hành                                | `audit-log`, `kpi`, `queue-demo`                            |

**Đọc code từ đâu?** Theo một lần đăng nhập, module nào cũng cùng kiểu:

1. `mobile/src/features/auth` và `mobile/src/lib/api-client.ts`: màn đăng nhập, gửi yêu cầu, giữ token.
2. `backend/src/modules/identity/auth.controller.ts`: nhận yêu cầu.
3. `backend/src/modules/identity/auth.service.ts`, `token.service.ts`: kiểm mật khẩu, tạo phiên và token.
4. `backend/prisma/schema/identity.prisma`: bảng `users`, `sessions`.

## Kiểm tra chất lượng

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test          # hơn 1.000 ca unit
pnpm test:e2e      # hơn 600 ca trên Postgres và Redis thật, cần infra:up
```

CI chạy lại toàn bộ cho mỗi PR vào `dev` hoặc `main`.

**Đo tải** ngày 21/12/2026 trên một laptop, 3 API, mỗi API giới hạn 0,5 CPU và 384 MB:

| Bài đo                                              | Kết quả                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------- |
| Chia tải 1.801 lượt đọc                             | 602 / 600 / 599 lượt mỗi API, p95 10,88 ms ([HC-68](docs/testing/hc68/README.md)) |
| Đặt lịch tới khi có thợ được mời, 20 khách cùng lúc | 180/180 thành công, p95 1,9 giây ([HC-117](docs/testing/hc117/README.md))         |
| Như trên, 50 khách cùng lúc                         | 240/450 thành công: đây là giới hạn hiện tại, chưa khắc phục                      |

## Quy trình nhánh

```
feat/* fix/* chore/* ──PR──▶ dev (staging) ──release PR──▶ main (production)
```

Tách nhánh từ `dev`, mở PR vào `dev`. `main` chỉ nhận release PR từ `dev` hoặc `hotfix/*`. Chi tiết: [docs/team.md](docs/team.md#2-nhánh-và-pr), [ADR-0007](docs/adr/0007-branching-strategy.md).

## Tài liệu

Mục lục đầy đủ: **[docs/README.md](docs/README.md)**. Hay dùng nhất:

| Muốn biết                          | Đọc                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| Khách, thợ, admin làm gì ở màn nào | [docs/luong-app.md](docs/luong-app.md)                                                            |
| Thiết kế tổng thể, sơ đồ           | [docs/architecture/system-design.md](docs/architecture/system-design.md)                          |
| Thanh toán, hoàn tiền, Ví          | [docs/architecture/payments.md](docs/architecture/payments.md)                                    |
| Deploy, vận hành, APK              | [docs/deploy.md](docs/deploy.md)                                                                  |
| Luật nghiệp vụ                     | [docs/specs/luong-nghiep-vu.md](docs/specs/luong-nghiep-vu.md), [market.md](docs/specs/market.md) |
| Ai làm phần nào, quy trình         | [docs/team.md](docs/team.md)                                                                      |
| Quy tắc code bắt buộc              | [CLAUDE.md](CLAUDE.md)                                                                            |

## Làm việc với Claude Code

Mở repo bằng Claude Code và tin cậy thư mục, nó sẽ hỏi cài các plugin khai báo trong `.claude/settings.json`. Dự án có thêm skill riêng (`homecare-feature-workflow`, `nest-module`, `homecare-review`) và agent riêng (`homecare-architect`, `homecare-reviewer`). Quy trình nằm trong [CLAUDE.md](CLAUDE.md).
