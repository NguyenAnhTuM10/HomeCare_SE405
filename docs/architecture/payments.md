# Kiến trúc thanh toán

Bản tổng quan để đọc trước khi vào chi tiết. Luật đầy đủ nằm ở các spec: [payments.md](../specs/payments.md) (dịch vụ, sổ thợ, đối soát), [market.md](../specs/market.md) mục 6 (đơn Chợ), [wallet.md](../specs/wallet.md) (Ví, rút tiền). Lý do chọn: [ADR-0003](../adr/0003-mock-vnpay-gateway.md), [ADR-0009](../adr/0009-thanh-toan-khi-hoan-thanh-va-so-cai-ktv.md).

Cập nhật: 27/12/2026.

## 1. Một hình cho cả dòng tiền

```mermaid
flowchart LR
  khach([Khách]) -->|"thẻ, qua VNPay"| cong[Cổng thanh toán]
  khach -->|tiền mặt| tho([Kỹ thuật viên])
  cong -->|"IPN, trang quay về,\nđối soát"| xn{{"Xác nhận khoản thu\nPaymentSettlementService"}}

  xn -->|đơn dịch vụ| so[Sổ cái thợ\npayments]
  xn -->|đơn Chợ| giu[Tiền đang giữ\nsổ kép của orders]
  tho -->|"bấm đã thu đủ"| so

  so -->|"chờ 24 giờ rồi khả dụng"| tratho[Chi trả thợ hằng tuần]
  giu -->|"hết hạn báo lỗi\nhoặc khách xác nhận"| chia[Người bán, người giới thiệu,\nphí sàn, phí giao, quỹ bảo vệ]

  so -.->|khiếu nại được duyệt| vi[(Ví của khách)]
  giu -.->|hủy hoặc trả hàng| vi
  chia --> vi2[(Ví của người bán\nvà người giới thiệu)]
  vi --> rut[Yêu cầu rút tiền]
  vi2 --> rut
  rut -->|"admin chuyển khoản,\nnhập mã giao dịch"| nh([Ngân hàng])
```

Có hai loại đơn, thu tiền ở hai thời điểm khác nhau:

|                       | Dịch vụ tại nhà                     | Đơn Chợ (đồ mới, đồ cũ)                                                    |
| --------------------- | ----------------------------------- | -------------------------------------------------------------------------- |
| Khi nào trả           | Từ lúc đặt tới khi thợ báo xong     | Trước khi giao, giữ món 15 phút để trả                                     |
| Cách trả              | Thẻ qua cổng, hoặc tiền mặt cho thợ | Chỉ qua cổng                                                               |
| Ai giữ tiền lúc chờ   | Sổ cái thợ, trạng thái chờ          | Tài khoản `ESCROW` trong sổ kép                                            |
| Khi nào nhả tiền      | 24 giờ, hoặc khách bấm hài lòng     | Hết hạn báo lỗi (đồ mới 7 ngày, đồ cũ 3 ngày), hoặc khách xác nhận đã nhận |
| Sàn thu               | Hoa hồng 20% và phí nền tảng        | 3% tiền hàng                                                               |
| Hoàn khi trả bằng thẻ | Vào Ví                              | Vào Ví                                                                     |
| Hoàn khi trả tiền mặt | Mã ưu đãi `REFUND-`                 | Không có                                                                   |

## 2. Thu tiền qua VNPay

```mermaid
sequenceDiagram
  participant App
  participant API
  participant DB as Postgres
  participant VNPay
  participant W as Worker
  App->>API: POST tạo thanh toán + Idempotency-Key
  API->>DB: khoản thu PENDING, hạn 15 phút, số tiền do server tính
  API-->>App: đường dẫn VNPay đã ký HMAC-SHA512
  App->>VNPay: mở trang, nhập thẻ
  par IPN, server gọi server
    VNPay->>API: GET /payments/vnpay/ipn
  and Trang quay về, qua trình duyệt
    VNPay-->>App: chuyển hướng
    App->>API: GET /payments/vnpay/return
  and Đối soát, khi hai đường trên không tới
    W->>VNPay: QueryDR
  end
  API->>DB: khóa dòng, kiểm chữ ký và số tiền, ghi SUCCEEDED cùng audit, outbox
  API-->>App: trang kết quả, tự mở lại app
```

Ba đường báo kết quả đều đi vào **một chỗ** (`PaymentSettlementService`) nên chỉ có một bộ luật:

1. Lưu lại lần gọi vào `payment_events`, kể cả khi chữ ký sai.
2. Chữ ký sai hoặc mã đơn lạ: dừng, không đổi gì.
3. Khóa dòng khoản thu (`SELECT … FOR UPDATE`), rồi mới so số tiền. Lệch tiền thì ghi `payment_mismatches` cho admin xem, không ghi thu.
4. Đã thu rồi mà báo lại: bỏ qua. Cùng khoản thu nhưng mã ngân hàng khác: là trả hai lần, ghi `DOUBLE_PAYMENT`.
5. Trạng thái, sổ, audit và sự kiện cùng một transaction: hoặc có đủ, hoặc không có gì.

