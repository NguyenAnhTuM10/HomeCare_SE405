# Spec: Gợi ý theo ngữ cảnh, có lý do — HC-43 (kèm seed HC-41)

- Module: recommendation (gói 4) · Trạng thái: đang chạy
- Liên quan: HC-41 (seed lịch sử), HC-23 (`DeviceFact`/`ReminderFact`), HC-98 (trang chủ app), HC-48 (push gợi ý)
- Code: `backend/src/modules/recommendation`, `packages/shared/src/recommendation.ts`,
  `backend/prisma/seed.ts` (phần HC-41), `backend/test/recommendation.e2e-spec.ts`,
  `mobile/src/features/customer/home`

## 1. Mục tiêu

- Mục “Gợi ý cho bạn” trên app trả **dịch vụ cụ thể kèm lý do** người dùng hiểu được, thay cho “Cảnh báo thông minh”
  dạng luật cứng.
- Dùng đúng ngữ cảnh: vị trí (chỉ khi khách cho phép), thời tiết, thiết bị/nhắc bảo trì, lịch sử đặt, xu hướng khu
  vực và số KTV gần.
- Điểm số **theo luật**, giải thích được; không dùng mô hình hộp đen.

## 2. Phạm vi

|                   |                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Trong phạm vi** | `GET /recommendations`, chấm điểm theo luật, lý do tiếng Việt, thời tiết Open-Meteo, seed lịch sử giả lập (HC-41) |
| **Ngoài phạm vi** | Học máy. Bản đồ nhiệt cho admin ở [admin.md](admin.md) mục 4                                                      |

## 3. Màn app

- `mobile/src/features/customer/home/index.tsx` (tab Trang chủ) có mục **"Nên làm cho nhà bạn"** với hai gợi ý kèm lý do.
- Mỗi thẻ hiển thị dịch vụ, điểm phù hợp, giá/thời lượng và **từng lý do** kèm icon theo mã lý do.
- Nếu chưa có quyền vị trí, app chỉ gọi API không kèm toạ độ; nút “Dùng vị trí của tôi” mới xin quyền. Khi đã cấp
  quyền trước đó, app lấy vị trí hiện tại và hiển thị quận/thời tiết.

## 4. Luồng người dùng

1. App mở trang chủ; nếu khách đã cấp quyền vị trí, app gửi `lat/lng`; không thì bỏ trống.
2. `GET /recommendations?lat=&lng=&limit=` → server đọc thiết bị, nhắc còn mở, lịch sử đã hoàn tất, danh mục dịch vụ.
3. Có vị trí: server tra quận gần nhất, gọi Open-Meteo (cache Redis 30 phút), gom nhu cầu 60 ngày theo ô lưới ~1 km,
   đếm KTV phục vụ quận.
4. Server chấm điểm từng dịch vụ, gắn lý do, sắp xếp giảm dần và trả tối đa `limit` (mặc định 5).
5. App hiển thị thẻ dịch vụ + các lý do; bấm vào mở đúng dịch vụ/thiết bị/nhắc.

## 5. API (hợp đồng)

| Method | Path                      | Vai trò  | Request (zod schema)             | Response                 | Lỗi (`code`)                     |
| ------ | ------------------------- | -------- | -------------------------------- | ------------------------ | -------------------------------- |
| GET    | `/api/v1/recommendations` | CUSTOMER | `listRecommendationsQuerySchema` | `RecommendationResponse` | `VALIDATION_FAILED`, `FORBIDDEN` |

- Query `.strict()`: `lat` (−90..90), `lng` (−180..180) — gửi **cả cặp hoặc không gửi gì**; `limit` 1..10, mặc định 5.
- Response: `{ generatedAt, location: { used, district }, weather, items[] }`.
- Mỗi item: `{ service, score (0..100), reasons[{code,text}], deviceId, deviceName, reminderId, dueDate }`.
- Mã lý do: `DEVICE_DUE`, `DEVICE_HEALTH_LOW`, `REMINDER_DUE`, `HISTORY_FREQUENT`, `AREA_TREND`, `WEATHER_HOT`,
  `WEATHER_RAIN`, `NEARBY_TECHNICIANS`, `POPULAR`.

## 6. Dữ liệu & seed HC-41

- Recommendation **không sở hữu bảng mới**: đọc qua service công khai của `profile`, `booking`, `catalog`, `technician`.
- `booking.getCustomerServiceHistory` trả số lần đã hoàn tất theo `serviceId` trong 180 ngày.
- `booking.getAreaServiceDemand` gom các booking `COMPLETED` trong 60 ngày theo ô lưới `round(lat,2),round(lng,2)`
  (~1,1 km). Chỉ khóa ô + `serviceId` + số lượt rời khỏi module; **toạ độ thô không được lưu cho phân tích**.
- `TechnicianDirectoryService.countAvailableByDomain(district)` đếm KTV ở quận gần nhất theo từng nhóm dịch vụ, cùng điều kiện với điều phối: đang bật nhận việc, tài khoản không bị khóa, không bị tạm ngưng vì nợ. Mỗi dịch vụ chỉ tính thợ đúng kỹ năng.
- Thời tiết: Open-Meteo `current=temperature_2m,precipitation,weather_code`, không cần key; cache Redis theo ô lưới;
  lỗi mạng/parse → `weather = null`, gợi ý vẫn chạy.
