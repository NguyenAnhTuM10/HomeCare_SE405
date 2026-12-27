# HomeCare mobile (Expo)

App cho **khách hàng và kỹ thuật viên**; quản trị dùng web. Các luồng và màn hình: [docs/luong-app.md](../docs/luong-app.md). Khung app, phiên đăng nhập, điều hướng: [docs/specs/mobile-app.md](../docs/specs/mobile-app.md).

| Thành phần | Phiên bản                                      |
| ---------- | ---------------------------------------------- |
| Expo SDK   | 58 (React Native 0.88, React 19.3)             |
| Điều hướng | Expo Router, màn hình nằm trong `src/app/`     |
| Giao diện  | NativeWind 4.2.7 + Tailwind 3.4.19 (giống web) |
| Icon       | lucide-react-native 1.71.0 (giống web)         |
| Phiên      | `expo-secure-store` (refresh token)            |

## Chạy thử

```bash
pnpm install                                  # ở thư mục gốc repo
pnpm --filter @homecare/mobile start          # Android dev build / iPhone dev build
pnpm --filter @homecare/mobile start:go       # iPhone chạy Expo Go (không cần dev build)
```

- **Android:** bản dev build (EAS): `pnpm --filter @homecare/mobile build:android`
  (cần đăng nhập `eas login`; cài APK trả về, sau đó `start` để nạp JS).
- **Android, bản demo:** `npx eas-cli@28.2.0 build --platform android --profile preview` (chạy trong
  `mobile/`). APK chứa sẵn JS và gọi thẳng server staging ghi trong `eas.json`, không cần bật máy tính.
- **iPhone:** Expo Go quét mã QR với `start:go` (hoặc bấm `s` trong terminal để đổi chế độ).
- Máy thật và máy tính phải **cùng mạng Wi-Fi**. App tự lấy IP LAN của máy chạy Expo và gọi API ở
  cổng `4000`; nếu API ở chỗ khác, đặt biến môi trường:

```bash
EXPO_PUBLIC_API_URL=https://api.example.com/api/v1 pnpm --filter @homecare/mobile start
```

Đăng nhập bằng email khách hàng hoặc mã kỹ thuật viên (`TECH-088`). Tài khoản mẫu và mật khẩu lấy
theo `SEED_*` trong `backend/.env` ([README gốc](../README.md)). Tài khoản `ADMIN` bị từ chối trên
app — quản trị dùng web.

## Cấu trúc

```
src/app/                     đường dẫn màn hình (mỏng, chỉ gọi màn trong src/features)
  (auth)/                    đăng nhập, đăng ký, quên mật khẩu, xin làm thợ
  (app)/customer/(tabs)/     Trang chủ, Lịch, Cộng đồng, Chợ, Tài khoản; đặt lịch, thanh toán, theo dõi
  (app)/customer/            màn con xếp chồng lên trên: chợ, bán hàng, đồ cũ, cộng đồng, ví, chat
  (app)/technician/          Tổng quan, Công việc, Vị trí, Báo cáo, Hồ sơ, Thu nhập
src/features/<phần>/         code từng màn
src/ui/                      bộ giao diện dùng chung (Press, Card, Button, Screen…)
src/auth/                    phiên đăng nhập, khu vực theo vai trò
src/lib/                     gọi API, dữ liệu (useLoad), realtime, vị trí, thông báo, điều hướng
```

Luồng: mở app → đổi refresh token trong SecureStore lấy access token mới → vào tab theo vai trò.
Access token chỉ nằm trong RAM 15 phút; mọi request 401 được refresh **một lần** (single-flight để
không tự kích hoạt phát hiện đánh cắp token, ADR-0004). Phiên bị thu hồi → quay lại màn đăng nhập.

## Quy ước

- Phía khách, chỉ năm màn trên thanh tab (và Đặt lịch, Thanh toán, Theo dõi…) nằm trong `customer/(tabs)/`. Màn con đặt cạnh thư mục đó để xếp chồng lên trên, nhờ vậy Quay lại luôn về màn vừa rời. Đi tới một tab dùng `openTab`, nút Quay lại dùng `useGoBack` hoặc `goBackOr` (`src/lib/navigation.ts`), không gọi thẳng `router.dismissTo` sang tab khác.
- Chỉ cài thư viện bằng `npx expo install <tên>` (chạy trong `mobile/`) để lấy đúng phiên bản hợp với SDK.
- Màn mới dùng `@/ui`; màn đặt lịch cũ giữ theo prototype ([chi tiết](../docs/frontend-migration.md)).
- Không truyền hàm vào `style` của `Pressable`: trên máy thật mất hết kiểu. Dùng `Press`.
- `react-native-css-interop` được khai báo trực tiếp vì pnpm cài thư viện tách biệt: NativeWind cần nó ở cấp app. Khi nâng NativeWind phải nâng cả gói này cho khớp.
- Trước khi mở PR: `pnpm --filter @homecare/mobile lint` và `pnpm --filter @homecare/mobile typecheck`
  (CI chạy hai lệnh này trong job **Mobile · Lint · Typecheck**).
- Kiểm tra quyền chỉ là UX; API kiểm tra lại vai trò ở mọi request.
