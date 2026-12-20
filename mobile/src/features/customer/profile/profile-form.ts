/**
 * Chuẩn bị thay đổi và gắn lỗi vào từng ô thông tin cá nhân (HC-32).
 * Màn Thông tin cá nhân gọi các hàm này khi lưu.
 */
import type { ProfileUpdateInput, ProfileView } from '@homecare/shared';

export type ProfileFields = { name: string; phone: string };

export function profileInitial(name: string) {
  const givenName = name.trim().split(/\s+/).at(-1) ?? '';
  return Array.from(givenName.normalize('NFC'))[0]?.toLocaleUpperCase('vi-VN') ?? 'HC';
}

export function profileChanges(
  profile: Pick<ProfileView, 'name' | 'phone'>,
  fields: ProfileFields,
): ProfileUpdateInput | null {
  const name = fields.name.trim();
  const phone = fields.phone.trim();
  const phoneChanged = phone !== (profile.phone ?? '');
  if (name === profile.name && !phoneChanged) return null;

  // API luôn cần tên; chỉ gửi điện thoại khi đổi để giữ nguyên số nếu chỉ sửa tên.
  return phoneChanged ? { name, phone } : { name };
}

export function profileFieldErrors(
  issues: readonly { path: readonly PropertyKey[]; message: string; code?: string }[],
) {
  const errors: Partial<ProfileFields> = {};
  for (const { path, message, code } of issues) {
    const field = path[0];
    if (field === 'name') errors.name ??= code === 'too_big' ? 'Họ tên tối đa 100 ký tự' : message;
    if (field === 'phone') errors.phone ??= 'Số điện thoại không hợp lệ';
  }
  return errors;
}

export function profileSaveError(error: { code: string; message: string }) {
  return error.code === 'PROFILE_PHONE_TAKEN'
    ? { fields: { phone: error.message } }
    : { message: error.message };
}