Tiền về **sau** khi hết hạn vẫn được ghi nhận. Với đơn Chợ, món có thể đã bán cho người khác, nên hệ thống ghi thu rồi tự hoàn đủ.

### Hai cổng, một giao diện

`PaymentProvider` có hai lớp thay nhau bằng biến `VNPAY_PROVIDER`, phần còn lại của hệ thống không biết đang chạy cổng nào:

- `vnpay`: sandbox chính thức của VNPay. Staging đang dùng cổng này.
- `mock-vnpay`: `payment-sandbox` của nhóm, cùng cách ký. Dùng cho máy dev, CI và các ca khó (IPN trễ, IPN lặp, sai chữ ký).

## 3. Chia tiền

**Dịch vụ.** `G` tiền dịch vụ, `F` phí nền tảng, `D` mã ưu đãi. Khách trả `T = G + F − D`. Thợ hưởng `E = G × (1 − 20%)`, không bị trừ vì mã ưu đãi (sàn chịu).

- Trả qua cổng: sổ thợ `+E`, chờ 24 giờ rồi khả dụng. **Trả trước** thì khoản thu ghi nhận ngay, còn `+E` chỉ ghi khi thợ báo xong.
- Hủy lịch đã trả trước: phí hủy muộn trừ vào tiền đã trả (80% cho thợ), phần còn lại tự về Ví, chống lặp bằng khóa `booking-cancelled` trên khoản thu.
- Trả tiền mặt: thợ đang cầm cả `T`, nên sổ ghi `E − T`, thường là số âm (thợ nợ sàn). Nợ quá 300.000đ thì tạm ngưng nhận việc cho tới khi nạp đủ.

**Đơn Chợ.** Một lần trả có thể gồm món của nhiều người bán. Giỏ được tách thành **đơn con** theo người bán, và từ đó mỗi đơn con giao, hủy, trả hàng, nhả tiền độc lập.

Mỗi bút toán có một bên nợ và một bên có cùng số tiền, kèm `source_key` duy nhất nên không ghi trùng được. Ví dụ đơn 174.000đ (hàng 149.000đ, giao 25.000đ):

| Lúc                           | Nợ               | Có               | Số tiền  |
| ----------------------------- | ---------------- | ---------------- | -------- |
| Khách trả                     | `GATEWAY`        | `ESCROW`         | 174.000đ |
| Đơn hoàn tất, trả người bán   | `ESCROW`         | `SELLER`         | 144.530đ |
| Đơn hoàn tất, phí sàn 3%      | `ESCROW`         | `PLATFORM`       | 4.470đ   |
| Đơn hoàn tất, phí giao        | `ESCROW`         | `CARRIER`        | 25.000đ  |
| _Nếu hủy thay vì hoàn tất:_   | `ESCROW`         | `REFUND_PAYABLE` | 174.000đ |
| _Tiền hoàn vào Ví người mua:_ | `REFUND_PAYABLE` | `WALLET`         | 174.000đ |

## 4. Hoàn tiền

Lệnh hoàn và lệnh hỏi kết quả (QueryDR) của VNPay sandbox không dùng được, nên không thể hoàn thẳng về thẻ. Cách làm hiện tại giống TikTok Shop: tiền vẫn ở HomeCare, chỉ ghi có vào **Ví** của khách ngay khi được duyệt, khách muốn thì rút ra.

| Tình huống                  | Ai quyết định                       | Khách nhận                       |
| --------------------------- | ----------------------------------- | -------------------------------- |
| Khiếu nại dịch vụ, trả thẻ  | Admin                               | Vào Ví, một phần hoặc toàn bộ    |
| Khiếu nại dịch vụ, tiền mặt | Admin                               | Mã ưu đãi                        |
| Hủy lịch đã trả trước       | Tự động                             | Vào Ví, trừ phí hủy muộn nếu có  |
| Hủy đơn Chợ trước khi giao  | Tự động                             | Đủ tiền, vào Ví                  |
| Hàng sai, giả, lỗi          | Người bán, hoặc admin nếu im 48 giờ | Đủ tiền, người bán chịu phí giao |
| Đổi ý                       | Người bán đồng ý                    | Tiền hàng trừ phí giao về        |

Ba lớp chống hoàn hai lần:

1. Tổng các khoản hoàn không vượt số đã trả, kiểm dưới khóa của khoản thu.
2. Mỗi khoản hoàn chốt **một đường** ngay lúc lập (`to_wallet`), về sau đổi cấu hình cũng không đổi đường.
3. `wallet_entries.source_key = refund:<id>` là duy nhất trong DB.

