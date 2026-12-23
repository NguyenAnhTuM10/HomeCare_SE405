/**
 * Layer hợp đồng chung: Zod xác thực dữ liệu thao tác KTV giữa API và client.
 * HC-118: phản hồi báo cáo hỗ trợ ca bảo hành hoàn tất ngay.
 * HC-118: dữ liệu công việc của KTV đánh dấu ca bảo hành làm lại.
 */
import { z } from 'zod';
import { passwordSchema, phoneSchema } from './auth';
import { ServiceDomain } from './enums';

export const technicianOnlineSchema = z.object({ isOnline: z.boolean() }).strict();
export const technicianOverviewSchema = technicianOnlineSchema
  .extend({
    fullName: z.string(),
    technicianCode: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    serviceAreas: z.array(z.string()),
    experienceYears: z.number().int(),
    rating: z.number(),
    completedJobs: z.number().int(),
    dispatchSuspended: z.boolean(),
    assigned: z.number().int(),
    today: z.array(
      z
        .object({
          code: z.string(),
          serviceName: z.string(),
          scheduledStart: z.string().datetime(),
        })
        .strict(),
    ),
  })
  .strict();
export type TechnicianOverview = z.infer<typeof technicianOverviewSchema>;

export const technicianBookingStatusSchema = z.enum([
  'ASSIGNED',
  'EN_ROUTE',
  'ARRIVED',
  'IN_PROGRESS',
  'WORK_DONE',
  'COMPLETED',
  'CANCELLED',
]);
export type TechnicianBookingStatus = z.infer<typeof technicianBookingStatusSchema>;

/** Technician job-list filters. Unknown keys are rejected at the API boundary. */
export const technicianJobsQuerySchema = z
  .object({
    status: z.union([z.literal('OFFERED'), technicianBookingStatusSchema]).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
    /** Booking id of the last item from the previous page. */
    cursor: z.uuid().optional(),
  })
  .strict();
export type TechnicianJobsQuery = z.infer<typeof technicianJobsQuerySchema>;

/** Public response contract intentionally has no phone/email fields. */
export const technicianJobSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    status: z.union([z.literal('OFFERED'), technicianBookingStatusSchema]),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    serviceName: z.string(),
    // Spec resale §9: app KTV dùng nhóm dịch vụ để mở đúng nghiệp vụ.
    serviceDomain: z.enum(ServiceDomain),
    warrantyRedo: z.boolean(),
    distanceM: z.number().nonnegative().nullable(),
    offerExpiresAt: z.iso.datetime().nullable(),
    customer: z
      .object({
        fullName: z.string().nullable(),
        ward: z.string().nullable(),
        district: z.string().nullable(),
        address: z
          .object({
            label: z.string().optional(),
            line1: z.string().optional(),
            ward: z.string().optional(),
            district: z.string().optional(),
            city: z.string().optional(),
          })
          .strict()
          .nullable(),
      })
      .strict(),
  })
  .strict();
export type TechnicianJob = z.infer<typeof technicianJobSchema>;

export const technicianJobTransitionSchema = z
  .object({
    to: z.enum(['ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_PROGRESS', 'PENDING_DISPATCH', 'CANCELLED']),
    cancelReasonCode: z.literal('CUSTOMER_NO_SHOW').optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((request, context) => {
    if (request.to === 'PENDING_DISPATCH' && !request.reason?.trim()) {
      context.addIssue({ code: 'custom', path: ['reason'], message: 'Cần có lý do bỏ việc' });
    }
    if (!['PENDING_DISPATCH', 'CANCELLED'].includes(request.to) && request.reason !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Lý do chỉ dùng khi bỏ việc hoặc báo khách vắng',
      });
    }
    if (request.to === 'CANCELLED' && request.cancelReasonCode !== 'CUSTOMER_NO_SHOW') {
      context.addIssue({
        code: 'custom',
        path: ['cancelReasonCode'],
        message: 'KTV chỉ được báo khách vắng mặt',
      });
    }
    if (request.to !== 'CANCELLED' && request.cancelReasonCode !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['cancelReasonCode'],
        message: 'Mã lý do chỉ dùng khi hủy công việc',
      });
    }
  });
/** Only state-machine transitions that are initiated by the technician API. */
export type TechnicianJobTransition = z.infer<typeof technicianJobTransitionSchema>;

export const maxArrivalAccuracyMeters = 100;

// Offline progress never carries client clocks, offer decisions or billing actions.
export const jobProgressSchema = z
  .object({
    expectedScheduledStart: z.iso.datetime(),
    to: z.enum(['EN_ROUTE', 'ARRIVED', 'IN_PROGRESS']),
  })
  .strict();
