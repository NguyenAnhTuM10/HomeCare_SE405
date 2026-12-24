/**
 * Hợp đồng sàn đồ cũ có kiểm định giữa app (người bán, KTV) và server (module resale), đợt 1 và 2.
 * Theo docs/specs/resale.md mục 4.2, 5, 6.2–6.5 và 7. Chỉ có enum và schema, không chứa logic.
 * Mọi schema `.strict()`: kết luận, trạng thái, phí, tổng tiền và chủ sở hữu luôn do server quyết
 * (CLAUDE.md quy tắc 2, 4). Số tiền duy nhất client gửi là giá bán người bán tự đặt (mục 6.4).
 */
import { z } from 'zod';
import {
  HOME_CATEGORIES,
  INSPECTED_CATEGORIES,
  homeCategorySchema,
  isInspectedCategory,
} from './market';

// Đợt 2: nhận mọi nhóm đồ nhà cửa. Ba loại máy phải kiểm định, nhóm khác người bán tự khai (market.md mục 1, 2).
export const RESALE_CATEGORIES = HOME_CATEGORIES;
export const RESALE_INSPECTED_CATEGORIES = INSPECTED_CATEGORIES;
export const resaleCategorySchema = homeCategorySchema;
export type ResaleCategory = z.infer<typeof resaleCategorySchema>;

// Tình trạng người bán tự khai; máy đã kiểm định dùng kết luận của KTV nên để trống.
export const RESALE_CONDITIONS = ['LIKE_NEW', 'GOOD', 'WORN'] as const;
export const resaleConditionSchema = z.enum(RESALE_CONDITIONS);
export type ResaleCondition = z.infer<typeof resaleConditionSchema>;

// Vòng đời tin (mục 5); bảng chuyển trạng thái nằm ở domain của module resale.
export const RESALE_LISTING_STATUSES = [
  'DRAFT',
  'INSPECTING',
  'READY',
  'BLOCKED',
  'PUBLISHED',
  'HIDDEN',
] as const;
export const resaleListingStatusSchema = z.enum(RESALE_LISTING_STATUSES);
export type ResaleListingStatus = z.infer<typeof resaleListingStatusSchema>;

export const RESALE_HIDDEN_REASONS = ['SOLD', 'PAUSED', 'EXPIRED', 'BLOCKED'] as const;
export const resaleHiddenReasonSchema = z.enum(RESALE_HIDDEN_REASONS);
export type ResaleHiddenReason = z.infer<typeof resaleHiddenReasonSchema>;

// Câu trả lời từng mục của KTV và kết luận server tính (mục 6.2).
export const INSPECTION_ANSWERS = ['OK', 'DEFECT', 'NOT_TESTED'] as const;
export const inspectionAnswerSchema = z.enum(INSPECTION_ANSWERS);
export type InspectionAnswer = z.infer<typeof inspectionAnswerSchema>;

export const INSPECTION_GRADES = ['GOOD', 'FAIR', 'FAILED', 'INCONCLUSIVE'] as const;
export const inspectionGradeSchema = z.enum(INSPECTION_GRADES);
export type InspectionGrade = z.infer<typeof inspectionGradeSchema>;

export const RESALE_PHOTOS_MIN = 1;
export const RESALE_PHOTOS_MAX = 6;
export const RESALE_PRICE_MIN = 100_000;
export const RESALE_PRICE_MAX = 50_000_000;
export const INSPECTION_NOTE_MAX = 500;
export const RESALE_DESCRIPTION_MAX = 1000;

const money = z.number().int().nonnegative();
const photoKey = z.string().min(1).max(200);
const askingPrice = z.number().int().min(RESALE_PRICE_MIN).max(RESALE_PRICE_MAX);

// Kết quả tải ảnh (multipart, trường `photo`) cho cả người bán lẫn KTV: server tự đặt khóa.
export const resalePhotoUploadSchema = z.object({ photoKey: z.string() }).strict();
export type ResalePhotoUpload = z.infer<typeof resalePhotoUploadSchema>;

