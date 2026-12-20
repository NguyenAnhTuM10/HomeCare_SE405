/**
 * Hợp đồng Outbox HC-57/HC-63 giữa support và payments để giữ hoặc mở khóa thu nhập.
 * Payments theo dõi định danh khiếu nại, còn quyết định xử lý do support cung cấp.
 */
import { z } from 'zod';

// Hai sự kiện dùng cùng định danh để vẫn xử lý đúng khi Outbox gửi lại hoặc gửi lệch thứ tự.
export const disputeOpenedSchema = z
  .object({ bookingId: z.uuid(), disputeId: z.uuid(), occurredAt: z.iso.datetime() })
  .strict();

// HC-63 quyết định giá trị outcome; HC-57 dùng sự kiện kết thúc để gỡ giữ, HC-62 lo thu hồi.
export const disputeResolvedSchema = disputeOpenedSchema.extend({
  outcome: z.string().trim().min(1),
});

/**
 * HC-63: hợp đồng API khiếu nại giữa app khách, màn admin và server (module support).
 * Mọi schema `.strict()` (CLAUDE.md quy tắc 4); client chỉ gửi id, loại, mô tả, khóa ảnh.
 * Số tiền đã trả, trạng thái, chủ sở hữu luôn do server tự lấy (quy tắc 2).
 */

// Khóa enum khớp 1:1 với enum Prisma trong support.prisma.
export const DISPUTE_KINDS = [
  'SERVICE_QUALITY',
  'DAMAGE',
  'WARRANTY_REDO',
  'CASH_MISMATCH',
  'OTHER',
] as const;
export const disputeKindSchema = z.enum(DISPUTE_KINDS);
export type DisputeKind = z.infer<typeof disputeKindSchema>;

export const DISPUTE_STATUSES = ['OPEN', 'REVIEWING', 'RESOLVED', 'REJECTED'] as const;
export const disputeStatusSchema = z.enum(DISPUTE_STATUSES);
export type DisputeStatus = z.infer<typeof disputeStatusSchema>;

// CASH_PAID và CASH_UNPAID chỉ sinh ra từ lệnh kết luận tiền mặt, admin không chọn được ở `resolve`.
export const DISPUTE_OUTCOMES = [
  'REFUND',
  'REDO',
  'REJECTED',
  'NO_ACTION',
  'CASH_PAID',
  'CASH_UNPAID',
] as const;
export const disputeOutcomeSchema = z.enum(DISPUTE_OUTCOMES);
export type DisputeOutcome = z.infer<typeof disputeOutcomeSchema>;

export const DISPUTE_DESCRIPTION_MIN = 10;
export const DISPUTE_DESCRIPTION_MAX = 1000;
export const DISPUTE_PHOTOS_MIN = 1;
export const DISPUTE_PHOTOS_MAX = 6;

// Bản ghi trả về cho khách và admin; ngày giờ là ISO 8601.
export const disputeSchema = z
  .object({
    id: z.uuid(),
    bookingId: z.uuid(),
    customerId: z.uuid(),
    technicianId: z.uuid().nullable(),
    kind: disputeKindSchema,
    description: z.string(),
    photoKeys: z.array(z.string()),
    status: disputeStatusSchema,
    outcome: disputeOutcomeSchema.nullable(),
    refundAmount: z.number().int().nullable(),
    resolutionNote: z.string().nullable(),
    createdAt: z.iso.datetime(),
    resolvedAt: z.iso.datetime().nullable(),
  })
  .strict();
export type Dispute = z.infer<typeof disputeSchema>;

/**
 * PAY-6: admin kết luận khoản tiền mặt hai bên khai lệch. PAID là khách đã trả, UNPAID là chưa trả.
 * Tách khỏi `outcome` của khiếu nại vì khoản lệch có thể bị gộp vào một khiếu nại khác đang mở.
 */
