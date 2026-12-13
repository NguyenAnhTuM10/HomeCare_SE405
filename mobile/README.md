# HomeCare mobile (Expo)

App cho **khách hàng và kỹ thuật viên**. Sau khi đăng nhập bằng tài khoản kỹ thuật viên, app mở tab **Công việc** với danh sách, chi tiết và thao tác trạng thái qua API thật.

| Thành phần | Phiên bản                                      |
| ---------- | ---------------------------------------------- |
| Expo SDK   | 58 (React Native 0.88, React 19.3)             |
| Điều hướng | Expo Router, màn hình nằm trong `src/app/`     |
| Giao diện  | NativeWind 4.2.7 + Tailwind 3.4.19 (giống web) |
| Icon       | lucide-react-native 1.71.0 (giống web)         |

## Chạy thử

```bash
pnpm install                       # ở thư mục gốc repo
pnpm --filter @homecare/mobile start
```

Quét mã QR hiện ra bằng app **Expo Go** (Android hoặc iPhone, cùng mạng Wi-Fi với máy tính).

Đặt `EXPO_PUBLIC_API_URL` thành URL API kết thúc bằng `/api/v1` khi dùng máy chủ riêng. Xem [spec HC-34](../docs/specs/technician-mobile-jobs.md) để kiểm tra luồng công việc.

## Quy ước

- Chỉ cài thư viện bằng `npx expo install <tên>` (chạy trong `mobile/`) để lấy đúng phiên bản hợp với SDK.
- Giao diện giống ≥ 90% prototype: dùng lại màu, font, icon, câu chữ; bố cục theo điện thoại.
- `react-native-css-interop` được khai báo trực tiếp vì pnpm cài thư viện tách biệt: NativeWind cần nó ở cấp app. Khi nâng NativeWind phải nâng cả gói này cho khớp.
