import {
  UserRole,
  UserStatus,
  clearLoginLockSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
} from '@homecare/shared';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// Schemas live in @homecare/shared so web and mobile validate with the exact same rules.
export class RegisterDto extends createZodDto(registerSchema) {}
export class LoginDto extends createZodDto(loginSchema) {}
// HC-22: forgot/reset/change password. Rules are shared with the app so both sides agree.
export class ForgotPasswordDto extends createZodDto(forgotPasswordSchema) {}
export class ResetPasswordDto extends createZodDto(resetPasswordSchema) {}
export class ChangePasswordDto extends createZodDto(changePasswordSchema) {}
// Web clients may POST /auth/refresh with no body at all (cookie only); Express 5 then leaves
// req.body undefined, so treat a missing body as {}.
export class RefreshDto extends createZodDto(refreshSchema.default({})) {}

export const listUsersQuerySchema = z
  .object({
    role: z.enum(Object.values(UserRole) as [UserRole, ...UserRole[]]).optional(),
    status: z.enum(Object.values(UserStatus) as [UserStatus, ...UserStatus[]]).optional(),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();
export class ListUsersQueryDto extends createZodDto(listUsersQuerySchema) {}

export const updateUserStatusSchema = z
  .object({
    status: z.enum(Object.values(UserStatus) as [UserStatus, ...UserStatus[]]),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();
export class UpdateUserStatusDto extends createZodDto(updateUserStatusSchema) {}

export class ClearLoginLockDto extends createZodDto(clearLoginLockSchema) {}
