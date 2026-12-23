/**
 * Hợp đồng báo cáo tin và quản trị sàn đồ cũ (docs/specs/resale.md mục 6.5, 6.6, 7).
 * Khách chỉ dùng phần báo cáo; mọi schema `admin*` chỉ trả cho vai trò ADMIN vì có serial và ảnh nhãn máy.
 */
import { z } from 'zod';
import {
  inspectionGradeSchema,
  resaleCategorySchema,
  resaleHiddenReasonSchema,
  resaleListingStatusSchema,
  sellerInspectionSchema,
} from './resale';

export const RESALE_REPORT_REASONS = [
  'NOT_AS_REPORTED',
  'FRAUD',
  'DUPLICATE',
  'ALREADY_SOLD',
  'UNREACHABLE',
] as const;
export const resaleReportReasonSchema = z.enum(RESALE_REPORT_REASONS);
export type ResaleReportReason = z.infer<typeof resaleReportReasonSchema>;

export const RESALE_REPORT_DESCRIPTION_MIN = 10;
export const RESALE_REPORT_DESCRIPTION_MAX = 1000;
export const RESALE_REPORT_PHOTOS_MAX = 6;

// `POST /resale/listings/:id/reports`. Ảnh tải trước qua `POST /resale/photos`.
export const createResaleReportSchema = z
  .object({
    reason: resaleReportReasonSchema,
    description: z
      .string()
      .trim()
      .min(RESALE_REPORT_DESCRIPTION_MIN)
      .max(RESALE_REPORT_DESCRIPTION_MAX),
    photoKeys: z.array(z.string().min(1).max(200)).max(RESALE_REPORT_PHOTOS_MAX).default([]),
  })
  .strict()
  // Mục 6.6: nói máy không đúng phiếu thì phải có ảnh để admin đối chiếu.
  .refine(({ reason, photoKeys }) => reason !== 'NOT_AS_REPORTED' || photoKeys.length > 0, {
    path: ['photoKeys'],
    message: 'Cần ít nhất một ảnh khi báo máy không đúng phiếu',
  });
export type CreateResaleReportInput = z.input<typeof createResaleReportSchema>;
export const createResaleReportResponseSchema = z.object({ id: z.uuid() }).strict();

export const RESALE_REPORT_STATUSES = ['OPEN', 'DISMISSED', 'ACTIONED'] as const;
export const resaleReportStatusSchema = z.enum(RESALE_REPORT_STATUSES);
export type ResaleReportStatus = z.infer<typeof resaleReportStatusSchema>;

const reason = z.string().trim().min(5, 'Vui lòng ghi rõ lý do').max(500);
const page = {
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};

// Bộ lọc của bảng tin: trạng thái trong vòng đời, hoặc các tin đang bị treo.
export const adminResaleListingsQuerySchema = z
  .object({
    status: z.enum([...resaleListingStatusSchema.options, 'SUSPENDED']).optional(),
    ...page,
  })
  .strict();
export type AdminResaleListingsQuery = z.infer<typeof adminResaleListingsQuerySchema>;

export const adminResaleListingSchema = z
  .object({
    id: z.uuid(),
    category: resaleCategorySchema,
    brand: z.string(),
    model: z.string(),
    askingPrice: z.number().int().nullable(),
    status: resaleListingStatusSchema,
    hiddenReason: resaleHiddenReasonSchema.nullable(),
    suspended: z.boolean(),
    suspendReason: z.string().nullable(),
    grade: inspectionGradeSchema.nullable(),
    seller: z.object({ id: z.uuid(), name: z.string(), blocked: z.boolean() }).strict(),
    openReports: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
    publishedAt: z.iso.datetime().nullable(),
  })
  .strict();
export type AdminResaleListing = z.infer<typeof adminResaleListingSchema>;
export const adminResaleListingPageSchema = z
  .object({ items: z.array(adminResaleListingSchema), nextCursor: z.string().nullable() })
  .strict();
export type AdminResaleListingPage = z.infer<typeof adminResaleListingPageSchema>;