export type JobProgress = z.infer<typeof jobProgressSchema>;

export const pendingProgressSchema = z
  .object({
    bookingId: z.uuid(),
    key: z.uuid(),
    body: jobProgressSchema,
  })
  .strict();
export type PendingProgress = z.infer<typeof pendingProgressSchema>;

/** Foreground or background GPS fix during travel or work. */
export const technicianJobLocationSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracy: z.number().positive().nullable(),
    mocked: z.boolean().optional(),
    recordedAt: z.iso.datetime(),
  })
  .strict();
export type TechnicianJobLocation = z.infer<typeof technicianJobLocationSchema>;

export const technicianRouteSchema = z
  .object({
    bookingId: z.uuid(),
    points: z
      .array(technicianJobLocationSchema.pick({ lat: true, lng: true }).strict())
      .min(2)
      .max(100),
  })
  .strict();

/** Opaque storage keys; reject URLs and traversal segments. */
const technicianPhotoObjectKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_./-]*$/)
  .refine((key) => !key.split('/').includes('..'));

export const requiredJobChecklist = [
  { id: 'scope', label: 'Đã thực hiện đủ hạng mục' },
  { id: 'result', label: 'Đã kiểm tra kết quả' },
  { id: 'cleanup', label: 'Đã dọn sạch khu vực làm việc' },
] as const;

const checkedItems = z.array(z.string().max(64)).max(requiredJobChecklist.length).optional();
export const finishInspectionSchema = z.object({ checkedItems }).strict();

export const technicianJobReportRequestSchema = z
  .object({
    checkedItems,
    beforePhotoKey: technicianPhotoObjectKeySchema,
    afterPhotoKey: technicianPhotoObjectKeySchema,
    note: z.string().trim().max(2000).optional(),
  })
  .strict()
  .refine((report) => report.beforePhotoKey !== report.afterPhotoKey, {
    path: ['afterPhotoKey'],
    message: 'Ảnh trước và ảnh sau phải là hai ảnh khác nhau',
  });
export type TechnicianJobReportRequest = z.infer<typeof technicianJobReportRequestSchema>;