export const CASH_DECISIONS = ['PAID', 'UNPAID'] as const;
export const cashDecisionValueSchema = z.enum(CASH_DECISIONS);
export type CashDecision = z.infer<typeof cashDecisionValueSchema>;

/** Body `POST /admin/disputes/:id/cash-decision`. Server tự tìm khoản tiền, admin không gửi số tiền. */
export const decideCashSchema = z
  .object({ decision: cashDecisionValueSchema, note: z.string().trim().min(1).max(500) })
  .strict();
export type DecideCashInput = z.infer<typeof decideCashSchema>;

// Chỉ chi tiết có URL đọc ảnh tạm thời để tránh lưu URL hết hạn trong phản hồi tạo và xử lý.
export const disputeDetailSchema = disputeSchema
  .extend({
    photos: z.array(z.object({ key: z.string(), url: z.url() }).strict()),
    /** Khoản tiền mặt bị khách phủ nhận của lịch này; null khi lịch không có khoản lệch nào. */
    cash: z
      .object({
        paymentId: z.uuid(),
        amount: z.number().int().nonnegative(),
        /** Lúc KTV báo đã thu. */
        collectedAt: z.iso.datetime(),
        /** null nghĩa là còn chờ admin kết luận. */
        decision: cashDecisionValueSchema.nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type DisputeDetail = z.infer<typeof disputeDetailSchema>;

export const disputeListSchema = z
  .object({ items: z.array(disputeSchema), nextCursor: z.uuid().nullable() })
  .strict();
export type DisputeList = z.infer<typeof disputeListSchema>;

// Xin URL tải ảnh bằng chứng: không cần tham số, server tự đặt khóa theo id khách.
export const disputePhotoUploadSchema = z
  .object({ photoKey: z.string(), uploadUrl: z.string() })
  .strict();
export type DisputePhotoUpload = z.infer<typeof disputePhotoUploadSchema>;

export const createDisputeSchema = z
  .object({
    bookingId: z.uuid(),
    // CASH_MISMATCH chỉ do hệ thống tự mở (PAY-6), khách không được tự chọn.
    kind: z.enum(['SERVICE_QUALITY', 'DAMAGE', 'WARRANTY_REDO', 'OTHER']),
    description: z.string().trim().min(DISPUTE_DESCRIPTION_MIN).max(DISPUTE_DESCRIPTION_MAX),
    // Mỗi khóa ảnh chỉ được dùng một lần trong cùng khiếu nại.
    photoKeys: z
      .array(z.string().min(1).max(200))
      .min(DISPUTE_PHOTOS_MIN)
      .max(DISPUTE_PHOTOS_MAX)
      .refine((keys) => new Set(keys).size === keys.length, 'Khóa ảnh bị trùng'),
  })
  .strict();
export type CreateDisputeInput = z.infer<typeof createDisputeSchema>;

// Danh sách của khách và của admin dùng chung phân trang cursor là id của dòng cuối trang trước.
export const disputeListQuerySchema = z
  .object({
    status: disputeStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.uuid().optional(),
  })
  .strict();
export type DisputeListQuery = z.infer<typeof disputeListQuerySchema>;

// Giải quyết: REFUND bắt buộc refundAmount; REDO và NO_ACTION không được kèm số tiền.
export const resolveDisputeSchema = z
  .object({
    outcome: z.enum(['REFUND', 'REDO', 'NO_ACTION']),
    refundAmount: z.number().int().positive().max(2_147_483_647).optional(),
    note: z.string().trim().min(1).max(500),
  })
  .strict()
  .refine((value) => (value.outcome === 'REFUND') === (value.refundAmount !== undefined), {
    message: 'refundAmount chỉ dùng và bắt buộc khi outcome = REFUND',
    path: ['refundAmount'],
  });
export type ResolveDisputeInput = z.infer<typeof resolveDisputeSchema>;

export const rejectDisputeSchema = z.object({ note: z.string().trim().min(1).max(500) }).strict();
export type RejectDisputeInput = z.infer<typeof rejectDisputeSchema>;
