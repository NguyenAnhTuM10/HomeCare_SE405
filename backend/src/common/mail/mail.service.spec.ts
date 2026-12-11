import type { AppConfig } from '../config/app-config';
import { MailService } from './mail.service';

const sendMail = jest.fn(async (_message: unknown) => ({}));
const createTransport = jest.fn((_options?: unknown) => ({ sendMail }));
jest.mock('nodemailer', () => ({
  __esModule: true,
  default: { createTransport: (options?: unknown) => createTransport(options) },
}));

function config(values: Record<string, unknown>): AppConfig {
  return { get: (key: string) => values[key] } as unknown as AppConfig;
}

const mail = {
  to: 'an@example.com',
  fullName: 'Nguyễn <b>Văn</b> An',
  resetUrl: 'http://app.homecare.test/reset-password?token=abc123',
  expiresInMinutes: 30,
};

describe('MailService', () => {
  beforeEach(() => {
    sendMail.mockClear();
    createTransport.mockClear();
  });

  it('skips sending (and says so) when SMTP_HOST is not configured', async () => {
    const service = new MailService(config({}));
    service.onModuleInit();

    await expect(service.sendResetLink(mail)).resolves.toBe(false);
    expect(createTransport).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends the one-time link over SMTP and escapes the user-supplied name', async () => {
    const service = new MailService(
      config({
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: 1025,
        SMTP_FROM: 'HomeCare <no-reply@homecare.test>',
      }),
    );
    service.onModuleInit();

    await expect(service.sendResetLink(mail)).resolves.toBe(true);
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: '127.0.0.1', port: 1025 }),
    );

    const sent = sendMail.mock.calls[0][0] as {
      from: string;
      to: string;
      subject: string;
      text: string;
      html: string;
    };
    expect(sent).toMatchObject({
      from: 'HomeCare <no-reply@homecare.test>',
      to: 'an@example.com',
      subject: 'Đặt lại mật khẩu HomeCare',
    });
    expect(sent.text).toContain(mail.resetUrl);
    expect(sent.text).toContain('30 phút');
    expect(sent.html).toContain(mail.resetUrl);
    expect(sent.html).not.toContain('<b>Văn</b>');
    expect(sent.html).toContain('&lt;b&gt;Văn&lt;/b&gt;');
  });

  it('greets a new account and escapes the user-supplied name', async () => {
    const service = new MailService(
      config({
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: 1025,
        SMTP_FROM: 'HomeCare <no-reply@homecare.test>',
      }),
    );
    service.onModuleInit();

    await expect(service.sendWelcome({ to: mail.to, fullName: mail.fullName })).resolves.toBe(true);

    const sent = sendMail.mock.calls[0][0] as {
      to: string;
      subject: string;
      text: string;
      html: string;
    };
    expect(sent).toMatchObject({ to: mail.to, subject: 'Chào mừng bạn đến với HomeCare' });
    expect(sent.text).toContain(mail.to);
    expect(sent.text).toContain('Nguyễn <b>Văn</b> An');
    expect(sent.html).not.toContain('<b>Văn</b>');
    expect(sent.html).toContain('&lt;b&gt;Văn&lt;/b&gt;');
  });

  it('announces a password change without ever containing the password', async () => {
    const service = new MailService(
      config({
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: 1025,
        SMTP_FROM: 'HomeCare <no-reply@homecare.test>',
      }),
    );
    service.onModuleInit();

    await expect(service.sendPasswordChanged({ to: mail.to, fullName: 'An' })).resolves.toBe(true);

    const sent = sendMail.mock.calls[0][0] as {
      to: string;
      subject: string;
      text: string;
      html: string;
    };
    expect(sent).toMatchObject({
      to: mail.to,
      subject: 'Mật khẩu HomeCare của bạn vừa được thay đổi',
    });
    expect(sent.text).toContain('đăng xuất');
    expect(`${sent.text}\n${sent.html}`).not.toContain('Secret123');
  });

  it('skips the account mails when SMTP_HOST is not configured', async () => {
    const service = new MailService(config({}));
    service.onModuleInit();

    await expect(service.sendWelcome({ to: mail.to, fullName: 'An' })).resolves.toBe(false);
    await expect(service.sendPasswordChanged({ to: mail.to, fullName: 'An' })).resolves.toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
  });
});
