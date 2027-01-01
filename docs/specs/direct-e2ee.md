# Spec: Mã hóa đầu cuối tin nhắn riêng

- Module: `social`, app `features/social` · Hợp đồng: `packages/shared/src/social.ts` · Trạng thái: đang chạy
- Áp dụng cho **cuộc riêng giữa hai người**, gồm cả tin lời mời. Cuộc với gian hàng **không** mã hóa, vì HomeCare phải đọc được khi xử lý khiếu nại mua bán.

## 1. Sơ đồ

```mermaid
sequenceDiagram
  participant A as Máy A
  participant S as Server
  participant B as Máy B
  A->>S: PUT /social/keys (khóa công khai A)
  B->>S: PUT /social/keys (khóa công khai B)
  A->>S: GET /social/threads/:id/keys
  S-->>A: { mine, peer }
  A->>A: khóa cuộc = HKDF(X25519(sk A, pk B)), mã hóa
  A->>S: POST .../messages { cipher, body rỗng }
  S-->>B: socket báo có tin (chỉ id)
  B->>S: GET .../messages
  B->>B: khóa cuộc = HKDF(X25519(sk B, pk A)), giải mã
```

## 2. Mật mã

Thư viện `@noble/curves`, `@noble/ciphers`, `@noble/hashes`; toàn bộ phép tính ở `mobile/src/lib/e2ee/crypto.ts`.

- Khóa danh tính: X25519. `keyId` là 16 ký tự hex đầu của SHA-256(khóa công khai).
- Khóa cuộc: `HKDF-SHA256(X25519(sk, pk bạn), salt = SHA-256(hai khóa công khai xếp theo byte), info = "homecare-dm-v1|" + threadId)`.
- Mỗi tin: XChaCha20-Poly1305, nonce 24 byte ngẫu nhiên; AAD `v1|threadId|clientMessageId|publicId người gửi|senderKeyId|recipientKeyId`.
- Bản rõ `{ body }` đệm khoảng trắng tròn bội 64 byte. Phong bì `{ v, senderKeyId, recipientKeyId, nonce, ciphertext }` (base64url).

## 3. Khóa nằm đâu

| Thứ                | Ở đâu                                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------- |
| Khóa bí mật        | Kho khóa của máy (`expo-secure-store`, chỉ máy này), riêng theo tài khoản. Bản web chạy thử: localStorage |
| Khóa công khai     | Bảng `direct_keys`; khóa mới nhất là hiện hành, khóa cũ giữ lại                                           |
| Khóa của người kia | Máy nhớ từ lần đầu (TOFU) để phát hiện thay đổi                                                           |

## 4. Luật server

- `PUT /social/keys { publicKey }`: đúng 32 byte, khác toàn 0, server tự tính `keyId`, tối đa 10 khóa mới mỗi ngày. Đăng ký lại một khóa cũ (quay về máy cũ) thì khóa đó thành hiện hành, không tính là khóa mới.
- `GET /social/threads/:id/keys`: chỉ người trong cuộc riêng; người ngoài và cuộc gian hàng nhận 404.
- Gửi có `cipher` thì `body` rỗng và hai `keyId` phải là khóa hiện hành, sai thì 409 `DIRECT_KEY_CHANGED` (app lấy khóa mới, mã hóa lại, gửi lại một lần).
- Cả hai đã có khóa mà gửi chữ thường: 409 `DIRECT_ENCRYPTION_REQUIRED`. Gửi `cipher` vào cuộc gian hàng: 400.
- Lời mời chưa chấp nhận: người gửi không thấy `readAt` của tin mình gửi.

## 5. Người dùng thấy gì

- Dòng đầu cuộc: đã mã hóa, hoặc "Chưa mã hóa" khi người kia chưa mở bản app mới (khi đó tin vẫn là chữ thường).
- Biểu tượng ổ khóa: **mã bảo mật** 30 số, hai máy giống nhau.
- Khóa người kia đổi: có dòng cảnh báo trong cuộc. Đã từng có khóa mà server nói không có: app không gửi.
- Tin không giải được hiện "Không đọc được tin này trên máy này"; Hộp thư giải mã dòng xem trước ngay trên máy.

## 6. Chống được gì

- Người đọc được database, bản sao lưu hay log server không đọc được chữ trong tin đã mã hóa.
- Server không thể sửa tin, chuyển tin sang cuộc khác, đổi người gửi hay phát lại dưới mã tin khác.
- Server tráo khóa hiện hành thì có dòng cảnh báo và mã bảo mật hai máy lệch nhau.

## 7. KHÔNG chống được gì

- Đổi máy hoặc cài lại app là mất khóa: tin cũ không đọc được (chưa có sao lưu khóa, chưa dùng nhiều máy cùng lúc).
- Không có forward secrecy: lộ khóa bí mật là đọc được mọi tin đã mã hóa bằng nó.
- Lần đầu (TOFU) không tự kiểm được khóa; chỉ so mã bảo mật mới biết chắc.
- Server ác ý vẫn chèn được tin giả: tin chữ thường (app ghi rõ "Tin này không được mã hóa"), hoặc phong bì theo một khóa "cũ" do nó tự thêm (app chỉ cảnh báo khi khóa hiện hành đổi). Server cũng giấu hay xóa được tin.
- Server biết ai nhắn cho ai, lúc nào, đã đọc chưa và độ dài xấp xỉ.
- **Món đồ và bài viết đính kèm vẫn là mã tham chiếu server đọc được.**
- App do HomeCare phát hành: bản app bị sửa thì không còn gì bảo đảm.
- Tin cũ gửi trước khi mã hóa vẫn là chữ thường.

## 8. Ngoài phạm vi

Sao lưu khóa, nhiều máy, nhóm chat, Double Ratchet, tin của gian hàng, tin với thợ trong đơn.
