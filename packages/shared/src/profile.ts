import { z } from 'zod';
import { phoneSchema } from './auth';
import { ServiceDomain } from './enums';

/**
 * HC-21: hợp đồng của module profile. Web đang chạy mock nên các trường trả về giữ đúng dạng mock
 * (`name`, `phone`, `email`, `address`, `updatedAt`) để màn hồ sơ không phải đổi; app dùng cùng hợp đồng này.
 */

/** PUT /profile — client chỉ sửa tên, số điện thoại; email thuộc identity nên không đổi ở đây. */
export const profileUpdateSchema = z
  .object({
    name: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự').max(100),
    // Biểu mẫu cũ gửi chuỗi rỗng khi người dùng xoá số điện thoại.
    phone: z.union([z.literal(''), phoneSchema]).optional(),
    // Giữ trong hợp đồng để màn cũ gửi lại nguyên object; server từ chối nếu khác email hiện tại.
    email: z
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email({ message: 'Email không hợp lệ' }))
      .optional(),
  })
  .strict();
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;

/** Một địa chỉ dịch vụ kèm toạ độ để điều phối và tính khoảng cách. */
export const addressInputSchema = z
  .object({
    label: z.string().trim().min(1, 'Vui lòng nhập nhãn địa chỉ').max(40),
    line1: z.string().trim().min(5, 'Địa chỉ tối thiểu 5 ký tự').max(200),
    ward: z.string().trim().max(100).optional(),
    district: z.string().trim().min(1, 'Vui lòng nhập quận/huyện').max(100),
    city: z.string().trim().min(1, 'Vui lòng nhập tỉnh/thành').max(100),
    lat: z.number().finite().min(-90, 'Vĩ độ không hợp lệ').max(90, 'Vĩ độ không hợp lệ'),
    lng: z.number().finite().min(-180, 'Kinh độ không hợp lệ').max(180, 'Kinh độ không hợp lệ'),
  })
  .strict();
export type AddressInput = z.infer<typeof addressInputSchema>;

/** `GET /addresses/reverse`: tọa độ khách vừa lấy từ GPS hoặc vừa đặt ghim. */
export const reverseAddressQuerySchema = z
  .object({
    lat: z.coerce.number().finite().min(-90).max(90),
    lng: z.coerce.number().finite().min(-180).max(180),
  })
  .strict();
export type ReverseAddressQuery = z.infer<typeof reverseAddressQuerySchema>;

/** Gợi ý để điền ô còn trống. `null` là không biết: app để khách tự nhập, không coi là lỗi. */
export const addressSuggestionSchema = z
  .object({
    line1: z.string().nullable(),
    ward: z.string().nullable(),
    district: z.string().nullable(),
    city: z.string().nullable(),
  })
  .strict();
export type AddressSuggestion = z.infer<typeof addressSuggestionSchema>;

export interface AddressView {
  id: string;
  label: string;
  line1: string;
  ward: string | null;
  district: string;
  city: string;
  lat: number;
  lng: number;
  isDefault: boolean;
  createdAt: string;
}

/** GET/PUT /profile. `address` là địa chỉ mặc định đã ghép chuỗi, giống mock của web. */
export interface ProfileView {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  updatedAt: string;
}

/** GET /profile-options — nhãn hiển thị; lựa chọn thật do notifications lưu (HC-44). */
export interface ProfileOptionsResponse {
  notificationOptions: string[];
}

/** Một phương thức thanh toán của chính người gọi, dạng của mock. */
export interface PaymentMethodView {
  id: string;
  name: string;
  detail: string;
  accountLabel: string;
  accountValue: string;
  provider: string;
  referencePrefix: string;
  fee: number;
}

// ---------------------------------------------------------------------------------------------------------------
// HC-23: thiết bị trong nhà & nhắc bảo trì. Hợp đồng giữ đúng dạng mock (health/status/tone/nextService...) để
// app dùng lại được các component của prototype. Client KHÔNG gửi được health/status/energy (server tính).
// ---------------------------------------------------------------------------------------------------------------

/** `POST /devices` body. Cố ý không có health/status/energy: server là nguồn sự thật (ACC-5). */
export const deviceInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Vui lòng nhập tên thiết bị').max(100),
    type: z.string().trim().min(1, 'Vui lòng chọn loại thiết bị').max(50),
    brand: z.string().trim().min(1, 'Vui lòng nhập thương hiệu').max(50),
    room: z.string().trim().min(1, 'Vui lòng chọn phòng').max(50),
    // HC-50: model/serial tuỳ chọn để in tem QR; client không gửi được qrToken.
    model: z.string().trim().min(1).max(100).optional(),
    serial: z.string().trim().min(1).max(100).optional(),
    // Ngày bảo hành dạng YYYY-MM-DD; không bắt buộc vì mock hiển thị "Chưa cập nhật".
    warrantyUntil: z.iso.date().optional(),
  })
  .strict();
export type DeviceInput = z.infer<typeof deviceInputSchema>;

/** `PUT /devices/:id` body: sửa được thông tin nhận diện, không sửa được điểm sức khỏe. */
export const deviceUpdateSchema = deviceInputSchema.partial().strict();
export type DeviceUpdateInput = z.infer<typeof deviceUpdateSchema>;

