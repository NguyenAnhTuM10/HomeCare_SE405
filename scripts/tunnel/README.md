# Tunnel HTTPS cho điện thoại (HC-14)

Điện thoại thật không gọi được `localhost` của máy tính. `pnpm tunnel` mở hai [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) (HTTPS, không cần tài khoản):

| Dịch vụ         | Cổng trên máy | Biến nhận URL                                   |
| --------------- | ------------- | ----------------------------------------------- |
| API             | 4000          | `EXPO_PUBLIC_API_URL` trong `mobile/.env.local` |
| payment-sandbox | 4100          | `VNPAY_PAYMENT_URL` trong `backend/.env`        |

IPN đi thẳng từ sandbox sang API trên cùng máy, nên `SANDBOX_IPN_URL` giữ nguyên.

## Cài một lần

- Windows: `winget install --id Cloudflare.cloudflared`, cài xong mở terminal mới.
- macOS: `brew install cloudflared`.
- Linux: xem [trang tải](https://developers.cloudflare.com/tunnel/downloads/).

## Trước khi mở tunnel

URL tunnel là công khai: ai có URL đều gọi được API (kể cả Swagger `/api/docs`) và sandbox. Mật khẩu và khóa mặc định lại có sẵn trong repo, nên hãy đổi:

- `SEED_PASSWORD` trong `backend/.env`, rồi chạy lại `pnpm db:seed`.
- `JWT_ACCESS_SECRET` trong `backend/.env`.
- `VNPAY_HASH_SECRET` trong `backend/.env` và `SANDBOX_HASH_SECRET` trong `payment-sandbox/.env` (hai biến cùng một giá trị).

Không đăng URL ở nơi công khai. Dùng xong thì đóng tunnel.

## Chạy

1. Terminal 1: `pnpm infra:up`, rồi `pnpm dev`.
2. Terminal 2 (chỉ khi thử thanh toán): `pnpm sandbox:dev`, cấu hình theo [README của sandbox](../../payment-sandbox/README.md).
3. Terminal 3: `pnpm tunnel`. Chờ script in hai dòng biến môi trường và giữ cửa sổ này mở.
4. Dán dòng `EXPO_PUBLIC_API_URL` vào `mobile/.env.local` (chưa có thì tạo; git đã bỏ qua file này).
5. Sửa dòng `VNPAY_PAYMENT_URL` trong `backend/.env`, rồi tắt và chạy lại `pnpm dev`.
6. Terminal 4: `pnpm --filter @homecare/mobile start`, quét mã QR bằng Expo Go. Nếu `mobile/package.json` có script `start:go` thì dùng `start:go`.

## Kiểm tra

Tắt Wi-Fi trên điện thoại (dùng 4G) để chắc chắn đang đi qua tunnel, rồi mở bằng trình duyệt. URL mới tạo có thể mất vài giây mới truy cập được.

- `<URL API>/health/ready` trả về `"status":"ok"`.
- `<URL sandbox>/` hiện "Cổng thanh toán thử HomeCare".

Sau đó bật lại Wi-Fi và đăng nhập trong app trên Android và iPhone.

## Lưu ý

- URL đổi sau mỗi lần chạy `pnpm tunnel`: làm lại bước 4 và 5, rồi Reload trong Expo Go.
- Dùng xong, xóa `mobile/.env.local` và trả `VNPAY_PAYMENT_URL` về `http://127.0.0.1:4100/paymentv2/vpcpay.html`.
- Tunnel này không chuyển Metro: Expo Go vẫn tải JavaScript qua mạng LAN, nên điện thoại phải cùng Wi-Fi với máy tính. Nếu mạng chặn hai thiết bị thấy nhau, cài `npm i -g @expo/ngrok` rồi chạy `pnpm --filter @homecare/mobile start --tunnel`.
- Thanh toán xong, trình duyệt chuyển về `VNPAY_RETURN_URL` (mặc định `127.0.0.1:3020`) nên điện thoại báo không mở được trang. Đóng trình duyệt; trạng thái thanh toán được cập nhật qua IPN, không phụ thuộc trang này.

## Lỗi thường gặp

- **Mở URL thấy lỗi 502:** API hoặc sandbox chưa chạy.
- **Tunnel không tạo được trên máy từng cấu hình Cloudflare:** Quick Tunnel không chạy khi thư mục `.cloudflared` có file `config.yaml`; đổi tên file đó tạm thời.
