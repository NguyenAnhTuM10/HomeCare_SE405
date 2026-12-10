import { z } from 'zod';

/**
 * HC-21: hợp đồng của module profile. Web đang chạy mock nên các trường trả về giữ đúng dạng mock
 * (`name`, `phone`, `email`, `address`, `updatedAt`) để màn hồ sơ không phải đổi; app dùng cùng hợp đồng này.
 */

const phone = z
  .string()
  .trim()
  .regex(/^(0|\+84)\d{9}$/, 'Số điện thoại không hợp lệ');

/** PUT /profile — client chỉ sửa tên, số điện thoại; email thuộc identity nên không đổi ở đây. */
export const profileUpdateSchema = z
  .object({
    name: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự').max(100),
    // Biểu mẫu cũ gửi chuỗi rỗng khi người dùng xoá số điện thoại.
    phone: z.union([z.literal(''), phone]).optional(),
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