/** HC-50: KTV đăng ký thiết bị cho khách trong lúc lịch đang ARRIVED/IN_PROGRESS. */
export const technicianDeviceCreateSchema = deviceInputSchema
  .extend({ bookingId: z.uuid() })
  .strict();
export type TechnicianDeviceCreateInput = z.infer<typeof technicianDeviceCreateSchema>;

/** HC-50: KTV sửa thiết bị của khách khi lịch đang ARRIVED/IN_PROGRESS. */
export const technicianDeviceUpdateSchema = deviceUpdateSchema
  .extend({ bookingId: z.uuid() })
  .strict();
export type TechnicianDeviceUpdateInput = z.infer<typeof technicianDeviceUpdateSchema>;

export const DeviceTone = {
  emerald: 'emerald',
  sky: 'sky',
  amber: 'amber',
  rose: 'rose',
} as const;
export type DeviceTone = (typeof DeviceTone)[keyof typeof DeviceTone];

/** Thiết bị như app thấy, giữ đúng các khóa của mock. `health` do server tính từ lần bảo trì và chu kỳ. */
export interface DeviceView {
  id: string;
  name: string;
  type: string;
  brand: string;
  room: string;
  model: string | null;
  serial: string | null;
  /** Token ngẫu nhiên in trên tem QR; không phải id thiết bị. */
  qrToken: string;
  status: string;
  health: number;
  energy: string;
  /** Ngày bảo trì kế tiếp (YYYY-MM-DD) hoặc "Theo lịch định kỳ". */
  nextService: string;
  /** Ngày bảo trì gần nhất (YYYY-MM-DD) hoặc "Chưa có". */
  lastService: string;
  /** Ngày hết bảo hành (YYYY-MM-DD) hoặc "Chưa cập nhật". */
  warranty: string;
  tone: DeviceTone;
  cycleDays: number;
  createdAt: string;
  updatedAt: string;
}

/** `POST /reminders` body. `deviceId` phải thuộc chính người gọi (kiểm ở server). */
export const reminderCreateSchema = z
  .object({
    deviceId: z.uuid().optional(),
    title: z.string().trim().min(1, 'Vui lòng nhập tên nhắc việc').max(120),
    type: z.string().trim().min(1).max(40).default('Bảo trì'),
    // Spec resale §9: kiểm định chỉ dùng khi đăng bán, không nhắc bảo trì định kỳ.
    domain: z.enum(ServiceDomain).exclude(['INSPECTION']),
    dueDate: z.iso.date(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type ReminderCreateInput = z.infer<typeof reminderCreateSchema>;

/** `PATCH /reminders/:id` body. DONE không thể quay lại; SCHEDULED bắt buộc có bookingId. */
export const reminderUpdateSchema = z
  .object({
    status: z.enum(['scheduled', 'done']),
    bookingId: z.uuid().optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.status === 'scheduled' && !input.bookingId) {
      ctx.addIssue({
        code: 'custom',
        path: ['bookingId'],
        message: 'Đặt lịch cho nhắc việc cần mã lịch hẹn',
      });
    }
  });
export type ReminderUpdateInput = z.infer<typeof reminderUpdateSchema>;

/** HC-70: payload Outbox khi worker tạo nhắc bảo trì tự động theo chu kỳ; notifications gửi push theo payload này. */
export const deviceMaintenanceDueSchema = z
  .object({
    userId: z.uuid(),
    deviceId: z.uuid(),
    deviceName: z.string().min(1).max(100),
    reminderId: z.uuid(),
    dueDate: z.iso.date(),
    cycleDays: z.number().int().positive(),
  })
  .strict();
export type DeviceMaintenanceDue = z.infer<typeof deviceMaintenanceDueSchema>;

export const ReminderStatusView = {
  pending: 'pending',
  scheduled: 'scheduled',
  done: 'done',
} as const;
export type ReminderStatusView = (typeof ReminderStatusView)[keyof typeof ReminderStatusView];

/** Nhắc việc như app thấy. `isOverdue` do server tính; DONE luôn false (bug mock 22/11). */
export interface ReminderView {
  id: string;
  deviceId: string | null;
  deviceName: string;
  title: string;
  type: string;
  domain: ServiceDomain;
  dueDate: string;
  note: string;
  status: ReminderStatusView;
  bookingId: string | null;
  completedAt: string | null;
  isOverdue: boolean;
  createdAt: string;
  updatedAt: string;
}

/** HC-50: một lần bảo trì của thiết bị, dùng cho lịch sử chăm sóc theo thiết bị. */
export interface DeviceMaintenanceView {
  id: string;
  deviceId: string;
  performedAt: string;
  serviceId: string | null;
  bookingId: string | null;
  reminderId: string | null;
  note: string | null;
  createdAt: string;
}

/** Kết quả quét tem QR: thiết bị + lịch sử chăm sóc của chính thiết bị đó. */
export interface DeviceQrLookupView {
  device: DeviceView;
  maintenance: DeviceMaintenanceView[];
}