// `GET /resale/options`: app báo phí trước khi người bán đặt kiểm định (mục 6.4).
export const resaleOptionSchema = z
  .object({
    category: resaleCategorySchema,
    inspectionFee: money,
    platformFee: money,
    listingFee: money,
    durationMin: z.number().int().positive(),
  })
  .strict();
export type ResaleOption = z.infer<typeof resaleOptionSchema>;
export const resaleOptionsSchema = z.array(resaleOptionSchema);

// Hồ sơ máy người bán khai (mục 4.1, 6.3); độ dài hãng và model theo hợp đồng thiết bị.
const listingFields = {
  category: resaleCategorySchema,
  brand: z.string().trim().min(1, 'Vui lòng nhập hãng').max(50),
  model: z.string().trim().min(1, 'Vui lòng nhập model').max(100),
  purchaseYear: z.number().int().min(1900).max(2100).optional(),
  warrantyUntil: z.iso.date().optional(),
  hasInvoice: z.boolean(),
  // Tình trạng, lý do bán, phụ kiện. Sửa mô tả không làm mất phiếu kiểm định (mục 5).
  description: z.string().trim().max(RESALE_DESCRIPTION_MAX).optional(),
  // Ảnh đã tải qua `POST /resale/photos`; server còn kiểm khóa thuộc đúng người bán.
  photoKeys: z
    .array(photoKey)
    .min(RESALE_PHOTOS_MIN)
    .max(RESALE_PHOTOS_MAX)
    .refine((keys) => new Set(keys).size === keys.length, 'Khóa ảnh bị trùng'),
};

const selfDeclaredFields = {
  title: z.string().trim().min(1).max(120),
  condition: resaleConditionSchema,
};
export const RESALE_SELF_DECLARED_PHOTOS_MIN = 3;
export const createResaleListingSchema = z
  .object({
    ...listingFields,
    brand: listingFields.brand.optional(),
    model: listingFields.model.optional(),
    hasInvoice: listingFields.hasInvoice.optional(),
    title: selfDeclaredFields.title.optional(),
    condition: selfDeclaredFields.condition.optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    const required = isInspectedCategory(input.category)
      ? (['brand', 'model', 'hasInvoice'] as const)
      : (['title', 'condition'] as const);
    for (const key of required) {
      if (input[key] === undefined)
        ctx.addIssue({ code: 'custom', path: [key], message: 'Thông tin bắt buộc' });
    }
    if (
      !isInspectedCategory(input.category) &&
      input.photoKeys.length < RESALE_SELF_DECLARED_PHOTOS_MIN
    )
      ctx.addIssue({ code: 'custom', path: ['photoKeys'], message: 'Cần ít nhất 3 ảnh' });
  });
export type CreateResaleListingInput = z.infer<typeof createResaleListingSchema>;

// Sửa từng phần; null để xóa năm mua hoặc ngày bảo hành đã khai. Sửa được gì ở trạng thái nào là
// việc của server (mục 5).
export const updateResaleListingSchema = z
  .object({
    ...listingFields,
    ...selfDeclaredFields,
    purchaseYear: listingFields.purchaseYear.unwrap().nullable(),
    warrantyUntil: listingFields.warrantyUntil.unwrap().nullable(),
    description: listingFields.description.unwrap().nullable(),
    askingPrice,
  })
  .partial()
  .strict();
export type UpdateResaleListingInput = z.infer<typeof updateResaleListingSchema>;

// `POST /resale/my/listings/:id/inspections`, kèm header Idempotency-Key.
export const bookResaleInspectionSchema = z
  .object({
    addressId: z.uuid(),
    scheduledStart: z.iso.datetime({ offset: true }),
    voucherCode: z.string().trim().min(1).max(50).optional(),
  })
  .strict();
export type BookResaleInspectionInput = z.infer<typeof bookResaleInspectionSchema>;
export const bookResaleInspectionResponseSchema = z.object({ bookingId: z.uuid() }).strict();
export type BookResaleInspectionResponse = z.infer<typeof bookResaleInspectionResponseSchema>;

