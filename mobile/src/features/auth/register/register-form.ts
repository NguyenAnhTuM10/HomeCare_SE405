/**
 * Lớp: logic thuần của màn đăng ký khách (HC-88), không phụ thuộc React Native để test bằng jest.
 * Việc làm: kiểm form bằng registerSchema, gom lỗi theo ô, dựng body gửi POST /auth/register.
 * Được gọi bởi: register/index.tsx; test ở register-form.spec.ts.
 */
import { registerSchema, type RegisterInput } from '@homecare/shared';

export interface RegisterFormValues {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

export type RegisterField = 'fullName' | 'email' | 'phone' | 'password' | 'confirmPassword';
/** Lỗi theo ô; khóa `form` dành cho lỗi chung không gắn với ô nào (mất mạng, lỗi server). */
export type RegisterErrors = Partial<Record<RegisterField | 'form', string>>;

/**
 * Body gửi lên server. Số điện thoại trống thì bỏ hẳn trường (schema `.strict()` + `phone` tùy chọn);
 * confirmPassword chỉ để kiểm ở máy nên không bao giờ nằm trong body.
 */
export function buildRegisterBody(values: RegisterFormValues): Record<string, string> {
  const phone = values.phone.trim();
  return {
    fullName: values.fullName.trim(),
    email: values.email.trim(),
    ...(phone ? { phone } : {}),
    password: values.password,
  };
}

/**
 * Kiểm toàn form. Trả về `errors` (rỗng nếu hợp lệ) và `input` đã qua schema (phone đã chuẩn hóa).
 * Validate ở máy chỉ để báo sớm; server vẫn kiểm lại (luật project: server là nguồn sự thật).
 */
export function validateRegisterForm(values: RegisterFormValues): {
  errors: RegisterErrors;
  input?: RegisterInput;
} {
  const errors: RegisterErrors = {};
  const parsed = registerSchema.safeParse(buildRegisterBody(values));
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      // Chỉ nhận lỗi đầu tiên của mỗi ô để tránh hiện nhiều câu chồng nhau.
      if (typeof field === 'string' && isField(field) && !errors[field]) {
        errors[field] = issue.message;
      }
    }
  }
  // Nhập lại mật khẩu chỉ kiểm ở máy, không gửi đi.
  if (!values.confirmPassword) errors.confirmPassword = 'Vui lòng nhập lại mật khẩu.';
  else if (values.confirmPassword !== values.password) {
    errors.confirmPassword = 'Mật khẩu nhập lại không khớp.';
  }
  if (Object.keys(errors).length > 0 || !parsed.success) return { errors };
  return { errors, input: parsed.data };
}

function isField(value: string): value is RegisterField {
  return ['fullName', 'email', 'phone', 'password'].includes(value);
}

/** Dạng tối thiểu của ApiError để file này không import api-client (kéo theo expo-*). */
export interface RegisterApiFailure {
  status: number;
  code: string;
  message: string;
  details?: Array<{ path: string; message: string }>;
}

/**
 * Đổi lỗi server thành lỗi theo ô.
 * - 400 có `details`: map path -> ô (ô lạ rơi vào lỗi chung).
 * - 409 AUTH_EMAIL_TAKEN: server gộp "email hoặc SĐT" nên chỉ gắn vào ô email khi khách không nhập
 *   SĐT (khi đó chắc chắn là email); có SĐT thì không đoán, hiện chung.
 * - status 0: mất mạng, câu riêng do api-client dựng.
 */
export function mapRegisterError(
  failure: RegisterApiFailure,
  values: Pick<RegisterFormValues, 'phone'>,
): RegisterErrors {
  if (failure.status === 0) {
    return { form: 'Không thể kết nối máy chủ. Kiểm tra mạng và thử lại.' };
  }
  if (failure.status === 409) {
    return values.phone.trim() ? { form: failure.message } : { email: failure.message };
  }
  if (failure.details?.length) {
    const errors: RegisterErrors = {};
    for (const detail of failure.details) {
      const field = detail.path.split('.')[0] ?? '';
      if (isField(field)) errors[field] ??= detail.message;
      else errors.form ??= detail.message;
    }
    return errors;
  }
  return { form: failure.message };
}