- **HC-41 seed:** 233 booking `COMPLETED` giả lập trên 22 quận/huyện TP.HCM, có toạ độ, thời gian trong 90 ngày và
  loại dịch vụ; mã `HC-SEED-*`, `note` ghi rõ “Dữ liệu giả lập HC-41”. Seed idempotent (xoá theo tiền tố trước khi tạo).
  Đây là dữ liệu **giả lập** để bản đồ nhiệt/gợi ý khu vực có ý nghĩa, không phải số liệu thật khi bảo vệ.

## 7. Quy tắc chấm điểm & chống lạm dụng

| Nguồn              | Điểm tối đa | Ví dụ lý do                                                              |
| ------------------ | ----------- | ------------------------------------------------------------------------ |
| Sức khỏe thiết bị  | 35          | “Tủ lạnh Samsung chỉ còn 44% sức khỏe, nên kiểm tra sớm.”                |
| Quá hạn/tới hạn    | 20          | “Tủ lạnh Samsung đã quá hạn bảo trì 3 ngày (chu kỳ 180 ngày).”           |
| Nhắc còn mở        | 15          | “Nhắc ‘Vệ sinh lưới lọc máy lạnh’ đã quá hạn.”                           |
| Lịch sử khách      | 18          | “Bạn đã đặt ‘Tổng vệ sinh căn hộ’ 3 lần trong 6 tháng gần đây.”          |
| Xu hướng khu vực   | 20          | “Quận 7 có 9 lượt đặt ‘Vệ sinh máy lạnh’ trong 60 ngày.”                 |
| Thời tiết          | 18 / 14     | “Trời nóng 35°C — nên vệ sinh máy lạnh…”, “Mưa 3.2 mm — kiểm tra rò rỉ…” |
| Thợ gần            | 6           | “Có 2 kỹ thuật viên phục vụ Quận 7, có thể đến sớm.”                     |
| Fallback khách mới | 10..8       | “Dịch vụ phổ biến được nhiều khách HomeCare lựa chọn.”                   |

- Điểm cộng dồn, chặn trần 100; sắp xếp điểm giảm dần rồi tên dịch vụ. Không có dữ liệu → 3 dịch vụ phổ biến.
- **Vị trí chỉ dùng khi khách gửi**: không có `lat/lng` thì không gọi thời tiết/khu vực/thợ gần, không lưu gì.
- **IDOR:** chỉ đọc thiết bị/nhắc/lịch sử của `@CurrentUser()`; e2e có ca thiết bị nhà khác không xuất hiện.
- **Không lộ dữ liệu nội bộ:** response không có `userId`, toạ độ thô, số liệu KTV cụ thể.

## 8. Gợi ý chủ động qua thông báo

Mỗi ngày, worker gửi tối đa một gợi ý cho mỗi khách có thiết bị, trong khung 8 giờ tới trước 20 giờ (giờ Việt Nam).

- Khóa Redis theo ngày nên nhiều worker cũng chỉ quét một lượt. Khóa `recommendation:{userId}:{ngày}` trong bảng `notifications` chặn gửi trùng.
- Chỉ gửi khi gợi ý đầu tiên có **lý do thật** (thiết bị, lịch sử, khu vực, thời tiết). Gợi ý "phổ biến" thì bỏ qua. Số trong câu là số lúc gửi, không bịa.
- Vị trí lấy từ địa chỉ mặc định. Tắt "Cảnh báo đến hạn bảo trì vật dụng" thì chỉ còn mục trong app, không đẩy.
- Bấm vào mở màn đặt lịch. Mẫu `recommendation.suggested`. Test: `recommendation-push.e2e`.

## 9. Kiểm thử

- **Unit (7), `domain/recommendation.scoring.spec.ts`:** lý do thiết bị, lịch sử, ngưỡng khu vực ≥3, thời tiết nóng/mưa,
  thợ gần chỉ khi có vị trí, fallback khách mới, chặn trần 100.
- **E2E (6), `backend/test/recommendation.e2e-spec.ts`:** 401/403; không vị trí vẫn có gợi ý thiết bị/lịch sử và không
  gọi thời tiết; có vị trí thêm `WEATHER_HOT`, `AREA_TREND`, `NEARBY_TECHNICIANS`; IDOR; thời tiết lỗi vẫn trả gợi ý;
  query sai (một toạ độ, ngoài biên, limit 0/11, trường lạ) trả 400.
- **Seed:** `pnpm db:seed` in ra số booking giả lập và cảnh báo rõ là dữ liệu giả lập.

## 10. Câu hỏi mở

1. Có cần lưu ảnh chụp (snapshot) nhu cầu khu vực theo ngày thay vì gom lúc đọc khi dữ liệu lớn?
2. Vị trí KTV hiện chỉ có khu vực phục vụ dạng chữ; khi có toạ độ nhà thợ, thay `countAvailableByDomain` bằng khoảng cách thật.
3. Trọng số từng luật có cần học từ dữ liệu đặt lịch thật sau khi có đủ mẫu?
