# Nhóm và quy trình làm việc

## 1. Ai giữ phần nào

Chia theo luồng nghiệp vụ. Mỗi gói làm trọn từ database, API tới màn hình và test. Mỗi module đúng một chủ; gói khác gọi qua `index.ts` hoặc nghe sự kiện.

| Gói                              | Người             | Module                                                                                        |
| -------------------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| 1. Đặt lịch và thanh toán, CI/CD | Trưởng nhóm       | `catalog`, `booking`, `payments`, `customer-debts`, `wallet`, `payment-sandbox`, hàng đợi job |
| 2. Điều phối và vận hành thợ     | Huỳnh Thị Anh Thư | `dispatch`, `technician`, `tracking`, lưu ảnh                                                 |
| 3. Realtime, AI, hỗ trợ khách    | Nguyen Thuc Bao   | `realtime`, `notifications`, `support`, `assistant`                                           |
| 4. Tài khoản, ngôi nhà, gợi ý    | Nguyễn Minh Khôi  | `identity`, `profile`, `recommendation`, khung app                                            |

Phần Chợ và cộng đồng (`shop`, `market`, `orders`, `resale`, `community`, `social`, `people`) và công cụ `demo` do trưởng nhóm làm. Phần dùng chung (`backend/src/common`, `packages/shared`, `infra`, `.github`) thuộc cả nhóm.

## 2. Nhánh và PR

```
feat/* fix/* chore/*  ──PR──▶  dev (staging)  ──release PR──▶  main (production)  ──tag vX.Y.Z
hotfix/* (tách từ main) ──PR──▶  main, rồi merge main ngược về dev
```

1. Tách nhánh từ `dev`: `feat/<module>-<mô-tả>`, `fix/…`, `chore/…`. Không push thẳng vào `dev` hay `main`.
2. Tính năng mới có spec ngắn trong `docs/specs/` trước khi code ([mẫu](specs/_template.md)).
3. Commit theo Conventional Commits, tiếng Anh, có mã Jira nếu có. Không ghi đồng tác giả AI.
4. PR vào `dev`: điền mẫu, CI xanh, một người khác duyệt (hai người nếu chạm phần dùng chung). Merge bằng **squash**.
5. Merge xong, trưởng nhóm duyệt `staging-build` thì mới lên staging. PR chỉ sửa tài liệu thì không cần duyệt.
6. Phát hành: PR `dev → main` bằng **merge commit**, rồi gắn tag trên `main`. CI chặn PR vào `main` từ nhánh khác.
7. Sửa gấp: `hotfix/*` từ `main`, xong mở PR `main → dev` để không mất bản sửa.

Vì sao chọn mô hình này: [ADR-0007](adr/0007-branching-strategy.md). Việc cần làm theo dõi trên [Jira, project HC](https://se405.atlassian.net/jira/software/projects/HC/boards/2).

## 3. Tránh đụng nhau

- Sửa trong thư mục của mình: `backend/src/modules/<module>`, `backend/prisma/schema/<module>.prisma`, `mobile/src/features/<phần>`.
- File dùng chung (`app.module.ts`, `packages/shared/src`, layout điều hướng) chỉ thêm dòng, PR nhỏ, merge trong ngày.
- Mỗi PR tối đa một migration. Rebase `dev` rồi chạy lại `pnpm db:migrate` trước khi merge. Không sửa migration đã merge.
- Đổi hợp đồng trong `packages/shared` thì báo nhóm, vì server và APK phải cùng phiên bản ([deploy.md](deploy.md)).

## 4. Cấu hình GitHub

| Hạng mục                                                               | Trạng thái                        |
| ---------------------------------------------------------------------- | --------------------------------- |
| Ruleset `main`, `dev`: cấm xóa, cấm force-push, PR, một duyệt, CI xanh | Đã bật                            |
| Environment `staging-build`: trưởng nhóm duyệt trước khi build         | Đã bật                            |
| Environment `staging`: secret và biến của máy AWS                      | Đã đủ                             |
| Environment `production`                                               | Đã tạo, chưa có máy chủ và secret |
| `.github/CODEOWNERS`                                                   | Chưa điền tài khoản               |