// Đăng (dùng cả khi hiện lại) và ẩn tin; EXPIRED, BLOCKED chỉ hệ thống đặt nên không nhận ở đây.
export const publishResaleListingSchema = z
  .object({ askingPrice, addressId: z.uuid().optional() })
  .strict();
export type PublishResaleListingInput = z.infer<typeof publishResaleListingSchema>;
export const hideResaleListingSchema = z
  .object({ reason: resaleHiddenReasonSchema.extract(['SOLD', 'PAUSED']) })
  .strict();
export type HideResaleListingInput = z.infer<typeof hideResaleListingSchema>;

// Một câu trả lời trong phiếu. Luật "DEFECT, NOT_TESTED phải có mô tả" nằm ở domain vì NOT_TESTED
// của `papers.` được miễn (mục 6.2).
export const inspectionResultSchema = z
  .object({
    code: z.string().min(1).max(80),
    answer: inspectionAnswerSchema,
    note: z.string().trim().min(1).max(INSPECTION_NOTE_MAX).optional(),
  })
  .strict();
export type InspectionResult = z.infer<typeof inspectionResultSchema>;

// Phiếu trong chi tiết tin của người bán: có bookingId ngay khi đặt, các cột kết quả để null tới
// khi KTV nộp (mục 8). Người bán được xem serial đầy đủ (mục 6.5).
export const sellerInspectionSchema = z
  .object({
    bookingId: z.uuid(),
    grade: inspectionGradeSchema.nullable(),
    items: z.array(
      z
        .object({
          code: z.string(),
          label: z.string(),
          answer: inspectionAnswerSchema,
          note: z.string().nullable(),
        })
        .strict(),
    ),
    serial: z.string().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    // Phí đăng tin đã cộng vào hóa đơn kiểm định; 0 khi máy không đạt hoặc chưa nộp phiếu.
    listingFee: money,
    // Mục 6.1: đang có khiếu nại về lượt này, tin tạm treo cho tới khi admin xử lý xong.
    underDispute: z.boolean(),
    // Mục 6.2: đã sửa và kiểm lại trong lượt này. `passed` false thì tiền sửa đã được bỏ khỏi hóa đơn.
    repair: z
      .object({ items: z.array(z.string()), at: z.iso.datetime(), passed: z.boolean() })
      .strict()
      .nullable(),
  })
  .strict();
export type SellerInspection = z.infer<typeof sellerInspectionSchema>;

// Tin như người bán thấy: trả về từ tạo, đọc, sửa, đăng và ẩn. `photos` là các photoId để đọc ở
// `/resale/media/listing/:id/:photoId`; `photoKeys` để gửi lại khi sửa bộ ảnh.
export const resaleListingSchema = z
  .object({
    id: z.uuid(),
    category: resaleCategorySchema,
    brand: z.string(),
    model: z.string(),
    purchaseYear: z.number().int().nullable(),
    warrantyUntil: z.iso.date().nullable(),
    hasInvoice: z.boolean(),
    // Mục 6.3: true thì app ghi "KTV đã đối chiếu", false thì "Người bán cung cấp". Server đặt khi
    // phát hành phiếu và trả về false khi người bán sửa năm mua, bảo hành hoặc hóa đơn (mục 5).
    warrantyVerified: z.boolean(),
    invoiceVerified: z.boolean(),
    // Chủ tin thấy nguyên văn mô tả của mình.
    description: z.string().nullable(),
    title: z.string().nullable().optional(),
    condition: resaleConditionSchema.nullable().optional(),
    photoKeys: z.array(z.string()),
    photos: z.array(z.uuid()),
    status: resaleListingStatusSchema,
    hiddenReason: resaleHiddenReasonSchema.nullable(),
    // Mục 5: admin đang tạm treo tin. Lý do nội bộ và người báo cáo không trả về cho người bán.
    suspended: z.boolean(),
    askingPrice: money.nullable(),
    publishedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    inspection: sellerInspectionSchema.nullable(),
  })
  .strict();
