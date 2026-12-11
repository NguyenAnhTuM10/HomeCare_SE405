import { z } from 'zod';
import type { UserRole } from './enums';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Email không hợp lệ' }));

/** One password policy for every place a new password is chosen (register, reset, change). */
export const passwordSchema = z
  .string()
  .min(8, 'Mật khẩu tối thiểu 8 ký tự')
  .max(128)
  .regex(/[A-Za-z]/, 'Mật khẩu cần có chữ cái')
  .regex(/\d/, 'Mật khẩu cần có chữ số');

/** Login accepts an email (customers/admins) or a technician code such as TECH-088. */
export const loginSchema = z
  .object({
    identifier: z.string().trim().min(3, 'Vui lòng nhập email hoặc mã kỹ thuật viên').max(254),
    password: z.string().min(1, 'Vui lòng nhập mật khẩu').max(128),
  })
  .strict();
export type LoginInput = z.infer<typeof loginSchema>;

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^(0|\+84)\d{9}$/, 'Số điện thoại không hợp lệ')
  .transform((value) => value.replace(/^\+84/, '0'));

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự').max(100),
    email,
    phone: phoneSchema.optional(),
    password: passwordSchema,
  })
  .strict();
export type RegisterInput = z.infer<typeof registerSchema>;

/** Admin clears an account's temporary brute-force lock; the reason lands in the audit log. */
export const clearLoginLockSchema = z
  .object({
    reason: z.string().trim().min(3, 'Vui lòng nhập lý do').max(300),
  })
  .strict();
export type ClearLoginLockInput = z.infer<typeof clearLoginLockSchema>;
/** HC-22: asks for a reset link. Always answered the same way, whether the email exists or not. */
export const forgotPasswordSchema = z.object({ email }).strict();
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

/** The raw token arrives by email; the server only ever stores its SHA-256 hash. */
export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(20, 'Liên kết đặt lại mật khẩu không hợp lệ').max(512),
    newPassword: passwordSchema,
  })
  .strict();
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

/** Changing your own password: the current one proves it is you, not just a stolen session. */
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại').max(128),
    newPassword: passwordSchema,
  })
  .strict();
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Mobile clients send the refresh token in the body; web clients use the httpOnly cookie. */
export const refreshSchema = z
  .object({
    refreshToken: z.string().min(20).max(512).optional(),
  })
  .strict();
export type RefreshInput = z.infer<typeof refreshSchema>;

export interface AuthUser {
  id: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  technicianCode: string | null;
}

export interface AuthResponse {
  accessToken: string;
  /** Seconds until the access token expires */
  expiresIn: number;
  user: AuthUser;
  /** Only returned to mobile clients (header `x-client-type: mobile`) */
  refreshToken?: string;
}

/** Claims inside the access JWT. Keep it small: it travels on every request. */
export interface AccessTokenClaims {
  sub: string;
  role: UserRole;
  /** Session (refresh-token family) id, lets us revoke a whole device session */
  sid: string;
}
