# Spec: Push gợi ý chủ động — HC-48

- Module: recommendation + notifications (gói A/3) · Vùng code: `backend/src/modules/recommendation`, `backend/src/modules/notifications`, `packages/shared/src/notifications.ts`, `backend/src/modules/profile` (đọc vị trí/ứng viên qua service)
- Liên quan: HC-43 (gợi ý theo ngữ cảnh), HC-44 (thông báo in-app + push + email), HC-93 (tùy chọn thông báo)
- Trạng thái: Đã xong (2026-12-22)

## 1. Mục tiêu

- Mỗi ngày gửi tối đa một gợi ý chủ động cho khách có thiết bị, kèm lý do thật (thiết bị quá hạn, nhắc còn mở,
  lịch sử, xu hướng khu vực, thời tiết, thợ gần quận) để kéo khách đặt lại dịch vụ.
- Không làm phiền: giới hạn tần suất và tôn trọng tùy chọn thông báo.

## 2. Hành vi

- `ProactiveSuggestionService.tick()` chỉ bắt đầu lượt gửi từ 08:00 đến trước 20:00 giờ Việt Nam (UTC+7).
  Ngoài khung giờ này, lượt quét kết thúc trước khi lấy khóa Redis hoặc gửi thông báo.
- Job chạy trong `worker` (`RecommendationWorkerModule`, `setInterval` theo `RECOMMENDATION_PUSH_POLL_MS`, mặc định 1 giờ).
  `ProactiveSuggestionService.tick()` giành khóa Redis `{QUEUE_PREFIX}:recommendation:push:day:{YYYY-MM-DD}` (giờ Việt Nam, TTL 23 giờ)
  nên nhiều replica cũng chỉ quét một lần mỗi ngày. Lỗi Redis thì bỏ lượt để không gửi trùng.
- Ứng viên: khách có ít nhất một thiết bị (`ProfileService.listSuggestionCandidateUserIds`, đọc hết theo lô 500).
- Với mỗi khách: lấy toạ độ **địa chỉ mặc định** (`ProfileService.getSuggestionLocation`) nếu có → gọi
  `RecommendationService.getRecommendations(userId, { lat, lng, limit: 1 })`. Không có địa chỉ thì chấm điểm không kèm vị trí.
- Chỉ gửi khi gợi ý đầu tiên có **lý do thật** (không phải fallback `POPULAR`). Không có thì bỏ qua.
- Nội dung: `recommendation.suggested` — tiêu đề "Gợi ý chăm sóc nhà", thân bài ghép tối đa 3 lý do từ bộ chấm điểm.
  Nhiệt độ, số ngày quá hạn, số kỹ thuật viên trong câu là **dữ liệu thật lúc gửi** (cùng lần chấm điểm đó).
  Không đưa khoảng cách thợ nếu không có toạ độ thợ (không bịa số).
- Giới hạn tần suất: `dedupeKey = recommendation:{userId}:{YYYY-MM-DD}` trong bảng `notifications`, nên job chạy lại
  cũng chỉ có một thông báo/khách/ngày.
- Tôn trọng tùy chọn thông báo: dùng chung công tắc `maintenanceDue` ("Cảnh báo đến hạn bảo trì vật dụng").
  Tắt → chỉ có mục in-app (REALTIME), không push. Không có công tắc mới.
- Lỗi một khách không chặn các khách khác (log warn, tiếp tục).

## 3. Hợp đồng

- `NotificationTemplate.RECOMMENDATION_SUGGESTED = 'recommendation.suggested'`.
- `NotificationData['recommendation.suggested'] = { serviceId, serviceCode, serviceTitle, message, deviceId }`.
- `data` này chạm app cùng push/in-app như mọi thông báo khác; khách bấm vào thì app mở màn đặt lịch.

## 4. Kiểm thử

- Unit:
  - `domain/suggestion.message.spec.ts`: chỉ lý do thật mới đủ trigger; không bịa số; khóa ngày giờ Việt Nam.
  - `service/proactive-suggestion.service.spec.ts`: khóa ngày; dedupeKey theo ngày; dùng địa chỉ mặc định; bỏ fallback; một khách lỗi không dừng cả lượt.
  - `notifications/domain/notification.channels.spec.ts` + `notification.templates.spec.ts`: tắt `maintenanceDue` → chỉ REALTIME; render đúng tiêu đề/thân.
- E2E (`backend/test/recommendation-push.e2e-spec.ts`): một thông báo/khách/ngày, có PUSH, nội dung chứa nhiệt độ và quận thật,
  khách khác không thấy (IDOR), tắt tùy chọn chỉ còn REALTIME, khách mới không bị push POPULAR, `tick()` giữ khóa ngày.
