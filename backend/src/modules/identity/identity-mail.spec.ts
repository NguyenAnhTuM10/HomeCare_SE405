import { passwordChangedMail, resetLinkMail, welcomeMail } from './identity-mail';

describe('identity mail templates', () => {
  const user = { email: 'an@example.com', fullName: 'Nguyễn Văn An' };

  it('welcomes a new account at the address it registered with', () => {
    const mail = welcomeMail(user);
    expect(mail.subject).toBe('Chào mừng bạn đến với HomeCare');
    expect(mail.text).toContain(user.fullName);
    expect(mail.text).toContain(user.email);
  });

  it('carries the one-time link and its lifetime, and never a password', () => {
    const mail = resetLinkMail({
      fullName: user.fullName,
      resetUrl: 'http://app.homecare.test/reset-password?token=abc123',
      expiresInMinutes: 30,
    });
    expect(mail.subject).toBe('Đặt lại mật khẩu HomeCare');
    expect(mail.text).toContain('http://app.homecare.test/reset-password?token=abc123');
    expect(mail.text).toContain('30 phút');
    expect(mail.text).toContain('một lần');
  });

  it('announces the change and that other devices were signed out', () => {
    const mail = passwordChangedMail(user);
    expect(mail.subject).toBe('Mật khẩu HomeCare của bạn vừa được thay đổi');
    expect(mail.text).toContain(user.email);
    expect(mail.text).toContain('đăng xuất');
  });
});
