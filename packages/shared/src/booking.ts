/**
 * Hợp đồng booking dùng chung cho app, HTTP API và worker (HC-18, HC-33, HC-121).
 * DTO dùng schema tạo và lọc lịch, app dùng kiểu trả về, worker dùng schema sự kiện outbox.
 */
import { z } from 'zod';
import { BookingPaymentStatus, BookingStatus, CancelReasonCode, ServiceDomain } from './enums';
import { quoteRequestSchema } from './catalog';

const trackingPoint = z
  .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
  .strict();
export const customerTrackingSchema = z
  .object({
    code: z.string(),
    status: z.enum(BookingStatus),
    destination: trackingPoint,
    location: trackingPoint
      .extend({
        validForMs: z.number().int().nonnegative(),
        at: z.iso.datetime(),
        etaSeconds: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    history: z.array(z.object({ status: z.enum(BookingStatus), at: z.iso.datetime() }).strict()),
  })
  .strict();
export type CustomerTracking = z.infer<typeof customerTrackingSchema>;

// HC-121: chỉ trả dữ liệu của phiên bản đã chốt, với mã mục để client tham chiếu.
export const bookingChecklistResponseSchema = z
  .object({
    templateId: z.uuid().nullable(),
    version: z.number().int().positive().nullable(),
    items: z.array(
      z
        .object({
          code: z.string().min(1),
          label: z.string().min(1),
          required: z.boolean(),
          sortOrder: z.number().int(),
        })
        .strict(),
    ),
  })
  .strict();
export type BookingChecklistResponse = z.infer<typeof bookingChecklistResponseSchema>;

// [QUAN TRỌNG] Dùng lại các lựa chọn báo giá. Schema strict chặn giá, trạng thái, chủ sở hữu
// và phương thức thanh toán gửi thêm (CLAUDE.md quy tắc 2, 4 và ADR-0009).
export const createBookingRequestSchema = quoteRequestSchema
  .extend({
    addressId: z.uuid(),
    scheduledStart: z.iso.datetime({ offset: true }),
    preferredTechnicianId: z.uuid().optional(),
    // HC-50: gắn lịch với thiết bị của chính khách (kiểm sở hữu ở server).
    deviceId: z.uuid().optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type CreateBookingRequest = z.infer<typeof createBookingRequestSchema>;

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;

// DTO dùng schema strict để chặn bộ lọc ngoài hợp đồng (CLAUDE.md quy tắc 4).
// Giới hạn và cursor theo cùng quy ước phân trang với danh sách việc của KTV.
export const listBookingsQuerySchema = z
  .object({
    tab: z.enum(['upcoming', 'active', 'done', 'cancelled']).default('upcoming'),
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
    cursor: z.uuid().optional(),
  })
  .strict();
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;

// Mỗi trạng thái thuộc một tab theo luồng nghiệp vụ mục 4. WORK_DONE vẫn ở active
// vì còn chờ thanh toán trước khi hệ thống chuyển sang COMPLETED (ADR-0009).
export const TAB_STATUSES = {
  upcoming: [BookingStatus.PENDING_DISPATCH, BookingStatus.ASSIGNED],
  active: [
    BookingStatus.EN_ROUTE,
    BookingStatus.ARRIVED,
    BookingStatus.IN_PROGRESS,
    BookingStatus.WORK_DONE,
  ],
  done: [BookingStatus.COMPLETED],
  cancelled: [BookingStatus.CANCELLED],
} as const satisfies Record<ListBookingsQuery['tab'], readonly BookingStatus[]>;

// Snapshot cũ có thể thiếu thông tin địa chỉ. Chỉ công bố các trường thuộc hợp đồng chi tiết.
export const bookingAddressFieldsSchema = z.object({
  id: z.uuid().optional(),
  label: z.string().optional(),
  line1: z.string().optional(),
  ward: z.string().nullable().optional(),
  district: z.string().optional(),
  city: z.string().optional(),
});
export type BookingAddressSnapshot = z.infer<typeof bookingAddressFieldsSchema> & {
  lat: number;
  lng: number;
};

// Giữ cố định các mã nghiệm thu đã lưu, kể cả khi quy trình của thợ thay đổi.
export const customerReviewChecklist = [
  { id: 'scope', label: 'Thợ đã thực hiện đủ hạng mục' },
  { id: 'result', label: 'Thợ đã kiểm tra kết quả' },
  { id: 'cleanup', label: 'Thợ đã dọn sạch khu vực làm việc' },
] as const;

const reviewScore = z.number().int().min(1).max(5);
export const reviewDetailsSchema = z
  .object({
    checklist: z.record(z.enum(customerReviewChecklist.map((item) => item.id)), z.boolean()),
    punctuality: reviewScore,
    quality: reviewScore,
    attitude: reviewScore,
  })
  .strict();

export const bookingReviewSchema = z
  .object({
    stars: reviewScore,
    details: reviewDetailsSchema.optional(),
    comment: z
      .string()
      .trim()
      .max(500)
      .refine((value) => !value.includes('\0'))
      .optional(),
  })
  .strict();
export type BookingReview = z.infer<typeof bookingReviewSchema>;

export const bookingDetailSchema = z
  .object({
    review: bookingReviewSchema.nullish(),
    id: z.uuid(),
    code: z.string(),
    status: z.enum(BookingStatus),
    paymentStatus: z.enum(BookingPaymentStatus),
    warrantyRedo: z.boolean(),
    service: z.object({ id: z.uuid(), title: z.string(), domain: z.enum(ServiceDomain) }).strict(),
    technician: z.object({ id: z.uuid(), name: z.string() }).strict().nullable(),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    addressSnapshot: bookingAddressFieldsSchema.extend(trackingPoint.shape).strict(),
    addOns: z.array(z.object({ addOnId: z.uuid(), price: z.number().int() }).strict()),
    // G, F, D và T là số nguyên VND chốt theo báo giá lúc đặt (luong-nghiep-vu mục 3).
    serviceAmount: z.number().int(),
    platformFee: z.number().int(),
    discount: z.number().int(),
    total: z.number().int(),
    voucherCode: z.string().nullable(),
    deviceId: z.uuid().nullable(),
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type BookingDetail = z.infer<typeof bookingDetailSchema>;

// Màn "Lịch của tôi" dùng chung các trường tóm tắt với chi tiết và chỉ cần địa chỉ ngắn.
// Snapshot cũ có thể thiếu nhãn hoặc dòng địa chỉ, nên mỗi giá trị có thể là null.
export interface BookingListItem extends Pick<
  BookingDetail,
  | 'id'
  | 'code'
  | 'status'
  | 'paymentStatus'
  | 'service'
  | 'scheduledStart'
  | 'scheduledEnd'
  | 'total'
  | 'createdAt'
> {
  address: { label: string | null; line1: string | null };
}

export interface BookingListResponse {
  items: BookingListItem[];
  // ID của mục cuối để tải tiếp, hoặc null khi đã đến cuối tab.
  nextCursor: string | null;
}

// Mục 5.3: worker nhận định danh và khung giờ để điều phối, giữ địa chỉ ngoài sự kiện.
export const bookingCreatedSchema = z
  .object({
    bookingId: z.uuid(),
    customerId: z.uuid(),
    serviceId: z.uuid(),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    preferredTechnicianId: z.uuid().nullable(),
  })
  .strict();
export type BookingCreated = z.infer<typeof bookingCreatedSchema>;

export const dispatchDecisionSchema = z
  .object({
    bookingId: z.uuid(),
    version: z.number().int().nonnegative(),
  })
  .strict();

export const dispatchOfferCreatedSchema = dispatchDecisionSchema
  .extend({
    offerId: z.uuid(),
    technicianId: z.uuid(),
    expiresAt: z.iso.datetime(),
  })
  .strict();
export type DispatchOfferCreated = z.infer<typeof dispatchOfferCreatedSchema>;

const assignment = {
  version: z.number().int().nonnegative(),
  offerId: z.uuid().nullable(),
  technicianId: z.uuid(),
};
export const adminDispatchSchema = z.discriminatedUnion('mode', [
  z.object({ ...assignment, mode: z.literal('offer') }).strict(),
  z
    .object({ ...assignment, mode: z.literal('force'), reason: z.string().trim().min(1).max(500) })
    .strict(),
]);
export type AdminDispatch = z.infer<typeof adminDispatchSchema>;
export const declineOfferSchema = z.object({ offerExpiresAt: z.iso.datetime() }).strict();
export const dispatchJobSchema = z.discriminatedUnion('kind', [
  dispatchOfferCreatedSchema.extend({ kind: z.literal('expire') }).strict(),
  dispatchDecisionSchema.extend({ kind: z.literal('cutoff') }).strict(),
  dispatchDecisionSchema.extend({ kind: z.literal('redispatch'), droppedBy: z.uuid() }).strict(),
]);

export const bookingStatusChangedSchema = z
  .object({
    bookingId: z.uuid(),
    from: z.enum(BookingStatus),
    to: z.enum(BookingStatus),
    actorId: z.uuid().nullable(),
    // actorId null khi SYSTEM (job/IPN/geofence) thực hiện.
    actorRole: z.enum(['CUSTOMER', 'TECHNICIAN', 'ADMIN', 'SYSTEM']),
    // version SAU khi chuyển (khóa lạc quan): consumer dùng để bỏ qua sự kiện cũ/đến muộn.
    version: z.number().int().positive(),
    technicianId: z.uuid().nullable(),
    customerId: z.uuid(),
    // Chỉ có khi to = CANCELLED.
    reasonCode: z.enum(CancelReasonCode).optional(),
    // Khách đã trả qua app trước khi lịch kết thúc: payments ghi thu nhập cho thợ, hoặc hoàn về Ví nếu hủy.
    prepaid: z.literal(true).optional(),
  })
  .strict();
export type BookingStatusChanged = z.infer<typeof bookingStatusChangedSchema>;

export const cancelBookingRequestSchema = z
  .object({ reason: z.string().trim().min(1).max(500).optional() })
  .strict();
export type CancelBookingRequest = z.infer<typeof cancelBookingRequestSchema>;

export const rescheduleBookingRequestSchema = z
  .object({ scheduledStart: z.iso.datetime({ offset: true }) })
  .strict();
export type RescheduleBookingRequest = z.infer<typeof rescheduleBookingRequestSchema>;

const cancellationFeeSchema = z
  .object({
    amount: z.number().int().nonnegative(),
    technicianShare: z.number().int().nonnegative(),
    platformShare: z.number().int().nonnegative(),
  })
  .strict();

export const bookingCancellationResultSchema = z
  .object({
    bookingId: z.uuid(),
    status: z.literal('CANCELLED'),
    version: z.number().int().positive(),
    cancellationFee: cancellationFeeSchema,
  })
  .strict();
export type BookingCancellationResult = z.infer<typeof bookingCancellationResultSchema>;

export const bookingRescheduleResultSchema = z
  .object({
    bookingId: z.uuid(),
    status: z.enum(['ASSIGNED', 'PENDING_DISPATCH']),
    version: z.number().int().nonnegative(),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
  })
  .strict();
export type BookingRescheduleResult = z.infer<typeof bookingRescheduleResultSchema>;

export const bookingCancellationFeeAssessedSchema = cancellationFeeSchema
  .extend({
    amount: z.number().int().positive(),
    bookingId: z.uuid(),
    customerId: z.uuid(),
    technicianId: z.uuid().nullable(),
    reasonCode: z.enum(CancelReasonCode),
    assessedAt: z.iso.datetime(),
  })
  .strict();
export type BookingCancellationFeeAssessed = z.infer<typeof bookingCancellationFeeAssessedSchema>;

export const bookingRescheduledSchema = bookingRescheduleResultSchema
  .extend({
    customerId: z.uuid(),
    serviceId: z.uuid(),
    previousTechnicianId: z.uuid().nullable(),
    technicianId: z.uuid().nullable(),
    preferredTechnicianId: z.uuid().nullable(),
    previousScheduledStart: z.iso.datetime(),
    previousScheduledEnd: z.iso.datetime(),
    redispatchRequired: z.boolean(),
  })
  .strict();
export type BookingRescheduled = z.infer<typeof bookingRescheduledSchema>;