export const technicianReportPhotoMaxBytes = 5 * 1024 * 1024;
export const technicianReportPhotoContentTypeSchema = z.enum([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const technicianReportPhotoPhaseSchema = z.enum(['before', 'after']);

export const technicianReportPhotoRequestSchema = z
  .object({ phase: technicianReportPhotoPhaseSchema })
  .strict();
export type TechnicianReportPhotoRequest = z.infer<typeof technicianReportPhotoRequestSchema>;

export const technicianReportPhotoUploadQuerySchema = z
  .object({
    phase: technicianReportPhotoPhaseSchema,
    expiresAt: z.coerce.number().int().positive(),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type TechnicianReportPhotoUploadQuery = z.infer<
  typeof technicianReportPhotoUploadQuerySchema
>;

export const technicianReportPhotoResponseSchema = z
  .object({
    objectKey: technicianPhotoObjectKeySchema,
    uploadUrl: z.string().startsWith('/technician/jobs/'),
    expiresAt: z.iso.datetime(),
  })
  .strict();
export type TechnicianReportPhotoResponse = z.infer<typeof technicianReportPhotoResponseSchema>;

export const technicianJobActionResponseSchema = z
  .object({
    bookingId: z.uuid(),
    status: z.enum([
      'PENDING_DISPATCH',
      'ASSIGNED',
      'EN_ROUTE',
      'ARRIVED',
      'IN_PROGRESS',
      'WORK_DONE',
      'COMPLETED',
      'CANCELLED',
    ]),
    version: z.number().int(),
  })
  .strict();
export type TechnicianJobActionResponse = z.infer<typeof technicianJobActionResponseSchema>;

export const technicianJobReportResponseSchema = z
  .object({
    bookingId: z.uuid(),
    // HC-118, mục 5.8: ca bảo hành hoàn tất ngay trong giao dịch gửi báo cáo.
    status: z.enum(['WORK_DONE', 'COMPLETED']),
    version: z.number().int(),
    beforePhotoKey: z.string(),
    afterPhotoKey: z.string(),
    note: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type TechnicianJobReportResponse = z.infer<typeof technicianJobReportResponseSchema>;

export const technicianDispatchSuspensionEventSchema = z
  .object({
    technicianId: z.uuid(),
    /** Monotonic sequence from the suspension ledger prevents stale event replay. */
    version: z.number().int().positive(),
    reason: z.string().max(500).optional(),
  })
  .strict();
export type TechnicianDispatchSuspensionEvent = z.infer<
  typeof technicianDispatchSuspensionEventSchema
>;

export const techniciansQuerySchema = z
  .object({
    // Spec resale §6.1: kỹ năng kiểm định dùng cùng bộ nhóm dịch vụ của catalog.
    skill: z.enum(ServiceDomain).optional(),
    area: z.string().trim().min(1).max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(25),
  })
  .strict();
export type TechniciansQuery = z.infer<typeof techniciansQuerySchema>;

export const technicianAvailabilityQuerySchema = z
  .object({
    serviceId: z.uuid(),
    area: z.string().trim().min(1).max(120),
    scheduledStart: z.iso.datetime({ offset: true }),
  })
  .strict();
export type TechnicianAvailabilityQuery = z.infer<typeof technicianAvailabilityQuerySchema>;

export const technicianPublicSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    // Spec resale §6.1: kỹ năng kiểm định dùng cùng bộ nhóm dịch vụ của catalog.
    domains: z.array(z.enum(ServiceDomain)),
    specialty: z.string(),
    distance: z.string().nullable(),
    area: z.string(),
    experience: z.string(),
    jobs: z.number().int().nonnegative(),
    // Spec resale §6.1: kỹ năng kiểm định dùng cùng bộ nhóm dịch vụ của catalog.
    skills: z.array(z.enum(ServiceDomain)),
    serviceAreas: z.array(z.string()),
    experienceYears: z.number().int().nonnegative(),
    rating: z.number().min(0).max(5),
    completedJobs: z.number().int().nonnegative(),
  })
  .strict();
export type TechnicianPublic = z.infer<typeof technicianPublicSchema>;

/** HC-42: admin creates technician accounts and manages their skills and service areas. */
export const adminTechniciansQuerySchema = z
  .object({
    status: z.enum(['ACTIVE', 'LOCKED']).optional(),
    /** "true"/"false" from a query string; omitted = both. */
    dispatchSuspended: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export type AdminTechniciansQuery = z.infer<typeof adminTechniciansQuerySchema>;

// Lấy đủ mọi nhóm, gồm Kiểm định: chỉ KTV có kỹ năng này mới nhận được ca kiểm định đồ cũ (spec resale §6.1).
const technicianSkillsSchema = z
  .array(z.enum(ServiceDomain))
  .min(1, 'Chọn ít nhất một kỹ năng')
  .max(Object.keys(ServiceDomain).length);
const serviceAreaSchema = z.string().trim().min(1, 'Khu vực không được để trống').max(120);

/** HC-42: admin tạo tài khoản KTV (mã TECH tự sinh ở server). Email/SĐT không trùng tài khoản khác. */
export const createTechnicianSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự').max(100),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email({ message: 'Email không hợp lệ' }))
      .optional(),
    phone: phoneSchema.optional(),
    password: passwordSchema,
    skills: technicianSkillsSchema,
    serviceAreas: z.array(serviceAreaSchema).min(1, 'Nhập ít nhất một khu vực').max(30),
    experienceYears: z.coerce.number().int().min(0).max(60).default(0),
  })
  .strict();
export type CreateTechnicianInput = z.infer<typeof createTechnicianSchema>;

/** HC-42: admin sửa kỹ năng/khu vực/kinh nghiệm của KTV. */
export const updateTechnicianSchema = z
  .object({
    skills: technicianSkillsSchema,
    serviceAreas: z.array(serviceAreaSchema).min(1, 'Nhập ít nhất một khu vực').max(30),
    experienceYears: z.coerce.number().int().min(0).max(60),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();
export type UpdateTechnicianInput = z.infer<typeof updateTechnicianSchema>;

/** HC-42: admin thấy cả hai trạng thái: khóa đăng nhập (identity) và tạm ngưng nhận việc (sổ cái). */
export interface AdminTechnicianView {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  technicianCode: string;
  status: 'ACTIVE' | 'LOCKED';
  /** Khóa tạm 15 phút do nhập sai mật khẩu nhiều lần. */
  loginLocked: boolean;
  /** Tạm ngưng nhận việc do nợ vượt hạn mức (chỉ xem ở màn quản lý). */
  dispatchSuspended: boolean;
  isOnline: boolean;
  skills: ServiceDomain[];
  serviceAreas: string[];
  experienceYears: number;
  rating: number;
  completedJobs: number;
  lastLoginAt: string | null;
  createdAt: string;
}

export const technicianAvailabilitySchema = z
  .object({
    serviceId: z.uuid(),
    area: z.string(),
    time: z.string(),
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    capacity: z.number().int().nonnegative(),
    available: z.boolean(),
  })
  .strict();
export type TechnicianAvailability = z.infer<typeof technicianAvailabilitySchema>;