export type ResaleListing = z.infer<typeof resaleListingSchema>;
export const resaleListingListSchema = z.array(resaleListingSchema);

// `GET /resale/inspections/:bookingId` cho KTV được gán: hồ sơ máy chụp lúc đặt (không phải hồ sơ
// đang sửa được), mẫu phiếu đã chốt và phiếu đã nộp (mục 6.2). Không có thông tin liên hệ người bán.
export const technicianInspectionSchema = z
  .object({
    bookingId: z.uuid(),
    item: z
      .object({
        category: resaleCategorySchema,
        brand: z.string(),
        model: z.string(),
        purchaseYear: z.number().int().nullable(),
        warrantyUntil: z.iso.date().nullable(),
        hasInvoice: z.boolean(),
        // photoId, đọc ở `/resale/media/inspection/:bookingId/:photoId`.
        photos: z.array(z.uuid()),
      })
      .strict(),
    checklist: z.array(
      z
        .object({
          code: z.string(),
          label: z.string(),
          required: z.boolean(),
          sortOrder: z.number().int(),
        })
        .strict(),
    ),
    report: z
      .object({
        results: z.array(inspectionResultSchema),
        serial: z.string().nullable(),
        labelPhoto: z.uuid(),
        grade: inspectionGradeSchema,
        submittedAt: z.iso.datetime(),
        expiresAt: z.iso.datetime(),
      })
      .strict()
      .nullable(),
    // Mục 6.2: phiếu lần một không đạt, chưa từng báo giá thì KTV được báo giá sửa.
    canQuote: z.boolean(),
    // Kết quả kiểm lại sau khi sửa; `report` ở trên luôn là lần một, không bị ghi đè.
    recheck: z
      .object({
        results: z.array(inspectionResultSchema),
        photos: z.array(z.uuid()),
        grade: inspectionGradeSchema,
        at: z.iso.datetime(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type TechnicianInspection = z.infer<typeof technicianInspectionSchema>;

// `POST /resale/inspections/:bookingId/report`. Không có `grade`: server tự tính. Server còn kiểm
// đủ mục theo mẫu và chỉ nhận serial khi `identity.serial` là OK.
export const submitInspectionReportSchema = z
  .object({
    results: z.array(inspectionResultSchema).min(1).max(100),
    serial: z.string().trim().min(1).max(100).optional(),
    labelPhotoKey: photoKey,
  })
  .strict();
export type SubmitInspectionReportInput = z.infer<typeof submitInspectionReportSchema>;

// `POST /resale/inspections/:bookingId/recheck`, kèm Idempotency-Key. Chỉ gồm các mục `safety.` và `operation.`; trả về
// cùng dạng với lần nộp đầu. Ảnh sau sửa tải trước qua `/resale/inspections/:bookingId/photos`.
export const RECHECK_PHOTOS_MAX = 6;
export const recheckInspectionSchema = z
  .object({
    results: z.array(inspectionResultSchema).min(1).max(100),
    photoKeys: z
      .array(photoKey)
      .min(1)
      .max(RECHECK_PHOTOS_MAX)
      .refine((keys) => new Set(keys).size === keys.length, 'Khóa ảnh bị trùng'),
  })
  .strict();
export type RecheckInspectionInput = z.infer<typeof recheckInspectionSchema>;

export const submitInspectionReportResponseSchema = z
  .object({
    grade: inspectionGradeSchema,
    canPublish: z.boolean(),
    listingFee: money,
    total: money,
  })
  .strict();
export type SubmitInspectionReportResponse = z.infer<typeof submitInspectionReportResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Đợt 2: trang đồ cũ cho người mua (mục 4.2, 5, 6.5, 7). Không schema nào ở đây có serial đầy đủ, ảnh nhãn
// máy, địa chỉ, mã lịch hay mã người bán: người mua chỉ nhận đúng những gì bảng mục 6.5 cho phép.

// Chỉ hai kết luận này được đăng nên cũng chỉ lọc theo chúng.
export const RESALE_MARKET_GRADES = ['GOOD', 'FAIR'] as const;
export const resaleMarketGradeSchema = z.enum(RESALE_MARKET_GRADES);
export type ResaleMarketGrade = z.infer<typeof resaleMarketGradeSchema>;

export const RESALE_MARKET_PAGE_SIZE = 20;
// Mục 6.5: mỗi khách xem số của tối đa 30 tin khác nhau trong một ngày Việt Nam.
export const RESALE_PHONE_DAILY_LIMIT = 30;

// `GET /resale/listings`. `cursor` là chuỗi server trả về, app không tự dựng.
export const resaleMarketQuerySchema = z
  .object({
    category: resaleCategorySchema.optional(),
    grade: resaleMarketGradeSchema.optional(),
    minPrice: z.coerce.number().int().min(0).max(RESALE_PRICE_MAX).optional(),
    maxPrice: z.coerce.number().int().min(0).max(RESALE_PRICE_MAX).optional(),
    district: z.string().trim().min(1).max(100).optional(),
    cursor: z.string().min(1).max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(RESALE_MARKET_PAGE_SIZE),
  })
  .strict()
  .refine(
    ({ minPrice, maxPrice }) =>
      minPrice === undefined || maxPrice === undefined || minPrice <= maxPrice,
    'Khoảng giá không hợp lệ',
  );
export type ResaleMarketQuery = z.infer<typeof resaleMarketQuerySchema>;

const marketFields = {
  id: z.uuid(),
  category: resaleCategorySchema,
  brand: z.string(),
  model: z.string(),
  askingPrice: money,
  grade: resaleMarketGradeSchema.nullable(),
  title: z.string().nullable().optional(),
  condition: resaleConditionSchema.nullable().optional(),
  ward: z.string().nullable(),
  district: z.string().nullable(),
  city: z.string().nullable(),
  publishedAt: z.iso.datetime(),
  // Tin của chính người xem: app đổi nút Gọi thành Quản lý tin.
  isMine: z.boolean(),
};

// Thẻ tin trong danh sách; ảnh đọc ở `/resale/media/listing/:id/:photoId`.
export const resaleMarketCardSchema = z.object({ ...marketFields, photo: z.uuid() }).strict();
export type ResaleMarketCard = z.infer<typeof resaleMarketCardSchema>;

export const resaleMarketPageSchema = z
  .object({
    items: z.array(resaleMarketCardSchema),
    nextCursor: z.string().nullable(),
  })
  .strict();
export type ResaleMarketPage = z.infer<typeof resaleMarketPageSchema>;

// `GET /resale/listings/:id`. Tin không còn hiện thì 404 giống tin không tồn tại.
export const resaleMarketDetailSchema = z
  .object({
    ...marketFields,
    photos: z.array(z.uuid()),
    purchaseYear: z.number().int().nullable(),
    warrantyUntil: z.iso.date().nullable(),
    hasInvoice: z.boolean(),
    warrantyVerified: z.boolean(),
    invoiceVerified: z.boolean(),
    // Mục 6.5: bản đã che số điện thoại.
    description: z.string().nullable(),
    seller: z.object({ name: z.string(), phoneMasked: z.string() }).strict(),
    report: z
      .object({
        inspectedAt: z.iso.datetime(),
        expiresAt: z.iso.datetime(),
        // Mục 6.5: năm ký tự cuối, đủ để so với nhãn máy khi gặp.
        serialTail: z.string().max(5).nullable(),
        items: sellerInspectionSchema.shape.items,
        // "Đã sửa trước khi đăng": hạng mục và ngày, không bao giờ có số tiền (mục 6.2).
        repaired: z
          .object({ items: z.array(z.string()), at: z.iso.datetime() })
          .strict()
          .nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ResaleMarketDetail = z.infer<typeof resaleMarketDetailSchema>;

// `POST /resale/listings/:id/phone`, gọi khi bấm nút Gọi.
export const resalePhoneSchema = z.object({ phone: z.string() }).strict();
export type ResalePhone = z.infer<typeof resalePhoneSchema>;
