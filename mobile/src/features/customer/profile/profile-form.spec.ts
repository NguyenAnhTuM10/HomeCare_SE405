/**
 * Kiểm thử chữ cái đại diện, dữ liệu thay đổi và lỗi từng ô ở HC-32.
 * Jest chạy các ca này cho logic màn Thông tin cá nhân.
 */
import { profileUpdateSchema } from '@homecare/shared';
import {
  profileChanges,
  profileFieldErrors,
  profileInitial,
  profileSaveError,
} from './profile-form';

describe('profile form', () => {
  const original = { name: 'Nguyễn Văn An', phone: '0912345678' };

  it('lấy chữ cái đầu của tên gọi, kể cả dấu tiếng Việt', () => {
    expect(profileInitial(' Nguyễn Văn a\u0301nh ')).toBe('Á');
    expect(profileInitial('   ')).toBe('HC');
  });

  it('bỏ qua khoảng trắng thừa và giữ trường tên bắt buộc trong yêu cầu', () => {
    expect(profileChanges(original, { ...original, name: ' Nguyễn Văn An ' })).toBeNull();
    expect(profileChanges(original, { ...original, name: 'Nguyễn Văn Bình' })).toEqual({
      name: 'Nguyễn Văn Bình',
    });
    expect(profileChanges(original, { ...original, phone: ' ' })).toEqual({
      name: original.name,
      phone: '',
    });
    expect(profileChanges({ ...original, phone: null }, { ...original, phone: '' })).toBeNull();
  });

  it('gắn lỗi vào từng ô và giữ câu báo trùng số của máy chủ', () => {
    const result = profileUpdateSchema.safeParse({ name: 'A', phone: '123' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(profileFieldErrors(result.error.issues)).toEqual({
        name: 'Họ tên tối thiểu 2 ký tự',
        phone: 'Số điện thoại không hợp lệ',
      });
    }
    expect(
      profileSaveError({ code: 'PROFILE_PHONE_TAKEN', message: 'Số điện thoại đã được dùng' }),
    ).toEqual({ fields: { phone: 'Số điện thoại đã được dùng' } });
    expect(profileSaveError({ code: 'INTERNAL', message: 'Mất kết nối' })).toEqual({
      message: 'Mất kết nối',
    });
  });
});
