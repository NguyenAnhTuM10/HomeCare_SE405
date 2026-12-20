/** Test logic thuần của form đăng ký (HC-88): body gửi đi và việc gom lỗi theo ô. */
import { buildRegisterBody, mapRegisterError, validateRegisterForm } from './register-form';

const valid = {
  fullName: 'Nguyễn Văn A',
  email: 'a@example.com',
  phone: '',
  password: 'Matkhau123',
  confirmPassword: 'Matkhau123',
};

describe('buildRegisterBody', () => {
  it('bỏ confirmPassword và bỏ phone khi trống', () => {
    const body = buildRegisterBody({ ...valid, phone: '   ' });
    expect(body).toEqual({
      fullName: 'Nguyễn Văn A',
      email: 'a@example.com',
      password: 'Matkhau123',
    });
    expect(body).not.toHaveProperty('phone');
    expect(body).not.toHaveProperty('confirmPassword');
  });

  it('giữ phone khi có nhập', () => {
    expect(buildRegisterBody({ ...valid, phone: '0912345678' })).toHaveProperty(
      'phone',
      '0912345678',
    );
  });
});

describe('validateRegisterForm', () => {
  it('form hợp lệ không có lỗi và trả input', () => {
    const result = validateRegisterForm(valid);
    expect(result.errors).toEqual({});
    expect(result.input?.email).toBe('a@example.com');
  });

  it('gắn lỗi đúng ô', () => {
    const { errors } = validateRegisterForm({
      fullName: 'A',
      email: 'sai',
      phone: '123',
      password: 'abc',
      confirmPassword: 'xyz',
    });
    expect(errors.fullName).toBeDefined();
    expect(errors.email).toBeDefined();
    expect(errors.phone).toBeDefined();
    expect(errors.password).toBeDefined();
    expect(errors.confirmPassword).toBe('Mật khẩu nhập lại không khớp.');
  });

  it('mật khẩu nhập lại lệch thì không có input', () => {
    const result = validateRegisterForm({ ...valid, confirmPassword: 'khac' });
    expect(result.input).toBeUndefined();
    expect(result.errors.confirmPassword).toBeDefined();
  });
});

describe('mapRegisterError', () => {
  const conflict = { status: 409, code: 'AUTH_EMAIL_TAKEN', message: 'Email đã dùng' };

  it('409 không nhập SĐT thì gắn vào ô email', () => {
    expect(mapRegisterError(conflict, { phone: '' })).toEqual({ email: 'Email đã dùng' });
  });

  it('409 có SĐT thì hiện chung vì không biết email hay SĐT', () => {
    expect(mapRegisterError(conflict, { phone: '0912345678' })).toEqual({ form: 'Email đã dùng' });
  });

  it('400 details gắn đúng ô, ô lạ rơi vào lỗi chung', () => {
    const errors = mapRegisterError(
      {
        status: 400,
        code: 'VALIDATION',
        message: 'Sai',
        details: [
          { path: 'password', message: 'Mật khẩu cần có chữ số' },
          { path: 'khac', message: 'Lỗi lạ' },
        ],
      },
      { phone: '' },
    );
    expect(errors).toEqual({ password: 'Mật khẩu cần có chữ số', form: 'Lỗi lạ' });
  });

  it('mất mạng có câu riêng', () => {
    expect(
      mapRegisterError({ status: 0, code: 'INTERNAL', message: 'x' }, { phone: '' }).form,
    ).toMatch(/kết nối/);
  });
});