// Chi tiết để admin đối chiếu: phiếu, serial đầy đủ, ảnh nhãn, lịch sử.
export const adminResaleListingDetailSchema = adminResaleListingSchema
  .extend({
    photos: z.array(z.uuid()),
    inspection: z
      .object({
        bookingId: z.uuid(),
        technician: z.object({ id: z.uuid(), name: z.string() }).strict().nullable(),
        // Kết luận của đúng phiếu này; `grade` ở trên là của phiếu hiện tại, có thể đã kiểm định lại sau khi bị báo.
        grade: inspectionGradeSchema.nullable(),
        serial: z.string().nullable(),
        // Đọc ở `/resale/media/inspection/:bookingId/:photoId`.
        labelPhoto: z.uuid().nullable(),
        // Ảnh máy chụp lại lúc đặt kiểm định, có thể khác ảnh đang hiện trên tin.
        snapshotPhotos: z.array(z.uuid()),
        items: sellerInspectionSchema.shape.items,
        // Sửa trong lượt kiểm định (mục 6.2): `items` ở trên là kết quả sau khi kiểm lại.
        repair: sellerInspectionSchema.shape.repair,
        // Kết quả lần đầu, trước khi sửa; null khi chưa kiểm lại. Để admin so hai lần và phát hiện báo lỗi khống.
        firstItems: sellerInspectionSchema.shape.items.nullable(),
        recheckPhotos: z.array(z.uuid()),
        submittedAt: z.iso.datetime().nullable(),
        expiresAt: z.iso.datetime().nullable(),
        invalidated: z.boolean(),
        underDispute: z.boolean(),
      })
      .strict()
      .nullable(),
    history: z.array(
      z
        .object({
          from: resaleListingStatusSchema.nullable(),
          to: resaleListingStatusSchema,
          reason: z.string(),
          createdAt: z.iso.datetime(),
        })
        .strict(),
    ),
  })
  .strict();
export type AdminResaleListingDetail = z.infer<typeof adminResaleListingDetailSchema>;

export const adminResaleReportsQuerySchema = z
  .object({ status: resaleReportStatusSchema.optional(), ...page })
  .strict();
export type AdminResaleReportsQuery = z.infer<typeof adminResaleReportsQuerySchema>;

export const adminResaleReportSchema = z
  .object({
    id: z.uuid(),
    reason: resaleReportReasonSchema,
    description: z.string(),
    status: resaleReportStatusSchema,
    reporter: z.object({ id: z.uuid(), name: z.string() }).strict(),
    listing: z.object({ id: z.uuid(), brand: z.string(), model: z.string() }).strict(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type AdminResaleReport = z.infer<typeof adminResaleReportSchema>;
export const adminResaleReportPageSchema = z
  .object({ items: z.array(adminResaleReportSchema), nextCursor: z.string().nullable() })
  .strict();
export type AdminResaleReportPage = z.infer<typeof adminResaleReportPageSchema>;

export const adminResaleReportDetailSchema = adminResaleReportSchema
  .extend({
    // Đọc ở `/resale/media/report/:reportId/:photoId`, chỉ ADMIN.
    photos: z.array(z.uuid()),
    resolution: z.string().nullable(),
    resolvedAt: z.iso.datetime().nullable(),
    listingDetail: adminResaleListingDetailSchema,
  })
  .strict();
export type AdminResaleReportDetail = z.infer<typeof adminResaleReportDetailSchema>;

// Mọi thao tác của admin đều phải có lý do để lưu vào audit.
export const adminResaleReasonSchema = z.object({ reason }).strict();
export type AdminResaleReasonInput = z.infer<typeof adminResaleReasonSchema>;
export const adminResaleRestoreSchema = z
  .object({ reason, invalidateReport: z.boolean().default(false) })
  .strict();
export type AdminResaleRestoreInput = z.input<typeof adminResaleRestoreSchema>;
export const adminResaleResolveSchema = z
  .object({
    // DISMISS bác báo cáo; SUSPEND treo tin.
    outcome: z.enum(['DISMISS', 'SUSPEND']),
    invalidateReport: z.boolean().default(false),
    reason,
  })
  .strict()
  .refine(({ outcome, invalidateReport }) => outcome === 'SUSPEND' || !invalidateReport, {
    path: ['invalidateReport'],
    message: 'Bác báo cáo thì không vô hiệu phiếu',
  });
export type AdminResaleResolveInput = z.input<typeof adminResaleResolveSchema>;

// `GET /admin/resale/technician-stats`: số đếm, web tự tính tỷ lệ để không chia cho 0 ở hai nơi.
export const resaleTechnicianStatSchema = z
  .object({
    technicianId: z.uuid(),
    name: z.string(),
    reports: z.number().int().nonnegative(),
    // Không đạt ở lần kiểm đầu, kể cả máy sau đó sửa và đạt: để thấy KTV nào đánh trượt nhiều bất thường.
    failed: z.number().int().nonnegative(),
    repaired: z.number().int().nonnegative(),
    repairedPassed: z.number().int().nonnegative(),
  })
  .strict();
export type ResaleTechnicianStat = z.infer<typeof resaleTechnicianStatSchema>;
export const resaleTechnicianStatsSchema = z.array(resaleTechnicianStatSchema);