Dịch vụ đã hoàn thì sổ thợ có thêm dòng `REFUND_RECOVERY` thu lại đúng tỷ lệ.

## 5. Rút tiền

Số dư rút được = tiền bán + hoa hồng + tiền hoàn − đã rút.

```mermaid
stateDiagram-v2
  [*] --> PENDING: gửi yêu cầu, trừ Ví ngay
  PENDING --> PAID: admin đã nhận xử lý, nhập mã chuyển khoản
  PENDING --> REJECTED: admin từ chối kèm lý do, tiền trở lại Ví
```

- Phải nhập lại mật khẩu đăng nhập, sai 5 lần thì khóa rút tiền 15 phút.
- Mỗi người chỉ có một yêu cầu chờ.
- Admin phải **nhận xử lý** trước, nên hai admin không chuyển khoản trùng. Chỉ người đang nhận mới thấy số tài khoản đầy đủ, và số đó bị xóa khi xong.
- Việc chuyển khoản làm **ngoài hệ thống**. HomeCare không nối ngân hàng, chỉ lưu mã giao dịch admin nhập.

## 6. Tìm code ở đâu

| Muốn xem                              | File trong `backend/src/modules/`                                                 |
| ------------------------------------- | --------------------------------------------------------------------------------- |
| Đường dẫn và chữ ký VNPay             | `payments/provider/vnpay-gateway.provider.ts`                                     |
| Quyết định khi cổng báo kết quả       | `payments/domain/settlement.policy.ts`                                            |
| Ba đường xác nhận gặp nhau            | `payments/service/payment-settlement.service.ts`                                  |
| Payments gọi sang đơn Chợ             | `payments/order-payment.target.ts`, `orders/service/order-payment.service.ts`     |
| Thu nhập thợ, tiền mặt                | `payments/domain/earning.ts`                                                      |
| Hoàn tiền dịch vụ                     | `payments/service/refund.service.ts`                                              |
| Trả trước: ghi thu nhập, hoàn khi hủy | `payments/service/prepaid-booking.service.ts`                                     |
| Nhả tiền, hủy, trả hàng của đơn Chợ   | `orders/service/order-money.service.ts`, `orders/domain/return-split.ts`          |
| Ghi có vào Ví, rút tiền               | `wallet/service/wallet-ledger.service.ts`, `wallet/service/withdrawal.service.ts` |

Bảng chính: `payments`, `payment_events`, `payment_mismatches`, `refunds`, `technician_ledger_entries` (gói payments); `orders`, `seller_orders`, `order_payments`, `order_refunds`, `order_ledger_entries` (orders); `wallet_entries`, `wallet_withdrawals` (wallet).

`payments` không biết gì về đơn hàng: nó khai báo giao diện `OrderPaymentTarget`, còn `orders` cài đặt giao diện đó. Nhờ vậy phụ thuộc chỉ đi một chiều, từ `orders` sang `payments`.

## 7. Câu hỏi hay gặp khi bảo vệ

- **Khách sửa số tiền trên app được không?** Không. App chỉ gửi mã, server tính tiền từ bảng giá và so lại với số VNPay báo.
- **VNPay báo hai lần thì sao?** Lần hai chờ khóa, thấy đã thu và bỏ qua.
- **Khách trả xong rồi đóng trình duyệt?** Còn IPN. Nếu IPN cũng không tới thì xem mục 8.
- **Server chết giữa chừng?** Mọi thay đổi nằm trong một transaction nên không có trạng thái nửa vời. Sự kiện nằm trong outbox và được gửi lại khi worker sống.
- **Sao không hoàn về thẻ?** Sandbox không trả lời lệnh hoàn. Code gọi API hoàn tiền vẫn còn (`REFUND_TO_WALLET=false`) và đã chạy với cổng thử của nhóm, **chưa** chạy được với VNPay thật.
- **Tiền có thật không?** Không. Đây là sandbox, thẻ thử của VNPay.

## 8. Giới hạn đã biết

- **IPN trên staging chưa tới.** Địa chỉ IPN đăng ký ở VNPay vẫn trỏ về đường hầm cũ, và máy chủ staging không gọi được tới `sandbox.vnpayment.vn` nên đối soát cũng không cứu được. Kết quả chỉ về qua trang quay lại: khách đóng trình duyệt ngay sau khi trả thì đơn kẹt ở chờ thanh toán. Cách sửa: [deploy.md](../deploy.md#ipn-của-vnpay).
- Chưa dùng số dư Ví để trả đơn mới.
- Rút tiền cần admin chuyển khoản tay.
- Nạp tiền của thợ, trả nợ của khách và mã QR chưa thử trên VNPay thật.
