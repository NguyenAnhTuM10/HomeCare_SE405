# Spec: Nhập bằng giọng nói trong màn chat trợ lý (HC-96)

- Module: assistant (app) · Người phụ trách: Gói 3 · Trạng thái: **Nháp**
- Liên quan: HC-96; màn trợ lý [mobile-assistant-chat.md](mobile-assistant-chat.md) (HC-58) đã liệt "nhập bằng giọng nói" ở mục "Ngoài phạm vi"; [assistant.md](assistant.md) mục 2 cũng ghi đây là phần chưa làm. Làm sau HC-58 (đã merge #92).
- Code: `mobile/src/features/assistant` (`voice-input-*.ts(x)`, `use-voice-input.ts`); `components/chat/ChatComposer.tsx` chỉ thêm prop tuỳ chọn `accessory` — xem mục 2.

## 1. Mục tiêu

Khách bấm nút micro trong thanh soạn tin của màn Trợ lý đặt lịch, đọc câu hỏi bằng tiếng Việt thay vì gõ tay; chữ nhận dạng được đổ vào ô soạn để khách xem lại/sửa rồi tự bấm Gửi — không tự động gửi thay khách.

**Xong khi:** bấm mic, nói "Đặt vệ sinh máy lạnh sáng thứ 7 ở nhà", chạm nút mic trong panel để dừng, chữ xuất hiện đúng trong ô soạn; bấm Gửi đi bằng đúng hàm `send()` hiện có của màn trợ lý — không có endpoint hay bảng dữ liệu nào mới.

## 2. Phạm vi

**Trong phạm vi**

- Nút mic chỉ có icon, nằm trong thanh soạn tin của màn Trợ lý, giữa ô nhập và nút Gửi, trên nền trắng của thanh. `ChatComposer` dùng chung thêm prop tuỳ chọn `accessory` để màn trợ lý truyền nút vào; chat khách–thợ (HC-94) không truyền nên hiển thị y như cũ.
- Bấm mic → panel ghi âm kéo lên từ đáy màn hình (cùng kiểu bottom sheet với màn Thiết bị): nút mic lớn có vòng sóng lan ra khi đang ghi, đồng hồ ghi âm, chạm nút mic trong panel để dừng.
- Xin quyền microphone lần đầu bấm mic; ghi âm tối đa 20 giây (tự dừng khi chạm giới hạn); nhận dạng giọng nói tiếng Việt (`vi-VN`), chỉ lấy kết quả cuối (không hiện transcript tạm thời khi đang nói).
- Chờ kết quả nhận dạng tối đa WAIT_TIME (`VOICE_INPUT_WAIT_TIME_SECONDS`, 10 giây); quá hạn thì báo "Không thể xác định giọng nói".
- 4 trạng thái: `idle` / `recording` / `processing` / `error` (từ chối quyền, không nhận dạng được, quá WAIT_TIME). Thiết bị không hỗ trợ nhận dạng thì ẩn nút mic, không thành trạng thái lỗi.
- Chèn transcript vào ô soạn (nối vào chữ đang gõ dở nếu có), không tự gửi.

**Ngoài phạm vi**

- Backend/API mới, bảng dữ liệu mới, đổi `packages/shared` (ticket yêu cầu tái dùng nguyên `sendAssistantMessage`).
- Thêm nút mic ở chat khách–thợ (HC-94) hay bất kỳ màn nào khác ngoài Trợ lý.
- Hiển thị transcript tạm thời (partial/streaming) khi đang nói; sóng âm theo âm lượng thật (vòng sóng hiện là hiệu ứng cố định).
- Text-to-speech (đọc câu trả lời của trợ lý) — ticket chỉ nói chiều nhập.
- Theo dõi/số liệu việc dùng mic (app chưa có analytics SDK).

Đường dẫn trong mô tả Jira (`mobile/app/(customer)/assistant`) là cấu trúc trước HC-15 (như đã ghi ở HC-58); code hiện ở `mobile/src/features/assistant`.

## 3. Luồng người dùng

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> recording: Bấm mic trong thanh soạn (đã có hoặc vừa được cấp quyền)
  idle --> error: Bấm mic, quyền bị từ chối
  recording --> processing: Chạm nút mic trong panel, hoặc đủ 20 giây
  processing --> idle: Có transcript, đã chèn vào ô soạn
  processing --> error: Không nhận dạng được, hoặc quá WAIT_TIME
  error --> recording: Thử lại / Cho phép micro
  recording --> idle: Huỷ (X, chạm nền mờ, Back)
  processing --> idle: Huỷ
  error --> idle: Huỷ
```

Panel mở khi state máy rời `idle` và đóng khi về `idle`. Xin quyền diễn ra trong lúc còn `idle` (chưa mở panel); kết quả xin quyền quyết định vào `recording` hay `error`.

1. Bấm mic trong thanh soạn lần đầu: đóng bàn phím, xin quyền microphone (và quyền nhận dạng giọng nói trên iOS). Được cấp → panel kéo lên, ghi âm ngay. Bị từ chối → panel kéo lên ở trạng thái lỗi quyền.
2. Các lần sau: quyền đã có thì bấm mic là ghi âm ngay; quyền đã bị từ chối trước đó thì panel hiện lỗi quyền (nút "Mở cài đặt" nếu không hỏi lại được — `canAskAgain === false`, giống pattern `features/technician/reports/capture.tsx`).
3. Đang `recording`: nút mic lớn màu đỏ có vòng sóng lan ra, đồng hồ đếm lên `00:00 → 00:20`. Chạm nút mic để dừng; tự dừng khi đủ 20 giây. Thư viện cũng tự kết thúc khi khách nói xong và ngừng (mục 6): khi đó đi thẳng tới kết quả ở bước 4, không cần chạm.
4. Dừng ghi → `processing` (spinner thay nút mic, không chạm được) → thư viện trả transcript trong WAIT_TIME:
   - Có chữ: nối vào cuối nội dung đang gõ dở trong ô soạn (cách nhau một dấu cách), cắt bớt nếu vượt `ASSISTANT_MESSAGE_MAX_LENGTH`; về `idle`, panel đóng. Khách tự xem lại rồi bấm Gửi — dùng nguyên `send(text)` đã có, không có đường nào tự gửi thay khách.
   - Không có chữ (im lặng, hoặc lỗi thư viện): `error` "Không nghe rõ", ô soạn không đổi.
   - Quá WAIT_TIME chưa có kết quả: `error` "Không thể xác định giọng nói", ô soạn không đổi; kết quả đến muộn sau đó bị bỏ.
5. Huỷ bất cứ lúc nào panel đang mở (nút X, chạm nền mờ, nút Back của Android): bỏ phần đang ghi/đang xử lý, về `idle`, ô soạn không đổi.
6. Màn trợ lý đang chờ trợ lý trả lời (`asking`) hoặc đang xác nhận lịch nháp (`drafts.confirming`): nút mic trong thanh soạn bị khóa như nút Gửi.

## 4. Giao diện

### 4.1 Nút mic trong thanh soạn

Chỉ icon (lucide `Mic`, màu indigo-600), vùng chạm 44×44 như nút Gửi, không có nền màu; đổi nền nhạt khi đang chạm. Mờ đi và không bấm được khi bị khóa (mục 3 bước 6) hoặc khi panel đang mở.

### 4.2 Panel ghi âm

| Trạng thái   | Tiêu đề                  | Nội dung                                                                                                                   | Tương tác                              |
| ------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `recording`  | Đang nghe…               | Nút mic lớn đỏ (rose-600) có 2 vòng sóng lệch nửa nhịp; đồng hồ `00:07`; dòng "Chạm vào micro để dừng · tự dừng sau 00:20" | Chạm nút mic để dừng                   |
| `processing` | Đang nhận dạng…          | Spinner indigo trong vòng tròn nhạt; "Đang chuyển giọng nói thành chữ…"                                                    | Không chạm được (chỉ huỷ)              |
| `error`      | Chưa nhập được giọng nói | Icon `MicOff` trong vòng tròn hồng nhạt; thông báo lỗi; một nút hành động                                                  | Nút hành động theo bảng dưới, hoặc huỷ |

Mọi trạng thái đều có nút X ở góc phải tiêu đề; chạm nền mờ hoặc Back của Android cũng là huỷ. Khi panel trượt xuống, nội dung cuối cùng được giữ nguyên tới khi đóng hẳn.

Nội dung lỗi theo nguyên nhân:

| Nguyên nhân                                   | Thông báo                                                                    | Nút                |
| --------------------------------------------- | ---------------------------------------------------------------------------- | ------------------ |
| Chưa cấp quyền, còn hỏi lại được              | "Cần quyền micro để nhập bằng giọng nói."                                    | **Cho phép micro** |
| Từ chối vĩnh viễn (`canAskAgain === false`)   | "Cần quyền micro để nhập bằng giọng nói."                                    | **Mở cài đặt**     |
| Không nhận dạng được / im lặng / lỗi thư viện | "Không nghe rõ, vui lòng thử lại."                                           | **Thử lại**        |
| Quá WAIT_TIME chưa có kết quả                 | "Không thể xác định giọng nói, vui lòng thử lại."                            | **Thử lại**        |
| Thiết bị không hỗ trợ nhận dạng               | Ẩn hẳn nút mic ngay từ đầu (kiểm lúc màn mở, xem mục 6) — không hiện lỗi này | —                  |

Không có trạng thái riêng cho mất mạng: nhận dạng chạy on-device (mục 6), app không tự gọi API nào của HomeCare trong luồng này; lỗi phát sinh từ thư viện (kể cả do thiết bị cần mạng ngầm) rơi vào "Không nghe rõ", còn treo không trả gì thì rơi vào WAIT_TIME.

## 5. Giao diện so với prototype

Prototype (`legacy/`, `frontend/src/features`) không có tính năng giọng nói (giống HC-58). Panel dùng đúng kiểu bottom sheet đã có ở màn Thiết bị (`Modal` slide, nền `slate-950/40`, `rounded-t-3xl`, nút X); icon lấy từ bộ `lucide-react-native` đang dùng (`Mic`, `MicOff`, `X`); vòng sóng dùng `Animated` có sẵn của React Native, không thêm thư viện animation. Ảnh màn hình (thanh soạn có nút mic, panel đang ghi, panel lỗi quyền, panel quá WAIT_TIME) kèm trong PR.

## 6. Dependency

- Thư viện: **`expo-speech-recognition` `~58.2.0`** (dòng 58.x đi với Expo SDK 58; on-device, bọc `SpeechRecognizer` của Android và `SFSpeechRecognizer` của iOS) — không gọi API STT ngoài, không giữ key, khớp yêu cầu "không tạo API/backend mới" của ticket. Mọi lời gọi tới thư viện nằm ở `mobile/src/lib/speech`.
  - Là native module: cần thêm config plugin vào `mobile/app.json` và **build lại dev client** (như kinh nghiệm HC-93 với `expo-notifications`) — chỉ `pnpm start` không đủ.
  - Quyền khai báo qua plugin: Android `RECORD_AUDIO` và `<queries>` cho dịch vụ nhận dạng của app Google (`com.google.android.googlequicksearchbox`, bắt buộc từ Android 11 để app thấy dịch vụ); iOS `NSMicrophoneUsageDescription` và `NSSpeechRecognitionUsageDescription` (chuỗi tiếng Việt). Đã kiểm bằng `expo prebuild`.
  - **Phải sửa cả plugin `expo-camera`:** `"microphonePermission": false` không chỉ là "không xin" — plugin quyền iOS của Expo **xoá** `NSMicrophoneUsageDescription` khỏi Info.plist khi giá trị là `false` (đã đối chứng bằng `expo prebuild`: giữ `false` thì Info.plist mất khoá này, iOS tắt app khi xin quyền mic). Nay đặt cùng chuỗi mô tả với plugin STT. `recordAudioAndroid: false` giữ nguyên (chỉ là không thêm `RECORD_AUDIO`, không chặn).
  - Gói này gọi `requireNativeModule` ngay khi import, nên trên Expo Go và Jest import thẳng sẽ làm sập màn hình. `lib/speech` chỉ import kiểu và lấy module bằng `requireOptionalNativeModule`: thiếu module (Expo Go) hoặc máy không có dịch vụ nhận dạng (`isRecognitionAvailable()`) thì ẩn hẳn nút mic. Hệ quả: **iPhone chạy Expo Go không thấy nút mic**, phải dùng dev build để thử.
  - Chế độ **không liên tục** (`continuous: false`): Android 12 trở xuống không hỗ trợ chế độ liên tục, và mỗi phiên chỉ trả một kết quả cuối. Thư viện tự kết thúc khi khách nói xong (Android, iOS 18+: khi có kết quả cuối; iOS 17 trở xuống: sau 3 giây im lặng) — nên ngoài chạm để dừng, panel cũng tự xong khi khách ngừng nói.
  - Bộ nhận dạng của máy dùng chung: mỗi lúc một phiên; phiên mới chờ phiên trước báo `end` (tối đa 1,5 giây) để sự kiện đến muộn của phiên cũ không bị tính cho phiên mới. Lỗi `aborted` (do chính app huỷ) bị bỏ qua.
  - Độ chính xác tiếng Việt tùy thiết bị/phiên bản hệ điều hành; ở Android, chế độ mặc định vẫn có thể gọi ngầm ra server nhận dạng của Google (không phải offline tuyệt đối) — chấp nhận được vì không nhạy cảm hơn mức tin nhắn gõ tay đã gửi cho Gemini (banner cảnh báo sẵn có ở mục 1 của HC-58).
- Không thêm `expo-av`/`expo-audio`: không cần giữ file ghi âm, thư viện STT tự ghi và trả chữ.

## 7. Kiểm thử

- **Unit** (`voice-input-state.ts`, hàm thuần tách khỏi React): chuyển trạng thái theo từng sự kiện (dừng được lúc đang ghi, bấm lại lúc `processing` bị bỏ qua, đủ 20 nhịp tự sang `processing`, `PROCESSING_TIMEOUT` → lỗi `timeout`, huỷ từ mọi trạng thái về `idle`, `PRESS_MIC` bị bỏ qua khi quyền bị từ chối vĩnh viễn); nội dung lỗi và nút theo nguyên nhân; định dạng đồng hồ `mm:ss`; nối transcript vào chữ đang gõ dở (có dấu cách, cắt theo `ASSISTANT_MESSAGE_MAX_LENGTH`).
- **Ca bị từ chối (IDOR/sai vai trò):** không áp dụng — không có API hay vai trò mới (giống ghi chú ở HC-87); toàn bộ thay đổi chỉ ở client.
- **Thủ công trên máy thật** (thư viện native, không chạy được trên Expo Go hay giả lập thiếu service nhận dạng):
  1. Lần đầu bấm mic: bàn phím đóng, hộp thoại xin quyền hệ điều hành hiện ra; Cho phép → panel kéo lên, ghi âm ngay.
  2. Từ chối quyền lần đầu: panel lỗi + nút Cho phép micro; từ chối tiếp (hệ điều hành không hỏi lại): nút đổi thành Mở cài đặt.
  3. Nói một câu đặt lịch, chạm nút mic để dừng: chữ đúng xuất hiện trong ô soạn, panel đóng, không tự gửi; bấm Gửi: tin đi bình thường qua `sendAssistantMessage`.
  4. Im lặng hoàn toàn hoặc nói quá nhỏ: panel lỗi "Không nghe rõ…", ô soạn không đổi.
  5. Nói liên tục quá 20 giây: tự dừng ở `00:20`, vẫn chuyển `processing` với phần đã ghi được.
  6. Huỷ bằng X, chạm nền mờ, Back của Android trong lúc ghi và lúc nhận dạng: panel đóng, ô soạn không đổi, không có chữ đến muộn chèn vào sau đó.
  7. Bấm mic trong lúc trợ lý đang trả lời (`asking`) hoặc đang xác nhận lịch nháp: nút mic bị khóa như nút Gửi.
  8. Có cuộc gọi đến giữa lúc ghi âm: không crash app, rơi về `error`.
  9. Chat khách–thợ (HC-94): thanh soạn không có nút mic, hiển thị như trước.
  10. Nói một câu rồi ngừng, không chạm: thư viện tự kết thúc, panel tự đóng (Android, iOS 18+) hoặc sau khoảng 3 giây im lặng (iOS 17 trở xuống).
  11. Mở màn trợ lý trên Expo Go: không có nút mic, màn hình không lỗi.
  12. iOS (dev build): hai hộp thoại xin quyền (micro, nhận dạng giọng nói) hiện đúng chuỗi mô tả tiếng Việt; sau đó Cài đặt › HomeCare có hai công tắc tương ứng.

DoD về zod `.strict()`, `AppException`, transaction/audit/outbox không áp dụng: ticket không thêm hợp đồng API, không đổi trạng thái nghiệp vụ hay dữ liệu server.

## 8. Quyết định

| #   | Vấn đề                                     | Quyết định                                                                                                                                                                                                                          |
| --- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Thư viện STT (on-device hay gọi API ngoài) | On-device, `expo-speech-recognition` — không cần backend/key mới, khớp yêu cầu ticket; đổi lại độ chính xác tùy máy                                                                                                                 |
| 2   | Vị trí nút mic                             | Trong thanh soạn của màn Trợ lý, giữa ô nhập và nút Gửi, chỉ icon. `ChatComposer` thêm prop tuỳ chọn `accessory` thay vì nhân bản thanh soạn; HC-94 không truyền nên không đổi (thay quyết định ban đầu "không sửa `ChatComposer`") |
| 3   | Cách thao tác ghi âm                       | Bấm mic trong thanh soạn → panel kéo lên và ghi ngay; chạm nút mic trong panel để dừng (không phải bấm giữ)                                                                                                                         |
| 4   | Giới hạn thời lượng ghi âm                 | 20 giây, tự dừng khi chạm giới hạn; đồng hồ đếm lên `mm:ss`                                                                                                                                                                         |
| 5   | Transcript tạm thời khi đang nói           | Không hiển thị — chỉ lấy kết quả cuối sau khi dừng, tránh gõ nhầm giữa chừng                                                                                                                                                        |
| 6   | Transcript đổ vào ô soạn thế nào           | Nối vào cuối chữ đang gõ dở (nếu có), cách một dấu cách; không tự gửi                                                                                                                                                               |
| 7   | Thiết bị không hỗ trợ nhận dạng            | Ẩn hẳn nút mic (kiểm lúc màn mở), không hiện nút rồi báo lỗi mỗi lần bấm                                                                                                                                                            |
| 8   | Thư viện treo không trả kết quả            | WAIT_TIME 10 giây (`VOICE_INPUT_WAIT_TIME_SECONDS`), quá hạn báo "Không thể xác định giọng nói" và bỏ kết quả đến muộn                                                                                                              |
| 9   | Đóng panel                                 | Nút X, chạm nền mờ, Back của Android đều là huỷ — bỏ phần đang ghi/đang xử lý                                                                                                                                                       |
| 10  | Chế độ nhận dạng                           | Không liên tục (`continuous: false`), `vi-VN`, 1 kết quả, có dấu câu (iOS): chạy được cả Android 12 trở xuống; thư viện tự xong khi khách ngừng nói                                                                                 |
| 11  | Expo Go / máy không có dịch vụ nhận dạng   | Ẩn nút mic (`requireOptionalNativeModule` + `isRecognitionAvailable()`), không để màn trợ lý sập vì thiếu native module                                                                                                             |
| 12  | `expo-camera` đang xoá quyền mic của iOS   | Đổi `microphonePermission` của `expo-camera` từ `false` sang chuỗi mô tả (cùng chuỗi với plugin STT)                                                                                                                                |

## 9. Câu hỏi mở

| #   | Câu hỏi                                                                                                    | Đề xuất                                                                            | Ai chốt |
| --- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------- |
| 1   | WAIT_TIME 10 giây có hợp lý không?                                                                         | Giữ 10 giây; chỉnh lại sau khi đo thời gian trả kết quả thật của thư viện ở bước 3 | Gói 3   |
| 2   | iOS có bật `requiresOnDeviceRecognition` (ép nhận dạng hoàn toàn offline, có thể giảm độ chính xác) không? | Để mặc định (ưu tiên độ chính xác); không nhạy cảm hơn mức đã gửi cho Gemini       | Gói 3   |
