# Tài liệu chính sách cho bot hỗ trợ

Thư mục này là **nguồn duy nhất** của công cụ `search_policies` (RAG, HC-95, [ADR-0010](../adr/0010-tro-ly-ai-mot-agent.md)). Bot hỗ trợ chỉ trả lời câu hỏi chính sách bằng các đoạn trong thư mục này và ghi nguồn; không tìm thấy đoạn phù hợp thì bot nói chưa có thông tin và chuyển nhân viên. Chi tiết kỹ thuật: [assistant.md](../specs/assistant.md) mục 13.

Người soạn: gói 3. Người duyệt câu chữ: gói C; phần tiền và hoàn tiền thêm gói 1 duyệt ([luong-nghiep-vu.md](../specs/luong-nghiep-vu.md) mục cuối).

## Tài liệu

| File                                                     | Nội dung                                                                                                         |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [huy-va-doi-lich.md](huy-va-doi-lich.md)                 | Hủy lịch, phí hủy, đổi lịch, không tìm được kỹ thuật viên, khách vắng nhà                                        |
| [thanh-toan-va-hoan-tien.md](thanh-toan-va-hoan-tien.md) | Cách tính tổng tiền, báo giá sửa chữa, thanh toán, mã ưu đãi, khoản cần thanh toán, hoàn tiền                    |
| [bao-hanh-va-khieu-nai.md](bao-hanh-va-khieu-nai.md)     | Khiếu nại, bảo hành, an toàn, thông tin kỹ thuật viên và quyền riêng tư                                          |
| [cach-dung-app.md](cach-dung-app.md)                     | Tài khoản, đặt lịch, trợ lý, theo dõi lịch, chat với kỹ thuật viên, thông báo, địa chỉ, thiết bị, liên hệ hỗ trợ |

## Cách viết

1. **Viết cho khách đọc.** Mọi chữ ở đây coi như khách đọc được. Không ghi thông tin nội bộ: hoa hồng, thu nhập và sổ cái của kỹ thuật viên, cách chia phí hủy, cách chấm điểm điều phối, điểm phạt kỹ thuật viên, mã lý do nội bộ, tên biến cấu hình, chi tiết kỹ thuật của bộ lọc che số điện thoại.
2. **Đúng với app đang chạy.** Chỉ ghi điều code đang làm. Tính năng chưa có thì không hướng dẫn khách bấm nút không tồn tại.
3. **Mỗi file một tiêu đề `# `, mỗi mục `## ` trả lời trọn một câu hỏi.** Bot nhận từng mục `## ` riêng lẻ (mục `###` nằm trong mục cha), nên mỗi mục phải tự hiểu được khi đọc một mình: nhắc lại chủ thể ("phí hủy muộn", không viết "khoản phí trên"). Phần trước mục `## ` đầu tiên không được chỉ mục. Mục nên ngắn, dưới khoảng 200 chữ.
4. **Tên mục là nguồn bot trích dẫn** (ví dụ: `Chính sách hủy và đổi lịch hẹn, mục "Phí hủy lịch"`), nên đặt tên rõ nghĩa.
5. **Không ghi giá dịch vụ.** Giá do server tính (công cụ báo giá, màn Xem báo giá). Chỉ ghi các khoản là chính sách: phí hủy muộn, phí vắng mặt.
6. README.md này không được chỉ mục.

## Khi sửa tài liệu

Sửa xong, nạp lại chỉ mục (cần `pnpm infra:up`, `pnpm db:migrate` và `AI_API_KEY` trong `backend/.env`):

```bash
pnpm assistant:index
```

Lệnh báo số mục đã chỉ mục, hoặc "Không có thay đổi" khi tài liệu giống lần nạp trước. Môi trường khác (stack, production) phải chạy lệnh này với `DATABASE_URL` của môi trường đó.

Đổi các giá trị sau trong cấu hình thì phải sửa tài liệu tương ứng: phí hủy muộn và phí vắng mặt (`BOOKING_LATE_CANCELLATION_FEE_VND`, 30.000đ), giới hạn tin nhắn trợ lý (`ASSISTANT_MAX_MESSAGES_PER_DAY`, 30).
