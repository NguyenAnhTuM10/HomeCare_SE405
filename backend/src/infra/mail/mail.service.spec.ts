import type { AppConfig } from '../../common/config/app-config';
import { MailService } from './mail.service';

const sendMail = jest.fn();
jest.mock('nodemailer', () => ({
  createTransport: () => ({ sendMail, close: jest.fn() }),
}));

describe('MailService', () => {
  const config = { get: (key: string) => `value of ${key}` } as unknown as AppConfig;
  const mail = { to: 'bao@example.com', subject: 'Chào', text: 'Xin chào' };

  beforeEach(() => sendMail.mockReset());

  it('hands the message to the transport', async () => {
    sendMail.mockResolvedValue({});
    await new MailService(config).send(mail);
    expect(sendMail).toHaveBeenCalledWith(mail);
  });

  it('rejects without the recipient address, which the SMTP reply usually quotes', async () => {
    sendMail.mockRejectedValue(
      Object.assign(new Error("Can't send mail: 550 <bao@example.com> recipient rejected"), {
        code: 'EENVELOPE',
        responseCode: 550,
        rejected: ['bao@example.com'],
      }),
    );
    const failure = new MailService(config).send(mail);
    await expect(failure).rejects.toThrow('SMTP send failed: EENVELOPE 550');
    await expect(failure).rejects.not.toThrow(/@/);
  });
});
