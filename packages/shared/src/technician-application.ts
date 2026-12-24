/**
 * Hợp đồng đơn đăng ký làm kỹ thuật viên (docs/specs/technician-application.md).
 * Người nộp chưa có tài khoản; chỉ admin duyệt mới sinh tài khoản và mã TECH. Đơn không chứa mật khẩu,
 * giấy tờ tùy thân hay ảnh. Trạng thái, mã KTV và người duyệt do server quyết.
 */
import { z } from 'zod';
import { phoneSchema } from './auth';

/** Kiểm định cần admin cấp riêng sau khi duyệt, nên người nộp không tự chọn được. */
export const APPLICATION_SKILLS = ['CLEANING', 'REPAIR', 'APPLIANCE'] as const;
export const applicationSkillSchema = z.enum(APPLICATION_SKILLS);
export type ApplicationSkill = z.infer<typeof applicationSkillSchema>;

export const APPLICATION_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export const applicationStatusSchema = z.enum(APPLICATION_STATUSES);
export type ApplicationStatus = z.infer<typeof applicationStatusSchema>;

/** Postgres không lưu được ký tự NUL; chặn ở đây để mọi đơn sai đều nhận cùng lỗi 400. */
const line = z.string().refine((value) => !value.includes('\u0000'), 'Có ký tự không hợp lệ');

const unique = (values: readonly string[]) => new Set(values).size === values.length;

// `POST /technician-applications` (công khai).
export const submitTechnicianApplicationSchema = z
  .object({
    // Khách sẽ thấy tên này khi có lịch, nên không cho gài số điện thoại vào tên.
    fullName: line
      .trim()
      .min(2, 'Họ tên tối thiểu 2 ký tự')
      .max(100)
      .regex(/^\P{N}*$/u, 'Họ tên không chứa chữ số'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .pipe(z.email({ message: 'Email không hợp lệ' })),
    phone: phoneSchema,
    skills: z
      .array(applicationSkillSchema)
      .min(1, 'Chọn ít nhất một kỹ năng')
      .max(APPLICATION_SKILLS.length)
      .refine(unique, 'Kỹ năng bị trùng'),
    serviceAreas: z
      .array(line.trim().min(1).max(120))
      .min(1, 'Chọn ít nhất một khu vực')
      .max(30)
      .refine(unique, 'Khu vực bị trùng'),
    experienceYears: z.number().int().min(0).max(60),
    certificates: line.trim().max(500).optional(),
    introduction: line.trim().max(500).optional(),
  })
  .strict();
export type SubmitTechnicianApplicationInput = z.infer<typeof submitTechnicianApplicationSchema>;

/** Luôn giống nhau dù đơn được tạo hay bị bỏ qua vì trùng, để không dò được ai đã có tài khoản. */
export const technicianApplicationReceivedSchema = z.object({ received: z.literal(true) }).strict();
export type TechnicianApplicationReceived = z.infer<typeof technicianApplicationReceivedSchema>;

// ---- Admin: `/admin/technician-applications` ----
export const technicianApplicationsQuerySchema = z
  .object({
    status: applicationStatusSchema.default('PENDING'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type TechnicianApplicationsQuery = z.infer<typeof technicianApplicationsQuerySchema>;

export const technicianApplicationSchema = z
  .object({
    id: z.uuid(),
    fullName: z.string(),
    email: z.string(),
    phone: z.string(),
    skills: z.array(applicationSkillSchema),
    serviceAreas: z.array(z.string()),
    experienceYears: z.number().int(),
    certificates: z.string().nullable(),
    introduction: z.string().nullable(),
    status: applicationStatusSchema,
    rejectReason: z.string().nullable(),
    technicianCode: z.string().nullable(),
    createdAt: z.iso.datetime(),
    decidedAt: z.iso.datetime().nullable(),
  })
  .strict();
export type TechnicianApplication = z.infer<typeof technicianApplicationSchema>;
export const technicianApplicationPageSchema = z
  .object({
    items: z.array(technicianApplicationSchema),
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  })
  .strict();
export type TechnicianApplicationPage = z.infer<typeof technicianApplicationPageSchema>;

// `POST .../:id/approve` không có body; `POST .../:id/reject` bắt buộc lý do.
export const rejectTechnicianApplicationSchema = z
  .object({ reason: z.string().trim().min(3, 'Vui lòng ghi lý do').max(300) })
  .strict();
export type RejectTechnicianApplicationInput = z.infer<typeof rejectTechnicianApplicationSchema>;
